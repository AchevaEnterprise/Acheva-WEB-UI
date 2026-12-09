/**
 * How a member of staff is named — and, since 2026-12-08, how documents sign
 * for them. A hand-kept copy of `acheva-nestjs/src/common/people/official-name.ts`
 * (the management portal has one too): change one, change all three.
 *
 * Every title is kept and printed, in the order given — "Prof. Engr. Chinedu
 * A. Okafor". Titles matter to the people who hold them (the user's words).
 */
import { AbstractControl, ValidationErrors } from '@angular/forms';

export interface INameParts {
  readonly titles?: readonly string[] | null;
  readonly firstname?: string | null;
  readonly middlename?: string | null;
  readonly lastname?: string | null;
}

/** Offered as you type; any other title can be typed and kept. */
export const TITLE_SUGGESTIONS: readonly string[] = [
  'Prof.',
  'Dr.',
  'Engr.',
  'Arc.',
  'Pharm.',
  'Barr.',
  'Surv.',
  'Rev.',
  'Rev. Fr.',
  'Rev. Sr.',
  'Chief',
  'Hon.',
  'Sir',
  'Mr',
  'Mrs',
  'Miss',
  'Ms',
];

export const MAX_TITLES = 5;
export const MAX_TITLE_LENGTH = 20;

const clean = (value: unknown): string =>
  String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();

export function cleanTitles(
  titles: readonly unknown[] | null | undefined
): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of titles ?? []) {
    const title = clean(raw);
    if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    kept.push(title);
  }
  return kept;
}

export function titlesOf(person: INameParts | null | undefined): string {
  return cleanTitles(person?.titles ?? []).join(' ');
}

/** "Prof. Engr. Chinedu A. Okafor" — the name as it is signed. */
export function officialName(person: INameParts | null | undefined): string {
  const first = clean(person?.firstname);
  const last = clean(person?.lastname);
  if (!first && !last) return '';
  const middle = clean(person?.middlename);
  const initials = middle
    ? middle
        .split(' ')
        .map((part) => `${part.charAt(0).toUpperCase()}.`)
        .join(' ')
    : '';
  return [titlesOf(person), first, initials, last].filter(Boolean).join(' ');
}

/** "Prof. Engr. Chinedu Okafor" — titles, first name, surname. */
export function displayName(person: INameParts | null | undefined): string {
  const first = clean(person?.firstname);
  const last = clean(person?.lastname);
  if (!first && !last) return '';
  return [titlesOf(person), first, last].filter(Boolean).join(' ');
}

/** At least one title — a `string[]` control's `required`. */
export function atLeastOneTitle(
  control: AbstractControl
): ValidationErrors | null {
  return cleanTitles((control.value as unknown[]) ?? []).length > 0
    ? null
    : { titles: true };
}
