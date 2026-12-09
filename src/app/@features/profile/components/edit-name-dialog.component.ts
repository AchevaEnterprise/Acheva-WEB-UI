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
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { finalize } from 'rxjs';
import {
  atLeastOneTitle,
  cleanTitles,
} from '../../../@core/utility/official-name';
import { ButtonComponent } from '../../../@shared/components/forms/button/button.component';
import { OfficialNameFieldsComponent } from '../../../@shared/components/forms/official-name-fields/official-name-fields.component';
import { IStaffProfile, IStaffProfileAccount } from '../models/profile.model';
import { ProfileService } from '../services/profile.service';

/** Correct one's titles and name — the name results are signed with. */
@Component({
  selector: 'app-edit-name-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    ButtonComponent,
    OfficialNameFieldsComponent,
  ],
  template: `
    <div class="pdlg">
      <h2 class="acva-heading-6 fw-500 m-0">Your name</h2>
      <p class="acva-para-1 text-neutral-500 m-0">
        @if (account.isOffice) {
          Results you approve from now on carry this name. What you signed
          before keeps the name it was signed with.
        } @else {
          How Acheva names you to colleagues, students and on documents.
        }
      </p>
      <app-official-name-fields [group]="form" />
      @if (error(); as message) {
        <p class="pdlg__bad acva-para-1 m-0" role="alert">{{ message }}</p>
      }
      <div class="pdlg__actions">
        <app-button type="outline" label="Cancel" (clickEvent)="ref.close()" />
        <app-button
          label="Save"
          [disabled]="form.invalid || saving()"
          [loading]="saving()"
          (clickEvent)="save()"
        />
      </div>
    </div>
  `,
  styleUrl: './profile-dialogs.scss',
})
export class EditNameDialogComponent {
  readonly ref = inject(MatDialogRef<EditNameDialogComponent, IStaffProfile>);
  readonly account = inject<IStaffProfileAccount>(MAT_DIALOG_DATA);
  private readonly profiles = inject(ProfileService);

  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly form = new FormGroup({
    titles: new FormControl<string[]>(cleanTitles(this.account.titles), {
      nonNullable: true,
      validators: atLeastOneTitle,
    }),
    firstname: new FormControl(this.account.firstname ?? '', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2)],
    }),
    middlename: new FormControl(this.account.middlename ?? '', {
      nonNullable: true,
    }),
    lastname: new FormControl(this.account.lastname ?? '', {
      nonNullable: true,
      validators: [Validators.required, Validators.minLength(2)],
    }),
  });

  save(): void {
    if (this.form.invalid || this.saving()) return;
    const value = this.form.getRawValue();
    this.saving.set(true);
    this.error.set(null);
    this.profiles
      .updateName({
        titles: cleanTitles(value.titles),
        firstname: value.firstname.trim(),
        middlename: value.middlename.trim() || null,
        lastname: value.lastname.trim(),
      })
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (resp) => this.ref.close(resp.data),
        error: (err: unknown) => {
          const message =
            err instanceof HttpErrorResponse
              ? (err.error?.message as string | string[] | undefined)
              : undefined;
          this.error.set(
            (Array.isArray(message) ? message[0] : message) ??
              'Your name could not be saved.'
          );
        },
      });
  }
}
