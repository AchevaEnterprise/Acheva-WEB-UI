import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { finalize } from 'rxjs';

import { ToastService } from '../../../../../../@core/utility/toast.service';
import { ButtonComponent } from '../../../../../../@shared/components/forms/button/button.component';
import { SkeletonComponent } from '../../../../../../@shared/components/skeleton/skeleton.component';
import {
  ICourseEdit,
  ICourseEditAnswer,
  ICourseEditInfo,
  ICourseEditRefusal,
} from '../../../../../courses/models/course.model';
import { CoursesService } from '../../../../../courses/services/courses.service';
import {
  courseCodeProblem,
  courseUnitsProblem,
  formattedCourseCode,
  placementLabel,
  placementOfCode,
} from '../../../../../courses/utils/course-code';

export interface ICourseEditDialogData {
  readonly courseId: string;
  readonly courseCode: string;
}

type Shape = 'THEORY' | 'PRACTICAL_ONLY';

const MAX_UNITS = 12;
const MAX_TITLE = 200;

/**
 * Edit a course (the user, 2026-12-24: "a course can be edited, and the
 * change only applys from the moment it was edited upwards. the edits are
 * not backward compatible"). Every result already created keeps the course
 * as it was; the API snapshots it before the change lands.
 *
 * The level and semester follow the code (FUTO's rule), so they are shown,
 * not chosen. Units and a code that moves the course carry onto its
 * curriculum rows; when that would leave a semester's minimum below what
 * its students must take, the API refuses with `MINIMUM_BELOW_REQUIRED`
 * and the dialog offers to raise it and save in one go. Closes with the
 * saved course, or undefined.
 *
 * The option (2026-12-29) shows only where the course's department has some.
 */
@Component({
  selector: 'app-course-edit-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    FormsModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatRadioModule,
    MatSelectModule,
    ButtonComponent,
    SkeletonComponent,
  ],
  templateUrl: './course-edit-dialog.component.html',
  styleUrl: './course-edit-dialog.component.scss',
})
export class CourseEditDialogComponent {
  private readonly dialogRef = inject(
    MatDialogRef<CourseEditDialogComponent, ICourseEditAnswer | undefined>
  );
  private readonly courses = inject(CoursesService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  readonly data = inject<ICourseEditDialogData>(MAT_DIALOG_DATA);
  private readonly refusalBox =
    viewChild<ElementRef<HTMLElement>>('refusalBox');

  readonly info = signal<ICourseEditInfo | null>(null);
  readonly loadError = signal<string | null>(null);
  readonly saving = signal(false);
  readonly refusal = signal<ICourseEditRefusal | null>(null);

  readonly code = signal('');
  readonly title = signal('');
  readonly units = signal(0);
  readonly shape = signal<Shape>('THEORY');
  /** The options the course is for; none is every student. */
  readonly options = signal<readonly string[]>([]);

  readonly shapeOptions: ReadonlyArray<{
    readonly value: Shape;
    readonly label: string;
    readonly hint: string;
  }> = [
    {
      value: 'THEORY',
      label: 'Test and exam',
      hint: 'The usual shape, with an optional practical score.',
    },
    {
      value: 'PRACTICAL_ONLY',
      label: 'Practical only',
      hint: 'A practical score alone, no test or exam column.',
    },
  ];

  readonly codeProblem = computed(() => courseCodeProblem(this.code()));
  readonly titleProblem = computed(() => {
    const title = this.title().trim();
    if (!title) return 'Give the course a title.';
    if (title.length > MAX_TITLE) {
      return `A title can be ${MAX_TITLE} characters at most.`;
    }
    return null;
  });
  readonly unitsProblem = computed(() => courseUnitsProblem(this.units()));

  /** "100 Level, first semester", from the code as typed. */
  readonly placement = computed(() => {
    const place = placementOfCode(this.code());
    return place ? placementLabel(place.level, place.semester) : null;
  });

  /** True when the new code names another level or semester. */
  readonly moves = computed(() => {
    const info = this.info();
    const place = placementOfCode(this.code());
    if (!info || !place) return false;
    return (
      place.level !== info.course.level ||
      place.semester !== info.course.semester
    );
  });

  /** Only what changed: the API records each field it is sent. */
  readonly edit = computed<ICourseEdit>(() => {
    const info = this.info();
    if (!info) return {};
    const course = info.course;
    const edit: {
      -readonly [K in keyof ICourseEdit]?: ICourseEdit[K];
    } = {};
    const code = formattedCourseCode(this.code());
    if (code && code !== formattedCourseCode(course.courseCode)) {
      edit.courseCode = code;
    }
    const title = this.title().trim();
    if (title && title !== course.courseTitle.trim()) edit.courseTitle = title;
    if (this.units() !== course.courseLoad) edit.courseLoad = this.units();
    if (this.shape() !== course.assessmentShape) {
      edit.assessmentShape = this.shape();
    }
    if (info.options) {
      const before = info.options.selected.map((option) => option.id);
      const now = this.options();
      if (
        now.length !== before.length ||
        now.some((id) => !before.includes(id))
      ) {
        edit.options = now;
      }
    }
    return edit;
  });

  readonly changed = computed(() => Object.keys(this.edit()).length > 0);
  readonly problems = computed(() =>
    [this.codeProblem(), this.titleProblem(), this.unitsProblem()].filter(
      (problem): problem is string => !!problem
    )
  );
  readonly canSave = computed(
    () => this.changed() && !this.problems().length && !this.saving()
  );

  /** The refusal is a question the Head can answer: raise, then save. */
  readonly offersRaise = computed(
    () => this.refusal()?.code === 'MINIMUM_BELOW_REQUIRED'
  );

  readonly unitsMoveRows = computed(() => {
    const edit = this.edit();
    return (
      (edit.courseLoad !== undefined || this.moves()) &&
      (this.info()?.curricula.length ?? 0) > 0
    );
  });

  constructor() {
    this.load();
  }

  load(): void {
    this.loadError.set(null);
    this.courses
      .getCourseEditInfo(this.data.courseId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          const info = resp.data;
          this.info.set(info);
          this.code.set(info.course.courseCode);
          this.title.set(info.course.courseTitle);
          this.units.set(info.course.courseLoad);
          this.shape.set(info.course.assessmentShape ?? 'THEORY');
          this.options.set(
            (info.options?.selected ?? []).map((option) => option.id)
          );
        },
        error: (err: HttpErrorResponse) => {
          this.loadError.set(
            this.messageOf(err) ?? 'This course could not be opened.'
          );
        },
      });
  }

  placeOf(level: string, semester: string): string {
    return placementLabel(level, semester);
  }

  typeOf(courseType: string): string {
    switch (courseType) {
      case 'ELECTIVE':
        return 'Elective';
      case 'SIWES':
        return 'SIWES';
      default:
        return 'Compulsory';
    }
  }

  setCode(value: string): void {
    this.code.set(value.toUpperCase());
    this.refusal.set(null);
  }

  setTitle(value: string): void {
    this.title.set(value);
    this.refusal.set(null);
  }

  setShape(value: Shape): void {
    this.shape.set(value);
    this.refusal.set(null);
  }

  setOptions(value: readonly string[]): void {
    this.options.set(value);
    this.refusal.set(null);
  }

  less(): void {
    if (this.units() > 0) this.units.update((units) => units - 1);
    this.refusal.set(null);
  }

  more(): void {
    if (this.units() < MAX_UNITS) this.units.update((units) => units + 1);
    this.refusal.set(null);
  }

  cancel(): void {
    this.dialogRef.close();
  }

  save(raiseMinimums = false): void {
    if (!this.canSave()) return;
    const edit: ICourseEdit = raiseMinimums
      ? { ...this.edit(), raiseMinimums: true }
      : this.edit();
    this.saving.set(true);
    this.refusal.set(null);
    this.courses
      .editCourse(this.data.courseId, edit)
      .pipe(
        finalize(() => this.saving.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (resp) => {
          const answer = resp.data;
          const kept = answer.resultsKept;
          const raised = answer.minimumsRaised ?? [];
          this.toast.showNotification(
            'success',
            `${answer.course.courseCode} saved`,
            [
              kept
                ? `${kept} ${kept === 1 ? 'result keeps' : 'results keep'} the course as it was.`
                : 'It applies from now on.',
              raised.length ? `Minimum raised: ${raised.join('; ')}.` : '',
            ]
              .filter(Boolean)
              .join(' ')
          );
          this.dialogRef.close(answer);
        },
        error: (err: HttpErrorResponse) => {
          const body = (err.error ?? {}) as ICourseEditRefusal;
          this.refusal.set({
            ...body,
            message: this.messageOf(err) ?? 'The course could not be saved.',
          });
          // It sits under the form: on a short screen, out of sight.
          afterNextRender(
            () =>
              this.refusalBox()?.nativeElement.scrollIntoView({
                block: 'nearest',
              }),
            { injector: this.injector }
          );
        },
      });
  }

  private messageOf(err: HttpErrorResponse): string | null {
    const message = (err.error as { message?: unknown } | null)?.message;
    if (Array.isArray(message)) return message.join(' ');
    return typeof message === 'string' && message.trim() ? message : null;
  }
}
