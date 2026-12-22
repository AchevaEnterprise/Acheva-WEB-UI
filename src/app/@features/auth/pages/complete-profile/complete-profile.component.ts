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
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import {
  atLeastOneTitle,
  cleanTitles,
} from '../../../../@core/utility/official-name';
import { ToastService } from '../../../../@core/utility/toast.service';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { OfficialNameFieldsComponent } from '../../../../@shared/components/forms/official-name-fields/official-name-fields.component';
import { SvgComponent } from '../../../../@shared/components/svg/svg.component';
import { AuthBannerComponent } from '../../component/auth-banner/auth-banner.component';
import { PasswordValidityComponent } from '../../component/password-validity/password-validity.component';
import { AuthenticationService } from '../../service/auth.service';
import { BrandService } from '../../../../@core/brand/brand.service';
import { BrandLogoComponent } from '../../../../@shared/components/brand-logo/brand-logo.component';

const STRONG = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

/**
 * Where a held sign-in lands (2026-12-08). A Head's or Dean's account stays
 * with the office; whoever signs in to it signs results in their own name, so
 * the sign-in is finished only once they give it:
 *
 *  - NEW_HOLDER — Acheva recorded a change of holder: titles, name and a new
 *    password (the old one was known to the previous holder);
 *  - MISSING_DETAILS — the account never had a name: titles and name.
 */
@Component({
  selector: 'app-complete-profile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BrandLogoComponent,
    ReactiveFormsModule,
    RouterLink,
    MatFormFieldModule,
    MatInputModule,
    MatIconModule,
    AuthBannerComponent,
    SvgComponent,
    ButtonComponent,
    OfficialNameFieldsComponent,
    PasswordValidityComponent,
  ],
  templateUrl: './complete-profile.component.html',
  styleUrls: [
    '../login/login.component.scss',
    './complete-profile.component.scss',
  ],
})
export class CompleteProfileComponent implements OnInit {
  protected readonly brand = inject(BrandService);
  private readonly auth = inject(AuthenticationService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly held = this.auth.heldSignIn;
  readonly isNewHolder = computed(() => this.held()?.reason === 'NEW_HOLDER');
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly showPassword = signal(false);

  /** "Head of Department · Mathematics" — the office being signed in to. */
  readonly officeLine = computed(() => {
    const account = this.held()?.account;
    if (!account) return '';
    const unit =
      account.office === 'Dean'
        ? account.faculty?.name
        : account.department?.name;
    return [account.office, unit].filter(Boolean).join(' · ');
  });

  readonly name = new FormGroup({
    titles: new FormControl<string[]>([], {
      nonNullable: true,
      validators: atLeastOneTitle,
    }),
    firstname: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2)],
    }),
    middlename: new FormControl('', { nonNullable: true }),
    lastname: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2)],
    }),
  });

  readonly password = new FormControl('', { nonNullable: true });
  readonly confirm = new FormControl('', { nonNullable: true });

  ngOnInit(): void {
    const held = this.held();
    if (!held) {
      // Nothing to finish — a reload after the token lapsed, or a bookmark.
      void this.router.navigate(['/auth/login']);
      return;
    }
    if (held.reason === 'MISSING_DETAILS') {
      // Whatever the account already has, ready to complete.
      this.name.patchValue({
        titles: cleanTitles(held.account.titles),
        firstname: held.account.firstname ?? '',
        middlename: held.account.middlename ?? '',
        lastname: held.account.lastname ?? '',
      });
    } else {
      this.password.setValidators([
        Validators.required,
        Validators.pattern(STRONG),
      ]);
      this.confirm.setValidators(Validators.required);
    }
  }

  togglePassword(): void {
    this.showPassword.update((shown) => !shown);
  }

  canSave(): boolean {
    if (this.name.invalid || this.saving()) return false;
    if (!this.isNewHolder()) return true;
    return (
      this.password.valid &&
      this.confirm.valid &&
      this.password.value === this.confirm.value
    );
  }

  mismatch(): boolean {
    return (
      this.isNewHolder() &&
      Boolean(this.confirm.value) &&
      this.password.value !== this.confirm.value
    );
  }

  save(): void {
    this.name.markAllAsTouched();
    const held = this.held();
    if (!held || !this.canSave()) return;
    const value = this.name.getRawValue();
    this.saving.set(true);
    this.error.set(null);
    this.auth
      .completeProfile({
        completionToken: held.completionToken,
        titles: cleanTitles(value.titles),
        firstname: value.firstname.trim(),
        middlename: value.middlename.trim() || null,
        lastname: value.lastname.trim(),
        ...(this.isNewHolder()
          ? {
              password: this.password.value,
              confirmPassword: this.confirm.value,
            }
          : {}),
      })
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.toast.showNotification(
            'success',
            'Welcome',
            'Your details are saved. Results you sign will carry your name.'
          );
          void this.router.navigateByUrl(this.next());
        },
        error: (err: unknown) => {
          const status = err instanceof HttpErrorResponse ? err.status : 0;
          if (status === 401) {
            // The 30-minute token ran out: sign in again to get a fresh one.
            this.auth.heldSignIn.set(null);
            sessionStorage.removeItem('acheva-held-sign-in');
            this.toast.showNotification(
              'warning',
              'Please sign in again',
              'That took a while, so for safety you need to sign in once more.'
            );
            void this.router.navigate(['/auth/login']);
            return;
          }
          const message =
            err instanceof HttpErrorResponse
              ? (err.error?.message as string | string[] | undefined)
              : undefined;
          this.error.set(
            (Array.isArray(message) ? message[0] : message) ??
              'Your details could not be saved. Try again.'
          );
        },
      });
  }

  private next(): string {
    const redirect = this.route.snapshot.queryParamMap.get('redirect');
    return redirect?.startsWith('/') && !redirect.startsWith('//')
      ? redirect
      : '/dashboard';
  }
}
