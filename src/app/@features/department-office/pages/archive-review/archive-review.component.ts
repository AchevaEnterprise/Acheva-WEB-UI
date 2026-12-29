import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription, filter, finalize, switchMap } from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import { saveFile } from '../../../../@core/utility/save-file';
import { ToastService } from '../../../../@core/utility/toast.service';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { ConfirmationComponent } from '../../../../@shared/components/confirmation/confirmation.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { MessagingService } from '../../../messaging/services/messaging.service';
import { ArchiveReturnDialogComponent } from '../../components/archive-return-dialog.component';
import {
  ARCHIVE_STATUS_LABELS,
  ARCHIVE_TRAIL_LABELS,
  archiveSemesterLabel,
  archiveSheetName,
  IArchiveFile,
  IArchiveRow,
  IArchiveSheet,
  IArchiveTotals,
  IRowIssue,
} from '../../models/archive-sheet.model';
import { DepartmentOfficeBadgeService } from '../../services/department-office-badge.service';
import { OldResultsReviewService } from '../../services/old-results-review.service';

type ScorePart = 'test' | 'lab' | 'exam' | 'total';

/** How the API names Exams & Records as a sheet's sender. */
const RECORDS_SENDER = 'Exams & Records';

/**
 * An old result sheet the department office sent the Head (2026-12-13):
 * every row as the office left it, checked again by the API. Approve, and
 * its students become alumni with these grades; return it with a reason.
 * Marked in solid blue: must be fixed (the API will not approve it). Tinted:
 * worth a look against the paper.
 */
@Component({
  selector: 'app-archive-review',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, ButtonComponent, SkeletonTableComponent],
  templateUrl: './archive-review.component.html',
  styleUrl: './archive-review.component.scss',
})
export class ArchiveReviewComponent implements OnInit {
  private readonly api = inject(OldResultsReviewService);
  private readonly badge = inject(DepartmentOfficeBadgeService);
  private readonly messaging = inject(MessagingService);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly id =
    inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';

  readonly sheet = signal<IArchiveSheet | null>(null);
  readonly busy = signal(false);
  readonly statusLabels = ARCHIVE_STATUS_LABELS;
  readonly semesterLabel = archiveSemesterLabel;
  readonly totalsFields: (keyof IArchiveTotals)[] = ['tnu', 'tgp', 'gpa'];

  readonly title = computed(() => {
    const sheet = this.sheet();
    return sheet ? archiveSheetName(sheet) : '';
  });
  readonly gradeReport = computed(() => this.sheet()?.kind === 'GRADE_REPORT');
  readonly waiting = computed(() => this.sheet()?.status === 'PENDING_HOD');
  /**
   * Who sent it, and so who it goes back to: the department's own office,
   * or Exams & Records (2026-12-21), who bring in any department's sheets.
   */
  readonly sender = computed(() =>
    this.sheet()?.from === RECORDS_SENDER ? RECORDS_SENDER : 'the office'
  );
  readonly Sender = computed(() =>
    this.sender() === RECORDS_SENDER ? RECORDS_SENDER : 'The office'
  );

  /** The score columns a grade report actually carries. */
  readonly parts = computed<ScorePart[]>(() => {
    const rows = this.sheet()?.rows ?? [];
    const has = (part: ScorePart) =>
      rows.some((row) => row[part] !== null && row[part] !== undefined);
    return [...(['test', 'lab', 'exam'] as const).filter(has), 'total'];
  });
  readonly hasCumulative = computed(() =>
    (this.sheet()?.rows ?? []).some((row) => !!row.cumulative)
  );
  readonly hasRemark = computed(() =>
    (this.sheet()?.rows ?? []).some((row) => !!row.remark)
  );

  private request?: Subscription;

  constructor() {
    keepFresh(() => {
      if (!this.busy()) this.load(true);
    });
  }

  ngOnInit(): void {
    this.load();
    // The office may resend it, or another tab may act on it.
    this.messaging.oldResultsChanged$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.busy()) this.load();
      });
  }

  cellClass(row: IArchiveRow, field: string): string {
    const issues = row.issues ?? [];
    if (issues.some((i) => i.field === field && i.level === 'ERROR')) {
      return 'cell cell--error';
    }
    if (issues.some((i) => i.field === field && i.level === 'WARNING')) {
      return 'cell cell--warning';
    }
    return 'cell';
  }

  issuesOf(row: IArchiveRow): IRowIssue[] {
    return [...(row.issues ?? [])].sort((a, b) =>
      a.level === b.level ? 0 : a.level === 'ERROR' ? -1 : 1
    );
  }

  num(value: number | null | undefined): string {
    return value === null || value === undefined ? '' : String(value);
  }

  totals(
    row: IArchiveRow,
    which: 'current' | 'cumulative',
    field: keyof IArchiveTotals
  ): string {
    return this.num(row[which]?.[field]);
  }

  trailLabel(action: string): string {
    return ARCHIVE_TRAIL_LABELS[action] ?? action;
  }

  plural(count: number, word: string): string {
    return `${count} ${word}${count === 1 ? '' : 's'}`;
  }

  openFile(file: IArchiveFile): void {
    this.api
      .file(this.id, file.index)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => void saveFile(blob, file.originalName),
        error: () =>
          this.toast.showNotification(
            'error',
            'Not opened',
            'The original file could not be opened.'
          ),
      });
  }

  approve(): void {
    const sheet = this.sheet();
    if (!sheet || this.busy()) return;
    this.dialog
      .open(ConfirmationComponent, {
        data: {
          message: 'Approve this sheet?',
          subTitle: `Its ${this.plural(sheet.rows.length, 'student')} go on record as alumni of the ${sheet.set.admissionYear} set, with these grades. An approved sheet stays approved`,
        },
      })
      .afterClosed()
      .pipe(
        filter((yes: boolean) => yes === true),
        switchMap(() => {
          this.busy.set(true);
          return this.api
            .approve(this.id)
            .pipe(finalize(() => this.busy.set(false)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (approved) => {
          this.sheet.set(approved);
          this.badge.refresh();
          this.toast.showNotification(
            'success',
            'Approved',
            `${this.plural(approved.rows.length, 'student')} now have these grades on record.`
          );
        },
        error: (err: HttpErrorResponse) => this.fail('Not approved', err),
      });
  }

  returnSheet(): void {
    if (!this.sheet() || this.busy()) return;
    this.dialog
      .open(ArchiveReturnDialogComponent, {
        width: '480px',
        maxWidth: '92vw',
        data: { to: this.sender() },
      })
      .afterClosed()
      .pipe(
        filter(
          (reason: unknown): reason is string =>
            typeof reason === 'string' && !!reason.trim()
        ),
        switchMap((reason) => {
          this.busy.set(true);
          return this.api
            .returnSheet(this.id, reason.trim())
            .pipe(finalize(() => this.busy.set(false)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (returned) => {
          this.sheet.set(returned);
          this.badge.refresh();
          this.toast.showNotification(
            'success',
            'Returned',
            `${this.Sender()} ${this.sender() === RECORDS_SENDER ? 'have' : 'has'} your reason and will send it again.`
          );
        },
        error: (err: HttpErrorResponse) => this.fail('Not returned', err),
      });
  }

  private load(quiet = false): void {
    this.request?.unsubscribe();
    this.request = this.api
      .sheet(this.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (sheet) => {
          // An approval sent meanwhile brings its own answer.
          if (!this.busy()) this.sheet.set(sheet);
        },
        error: () => {
          if (quiet && this.sheet()) return;
          void this.router.navigate(['/department-office']);
        },
      });
  }

  private fail(title: string, err: HttpErrorResponse): void {
    const message = (err.error as { message?: unknown } | null)?.message;
    this.toast.showNotification(
      'error',
      title,
      Array.isArray(message)
        ? String(message[0])
        : typeof message === 'string'
          ? message
          : 'Please try again.'
    );
  }
}
