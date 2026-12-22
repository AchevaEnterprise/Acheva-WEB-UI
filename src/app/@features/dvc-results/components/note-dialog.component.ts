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

export interface INoteDialogData {
  readonly title: string;
  readonly message: string;
  readonly label: string;
  readonly confirmLabel: string;
  /** A return must say why; other notes may be blank. */
  readonly required: boolean;
  readonly placeholder?: string;
  readonly initial?: string;
}

/**
 * A short text before acting on a DVC sheet: why it goes back, or why an
 * Omitted Result's students came late. Closes with the text, or null.
 */
@Component({
  selector: 'app-dvc-note-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule],
  template: `
    <form class="note" (submit)="$event.preventDefault(); confirm()">
      <h2 class="acva-heading-6 fw-500">{{ data.title }}</h2>
      <p class="acva-para-1 text-neutral-500">{{ data.message }}</p>
      <label class="note__field">
        <span class="acva-para-1 fw-500"
          >{{ data.label }}{{ data.required ? '' : ' (optional)' }}</span
        >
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
          Write at least 5 characters so they know what to do.
        </p>
      }
      <div class="note__actions">
        <button
          type="button"
          class="note__btn note__btn--outline"
          (click)="ref.close(null)"
        >
          Cancel
        </button>
        <button type="submit" class="note__btn" [disabled]="tooShort()">
          {{ data.confirmLabel }}
        </button>
      </div>
    </form>
  `,
  styles: `
    .note {
      display: flex;
      flex-direction: column;
      gap: 16px;
      padding: 24px;
    }
    .note h2,
    .note p {
      margin: 0;
    }
    .note__field {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .note__field textarea {
      width: 100%;
      min-height: 96px;
      padding: 8px 16px;
      border: 1px solid #d1d5db;
      border-radius: 8px;
      font: inherit;
      resize: vertical;
    }
    .note__field textarea:focus {
      outline: 2px solid
        color-mix(in srgb, var(--brand-primary) 35%, transparent);
      border-color: var(--brand-primary);
    }
    .note__actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .note__btn {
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
    .note__btn:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
    .note__btn--outline {
      background: #fff;
      color: var(--brand-primary);
    }
  `,
})
export class NoteDialogComponent {
  readonly ref = inject(MatDialogRef<NoteDialogComponent, string | null>);
  readonly data = inject<INoteDialogData>(MAT_DIALOG_DATA);
  readonly text = signal(this.data.initial ?? '');
  readonly tooShort = computed(
    () => this.data.required && this.text().trim().length < 5
  );

  confirm(): void {
    if (this.tooShort()) return;
    this.ref.close(this.text().trim());
  }
}
