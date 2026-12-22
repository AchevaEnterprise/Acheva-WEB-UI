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

export interface ICorrectionDialogData {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  /** Asks for a reason (a return); without it the dialog only confirms. */
  readonly reasonLabel?: string;
  readonly placeholder?: string;
}

/** What it closes with: the reason, '' when confirmed without one, or null. */
export type CorrectionDialogResult = string | null;

const REASON_MIN = 5;

/**
 * Result Correction's own confirm-or-say-why dialog: sending, withdrawing,
 * publishing — and returning, which must say why. Its own, so the module
 * stays apart from Result Management and DVC Results.
 */
@Component({
  selector: 'app-correction-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule],
  template: `
    <form class="cd" (submit)="$event.preventDefault(); confirm()">
      <h2 class="acva-heading-6 fw-500">{{ data.title }}</h2>
      <p class="acva-para-1 text-neutral-500">{{ data.message }}</p>
      @if (data.reasonLabel) {
        <label class="cd__field">
          <span class="acva-para-1 fw-500">{{ data.reasonLabel }}</span>
          <textarea
            rows="4"
            maxlength="1000"
            [placeholder]="data.placeholder ?? ''"
            [value]="text()"
            (input)="text.set($any($event.target).value)"
            cdkFocusInitial
          ></textarea>
        </label>
        @if (tooShort()) {
          <p class="acva-caption text-neutral-500">
            Write at least 5 characters so they know what to change.
          </p>
        }
      }
      <div class="cd__actions">
        <button
          type="button"
          class="cd__btn cd__btn--outline"
          (click)="ref.close(null)"
        >
          Cancel
        </button>
        <button type="submit" class="cd__btn" [disabled]="tooShort()">
          {{ data.confirmLabel }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .cd {
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding: 24px;
    }
    .cd h2,
    .cd p {
      margin: 0;
    }
    .cd__field {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .cd__field textarea {
      width: 100%;
      min-height: 96px;
      padding: 8px 16px;
      border: 1px solid #d1d5db;
      border-radius: 8px;
      font: inherit;
      font-size: 16px;
      resize: vertical;
    }
    .cd__field textarea:focus {
      outline: 2px solid
        color-mix(in srgb, var(--brand-primary) 35%, transparent);
      border-color: var(--brand-primary);
    }
    .cd__actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 8px;
    }
    .cd__btn {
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
    .cd__btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .cd__btn--outline {
      background: #fff;
      color: var(--brand-primary);
    }
  `,
})
export class CorrectionDialogComponent {
  readonly ref = inject(
    MatDialogRef<CorrectionDialogComponent, CorrectionDialogResult>
  );
  readonly data = inject<ICorrectionDialogData>(MAT_DIALOG_DATA);
  readonly text = signal('');
  readonly tooShort = computed(
    () => !!this.data.reasonLabel && this.text().trim().length < REASON_MIN
  );

  confirm(): void {
    if (this.tooShort()) return;
    this.ref.close(this.data.reasonLabel ? this.text().trim() : '');
  }
}
