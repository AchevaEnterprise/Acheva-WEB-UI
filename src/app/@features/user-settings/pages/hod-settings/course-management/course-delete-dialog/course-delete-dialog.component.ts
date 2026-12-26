import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { finalize } from 'rxjs';

import { ToastService } from '../../../../../../@core/utility/toast.service';
import { ButtonComponent } from '../../../../../../@shared/components/forms/button/button.component';
import { SkeletonComponent } from '../../../../../../@shared/components/skeleton/skeleton.component';
import { ICourseEditInfo } from '../../../../../courses/models/course.model';
import { CoursesService } from '../../../../../courses/services/courses.service';
import { placementLabel } from '../../../../../courses/utils/course-code';

export interface ICourseDeleteDialogData {
  readonly courseId: string;
  readonly courseCode: string;
  readonly coordinator: string | null;
}

/** `deleted`: gone. `edit`: the Head chose to edit it instead. */
export type CourseDeleteOutcome = 'deleted' | 'edit';

/**
 * Delete a course (the user, 2026-12-24: "if a result has been created on a
 * course, you should not be able to delete the course, so if it has no
 * results on it yet, it can be deleted"). The API decides from what names
 * the course (results in any status, old result sheets, registrations,
 * another department's curriculum) and says why not; this dialog shows its
 * sentence and offers Edit instead.
 */
@Component({
  selector: 'app-course-delete-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, ButtonComponent, SkeletonComponent],
  templateUrl: './course-delete-dialog.component.html',
  styleUrl: './course-delete-dialog.component.scss',
})
export class CourseDeleteDialogComponent {
  private readonly dialogRef = inject(
    MatDialogRef<CourseDeleteDialogComponent, CourseDeleteOutcome | undefined>
  );
  private readonly courses = inject(CoursesService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  readonly data = inject<ICourseDeleteDialogData>(MAT_DIALOG_DATA);

  readonly info = signal<ICourseEditInfo | null>(null);
  readonly loadError = signal<string | null>(null);
  readonly refusal = signal<string | null>(null);
  readonly deleting = signal(false);

  readonly blocked = computed(
    () => this.refusal() ?? this.info()?.deleteRefusal ?? null
  );

  constructor() {
    this.courses
      .getCourseEditInfo(this.data.courseId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => this.info.set(resp.data),
        error: (err: HttpErrorResponse) =>
          this.loadError.set(
            this.messageOf(err) ?? 'This course could not be opened.'
          ),
      });
  }

  placeOf(level: string, semester: string): string {
    return placementLabel(level, semester);
  }

  cancel(): void {
    this.dialogRef.close();
  }

  editInstead(): void {
    this.dialogRef.close('edit');
  }

  remove(): void {
    if (this.blocked() || this.deleting()) return;
    this.deleting.set(true);
    this.courses
      .deleteCourse(this.data.courseId)
      .pipe(
        finalize(() => this.deleting.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (resp) => {
          this.toast.showNotification(
            'success',
            'Course deleted',
            `${resp.data?.courseCode ?? this.data.courseCode} is no longer in the catalogue.`
          );
          this.dialogRef.close('deleted');
        },
        error: (err: HttpErrorResponse) =>
          this.refusal.set(
            this.messageOf(err) ?? 'The course could not be deleted.'
          ),
      });
  }

  private messageOf(err: HttpErrorResponse): string | null {
    const message = (err.error as { message?: unknown } | null)?.message;
    if (Array.isArray(message)) return message.join(' ');
    return typeof message === 'string' && message.trim() ? message : null;
  }
}
