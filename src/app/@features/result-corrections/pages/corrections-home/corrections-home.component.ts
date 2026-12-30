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
import { Router, RouterLink } from '@angular/router';
import { debounceTime, forkJoin, Subject, Subscription } from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import { ToastService } from '../../../../@core/utility/toast.service';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import {
  StatusBadgeComponent,
  StatusBadgeTone,
} from '../../../../@shared/components/status-badge/status-badge.component';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { MessagingService } from '../../../messaging/services/messaging.service';
import { mayStartCorrection } from '../../correction-start.guard';
import {
  CorrectionBox,
  ICorrectionRow,
} from '../../models/result-correction.model';
import { ResultCorrectionsBadgeService } from '../../services/result-corrections-badge.service';
import { ResultCorrectionsService } from '../../services/result-corrections.service';
import {
  KIND_LABELS,
  messageOf,
  semesterLabel,
  statusLabel,
} from '../../utils/correction-format';
import { MatDialog } from '@angular/material/dialog';
import { confirmFirst } from '../../../../@shared/components/confirmation/confirmation.component';

const PAGE_SIZE = 20;

/** Approved on in bulk at these desks; the Course Advisor publishes. */
const APPROVABLE = new Set([
  'WITH_COORDINATOR',
  'WITH_HOD',
  'WITH_DEAN',
  'WITH_HOD_FINAL',
  'WITH_STUDENTS_HOD',
]);

/**
 * Result Correction (the user, 2026-12-09). A score on a PUBLISHED result
 * corrected — a missing script that turns up, or a mistake — by the lecturer
 * who uploaded it or the course coordinator, up the same chain a result
 * climbs, published by the student's Course Advisor. Kept apart from Result
 * Management on purpose.
 *
 * Three boxes: on your desk, in progress elsewhere, and finished.
 */
@Component({
  selector: 'app-corrections-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    EmptyStateComponent,
    SkeletonTableComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './corrections-home.component.html',
  styleUrl: './corrections-home.component.scss',
})
export class CorrectionsHomeComponent implements OnInit {
  private readonly api = inject(ResultCorrectionsService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly badge = inject(ResultCorrectionsBadgeService);
  private readonly messaging = inject(MessagingService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly searches = new Subject<string>();
  /** The list request in flight, dropped when a newer one goes out. */
  private request?: Subscription;

  readonly box = signal<CorrectionBox>('action');
  readonly search = signal('');
  readonly rows = signal<ICorrectionRow[] | null>(null);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly loadingMore = signal(false);
  readonly selected = signal<Set<string>>(new Set());
  readonly busy = signal<'approve' | 'publish' | null>(null);

  /** What waits on you: the badge's own count. */
  readonly waiting = this.badge.count;
  /** Only the Lecturer and Course Coordinator offices start one (2026-12-09). */
  readonly canStart = mayStartCorrection(
    inject(AuthenticationService).activeAccount()?.role
  );

  readonly hasMore = computed(() => (this.rows()?.length ?? 0) < this.total());
  readonly selectable = computed(() =>
    this.box() === 'action'
      ? (this.rows() ?? []).filter(
          (row) => APPROVABLE.has(row.status) || row.status === 'WITH_ADVISOR'
        )
      : []
  );
  readonly allSelected = computed(
    () =>
      this.selectable().length > 0 &&
      this.selectable().every((row) => this.selected().has(row._id))
  );
  readonly toApprove = computed(() =>
    (this.rows() ?? []).filter(
      (row) => this.selected().has(row._id) && APPROVABLE.has(row.status)
    )
  );
  readonly toPublish = computed(() =>
    (this.rows() ?? []).filter(
      (row) => this.selected().has(row._id) && row.status === 'WITH_ADVISOR'
    )
  );

  readonly kindLabels = KIND_LABELS;
  readonly statusLabel = statusLabel;
  readonly semesterLabel = semesterLabel;

  constructor() {
    // A correction reaching this desk while the page is open shows at once.
    this.messaging.correctionsChanged$
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.refresh());
    keepFresh(() => this.refresh());
    this.searches
      .pipe(debounceTime(300), takeUntilDestroyed())
      .subscribe(() => this.load());
  }

  ngOnInit(): void {
    this.load();
    this.badge.refresh();
  }

  setBox(box: CorrectionBox): void {
    if (this.box() === box) return;
    this.box.set(box);
    this.load();
  }

  onSearch(value: string): void {
    this.search.set(value);
    this.searches.next(value);
  }

  isSelectable(row: ICorrectionRow): boolean {
    return (
      this.box() === 'action' &&
      (APPROVABLE.has(row.status) || row.status === 'WITH_ADVISOR')
    );
  }

  /** Brand blue for what waits on you; neutral for the rest — never green. */
  tone(row: ICorrectionRow): StatusBadgeTone {
    return row.mine || row.status === 'PUBLISHED' ? 'brand' : 'neutral';
  }

  open(row: ICorrectionRow): void {
    void this.router.navigate(['/result-corrections', row._id]);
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
        : new Set(this.selectable().map((row) => row._id))
    );
  }

  approveSelected(): void {
    const ids = this.toApprove().map((row) => row._id);
    if (!ids.length) return;
    confirmFirst(this.dialog, { message: `Approve ${ids.length} ${ids.length === 1 ? 'correction' : 'corrections'}?`, subTitle: 'Each goes on to the next desk', confirmLabel: 'Approve' }).subscribe(() => {
      this.busy.set('approve');
      this.api
        .approve(ids)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (moved) => {
            this.busy.set(null);
            this.toast.showNotification(
              'success',
              'Approved',
              `${moved} ${moved === 1 ? 'correction has' : 'corrections have'} gone on to the next desk.`
            );
            this.afterBulk();
          },
          error: (err) => {
            this.busy.set(null);
            this.toast.showNotification(
              'error',
              'Not approved',
              messageOf(err, 'The corrections could not be approved.')
            );
            this.afterBulk();
          },
        });
    });
  }

  publishSelected(): void {
    const ids = this.toPublish().map((row) => row._id);
    if (!ids.length) return;
    confirmFirst(this.dialog, { message: `Publish ${ids.length} ${ids.length === 1 ? 'correction' : 'corrections'}?`, subTitle: 'The corrected scores go on the students\' records, and their GPA and CGPA follow at once', confirmLabel: 'Publish' }).subscribe(() => {
      this.busy.set('publish');
      this.api
        .publish(ids)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (published) => {
            this.busy.set(null);
            this.toast.showNotification(
              'success',
              'Published',
              `${published} corrected ${published === 1 ? 'score is' : 'scores are'} now on the students' records. Their GPA and CGPA follow at once.`
            );
            this.afterBulk();
          },
          error: (err) => {
            this.busy.set(null);
            this.toast.showNotification(
              'error',
              'Not published',
              messageOf(err, 'The corrections could not be published.')
            );
            this.afterBulk();
          },
        });
    });
  }

  more(): void {
    if (this.loadingMore() || !this.hasMore()) return;
    this.request?.unsubscribe();
    this.loadingMore.set(true);
    const next = this.page() + 1;
    this.api
      .list(this.box(), this.search(), next, PAGE_SIZE)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.loadingMore.set(false);
          this.page.set(next);
          this.total.set(page.total);
          this.rows.update((rows) => [...(rows ?? []), ...page.data]);
        },
        error: () => this.loadingMore.set(false),
      });
  }

  private afterBulk(): void {
    this.selected.set(new Set());
    this.load();
    this.badge.refresh();
  }

  private load(): void {
    this.rows.set(null);
    this.page.set(1);
    this.selected.set(new Set());
    const box = this.box();
    this.request?.unsubscribe();
    this.request = this.api
      .list(box, this.search(), 1, PAGE_SIZE)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          if (box !== this.box()) return;
          this.total.set(page.total);
          this.rows.set([...page.data]);
        },
        error: () => {
          this.total.set(0);
          this.rows.set([]);
        },
      });
  }

  /** The rows on screen again: no skeleton, and the ticks stay. */
  private refresh(): void {
    if (this.rows() === null) return this.load();
    if (this.busy() || this.loadingMore()) return;
    this.request?.unsubscribe();
    this.request = forkJoin(
      Array.from({ length: this.page() }, (_, index) =>
        this.api.list(this.box(), this.search(), index + 1, PAGE_SIZE)
      )
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (pages) => {
          const rows = pages.flatMap((page) => [...page.data]);
          const here = new Set(rows.map((row) => row._id));
          this.total.set(pages[0].total);
          this.rows.set(rows);
          this.selected.update(
            (selected) => new Set([...selected].filter((id) => here.has(id)))
          );
        },
        error: () => undefined,
      });
  }
}
