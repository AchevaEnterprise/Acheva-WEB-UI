import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import { ToastService } from '../../../../@core/utility/toast.service';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import {
  StatusBadgeComponent,
  StatusBadgeTone,
} from '../../../../@shared/components/status-badge/status-badge.component';
import { MessagingService } from '../../../messaging/services/messaging.service';
import { RoleEnum } from '../../../auth/model/auth.model';
import { AuthenticationService } from '../../../auth/service/auth.service';
import {
  IAdvisorOverview,
  IClassOverview,
  ISheetSummary,
  SheetKind,
} from '../../models/dvc-result.model';
import { DvcResultsBadgeService } from '../../services/dvc-results-badge.service';
import { DvcResultsService } from '../../services/dvc-results.service';
import {
  formatDate,
  kindLabel,
  pageCode,
  statusLabel,
  titleCase,
  whenLabel,
} from '../../utils/sheet-format';
import { MatDialog } from '@angular/material/dialog';
import { confirmFirst } from '../../../../@shared/components/confirmation/confirmation.component';

/** The two sections of every office's list (the user, 2026-12-08). */
type Section = 'in-progress' | 'approved';

const messageOf = (err: unknown, fallback: string): string => {
  const message = (err as { error?: { message?: unknown } })?.error?.message;
  return typeof message === 'string' ? message : fallback;
};

/** What waits on the viewer first, then the newest. */
const byUrgency = (a: ISheetSummary, b: ISheetSummary) =>
  Number(b.waitingOnMe) - Number(a.waitingOnMe) ||
  String(b.updatedAt).localeCompare(String(a.updatedAt));

/**
 * DVC Results (the user, 2026-12-08). Published results go to the DVC as
 * sheets — one class, one semester — along a chain of command: the
 * students' Course Advisor generates the sheet and sends it to the HOD, the
 * HOD approves it to the Dean, the Dean to the DVC, and the DVC's approval
 * makes it the official record, sent to all of them and to Exams & Records.
 * Every decline goes one step back.
 *
 * One page, three offices, two sections each — In progress and Approved.
 * What waits on the viewer is marked and listed first; the menu badge
 * counts it.
 */
@Component({
  selector: 'app-dvc-results',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    EmptyStateComponent,
    MatFormFieldModule,
    MatSelectModule,
    SkeletonTableComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './dvc-results.component.html',
  styleUrl: './dvc-results.component.scss',
})
export class DvcResultsComponent implements OnInit {
  private readonly api = inject(DvcResultsService);
  private readonly auth = inject(AuthenticationService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly badge = inject(DvcResultsBadgeService);
  private readonly messaging = inject(MessagingService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);

  readonly role = computed(() => this.auth.activeAccount()?.role);
  readonly isAdvisor = computed(() => this.role() === RoleEnum.COURSE_ADVISOR);
  readonly isHod = computed(() => this.role() === RoleEnum.HOD);
  readonly isDean = computed(() => this.role() === RoleEnum.DEAN);

  // The Course Advisor's classes.
  readonly overview = signal<IAdvisorOverview | null>(null);
  readonly session = signal('');
  /**
   * Every session the advisor can pick, kept while a new one loads. It used
   * to be read off the overview, which empties while it reloads — so the
   * list vanished the moment a session was picked, and the one you came
   * from could not be found again without reloading the page (2026-12-09).
   */
  readonly sessions = signal<string[]>([]);
  readonly semester = signal('1ST SEMESTER');
  readonly openWaiting = signal<string | null>(null);

  // Everyone's sheets.
  readonly sheets = signal<ISheetSummary[] | null>(null);
  readonly section = signal<Section>('in-progress');
  readonly selected = signal<Set<string>>(new Set());
  readonly busy = signal(false);

  readonly inProgress = computed(() =>
    (this.sheets() ?? []).filter((sheet) => !sheet.official).sort(byUrgency)
  );
  readonly approved = computed(() =>
    (this.sheets() ?? []).filter((sheet) => sheet.official).sort(byUrgency)
  );
  readonly rows = computed(() =>
    this.section() === 'approved' ? this.approved() : this.inProgress()
  );
  readonly waitingCount = computed(
    () => this.inProgress().filter((sheet) => sheet.waitingOnMe).length
  );
  /** The HOD and the Dean approve in bulk; only what waits on them can be ticked. */
  readonly selectable = computed(
    () =>
      (this.isHod() || this.isDean()) &&
      this.section() === 'in-progress' &&
      this.waitingCount() > 0
  );
  readonly selectableRows = computed(() =>
    this.rows().filter((sheet) => sheet.waitingOnMe)
  );
  readonly allSelected = computed(
    () =>
      this.selectableRows().length > 0 &&
      this.selectableRows().every((sheet) => this.selected().has(sheet._id))
  );
  readonly approveLabel = computed(() =>
    this.isDean()
      ? 'Approve and send to the DVC (Acad)'
      : 'Approve and send to the Dean'
  );

  readonly kindLabel = kindLabel;
  readonly whenLabel = whenLabel;
  readonly statusLabel = statusLabel;
  readonly formatDate = formatDate;
  readonly pageCode = pageCode;
  readonly titleCase = titleCase;

  constructor() {
    // A sheet reaching this desk while the page is open shows at once.
    this.messaging.dvcChanged$
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.loadSheets());
    keepFresh(() => {
      if (this.isAdvisor()) this.loadOverview(true);
      this.loadSheets();
    });
  }

  ngOnInit(): void {
    if (this.isAdvisor()) this.loadOverview();
    this.loadSheets();
  }

  /** Brand blue for what waits on the viewer; neutral for the rest — never green. */
  tone(
    sheet: Pick<ISheetSummary, 'waitingOnMe' | 'official'>
  ): StatusBadgeTone {
    return sheet.waitingOnMe || sheet.official ? 'brand' : 'neutral';
  }

  setSection(section: Section): void {
    this.section.set(section);
    this.selected.set(new Set());
  }

  setSession(session: string): void {
    this.session.set(session);
    this.loadOverview();
  }

  setSemester(semester: string): void {
    this.semester.set(semester);
    this.loadOverview();
  }

  toggleWaiting(level: string): void {
    this.openWaiting.update((open) => (open === level ? null : level));
  }

  /** "Generate": the sheet, and its warning, on the prepare page. */
  generate(item: IClassOverview, kind: SheetKind): void {
    void this.router.navigate(['/dvc-results/prepare'], {
      queryParams: {
        session: this.session(),
        semester: this.semester(),
        level: item.level,
        kind,
      },
    });
  }

  open(id: string): void {
    void this.router.navigate(['/dvc-results', id]);
  }

  toggle(id: string): void {
    this.selected.update((selected) => {
      const next = new Set(selected);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  toggleAll(): void {
    this.selected.set(
      this.allSelected()
        ? new Set()
        : new Set(this.selectableRows().map((sheet) => sheet._id))
    );
  }

  /** The HOD's approval goes to the Dean; the Dean's to the DVC, numbered IG 1…n. */
  approveSelected(): void {
    const ids = [...this.selected()];
    if (!ids.length) return;
    const dean = this.isDean();
    confirmFirst(this.dialog, { message: `Approve ${ids.length} ${ids.length === 1 ? 'sheet' : 'sheets'}?`, subTitle: dean ? 'Each moves on to the DVC (Acad) for final approval' : 'Each moves on to the Dean', confirmLabel: 'Approve' }).subscribe(() => {
      this.busy.set(true);
      this.api
        .approve(ids)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (moved) => {
            this.busy.set(false);
            this.selected.set(new Set());
            this.toast.showNotification(
              'success',
              dean ? 'Sent to the DVC (Acad)' : 'Sent to the Dean',
              dean
                ? moved.length === 1
                  ? '1 sheet is with the DVC (Acad), numbered IG 1.'
                  : `${moved.length} sheets are with the DVC (Acad), numbered IG 1–${moved.length}.`
                : `${moved.length} ${moved.length === 1 ? 'sheet is' : 'sheets are'} with the Dean.`
            );
            this.loadSheets();
            this.badge.refresh();
          },
          error: (err) => {
            this.busy.set(false);
            this.toast.showNotification(
              'error',
              'Not approved',
              messageOf(err, 'The sheets could not be approved.')
            );
            this.loadSheets();
          },
        });
    });
  }

  private overviewRequest?: Subscription;
  private sheetsRequest?: Subscription;

  private loadOverview(quiet = false): void {
    if (!quiet) this.overview.set(null);
    this.overviewRequest?.unsubscribe();
    this.overviewRequest = this.api
      .overview(this.session() || undefined, this.semester())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (overview) => {
          this.overview.set(overview);
          this.session.set(overview.session);
          const known = new Set([...this.sessions(), ...overview.sessions]);
          if (overview.session) known.add(overview.session);
          this.sessions.set(
            [...known].sort((a, b) => b.localeCompare(a, 'en'))
          );
        },
        error: () => {
          // What is already on screen stays there.
          if (this.overview()) return;
          this.overview.set({
            department: { _id: '', name: '', code: '' },
            finalLevel: null,
            sessions: [],
            session: '',
            semester: this.semester(),
            classes: [],
          });
        },
      });
  }

  private loadSheets(): void {
    this.sheetsRequest?.unsubscribe();
    this.sheetsRequest = this.api
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (list) => {
          this.sheets.set(list.sheets);
          // A sheet that has moved on can no longer be ticked.
          const waiting = new Set(
            list.sheets.filter((s) => s.waitingOnMe).map((s) => s._id)
          );
          this.selected.update(
            (ids) => new Set([...ids].filter((id) => waiting.has(id)))
          );
          this.badge.count.set(list.waiting);
        },
        error: () => this.sheets.update((sheets) => sheets ?? []),
      });
  }
}
