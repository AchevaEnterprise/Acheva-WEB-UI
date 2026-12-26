import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatInputModule } from '@angular/material/input';
import { finalize } from 'rxjs';
import { SchoolsService } from '../../../../@core/services/schools.service';
import {
  describeRegistrationNumberLength,
  normaliseRegistrationNumber,
  RegistrationNumberFormat,
  registrationNumberMismatch,
  registrationNumberProblem,
} from '../../../../@core/utility/registration-number-format';
import { ToastService } from '../../../../@core/utility/toast.service';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { ICreateStudent } from '../../models/student.model';
import { StudentService } from '../../services/student.service';

/** A name and number to start from: a row of an earlier-results sheet whose student is not on the list yet. */
export interface IAddStudentPrefill {
  fullName?: string;
  registrationNumber?: string;
}

interface IRegNoRule {
  readonly format: RegistrationNumberFormat;
  /** "FUTO" — the acronym, else the name. */
  readonly label: string;
}

/**
 * Add one student to the advisor's cohort. Since 2026-12-08 the number is
 * held to the university's registration-number rule (set by Acheva): the
 * rule is shown under the box, and a number that cannot be one of the
 * school's is explained and cannot be added. The API checks it again.
 */
@Component({
  selector: 'app-add-student-dialog',
  imports: [
    ButtonComponent,
    MatDialogModule,
    ReactiveFormsModule,
    MatInputModule,
  ],
  templateUrl: './add-student-dialog.component.html',
  styleUrl: './add-student-dialog.component.scss',
})
export class AddStudentDialogComponent {
  private readonly studentService = inject(StudentService);
  private readonly schoolsService = inject(SchoolsService);
  private readonly authService = inject(AuthenticationService);
  private readonly dialogRef = inject(MatDialogRef<AddStudentDialogComponent>);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  loading = signal(false);

  /** The university's rule, once it has loaded; null when Acheva has set none. */
  readonly rule = signal<IRegNoRule | null>(null);

  /** Left the box at least once — a short number is then finished, not half-typed. */
  readonly regNoLeft = signal(false);

  form = new FormGroup({
    fullName: new FormControl<string>('', [
      Validators.required,
      Validators.pattern(/[a-zA-Z-?]+\s[a-zA-Z-?]+$/),
    ]),
    registrationNumber: new FormControl<string>('', [
      Validators.required,
      (control) => this.fitsTheRule(control),
    ]),
  });

  private readonly regNo = toSignal(
    this.form.controls.registrationNumber.valueChanges,
    { initialValue: '' }
  );

  readonly regNoPlaceholder = computed(() => {
    const rule = this.rule();
    return rule ? `e.g. ${rule.format.example}` : 'Registration Number';
  });

  /** "FUTO registration numbers are 11 digits, e.g. 20171048835." */
  readonly regNoHint = computed(() => {
    const rule = this.rule();
    if (!rule) return null;
    const length = describeRegistrationNumberLength(rule.format);
    return `${rule.label} registration numbers are ${length}, e.g. ${rule.format.example}.`;
  });

  /**
   * What is wrong with the number, said only when it is worth saying: at
   * once for a wrong character or too many, but a number still too SHORT is
   * left alone until the advisor leaves the box — they may be mid-way.
   */
  readonly regNoProblem = computed(() => {
    const rule = this.rule();
    const typed = normaliseRegistrationNumber(this.regNo());
    if (!rule || !typed) return null;
    const problem = registrationNumberProblem(rule.format, typed, rule.label);
    if (!problem) return null;
    const stillTyping =
      !this.regNoLeft() &&
      typed.length < rule.format.minLength &&
      !registrationNumberMismatch({ ...rule.format, minLength: 1 }, typed);
    return stillTyping ? null : problem;
  });

  constructor() {
    const prefill = inject<IAddStudentPrefill | null>(MAT_DIALOG_DATA, {
      optional: true,
    });
    if (prefill) {
      this.form.patchValue({
        fullName: prefill.fullName?.trim() ?? '',
        registrationNumber: prefill.registrationNumber?.trim() ?? '',
      });
    }
    this.loadRule();
  }

  cancel() {
    this.dialogRef.close();
  }

  confirm() {
    if (this.form.invalid || this.loading()) return;
    this.loading.set(true);
    this.studentService
      .createStudent(this.form.value as ICreateStudent)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (res) => {
          if (!res.status) {
            this.toast.showNotification(
              'error',
              'Student Not Added',
              res.message || 'Failed to add student'
            );
            return;
          }

          this.toast.showNotification(
            'success',
            'Student Added',
            'Student added successfully'
          );
          this.dialogRef.close(res);
        },
      });
  }

  /** The advisor's university's rule — from the school itself, never assumed. */
  private loadRule(): void {
    const schoolId = this.authService.activeAccount()?.school?._id;
    if (!schoolId) return;
    this.schoolsService
      .getSchoolById(schoolId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          const school = resp.data;
          const format = school?.registrationNumberFormat;
          if (!school || !format) return;
          this.rule.set({
            format,
            label: school.acronym?.trim() || school.name,
          });
          this.form.controls.registrationNumber.updateValueAndValidity();
        },
        // No rule to show is not an error: the API still checks.
        error: () => undefined,
      });
  }

  private fitsTheRule(control: AbstractControl): ValidationErrors | null {
    const rule = this.rule();
    const typed = normaliseRegistrationNumber(control.value);
    if (!rule || !typed) return null;
    return registrationNumberMismatch(rule.format, typed)
      ? { registrationNumberFormat: true }
      : null;
  }
}
