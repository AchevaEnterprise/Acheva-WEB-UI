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

import { ToastService } from '../../../../@core/utility/toast.service';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { SheetView } from '../../components/sheet-view';
import {
  ISheetPreview,
  ISheetRequest,
  SheetKind,
} from '../../models/dvc-result.model';
import { DvcResultsService } from '../../services/dvc-results.service';
import { kindLabel, titleCase } from '../../utils/sheet-format';

const KINDS: readonly SheetKind[] = ['SEMESTER', 'OMITTED', 'DEGREE'];

const messageOf = (err: unknown, fallback: string): string => {
  const message = (err as { error?: { message?: unknown } })?.error?.message;
  return typeof message === 'string' ? message : fallback;
};

/**
 * The HOD sees the sheet exactly as the Dean and the DVC will, before
 * sending it. Nothing is saved until "Send to the Dean": the figures are
 * frozen at that moment. An Omitted Result asks which late students to
 * include and why they were late; that reason prints on the sheet.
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
  readonly reason = signal('');
  /** Omitted Result: the late students the HOD includes (all, to begin). */
  readonly chosen = signal<Set<string>>(new Set());
  readonly showWaiting = signal(false);

  readonly isOmitted = this.request.kind === 'OMITTED';
  readonly title = `Prepare ${kindLabel(this.request.kind)}`;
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

  readonly titleCase = titleCase;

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
          this.problem.set(messageOf(err, 'This sheet cannot be prepared.')),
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

  send(): void {
    if (!this.canSend()) return;
    this.sending.set(true);
    this.api
      .send({
        ...this.request,
        ...(this.isOmitted
          ? { students: [...this.chosen()], reason: this.reason().trim() }
          : {}),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (sent) => {
          this.toast.showNotification(
            'success',
            'Sent to the Dean',
            'The Dean has been told, by notice and by email.'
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
}
