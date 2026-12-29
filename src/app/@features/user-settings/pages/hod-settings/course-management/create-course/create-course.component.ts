import { Component, inject, OnDestroy, OnInit, signal } from '@angular/core';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectChange, MatSelectModule } from '@angular/material/select';
import { MatRadioModule } from '@angular/material/radio';
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import {
  debounceTime,
  distinctUntilChanged,
  finalize,
  map,
  Subject,
  Subscription,
  takeUntil,
} from 'rxjs';
import {
  IDepartment,
  IFaculty,
  ISchool,
  LevelsEnum,
  SemesterEnum,
} from '../../../../../../@core/models/school.model';
import { AppState } from '../../../../../../@core/store/app.state';
import {
  loadDepartments,
  loadFaculties,
  loadSchools,
} from '../../../../../../@core/store/school/school.action';
import {
  departmentsSelector,
  facultiesSelector,
  schoolsSelector,
} from '../../../../../../@core/store/school/school.selector';
import { ToastService } from '../../../../../../@core/utility/toast.service';
import { CardComponent } from '../../../../../../@shared/components/card/card.component';
import { ConfirmationComponent } from '../../../../../../@shared/components/confirmation/confirmation.component';
import { AutocompleteInputComponent } from '../../../../../../@shared/components/forms/autocomplete-input/autocomplete-input.component';
import { ButtonComponent } from '../../../../../../@shared/components/forms/button/button.component';
import { AuthenticationService } from '../../../../../auth/service/auth.service';
import { CoursePreviewComponent } from '../../../../../courses/components/course-preview/course-preview.component';
import {
  ICourse,
  ICreateCourse,
  IDepartmentOption,
} from '../../../../../courses/models/course.model';
import { CoursesService } from '../../../../../courses/services/courses.service';

@Component({
  selector: 'app-create-course',
  imports: [
    CoursePreviewComponent,
    ReactiveFormsModule,
    AutocompleteInputComponent,
    MatSelectModule,
    MatRadioModule,
    MatFormFieldModule,
    MatInputModule,
    ButtonComponent,
    CardComponent,
  ],
  templateUrl: './create-course.component.html',
  styleUrl: './create-course.component.scss',
})
export class CreateCourseComponent implements OnInit, OnDestroy {
  // ========================================
  // DEPENDENCY INJECTION
  // ========================================
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthenticationService);
  private readonly courseService = inject(CoursesService);
  private readonly toast = inject(ToastService);
  private readonly store = inject(Store<AppState>);
  private readonly dialog = inject(MatDialog);

  // ========================================
  // DATA
  // ========================================
  private readonly userSchoolId =
    this.authService.activeAccount()?.school!._id || '';

  private readonly userFacultyId =
    this.authService.activeAccount()?.faculty!._id || '';

  private readonly userDepartmentId =
    this.authService.activeAccount()?.department!._id || '';

  courses = signal<ICourse[]>([]);
  invalidCourseCodeError: string | null = null;
  showCourseCodeError = true;
  private readonly courseCodeInput$ = new Subject<string>();

  // ========================================
  // COMPONENT STATE
  // ========================================
  isLoading = signal<boolean>(false);
  isloadingCourses = signal<boolean>(true);

  levelOptions = signal<{ label: string; value: string }[]>([
    { label: '100 Level', value: LevelsEnum.YEAR_ONE },
    { label: '200 Level', value: LevelsEnum.YEAR_TWO },
    { label: '300 Level', value: LevelsEnum.YEAR_THREE },
    { label: '400 Level', value: LevelsEnum.YEAR_FOUR },
    { label: '500 Level', value: LevelsEnum.YEAR_FIVE },
    { label: '600 Level', value: LevelsEnum.YEAR_SIX },
  ]);

  semesterOptions = signal<{ label: string; value: string }[]>([
    { label: '1st Semester', value: SemesterEnum.FIRST },
    { label: '2nd Semester', value: SemesterEnum.SECOND },
    // { label: '3rd Semester', value: SemesterEnum.THIRD },
  ]);

  /**
   * Curriculum classification — mirrors the Admin app so a course created here
   * also lands in the department's curriculum (COMPULSORY / ELECTIVE / SIWES).
   */
  classificationOptions = signal<
    { label: string; value: string; hint: string }[]
  >([
    {
      label: 'Compulsory',
      value: 'COMPULSORY',
      hint: 'Every student at this level takes it.',
    },
    {
      label: 'Elective',
      value: 'ELECTIVE',
      hint: 'Students choose it, on its own or from a group.',
    },
    {
      label: 'SIWES',
      value: 'SIWES',
      hint: 'Industrial training — exempt from the unit cap.',
    },
  ]);

  /**
   * The department's options, such as Mining Geology (the user, 2026-12-29:
   * a Head must be able to add an option's courses). The field shows only
   * where there are some; left empty, every student takes the course.
   */
  departmentOptions = signal<readonly IDepartmentOption[]>([]);
  optionsFailed = signal<boolean>(false);

  schoolsOptions = signal<ISchool[]>([]);
  facultiesOptions = signal<IFaculty[]>([]);
  departmentsOptions = signal<IDepartment[]>([]);
  private readonly destroy$ = new Subject<void>();

  // ========================================
  // SEPARATE COURSE CODE CONTROL
  // ========================================
  /**
   * How the course is assessed. THEORY is the ordinary shape and stays the
   * default, so nothing changes for a HOD who ignores this field.
   */
  assessmentOptions = signal<{ label: string; value: string; hint: string }[]>([
    {
      label: 'Test and exam',
      value: 'THEORY',
      hint: 'The usual shape — with an optional practical score.',
    },
    {
      label: 'Practical only',
      value: 'PRACTICAL_ONLY',
      hint: 'Records a practical score alone — no test or exam column.',
    },
  ]);

  // courseCodeControl = new FormControl<string>('', Validators.required);

  // ========================================
  // FORM CONFIGURATION
  // ========================================
  form = new FormGroup({
    semester: new FormControl<string>(
      this.semesterOptions()[0].value,
      Validators.required
    ),
    courseCode: new FormControl<string>(
      { value: '', disabled: false },
      Validators.required
    ),
    courseTitle: new FormControl<string>('', Validators.required),
    school: new FormControl<ISchool | string>(
      { value: this.userSchoolId, disabled: true },
      Validators.required
    ),
    faculty: new FormControl<IFaculty | null>(null, Validators.required),
    department: new FormControl<IDepartment | null>(null, Validators.required),
    level: new FormControl<string>(
      this.levelOptions()[0].value,
      Validators.required
    ),
    courseLoad: new FormControl<number>(1, Validators.required),
    assessmentShape: new FormControl<string>('THEORY', Validators.required),
    classification: new FormControl<string>('COMPULSORY', Validators.required),
    electiveGroup: new FormControl<string>(''),
    groupMinRequired: new FormControl<number>(1),
    options: new FormControl<string[]>([], { nonNullable: true }),
  });

  private readonly sub: Subscription = new Subscription();

  // ========================================
  // LIFECYCLE HOOKS
  // ========================================
  ngOnInit(): void {
    this.initializeComponent();
    this.setupCourseCodeListener();
    this.updateFaultyAndDepartment();
    this.loadDepartmentOptions();
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe();
    this.destroy$.next();
    this.destroy$.complete();
  }

  updateFaultyAndDepartment() {
    const { faculty, department } = this.authService.activeAccount()!;
    this.form.patchValue({
      faculty: faculty,
      department: department,
    });

    this.form.controls['faculty'].disable();
    this.form.controls['department'].disable();
  }

  private setupCourseCodeListener(): void {
    this.courseCodeInput$
      .pipe(debounceTime(150), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe((code) => {
        this.lookupCourseTitle(code);
      });
  }

  // ========================================
  // INITIALIZATION METHODS
  // ========================================
  private initializeComponent(): void {
    this.handleRouteParams();
    this.getSchools();
    this.loadCourses();
  }

  private handleRouteParams(): void {
    this.route.queryParams.subscribe((params) => {
      const selectedLevel = params['level'] as string | undefined;

      if (selectedLevel) {
        this.form.get('level')?.setValue(selectedLevel);
      } else {
        this.form.get('level')?.setValue(this.levelOptions()[0].value);
      }
    });
  }

  get courseCodeControl(): FormControl<string> {
    return this.form.get('courseCode') as FormControl<string>;
  }

  /**
   * Shape the form value for the shared `CoursePreviewComponent`.
   * The preview component reads `school/faculty/department` as objects, so
   * we surface the current user's school from the active account to avoid
   * showing a blank row during course creation.
   */
  get previewTemplate() {
    return {
      ...this.form.getRawValue(),
      school: this.authService.activeAccount()?.school,
    };
  }

  // ========================================
  // DATA FETCHING METHODS
  // ========================================
  loadCourses(): void {
    this.sub.add(
      this.courseService
        .getCourses()
        .pipe(
          map((resp) => resp.data['courses']),
          finalize(() => this.isloadingCourses.set(false))
        )
        .subscribe({
          next: (courses) => this.courses.set(courses),
          error: (error) => {
            this.isloadingCourses.set(false);
          },
        })
    );
  }

  private loadDepartmentOptions(): void {
    this.sub.add(
      this.courseService.getDepartmentOptions().subscribe({
        next: (resp) => this.departmentOptions.set(resp.data ?? []),
        error: () => this.optionsFailed.set(true),
      })
    );
  }

  getSchools() {
    this.store.dispatch(loadSchools());

    this.sub.add(
      this.store.select(schoolsSelector).subscribe({
        next: (schools) => {
          this.schoolsOptions.set(schools);

          const schoolId = this.form.get('school')?.value as string;
          if (schoolId) this.getFaculties(schoolId);
        },
      })
    );
  }

  getFaculties(event: MatSelectChange | string) {
    let schoolId: string = '';

    if (typeof event === 'string') schoolId = event;
    else schoolId = (event.value as ISchool)._id;

    this.store.dispatch(loadFaculties({ schoolId }));

    this.sub.add(
      this.store.select(facultiesSelector).subscribe({
        next: (faculties) => {
          this.facultiesOptions.set(faculties);

          // Auto-select user's faculty if available
          this.autoSelectUserFaculty(faculties);

          this.getDepartments(this.userFacultyId);
        },
      })
    );
  }

  getDepartments(event: MatSelectChange | string) {
    let facultyId: string = '';

    if (typeof event === 'string') {
      facultyId = event;
    } else {
      facultyId = (event.value as IFaculty)._id;
    }

    this.store.dispatch(loadDepartments({ facultyId }));

    this.sub.add(
      this.store.select(departmentsSelector).subscribe({
        next: (departments) => {
          this.departmentsOptions.set(departments);

          // Auto-select user's department if available
          this.autoSelectUserDepartment(departments);
        },
      })
    );
  }

  // ========================================
  // COURSE CODE HANDLING
  // ========================================
  onCodeSelected(courseCode: string): void {
    this.courseCodeControl.setValue(courseCode);
    this.lookupCourseTitle(courseCode);
  }

  onCourseCodeChanged(code: string): void {
    this.courseCodeInput$.next(code);
    this.form.get('courseCode')?.setValue(code);
  }

  private lookupCourseTitle(courseCode: string): void {
    // Wait for courses to load
    if (this.isloadingCourses() || this.courses().length === 0) {
      return;
    }

    const matched = this.courses().find(
      (course) =>
        course.courseCode.trim().toLowerCase() ===
        courseCode.trim().toLowerCase()
    );

    if (matched) {
      this.updateFormWithMatchedCourse(matched);
    }

    // On a create-course page a non-matching code is the normal case (the HOD
    // is entering a brand-new code), so never clear the title they typed or
    // flag an error — auto-fill only ever *helps* when an existing code matches.
    this.invalidCourseCodeError = null;
    this.showCourseCodeError = false;
  }

  private updateFormWithMatchedCourse(course: ICourse): void {
    // Autofill course title and load
    this.form.patchValue({
      courseTitle: course.courseTitle,
      courseLoad: course.courseLoad,
    });

    // Autofill additional fields if available
    if (course.level) {
      this.form.get('level')?.setValue(course.level);
    }
    if (course.semester) {
      this.form.get('semester')?.setValue(course.semester);
    }

    // Clear errors
    this.invalidCourseCodeError = null;
    this.showCourseCodeError = false;
  }

  get courseCodes(): string[] {
    return this.courses().map((course) => course.courseCode);
  }

  // ========================================
  // AUTO-SELECTION METHODS
  // ========================================
  private autoSelectUserFaculty(faculties: IFaculty[]): void {
    if (!this.userFacultyId || faculties.length === 0) return;

    const userFaculty = faculties.find(
      (faculty) => faculty._id === this.userFacultyId
    );

    if (userFaculty) {
      this.form.get('faculty')?.setValue(userFaculty);
    }
  }

  private autoSelectUserDepartment(departments: IDepartment[]): void {
    if (!this.userDepartmentId || departments.length === 0) return;

    const userDepartment = departments.find(
      (dept) => dept._id === this.userDepartmentId
    );

    if (userDepartment) {
      this.form.get('department')?.setValue(userDepartment);
    }
  }

  // ========================================
  // UTILITY METHODS
  // ========================================
  compareSchoolFn(o1: any, o2: any) {
    return o1 && o2 ? o1._id === o2 : o1 === o2;
  }

  compareFacultyFn(o1: IFaculty, o2: IFaculty): boolean {
    return o1 && o2 ? o1._id === o2._id : o1 === o2;
  }

  compareDepartmentFn(o1: IDepartment, o2: IDepartment): boolean {
    return o1 && o2 ? o1._id === o2._id : o1 === o2;
  }

  /** Compulsory is for the chosen options' students once any is chosen. */
  classificationHint(option: { value: string; hint: string }): string {
    const chosen = this.form.controls.options.value.length;
    if (option.value !== 'COMPULSORY' || !chosen) return option.hint;
    return `Every student in the chosen option${chosen === 1 ? '' : 's'} takes it.`;
  }

  /** " for Mining Geology", or nothing when every student takes it. */
  private forChosenOptions(): string {
    const chosen = this.form.controls.options.value;
    const names = this.departmentOptions()
      .filter((option) => chosen.includes(option._id))
      .map((option) => option.name);
    return names.length ? ` for ${names.join(', ')}` : '';
  }

  increaseCourseUnit() {
    let unit = this.form.get('courseLoad')?.value as number;
    if (unit === 7) return;

    unit++;
    this.form.get('courseLoad')?.setValue(unit);
  }

  decreaseCourseUnit() {
    let unit = this.form.get('courseLoad')?.value as number;
    if (unit === 1) return;

    unit--;
    this.form.get('courseLoad')?.setValue(unit);
  }

  // ========================================
  // ACTION METHODS
  // ========================================
  /**
   * The semester's minimum can never be below its compulsory courses and
   * required electives (the user, 2026-12-13). Asked BEFORE the course is
   * created: if this course would push them above the minimum, the Head
   * confirms raising it, or nothing is created.
   */
  submit() {
    const {
      semester,
      courseLoad,
      department,
      level,
      classification,
      electiveGroup,
      groupMinRequired,
      options,
    } = this.form.getRawValue();
    const isElective = classification === 'ELECTIVE';
    const hasGroup = isElective && !!electiveGroup?.trim();
    this.isLoading.set(true);
    this.sub.add(
      this.courseService
        .checkCurriculumEntry({
          departmentId: (department as IDepartment)._id || '',
          level: level || '',
          semester: semester || '',
          units: courseLoad || 0,
          type: classification || 'COMPULSORY',
          electiveGroup: hasGroup ? electiveGroup!.trim() : undefined,
          groupMinRequired: hasGroup ? groupMinRequired || 1 : undefined,
          options,
        })
        .subscribe({
          next: (resp) => {
            const check = resp.data;
            if (check?.code === 'REQUIRED_ABOVE_CAP') {
              this.isLoading.set(false);
              this.toast.showNotification(
                'error',
                'Too many compulsory units',
                check.message ??
                  'This semester would carry more than 24 compulsory units.'
              );
              return;
            }
            if (!check?.raiseNeeded) {
              this.createAfterCheck();
              return;
            }
            this.dialog
              .open(ConfirmationComponent, {
                data: {
                  message: `Raise the semester's minimum to ${check.requiredMinimum} units?`,
                  subTitle:
                    `${check.message ?? ''} Creating the course raises it from ` +
                    `${check.currentMinimum} to ${check.requiredMinimum}.`,
                },
              })
              .afterClosed()
              .subscribe((ok: boolean) => {
                if (ok) this.createAfterCheck(check.requiredMinimum);
                else this.isLoading.set(false);
              });
          },
          error: (err) => {
            this.isLoading.set(false);
            this.toast.showNotification(
              'error',
              'Course Creation Failed',
              err?.error?.message ?? 'Could not check the semester.'
            );
          },
        })
    );
  }

  private createAfterCheck(raiseMinimumTo?: number) {
    // Get course code from separate control
    const courseCode = this.courseCodeControl.value || '';

    const {
      semester,
      courseTitle,
      courseLoad,
      faculty,
      department,
      level,
      assessmentShape,
      classification,
      electiveGroup,
      groupMinRequired,
      options,
    } = this.form.getRawValue();

    const departmentId = (department as IDepartment)._id || '';

    const payload: ICreateCourse = {
      semester: semester || '',
      courseTitle: courseTitle || '',
      courseCode: courseCode,
      courseLoad: courseLoad || 0,
      faculty: (faculty as IFaculty)._id || '',
      department: departmentId,
      level: level || '',
      // Sent explicitly: this payload is built field by field, so a control
      // left out here is silently dropped however well the form renders.
      assessmentShape:
        (assessmentShape as 'THEORY' | 'PRACTICAL_ONLY') ?? 'THEORY',
    };

    this.sub.add(
      this.courseService.createCourse(payload).subscribe({
        next: (resp) => {
          const courseId = (resp.data as { _id?: string } | undefined)?._id;

          if (!resp.status || !courseId) {
            this.isLoading.set(false);
            this.toast.showNotification(
              'success',
              'Course Created',
              'Your course has been created successfully'
            );
            this.navigateBackAfterCreate(level || '');
            return;
          }

          // Mirror the Admin flow: classify the new course in the
          // department's curriculum (COMPULSORY / ELECTIVE / SIWES) so it is
          // registration-ready, not just a catalogue entry.
          const isElective = classification === 'ELECTIVE';
          const hasGroup = isElective && !!electiveGroup?.trim();

          this.courseService
            .upsertCurriculumEntry({
              departmentId,
              courseId,
              level: level || '',
              semester: semester || '',
              units: courseLoad || 0,
              type: classification || 'COMPULSORY',
              electiveGroup: hasGroup ? electiveGroup!.trim() : undefined,
              groupMinRequired: hasGroup ? groupMinRequired || 1 : undefined,
              options,
              raiseMinimumTo,
            })
            .pipe(finalize(() => this.isLoading.set(false)))
            .subscribe({
              next: () => {
                this.toast.showNotification(
                  'success',
                  'Course Created',
                  `Course created and classified as ${classification}${this.forChosenOptions()}.` +
                    (raiseMinimumTo
                      ? ` The semester's minimum is now ${raiseMinimumTo} units.`
                      : '')
                );
                this.navigateBackAfterCreate(level || '');
              },
              error: (err) => {
                // The course exists; only the curriculum classification failed.
                this.toast.showNotification(
                  'warning',
                  'Classified partially',
                  err?.error?.message ??
                    'Course created, but it could not be added to the curriculum. Add it via curriculum import.'
                );
                this.navigateBackAfterCreate(level || '');
              },
            });
        },
        error: (error) => {
          this.isLoading.set(false);
          this.toast.showNotification(
            'error',
            'Course Creation Failed',
            error.error.message || 'An error occurred while creating the course'
          );
        },
      })
    );
  }

  private navigateBackAfterCreate(level: string): void {
    this.router.navigate(['../course-management'], {
      relativeTo: this.route,
      queryParams: { level },
    });
  }

  cancel() {
    this.router.navigate(['../course-management/'], { relativeTo: this.route });
  }
}
