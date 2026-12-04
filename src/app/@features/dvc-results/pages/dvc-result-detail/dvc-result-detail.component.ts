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
import { map, Observable } from 'rxjs';

import { ToastService } from '../../../../@core/utility/toast.service';
import { ConfirmationComponent } from '../../../../@shared/components/confirmation/confirmation.component';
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
 * that the API would refuse: the HOD resends or withdraws a returned sheet;
 * the Dean sends it to the DVC, returns it, or sends an approved one out.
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
  readonly canResend = this.can('HOD_RESEND');
  readonly canWithdraw = this.can('HOD_WITHDRAW');
  readonly canSend = this.can('DEAN_SEND');
  readonly canReturn = this.can('DEAN_RETURN');
  readonly canRelease = this.can('DEAN_RELEASE');
  readonly tone = computed<StatusBadgeTone>(() =>
    this.detail()?.actions.length ? 'brand' : 'neutral'
  );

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
  }

  resend(): void {
    const detail = this.detail();
    if (!detail) return;
    if (detail.kind === 'OMITTED') {
      this.withNote(
        {
          title: 'Send it to the Dean again?',
          message:
            'The sheet is rebuilt from the published results as they are now. Edit the reason if it needs to change.',
          label: 'Why were these results late?',
          confirmLabel: 'Send again',
          required: true,
          initial: detail.sheet.reason ?? '',
        },
        (reason) => this.api.resend(this.id(), reason),
        'Sent to the Dean again.'
      );
      return;
    }
    this.run(
      this.api.resend(this.id()),
      'Rebuilt from the published results and sent to the Dean again.'
    );
  }

  withdraw(): void {
    this.dialog
      .open(ConfirmationComponent, {
        data: {
          message: 'Withdraw this sheet?',
          subTitle:
            'It will not go to the DVC, and its students become free to go on a new sheet',
        },
      })
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((yes: boolean) => {
        if (yes) this.run(this.api.withdraw(this.id()), 'Withdrawn.');
      });
  }

  sendToDvc(): void {
    this.run(this.api.sendToDvc([this.id()]), 'Sent to the DVC.');
  }

  returnToHod(): void {
    this.withNote(
      {
        title: 'Return this sheet to the HOD?',
        message:
          'Say what needs correcting. The HOD can rebuild it and send it again, or withdraw it.',
        label: 'Reason',
        confirmLabel: 'Return to the HOD',
        required: true,
      },
      (reason) => this.api.returnToHod(this.id(), reason),
      'Returned to the HOD.'
    );
  }

  release(): void {
    this.run(
      this.api.release([this.id()]),
      'Sent out to the HOD and the Course Advisors.'
    );
  }

  async download(): Promise<void> {
    const detail = this.detail();
    if (!detail) return;
    this.downloading.set(true);
    try {
      await this.exporter.download({
        sheet: detail.sheet,
        pageNumber: detail.pageNumber,
        signOff: detail.signOff,
      });
    } catch {
      this.toast.showNotification(
        'error',
        'No PDF',
        'The PDF could not be made. Try again.'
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

  private load(): void {
    this.api
      .detail(this.id())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => this.detail.set(detail),
        error: () => this.missing.set(true),
      });
  }

  back(): void {
    void this.router.navigate(['/dvc-results']);
  }
}
