import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';

const REASON_MIN = 5;

/**
 * The Head returns an old result sheet to the department office, saying
 * what to fix (2026-12-13). Its own dialog: the shared reject dialog loads
 * a RESULT's comment thread, which a sheet does not have.
 */
@Component({
  selector: 'app-archive-return-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule],
  template: `
    <form class="rd" (submit)="$event.preventDefault(); confirm()">
      <h2 class="acva-heading-6 fw-500">Return to {{ to }}</h2>
      <p class="acva-para-1 text-neutral-500">
        Say what to fix, for example a row that does not match the paper. They
        send it back to you once it is fixed.
      </p>
      <label class="rd__field">
        <span class="acva-para-1 fw-500">What to fix</span>
        <textarea
          rows="4"
          maxlength="1000"
          name="reason"
          data-testid="return-reason"
          [value]="text()"
          (input)="text.set($any($event.target).value)"
          cdkFocusInitial
        ></textarea>
      </label>
      @if (tooShort() && text()) {
        <p class="acva-caption text-neutral-500">
          Write at least 5 characters so they know what to change.
        </p>
      }
      <div class="rd__actions">
        <button
          type="button"
          class="rd__btn rd__btn--outline"
          (click)="ref.close(null)"
        >
          Cancel
        </button>
        <button type="submit" class="rd__btn" [disabled]="tooShort()">
          Return
        </button>
      </div>
    </form>
  `,
  styles: `
    .rd {
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding: 24px;
    }
    .rd h2,
    .rd p {
      margin: 0;
    }
    .rd__field {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .rd__field textarea {
      width: 100%;
      min-height: 96px;
      padding: 8px 16px;
      border: 1px solid #d1d5db;
      border-radius: 8px;
      font: inherit;
      font-size: 16px;
      resize: vertical;
    }
    .rd__field textarea:focus {
      outline: 2px solid
        color-mix(in srgb, var(--brand-primary) 35%, transparent);
      border-color: var(--brand-primary);
    }
    .rd__actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 8px;
    }
    .rd__btn {
      min-height: 44px;
      padding: 8px 16px;
      border: 1px solid var(--brand-primary);
      border-radius: 8px;
      background: var(--brand-primary);
      color: #fff;
      font: inherit;
      font-size: 0.875rem;
      font-weight: 400;
      cursor: pointer;
    }
    .rd__btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .rd__btn--outline {
      background: #fff;
      color: var(--brand-primary);
    }
  `,
})
export class ArchiveReturnDialogComponent {
  readonly ref = inject(
    MatDialogRef<ArchiveReturnDialogComponent, string | null>
  );
  /** "the office", or "Exams & Records" when they sent the sheet. */
  readonly to =
    inject<{ to?: string } | null>(MAT_DIALOG_DATA, { optional: true })?.to ??
    'the office';
  readonly text = signal('');
  readonly tooShort = computed(() => this.text().trim().length < REASON_MIN);

  confirm(): void {
    if (this.tooShort()) return;
    this.ref.close(this.text().trim());
  }
}
