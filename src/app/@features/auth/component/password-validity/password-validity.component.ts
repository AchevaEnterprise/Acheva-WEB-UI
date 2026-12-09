import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { MatMenuModule } from '@angular/material/menu';
import { SvgComponent } from '../../../../@shared/components/svg/svg.component';

/**
 * The symbols the server counts. `IsStrongPassword` (validator.js) accepts
 * only these, so "é" is not a symbol to it and must not be one here.
 */
const SYMBOL = /[-#!$@£%^&*()_+|~=`{}[\]:";'<>?,./\\ ]/;

export interface IPasswordRule {
  readonly label: string;
  readonly valid: boolean;
}

/** How far along a password is — drives the bars and the word beside them. */
export type PasswordStrength = 'EMPTY' | 'WEAK' | 'ALMOST' | 'SECURE';

/**
 * The server's rule, checked as you type: 8 characters, a capital, a small
 * letter, a number and a symbol (`IsStrongPassword` defaults, 2026-12-08).
 * It used to check three of the five, so a password it called "Secure" could
 * still be refused on submit.
 */
export function passwordRules(
  value: string | null | undefined
): IPasswordRule[] {
  const password = value ?? '';
  return [
    { label: 'At least 8 characters', valid: password.length >= 8 },
    { label: 'A capital letter', valid: /[A-Z]/.test(password) },
    { label: 'A small letter', valid: /[a-z]/.test(password) },
    { label: 'A number', valid: /\d/.test(password) },
    { label: 'A symbol, such as ! @ # or ?', valid: SYMBOL.test(password) },
  ];
}

export function passwordStrength(
  value: string | null | undefined
): PasswordStrength {
  if (!value) return 'EMPTY';
  const met = passwordRules(value).filter((rule) => rule.valid).length;
  if (met === 5) return 'SECURE';
  return met >= 3 ? 'ALMOST' : 'WEAK';
}

/**
 * Three bars that fill in brand blue as the password meets the rules, and the
 * rules themselves behind a tap. Brand colours only — it was red, yellow and
 * green (the user's rule, 2026-10-27).
 */
@Component({
  selector: 'app-password-validity',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatMenuModule, SvgComponent],
  templateUrl: './password-validity.component.html',
  styleUrl: './password-validity.component.scss',
})
export class PasswordValidityComponent {
  readonly password = input<string | null | undefined>('');

  readonly checkList = computed(() => passwordRules(this.password()));
  readonly strength = computed(() => passwordStrength(this.password()));

  /** How many of the three bars are filled. */
  readonly filled = computed(() => {
    switch (this.strength()) {
      case 'SECURE':
        return 3;
      case 'ALMOST':
        return 2;
      case 'WEAK':
        return 1;
      default:
        return 0;
    }
  });

  readonly bars = [1, 2, 3] as const;
}
