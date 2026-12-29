import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom, map, Observable, Subscription } from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import { ToastService } from '../../../../@core/utility/toast.service';
import {
  ConfirmationComponent,
  confirmFirst,
} from '../../../../@shared/components/confirmation/confirmation.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import {
  StatusBadgeComponent,
  StatusBadgeTone,
} from '../../../../@shared/components/status-badge/status-badge.component';
import {
  INoteDialogData,
  NoteDialogComponent,
} from '../../components/note-dialog.component';
import { SheetView } from '../../components/sheet-view';
import { SheetExportService } from '../../export/sheet-export.service';
import { ISheetDetail } from '../../models/dvc-result.model';
import { DvcResultsBadgeService } from '../../services/dvc-results-badge.service';
import { DvcResultsService } from '../../services/dvc-results.service';
import {
  actionLabel,
  formatDate,
  formatDateTime,
  kindLabel,
  pageCode,
  statusLabel,
  titleCase,
  whenLabel,
} from '../../utils/sheet-format';

const messageOf = (err: unknown, fallback: string): string => {
  const message = (err as { error?: { message?: unknown } })?.error?.message;
  return typeof message === 'string' ? message : fallback;
};

/**
 * One DVC sheet for the staff who handle it. The buttons come from the
 * server's `actions` — what this viewer may do now — so nothing is offered
 * that the API would refuse: the Course Advisor rebuilds and resends a
 * returned sheet, or withdraws it; the HOD approves it to the Dean or
 * returns it to the advisor; the Dean approves it to the DVC or returns it
 * to the HOD (the user, 2026-12-08).
 */
@Component({
  selector: 'app-dvc-result-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    SheetView,
    SkeletonTableComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './dvc-result-detail.component.html',
  styleUrl: './dvc-result-detail.component.scss',
})
export class DvcResultDetailComponent {
  private readonly api = inject(DvcResultsService);
  private readonly toast = inject(ToastService);
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly exporter = inject(SheetExportService);
  private readonly badge = inject(DvcResultsBadgeService);
  private readonly destroyRef = inject(DestroyRef);

  /** The sheet in the address bar — re-read when a notification opens another. */
  readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(
      map((params) => params.get('id') ?? '')
    ),
    {
      initialValue: '',
    }
  );
  readonly detail = signal<ISheetDetail | null>(null);
  readonly missing = signal(false);
  readonly busy = signal(false);
  readonly downloading = signal(false);

  readonly can = (action: string) =>
    computed(() => this.detail()?.actions.includes(action) ?? false);
  readonly canResend = this.can('CA_RESEND');
  readonly canWithdraw = this.can('CA_WITHDRAW');
  readonly canHodApprove = this.can('HOD_APPROVE');
  readonly canHodReturn = this.can('HOD_RETURN');
  readonly canDeanApprove = this.can('DEAN_SEND');
  readonly canDeanReturn = this.can('DEAN_RETURN');
  readonly tone = computed<StatusBadgeTone>(() => {
    const detail = this.detail();
    return detail?.waitingOnMe || detail?.official ? 'brand' : 'neutral';
  });
  /** Students whose results were not out when the sheet was generated: their blank cells. */
  readonly notOut = computed(() => {
    const detail = this.detail();
    if (!detail) return [];
    const codes = new Map(
      detail.sheet.columns.map((c) => [c.courseId, c.code])
    );
    return detail.sheet.rows
      .filter((row) => (row.missing ?? []).length > 0)
      .map((row) => ({
        studentId: row.studentId,
        name: row.name,
        registrationNumber: row.registrationNumber,
        courses: (row.missing ?? []).map((id) => codes.get(id) ?? '—'),
      }));
  });

  readonly kindLabel = kindLabel;
  readonly whenLabel = whenLabel;
  readonly statusLabel = statusLabel;
  readonly actionLabel = actionLabel;
  readonly formatDate = formatDate;
  readonly formatDateTime = formatDateTime;
  readonly pageCode = pageCode;
  readonly titleCase = titleCase;

  constructor() {
    // A notification can open another sheet while this page is showing.
    effect(() => {
      if (!this.id()) return;
      untracked(() => {
        this.detail.set(null);
        this.missing.set(false);
        this.load();
      });
    });
    keepFresh(() => {
      if (this.id() && !this.busy()) this.load();
    });
  }

  resend(): void {
    const detail = this.detail();
    if (!detail) return;
    if (detail.kind === 'OMITTED') {
      this.withNote(
        {
          title: 'Send it to the HOD again?',
          message:
            'The sheet is rebuilt from the published results as they are now. Edit the reason if it needs to change.',
          label: 'Why were these results late?',
          confirmLabel: 'Send again',
          required: true,
          initial: detail.sheet.reason ?? '',
        },
        (reason) => this.api.resend(this.id(), reason),
        'Sent to the HOD again.'
      );
      return;
    }
    this.run(
      this.api.resend(this.id()),
      'Rebuilt from the published results and sent to the HOD again.'
    );
  }

  withdraw(): void {
    this.dialog
      .open(ConfirmationComponent, {
        data: {
          message: 'Withdraw this sheet?',
          subTitle:
            'It will not go to the DVC (Acad), and its results become free to go on a new sheet',
        },
      })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((yes: boolean) => {
        if (yes) this.run(this.api.withdraw(this.id()), 'Withdrawn.');
      });
  }

  /** The HOD's approval goes to the Dean; the Dean's to the DVC. */
  approve(): void {
    const toDvc = this.canDeanApprove();
    confirmFirst(this.dialog, { message: toDvc ? 'Approve and send to the DVC (Acad)?' : 'Approve and send to the Dean?', subTitle: toDvc ? 'The sheet moves on to the DVC (Acad) for final approval' : 'The sheet moves on to the Dean', confirmLabel: 'Approve' }).subscribe(() => {
      this.run(
        this.api.approve([this.id()]),
        toDvc
          ? 'Approved and sent to the DVC (Acad).'
          : 'Approved and sent to the Dean.'
      );
    });
  }

  /** One step back: the HOD's to the Course Advisor, the Dean's to the HOD. */
  returnSheet(): void {
    const toAdvisor = this.canHodReturn();
    const to = toAdvisor ? 'the Course Advisor' : 'the HOD';
    this.withNote(
      {
        title: `Return this sheet to ${to}?`,
        message: toAdvisor
          ? 'Say what needs correcting. The Course Advisor can rebuild it and send it again, or withdraw it.'
          : 'Say what needs correcting. The HOD can approve it again, or return it to the Course Advisor.',
        label: 'Reason',
        confirmLabel: `Return to ${to}`,
        required: true,
      },
      (reason) => this.api.returnSheet(this.id(), reason),
      `Returned to ${to}.`
    );
  }

  /**
   * Everyone the sheet has reached may download it (2026-12-09). Each
   * download is issued its own serial first, and the PDF prints the copy the
   * server recorded under it — twenty students a page, the QR on each.
   */
  async download(): Promise<void> {
    if (!this.detail()) return;
    this.downloading.set(true);
    try {
      const issued = await firstValueFrom(this.api.issue(this.id()));
      await this.exporter.downloadIssued(issued);
    } catch (err) {
      this.toast.showNotification(
        'error',
        'No PDF',
        messageOf(err, 'The PDF could not be made. Try again.')
      );
    } finally {
      this.downloading.set(false);
    }
  }

  private withNote(
    data: INoteDialogData,
    act: (note: string) => Observable<unknown>,
    done: string
  ): void {
    this.dialog
      .open(NoteDialogComponent, { data, width: '520px', maxWidth: '92vw' })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((note: string | null | undefined) => {
        if (note === null || note === undefined) return;
        this.run(act(note), done);
      });
  }

  private run(request: Observable<unknown>, done: string): void {
    this.busy.set(true);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy.set(false);
        this.toast.showNotification('success', 'Done', done);
        this.load();
        this.badge.refresh();
      },
      error: (err) => {
        this.busy.set(false);
        this.toast.showNotification(
          'error',
          'Not done',
          messageOf(err, 'That did not go through.')
        );
        this.load();
      },
    });
  }

  private request?: Subscription;

  private load(): void {
    this.request?.unsubscribe();
    this.request = this.api
      .detail(this.id())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => {
          // An approval sent meanwhile is read again when it is done.
          if (!this.busy()) this.detail.set(detail);
        },
        // A sheet already on screen stays there.
        error: () => this.missing.set(!this.detail()),
      });
  }

  back(): void {
    void this.router.navigate(['/dvc-results']);
  }
}
