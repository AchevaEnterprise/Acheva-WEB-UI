import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { finalize } from 'rxjs';
import { ButtonComponent } from '../../../@shared/components/forms/button/button.component';
import { PasswordValidityComponent } from '../../auth/component/password-validity/password-validity.component';
import { AuthenticationService } from '../../auth/service/auth.service';

const STRONG = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

/** Change one's own password; every other device is signed out. */
@Component({
  selector: 'app-change-password-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    ButtonComponent,
    PasswordValidityComponent,
  ],
  template: `
    <form
      class="pdlg"
      [formGroup]="form"
      (submit)="$event.preventDefault(); save()"
    >
      <h2 class="acva-heading-6 fw-500 m-0">Change password</h2>
      <p class="acva-para-1 text-neutral-500 m-0">
        You stay signed in here; every other device is signed out.
      </p>

      <label class="acva-para-2 label-text" for="pw-current"
        >Current password</label
      >
      <mat-form-field class="w-full" appearance="outline">
        <input
          matInput
          id="pw-current"
          type="password"
          formControlName="currentPassword"
          autocomplete="current-password"
        />
      </mat-form-field>

      <label class="acva-para-2 label-text" for="pw-new">New password</label>
      <mat-form-field class="w-full" appearance="outline">
        <input
          matInput
          id="pw-new"
          type="password"
          formControlName="password"
          autocomplete="new-password"
        />
        <mat-hint class="flex w-full">
          <app-password-validity [password]="form.controls.password.value" />
        </mat-hint>
      </mat-form-field>

      <label class="acva-para-2 label-text mt-3" for="pw-confirm"
        >Confirm new password</label
      >
      <mat-form-field
        class="w-full"
        appearance="outline"
        subscriptSizing="dynamic"
      >
        <input
          matInput
          id="pw-confirm"
          type="password"
          formControlName="confirmPassword"
          autocomplete="new-password"
        />
        @if (mismatch()) {
          <mat-hint class="pdlg__bad">The two passwords do not match.</mat-hint>
        }
      </mat-form-field>

      @if (error(); as message) {
        <p class="pdlg__bad acva-para-1 m-0" role="alert">{{ message }}</p>
      }
      <div class="pdlg__actions">
        <app-button type="outline" label="Cancel" (clickEvent)="ref.close()" />
        <app-button
          label="Change password"
          [disabled]="!canSave()"
          [loading]="saving()"
          (clickEvent)="save()"
        />
      </div>
    </form>
  `,
  styleUrl: './profile-dialogs.scss',
})
export class ChangePasswordDialogComponent {
  readonly ref = inject(MatDialogRef<ChangePasswordDialogComponent, boolean>);
  private readonly auth = inject(AuthenticationService);

  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly form = new FormGroup({
    currentPassword: new FormControl('', {
      nonNullable: true,
      validators: Validators.required,
    }),
    password: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(STRONG)],
    }),
    confirmPassword: new FormControl('', {
      nonNullable: true,
      validators: Validators.required,
    }),
  });

  mismatch(): boolean {
    const { password, confirmPassword } = this.form.getRawValue();
    return Boolean(confirmPassword) && password !== confirmPassword;
  }

  canSave(): boolean {
    return this.form.valid && !this.mismatch() && !this.saving();
  }

  save(): void {
    if (!this.canSave()) return;
    this.saving.set(true);
    this.error.set(null);
    this.auth
      .changePassword(this.form.getRawValue())
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: () => this.ref.close(true),
        error: (err: unknown) => {
          const message =
            err instanceof HttpErrorResponse
              ? (err.error?.message as string | string[] | undefined)
              : undefined;
          this.error.set(
            (Array.isArray(message) ? message[0] : message) ??
              'Your password could not be changed.'
          );
        },
      });
  }
}
