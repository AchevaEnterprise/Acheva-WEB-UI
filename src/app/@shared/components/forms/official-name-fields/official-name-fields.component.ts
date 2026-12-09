import { COMMA, ENTER } from '@angular/cdk/keycodes';
import {
  ChangeDetectionStrategy,
  Component,
  input,
  signal,
} from '@angular/core';
import { FormGroup, ReactiveFormsModule } from '@angular/forms';
import {
  MatAutocompleteModule,
  MatAutocompleteSelectedEvent,
} from '@angular/material/autocomplete';
import { MatChipInputEvent, MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import {
  MAX_TITLES,
  MAX_TITLE_LENGTH,
  TITLE_SUGGESTIONS,
  cleanTitles,
  officialName,
} from '../../../../@core/utility/official-name';

/**
 * The name a member of staff signs with (2026-12-08): their titles — every
 * one, in the order they use them — first name, middle name and surname,
 * with the signature read back beneath as documents will print it.
 *
 * Bound to a FormGroup the page owns, with controls `titles` (string[]),
 * `firstname`, `middlename` and `lastname`. Sign-up, the held sign-in's
 * details page and the profile editor all use it, so a name is asked for the
 * same way everywhere.
 */
@Component({
  selector: 'app-official-name-fields',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatChipsModule,
    MatAutocompleteModule,
  ],
  templateUrl: './official-name-fields.component.html',
  styleUrl: './official-name-fields.component.scss',
})
export class OfficialNameFieldsComponent {
  /** The page's group: titles, firstname, middlename, lastname. */
  readonly group = input.required<FormGroup>();
  /** Shown under the titles — why they are asked for. */
  readonly titlesHint = input<string>(
    'Add every title you use, in the order you write them — e.g. Prof. then Engr.'
  );
  /** Hide the "signed as" line (sign-up shows its own copy). */
  readonly showSignature = input<boolean>(true);

  readonly separators = [ENTER, COMMA] as const;
  /** What is typed in the titles box, to filter the suggestions. */
  readonly typed = signal('');

  get titles(): string[] {
    return (this.group().get('titles')?.value as string[]) ?? [];
  }

  suggestions(): string[] {
    const chosen = new Set(this.titles.map((t) => t.toLowerCase()));
    const term = this.typed().trim().toLowerCase();
    return TITLE_SUGGESTIONS.filter(
      (title) =>
        !chosen.has(title.toLowerCase()) &&
        (!term || title.toLowerCase().startsWith(term))
    );
  }

  signature(): string {
    return officialName(this.group().getRawValue());
  }

  titlesInvalid(): boolean {
    const control = this.group().get('titles');
    return Boolean(control?.invalid && control.touched);
  }

  addTyped(event: MatChipInputEvent): void {
    this.add(event.value);
    event.chipInput.clear();
    this.typed.set('');
  }

  picked(event: MatAutocompleteSelectedEvent, box: HTMLInputElement): void {
    this.add(String(event.option.value));
    box.value = '';
    this.typed.set('');
  }

  remove(title: string): void {
    this.setTitles(this.titles.filter((t) => t !== title));
  }

  private add(raw: string): void {
    const title = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH);
    if (!title) return;
    this.setTitles(cleanTitles([...this.titles, title]).slice(0, MAX_TITLES));
  }

  private setTitles(titles: string[]): void {
    const control = this.group().get('titles');
    control?.setValue(titles);
    control?.markAsTouched();
    control?.markAsDirty();
  }
}
