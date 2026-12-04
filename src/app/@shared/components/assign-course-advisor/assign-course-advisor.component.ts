import { Component, inject, signal } from '@angular/core';
import {
  FormControl,
  FormGroup,
  FormsModule,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { LevelsEnum } from '../../../@core/models/school.model';
import { ToastService } from '../../../@core/utility/toast.service';
import { UtilityService } from '../../../@core/utility/utility.service';
import { ITakenAdvisorLevel } from '../../../@features/user-settings/models/lecturer.model';
import { LecturersService } from '../../../@features/user-settings/service/lecturer.service';
import { ButtonComponent } from '../forms/button/button.component';
import { UnassignCourseAdvisorComponent } from '../unassign-course-advisor/unassign-course-advisor.component';

const LEVELS: readonly LevelsEnum[] = [
  LevelsEnum.YEAR_ONE,
  LevelsEnum.YEAR_TWO,
  LevelsEnum.YEAR_THREE,
  LevelsEnum.YEAR_FOUR,
  LevelsEnum.YEAR_FIVE,
  LevelsEnum.YEAR_SIX,
  LevelsEnum.UNREGISTERED,
];

const levelLabel = (level: string): string =>
  level === LevelsEnum.UNREGISTERED ? 'Unregistered' : `${level} Level`;

interface IAdvisorOption<T extends string = string> {
  readonly label: string;
  readonly value: T;
  /** Who already has it, or null when it is free to give. */
  readonly heldBy: string | null;
}

@Component({
  selector: 'app-assign-course-advisor',
  imports: [
    ReactiveFormsModule,
    MatDialogModule,
    ButtonComponent,
    FormsModule,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  templateUrl: './assign-course-advisor.component.html',
  styleUrl: './assign-course-advisor.component.scss',
})
export class AssignCourseAdvisorComponent {
  private readonly lecturerService = inject(LecturersService);
  private readonly utilsService = inject(UtilityService);
  private readonly toast = inject(ToastService);
  private readonly dialogRef = inject(
    MatDialogRef<UnassignCourseAdvisorComponent>
  );
  readonly data = inject<{
    lecturer: string;
    lecturerId: string;
    /** Levels other advisors hold — see `ITakenAdvisorLevel`. */
    taken?: readonly ITakenAdvisorLevel[];
  }>(MAT_DIALOG_DATA);

  /**
   * A level, or an admission year, that another advisor already holds is
   * shown — so the Head can see who has it — but cannot be chosen. The
   * server refuses both; offering them meant picking one and reading the
   * refusal in a toast afterwards.
   */
  private readonly levelHolders = new Map(
    (this.data.taken ?? []).map((t) => [t.level, t.holder])
  );
  private readonly yearHolders = new Map(
    (this.data.taken ?? [])
      .filter((t) => !!t.admissionYear)
      .map((t) => [t.admissionYear!, `${levelLabel(t.level)} · ${t.holder}`])
  );

  levelCtrl: FormControl = new FormControl('');
  admissionYearOptions = signal<IAdvisorOption[]>(
    this.utilsService.generateAdmissionYear().map((year) => ({
      label: year,
      value: year,
      heldBy: this.yearHolders.get(year) ?? null,
    }))
  );
  levelOptions = signal<IAdvisorOption<LevelsEnum>[]>(
    LEVELS.map((value) => ({
      label: levelLabel(value),
      value,
      heldBy: this.levelHolders.get(value) ?? null,
    }))
  );

  /** Nothing left to give: every level already has an advisor. */
  readonly noFreeLevel = this.levelOptions().every((o) => !!o.heldBy);

  form = new FormGroup({
    // The first level nobody holds — not 100 Level whoever has it.
    level: new FormControl<LevelsEnum | null>(
      this.levelOptions().find((o) => !o.heldBy)?.value ?? null,
      Validators.required
    ),
    admissionYear: new FormControl('', Validators.required),
  });

  cancel() {
    this.dialogRef.close();
  }

  assign() {
    const lecturerId = this.data.lecturerId;
    const { level, admissionYear } = this.form.value;

    this.lecturerService
      .assignCourseAdvisor(lecturerId, level!, admissionYear!)
      .subscribe({
        next: (resp) => {
          if (!resp.status) {
            this.toast.showNotification(
              'error',
              'Error Assigning Role',
              'Failed to assign role to lecturer.'
            );
            return;
          }

          this.toast.showNotification(
            'success',
            'Role assigned',
            'The role has been successfully assigned to the lecturer.'
          );
          this.dialogRef.close(resp);
        },
      });
  }
}
