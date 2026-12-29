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
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import { ToastService } from '../../../../@core/utility/toast.service';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { SheetView } from '../../components/sheet-view';
import { SheetExportService } from '../../export/sheet-export.service';
import {
  ISheetPreview,
  ISheetRequest,
  SheetKind,
} from '../../models/dvc-result.model';
import { DvcResultsService } from '../../services/dvc-results.service';
import { kindLabel, titleCase } from '../../utils/sheet-format';

const KINDS: readonly SheetKind[] = [
  'SEMESTER',
  'OMITTED',
  'DEGREE',
  'CORRECTED',
];

const messageOf = (err: unknown, fallback: string): string => {
  const message = (err as { error?: { message?: unknown } })?.error?.message;
  return typeof message === 'string' ? message : fallback;
};

/**
 * "Generate" (the user, 2026-12-08): the Course Advisor sees the sheet
 * exactly as the HOD, the Dean and the DVC will. Before anything else it
 * says whose results are not all out yet — they are on the sheet with
 * blank cells, and the advisor decides whether to send it now. Nothing is
 * saved until "Send to the HOD": the figures are frozen at that moment. An
 * Omitted Result asks which students to include and why their results were
 * late; that reason prints on the sheet. A Corrected Result carries each
 * score corrected after the class's sheet went, old and new side by side,
 * with the correction's own reason.
 */
@Component({
  selector: 'app-dvc-prepare',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, SheetView, SkeletonTableComponent],
  templateUrl: './dvc-prepare.component.html',
  styleUrl: './dvc-prepare.component.scss',
})
export class DvcPrepareComponent implements OnInit {
  private readonly api = inject(DvcResultsService);
  private readonly exporter = inject(SheetExportService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly params = inject(ActivatedRoute).snapshot.queryParamMap;
  private readonly destroyRef = inject(DestroyRef);

  readonly request: ISheetRequest = {
    session: this.params.get('session') ?? '',
    semester: this.params.get('semester') ?? '1ST SEMESTER',
    level: this.params.get('level') ?? '',
    kind: KINDS.includes(this.params.get('kind') as SheetKind)
      ? (this.params.get('kind') as SheetKind)
      : 'SEMESTER',
  };

  readonly preview = signal<ISheetPreview | null>(null);
  readonly problem = signal<string | null>(null);
  readonly sending = signal(false);
  readonly downloading = signal(false);
  readonly reason = signal('');
  /** Omitted Result: the late students the HOD includes (all, to begin). */
  readonly chosen = signal<Set<string>>(new Set());
  readonly showWaiting = signal(true);

  readonly isOmitted = this.request.kind === 'OMITTED';
  /** Scores corrected after the class's sheet went (2026-12-09). */
  readonly isCorrected = this.request.kind === 'CORRECTED';
  readonly title = `Generate ${kindLabel(this.request.kind)}`;
  readonly reasonValid = computed(
    () => !this.isOmitted || this.reason().trim().length >= 5
  );
  readonly canSend = computed(
    () =>
      !!this.preview() &&
      this.reasonValid() &&
      (!this.isOmitted || this.chosen().size > 0) &&
      !this.sending()
  );

  /** A draft can be downloaded once there is a sheet (and, omitted, someone on it). */
  readonly canDownload = computed(
    () =>
      !!this.preview() &&
      (!this.isOmitted || this.chosen().size > 0) &&
      !this.downloading()
  );

  readonly titleCase = titleCase;

  constructor() {
    keepFresh(() => this.refresh());
  }

  /** A result published meanwhile fills its cells; what was typed and ticked stays. */
  private refresh(): void {
    const before = this.preview();
    if (!before || this.sending()) return;
    this.api
      .preview(this.request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (preview) => {
          if (this.sending()) return;
          const known = new Set(before.sheet.rows.map((row) => row.studentId));
          const chosen = this.chosen();
          this.chosen.set(
            new Set(
              preview.sheet.rows
                .map((row) => row.studentId)
                .filter((id) => chosen.has(id) || !known.has(id))
            )
          );
          this.preview.set(preview);
        },
        error: () => undefined,
      });
  }

  ngOnInit(): void {
    this.api
      .preview(this.request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (preview) => {
          this.preview.set(preview);
          this.chosen.set(
            new Set(preview.sheet.rows.map((row) => row.studentId))
          );
        },
        error: (err) =>
          this.problem.set(messageOf(err, 'This sheet cannot be generated.')),
      });
  }

  toggleStudent(id: string): void {
    this.chosen.update((chosen) => {
      const next = new Set(chosen);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /**
   * The advisor's own copy before sending (2026-12-09): built again on the
   * server and issued a serial, so verify.acheva.app says it is a draft
   * nobody has approved. Twenty students a page, like every download.
   */
  async download(): Promise<void> {
    if (!this.canDownload()) return;
    this.downloading.set(true);
    try {
      const issued = await firstValueFrom(
        this.api.issuePreview(this.chosenRequest())
      );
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

  send(): void {
    if (!this.canSend()) return;
    this.sending.set(true);
    this.api
      .send(this.chosenRequest())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (sent) => {
          this.toast.showNotification(
            'success',
            'Sent to the HOD',
            'Your HOD has been told, by notice and by email.'
          );
          void this.router.navigate(['/dvc-results', sent._id]);
        },
        error: (err) => {
          this.sending.set(false);
          this.toast.showNotification(
            'error',
            'Not sent',
            messageOf(err, 'The sheet could not be sent.')
          );
        },
      });
  }

  /** What the advisor has chosen: for an Omitted Result, who and why. */
  private chosenRequest(): ISheetRequest {
    const reason = this.reason().trim();
    return {
      ...this.request,
      ...(this.isOmitted
        ? { students: [...this.chosen()], ...(reason ? { reason } : {}) }
        : {}),
    };
  }
}
