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
import { Router } from '@angular/router';

import { ToastService } from '../../../../@core/utility/toast.service';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import {
  StatusBadgeComponent,
  StatusBadgeTone,
} from '../../../../@shared/components/status-badge/status-badge.component';
import { RoleEnum } from '../../../auth/model/auth.model';
import { AuthenticationService } from '../../../auth/service/auth.service';
import {
  IClassOverview,
  IDepartmentOverview,
  ISheetSummary,
  SheetKind,
  SheetStatus,
} from '../../models/dvc-result.model';
import { DvcResultsService } from '../../services/dvc-results.service';
import {
  formatDate,
  kindLabel,
  pageCode,
  statusLabel,
  titleCase,
  whenLabel,
} from '../../utils/sheet-format';

type DeanTab = 'to-send' | 'with-dvc' | 'approved' | 'released' | 'returned';

interface IDeanTab {
  readonly key: DeanTab;
  readonly label: string;
  readonly statuses: readonly SheetStatus[];
}

const DEAN_TABS: readonly IDeanTab[] = [
  {
    key: 'to-send',
    label: 'To send to the DVC',
    statuses: ['PENDING_DEAN', 'RETURNED_TO_DEAN'],
  },
  { key: 'with-dvc', label: 'With the DVC', statuses: ['PENDING_DVC'] },
  { key: 'approved', label: 'Approved — send out', statuses: ['APPROVED'] },
  { key: 'released', label: 'Sent out', statuses: ['RELEASED'] },
  { key: 'returned', label: 'Returned to HODs', statuses: ['RETURNED_TO_HOD'] },
];

const messageOf = (err: unknown, fallback: string): string => {
  const message = (err as { error?: { message?: unknown } })?.error?.message;
  return typeof message === 'string' ? message : fallback;
};

/**
 * DVC Results (the user, 2026-11-13). Published results go to the DVC as
 * sheets — one class, one semester — along a chain of command: the
 * students' HOD prepares and sends to their Dean, the Dean sends on to the
 * DVC, and once the DVC approves, the Dean sends the sheet out to the HOD
 * and the Course Advisors as the official record.
 *
 * One page, three offices: the HOD sees their department's classes and what
 * is ready; the Dean sees their boxes; a Course Advisor sees what was sent
 * to them.
 */
@Component({
  selector: 'app-dvc-results',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EmptyStateComponent, SkeletonTableComponent, StatusBadgeComponent],
  templateUrl: './dvc-results.component.html',
  styleUrl: './dvc-results.component.scss',
})
export class DvcResultsComponent implements OnInit {
  private readonly api = inject(DvcResultsService);
  private readonly auth = inject(AuthenticationService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly role = computed(() => this.auth.activeAccount()?.role);
  readonly isHod = computed(() => this.role() === RoleEnum.HOD);
  readonly isDean = computed(() => this.role() === RoleEnum.DEAN);

  // The HOD's classes.
  readonly overview = signal<IDepartmentOverview | null>(null);
  readonly session = signal('');
  readonly semester = signal('1ST SEMESTER');
  readonly openWaiting = signal<string | null>(null);

  // Everyone's list.
  readonly sheets = signal<ISheetSummary[] | null>(null);
  readonly deanTab = signal<DeanTab>('to-send');
  readonly selected = signal<Set<string>>(new Set());
  readonly busy = signal(false);

  readonly deanTabs = DEAN_TABS;
  readonly returnedToMe = computed(() =>
    (this.sheets() ?? []).filter((sheet) => sheet.status === 'RETURNED_TO_HOD')
  );
  readonly deanRows = computed(() => {
    const tab =
      DEAN_TABS.find((each) => each.key === this.deanTab()) ?? DEAN_TABS[0];
    return (this.sheets() ?? []).filter((sheet) =>
      tab.statuses.includes(sheet.status)
    );
  });
  readonly selectable = computed(
    () =>
      this.isDean() &&
      (this.deanTab() === 'to-send' || this.deanTab() === 'approved')
  );
  readonly allSelected = computed(
    () =>
      this.deanRows().length > 0 &&
      this.deanRows().every((sheet) => this.selected().has(sheet._id))
  );

  readonly kindLabel = kindLabel;
  readonly whenLabel = whenLabel;
  readonly statusLabel = statusLabel;
  readonly formatDate = formatDate;
  readonly pageCode = pageCode;
  readonly titleCase = titleCase;

  ngOnInit(): void {
    if (this.isHod()) this.loadOverview();
    this.loadSheets();
  }

  count(tab: IDeanTab): number {
    return (this.sheets() ?? []).filter((sheet) =>
      tab.statuses.includes(sheet.status)
    ).length;
  }

  /** Brand blue for what waits on the viewer; neutral for the rest — never green. */
  tone(status: SheetStatus): StatusBadgeTone {
    const mine: SheetStatus[] = this.isDean()
      ? ['PENDING_DEAN', 'RETURNED_TO_DEAN', 'APPROVED']
      : this.isHod()
        ? ['RETURNED_TO_HOD']
        : [];
    return mine.includes(status) || status === 'RELEASED' ? 'brand' : 'neutral';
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

  prepare(item: IClassOverview, kind: SheetKind): void {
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

  setDeanTab(tab: DeanTab): void {
    this.deanTab.set(tab);
    this.selected.set(new Set());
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
        : new Set(this.deanRows().map((sheet) => sheet._id))
    );
  }

  /** The Dean's bulk action for the tab: send to the DVC, or send out. */
  actOnSelected(): void {
    const ids = [...this.selected()];
    if (!ids.length) return;
    const sending = this.deanTab() === 'to-send';
    this.busy.set(true);
    (sending ? this.api.sendToDvc(ids) : this.api.release(ids))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (moved) => {
          this.busy.set(false);
          this.selected.set(new Set());
          this.toast.showNotification(
            'success',
            sending ? 'Sent to the DVC' : 'Sent out',
            sending
              ? moved.length === 1
                ? '1 sheet is with the DVC, numbered IG 1.'
                : `${moved.length} sheets are with the DVC, numbered IG 1–${moved.length}.`
              : `${moved.length} ${moved.length === 1 ? 'sheet was' : 'sheets were'} sent to the HODs and the Course Advisors.`
          );
          this.loadSheets();
        },
        error: (err) => {
          this.busy.set(false);
          this.toast.showNotification(
            'error',
            'Not sent',
            messageOf(err, 'The sheets could not be sent.')
          );
          this.loadSheets();
        },
      });
  }

  private loadOverview(): void {
    this.overview.set(null);
    this.api
      .overview(this.session() || undefined, this.semester())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (overview) => {
          this.overview.set(overview);
          this.session.set(overview.session);
        },
        error: () =>
          this.overview.set({
            department: { _id: '', name: '', code: '' },
            finalLevel: null,
            sessions: [],
            session: '',
            semester: this.semester(),
            classes: [],
          }),
      });
  }

  private loadSheets(): void {
    this.api
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (list) => this.sheets.set(list.sheets),
        error: () => this.sheets.set([]),
      });
  }
}
