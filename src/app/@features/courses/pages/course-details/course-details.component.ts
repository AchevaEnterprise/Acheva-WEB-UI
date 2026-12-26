import { CommonModule, Location } from '@angular/common';
import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectChange, MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, Router } from '@angular/router';
import { Store } from '@ngrx/store';
import { finalize, map } from 'rxjs';

import {
  IDepartment,
  IFaculty,
  ISchool,
  LevelsEnum,
  SemesterEnum,
} from '../../../../@core/models/school.model';
import { SchoolsService } from '../../../../@core/services/schools.service';
import { AppState } from '../../../../@core/store/app.state';
import {
  loadDepartments,
  loadFaculties,
} from '../../../../@core/store/school/school.action';
import {
  departmentsSelector,
  facultiesSelector,
} from '../../../../@core/store/school/school.selector';
import { readPattern } from '../../../../@core/utility/scoring-pattern';
import { ToastService } from '../../../../@core/utility/toast.service';
import { UtilityService } from '../../../../@core/utility/utility.service';
import { BackButtonComponent } from '../../../../@shared/components/back-button/back-button.component';
import { CardComponent } from '../../../../@shared/components/card/card.component';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SearchSelectComponent } from '../../../../@shared/components/forms/search-select/search-select.component';
import { SvgComponent } from '../../../../@shared/components/svg/svg.component';
import { RoleEnum } from '../../../auth/model/auth.model';
import { AuthenticationService } from '../../../auth/service/auth.service';
import {
  ICreateResult,
  ResultStatusEnum,
} from '../../../result-management/models/results.model';
import { ResultsService } from '../../../result-management/services/results.service';
import { CoursePreviewComponent } from '../../components/course-preview/course-preview.component';
import { ICourse, ICourseQuery } from '../../models/course.model';
import { CoursesService } from '../../services/courses.service';

@Component({
  selector: 'app-course-details',
  imports: [
    CommonModule,
    MatAutocompleteModule,
    CoursePreviewComponent,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    ReactiveFormsModule,
    ButtonComponent,
    SearchSelectComponent,
    BackButtonComponent,
    CardComponent,
    SvgComponent,
  ],
  templateUrl: './course-details.component.html',
  styleUrl: './course-details.component.scss',
})
export class CourseDetailsComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly courseService = inject(CoursesService);
  private readonly resultService = inject(ResultsService);
  private readonly toast = inject(ToastService);
  private readonly utilsService = inject(UtilityService);
  private readonly authService = inject(AuthenticationService);
  private readonly store = inject(Store<AppState>);
  private readonly schoolService = inject(SchoolsService);
  private readonly location = inject(Location);

  private readonly courseId: string =
    this.route.snapshot.queryParamMap.get('courseId')!;
  readonly isNew = this.route.snapshot.queryParamMap.get('new');
  /**
   * The course the page SHOWS — the one a result is created for. `courseId`
   * is read from the address once, when the page opens; picking a course
   * later changes the address but not that field, so the result must follow
   * what is on screen instead (2026-12-10).
   */
  private readonly selectedCourseId = signal<string | null>(
    this.courseId || null
  );
  readonly destroyRef = inject(DestroyRef);

  isLoading = signal<boolean>(false);
  /**
   * Why the chosen course cannot take a result yet: it has no scoring
   * weight (the user, 2026-12-09: "if the scoring weight of a course has not
   * been set, do not allow the result to be created"). The server refuses
   * it too; this says so before the lecturer fills in the rest.
   */
  readonly noWeight = signal<string | null>(null);
  searchingCourseCodes = signal<boolean>(false);

  // A Course Advisor reaches this page to IMPORT a result that already
  // cleared the approval chain on paper. It is recorded as IMPORTED and is
  // never routed to a coordinator, so the course need not have one.
  readonly isCourseAdvisor =
    this.authService.activeAccount()?.role === RoleEnum.COURSE_ADVISOR;
  readonly coordinatorPlaceholder = this.isCourseAdvisor
    ? 'None assigned (not needed to import)'
    : 'Course coordinator';

  school = signal<ISchool | null>(null);
  courses = signal<{ label: string; value: ICourse }[]>([]);

  sessionOptions = signal<string[]>(this.utilsService.generateSchoolSessions());
  admissionYearOptions = signal<string[]>(
    this.utilsService.generateAdmissionYear()
  );
  levelOptions = signal<{ label: string; value: string }[]>([
    { label: '100 Level', value: LevelsEnum.YEAR_ONE },
    { label: '200 Level', value: LevelsEnum.YEAR_TWO },
    { label: '300 Level', value: LevelsEnum.YEAR_THREE },
    { label: '400 Level', value: LevelsEnum.YEAR_FOUR },
    { label: '500 Level', value: LevelsEnum.YEAR_FIVE },
    { label: '600 Level', value: LevelsEnum.YEAR_SIX },
    { label: 'Reference', value: LevelsEnum.REFERENCE },
    { label: 'Unregistered', value: LevelsEnum.UNREGISTERED },
  ]);
  semesterOptions = signal<{ label: string; value: string }[]>([
    { label: '1st Semester', value: SemesterEnum.FIRST },
    { label: '2nd Semester', value: SemesterEnum.SECOND },
    // { label: '3rd Semester', value: SemesterEnum.THIRD },
  ]);
  facultiesOptions = signal<IFaculty[]>([]);
  departmentsOptions = signal<IDepartment[]>([]);

  form = new FormGroup({
    session: new FormControl<string>('', Validators.required),
    semester: new FormControl<string>('', Validators.required),
    admissionYear: new FormControl<string>('', Validators.required),
    courseTitle: new FormControl<string>('', Validators.required),
    courseCode: new FormControl<ICourse | string>('', Validators.required),
    courseCordinator: new FormControl<string>('', Validators.required),
    faculty: new FormControl<IFaculty | null>(null, Validators.required),
    department: new FormControl<IDepartment | null>(null, Validators.required),
    level: new FormControl<string>('', Validators.required),
    courseLoad: new FormControl<number>(1, Validators.required),
  });

  ngOnInit(): void {
    if (this.courseId) this.getCourse();
    else this.loadUserSchool();

    this.configureFormPropertiesToDisableOrEnable();
  }

  get getCourseTemplate() {
    return { ...this.form.getRawValue(), school: this.school() };
  }

  loadUserSchool() {
    const { school } = this.authService.activeAccount()!;

    this.schoolService.getSchoolById(school!._id).subscribe({
      next: (resp) => {
        const { _id } = resp.data;
        this.school.set(resp.data);
        if (resp.status) this.getFaculties(_id);
      },
    });
  }

  configureFormPropertiesToDisableOrEnable() {
    if (this.isNew && !this.courseId) {
      this.form.enable();
      this.form.get('school')?.disable();
      this.form.get('courseTitle')?.disable();
      this.form.get('courseCordinator')?.disable();
      this.form.get('courseLoad')?.disable();

      // Fetch course codes if its a new result you are creating. Listen
      // once — subscribing per search stacked a listener for every keystroke.
      this.getCourseCodes();
      this.courseCodeListener();
    } else {
      this.form.get('school')?.disable();
      this.form.get('level')?.disable();
      this.form.get('semester')?.disable();
      this.form.get('courseCode')?.disable();
      this.form.get('courseTitle')?.disable();
      this.form.get('courseCordinator')?.disable();
      this.form.get('courseLoad')?.disable();
    }
  }

  getCourseCodes(params?: Partial<ICourseQuery>) {
    this.searchingCourseCodes.set(true);
    this.courseService
      .getCourses(params)
      .pipe(
        map((res) => {
          const courses = res.data['courses'];
          return courses;
        }),
        finalize(() => this.searchingCourseCodes.set(false))
      )
      .subscribe({
        next: (courses: ICourse[]) => {
          // Code AND title: people look a course up by either.
          const mappedCourses = courses.map((course) => ({
            label: `${course.courseCode} — ${course.courseTitle}`,
            value: course,
          }));
          this.courses.set(mappedCourses);
        },
      });
  }

  /**
   * A course found by its code or its title. A lecturer creates results for
   * their own department's courses only, whichever department the students
   * are in (2026-12-26). A Course Advisor imports their class's past
   * results, which can be for any department's course.
   */
  findCourseByCourseCode(searchTerm: string) {
    this.getCourseCodes({
      search: searchTerm,
      ...(this.isCourseAdvisor ? { scope: 'school' as const } : {}),
    });
  }

  courseCodeListener() {
    this.form
      .get('courseCode')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (selectedCourse: ICourse | string | null) => {
          const { courseTitle, courseLoad, assignedTo, _id, level, semester } =
            selectedCourse! as ICourse;
          this.selectedCourseId.set(_id ?? null);
          this.noWeight.set(this.weightProblem(selectedCourse as ICourse));

          const courseCordinator = assignedTo
            ? `${assignedTo?.firstname} ${assignedTo?.lastname}`
            : '';

          // Level and semester belong to the course, exactly as when the
          // page is opened from a course card. Left free, a 1st-semester
          // course could be created as a 2nd-semester result — which also
          // slipped past the duplicate check (it keys on semester).
          this.form.patchValue({
            courseTitle,
            courseLoad,
            courseCordinator,
            level,
            semester,
          });
          this.form.get('level')?.disable();
          this.form.get('semester')?.disable();

          this.router.navigate([], {
            queryParams: { courseId: _id },
            queryParamsHandling: 'merge',
          });
        },
      });
  }

  getCourse(): void {
    this.courseService.getCourse(this.courseId).subscribe({
      next: (res) => {
        if (res.status) {
          const {
            courseTitle,
            courseCode,
            courseLoad,
            assignedTo,
            faculty,
            department,
            level,
            semester,
          } = res.data;
          this.noWeight.set(this.weightProblem(res.data));
          this.selectedCourseId.set(res.data._id ?? this.courseId);

          const courseCordinator = assignedTo
            ? `${assignedTo?.firstname} ${assignedTo?.lastname}`
            : '';

          this.form.patchValue({
            courseTitle,
            courseCode,
            courseCordinator,
            level,
            semester,
            courseLoad,
            faculty: faculty,
            department: department,
          });

          this.loadUserSchool();
        }
      },
    });
  }

  getFaculties(event: MatSelectChange | string): void {
    const schoolId =
      typeof event === 'string' ? event : (event.value as ISchool)._id;

    this.store.dispatch(loadFaculties({ schoolId }));
    this.store
      .select(facultiesSelector)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (faculties) => {
          this.facultiesOptions.set(faculties);
          if (typeof event === 'string') {
            const faculty = this.form.get('faculty')?.value as IFaculty;
            if (faculty) this.getDepartments(faculty._id);
          }
        },
      });
  }

  /**
   * A new faculty clears the department. Left alone, the course's own
   * department stayed in the form — invisible, since it is not in the new
   * faculty's list — and the result was created for it (2026-12-10).
   */
  onFacultyChange(event: MatSelectChange): void {
    this.form.get('department')?.setValue(null);
    this.getDepartments(event);
  }

  getDepartments(event: MatSelectChange | string): void {
    const facultyId =
      typeof event === 'string' ? event : (event.value as IFaculty)._id;

    this.store.dispatch(loadDepartments({ facultyId }));
    this.store
      .select(departmentsSelector)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (departments) => this.departmentsOptions.set(departments),
      });
  }

  cancel(): void {
    this.location.back();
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

  compareFacultyFn(faculty1: IFaculty, faculty2: IFaculty) {
    return faculty1 && faculty2
      ? faculty1._id === faculty2._id
      : faculty1 === faculty2;
  }

  compareDepartmentFn(department1: IDepartment, department2: IDepartment) {
    return department1 && department2
      ? department1._id === department2._id
      : department1 === department2;
  }

  /** The course has no scoring weight: what to say, and who sets it. */
  private weightProblem(course: ICourse | null | undefined): string | null {
    if (!course || typeof course !== 'object') return null;
    if (readPattern(course.scoringPattern)) return null;
    const code = course.courseCode || 'This course';
    const coordinator = course.assignedTo
      ? [course.assignedTo.firstname, course.assignedTo.lastname]
          .filter(Boolean)
          .join(' ')
      : '';
    return coordinator
      ? `${code} has no scoring weight yet, so its result cannot be created. ${coordinator}, its course coordinator, sets it under Settings.`
      : `${code} has no scoring weight yet, so its result cannot be created. Ask your Head of Department to assign it a course coordinator, who sets it.`;
  }

  submit(): void {
    // A double-click lands both clicks before the button re-renders as
    // disabled; the second POST then 409s beside the success toast.
    if (this.isLoading()) return;

    const noWeight = this.noWeight();
    if (noWeight) {
      this.toast.showNotification('error', 'No scoring weight', noWeight);
      return;
    }

    const {
      session,
      admissionYear,
      semester,
      department,
      level,
      faculty,
      courseCordinator,
      courseCode,
    } = this.form.getRawValue();

    if (!faculty || !department) {
      this.toast.showNotification(
        'error',
        'Invalid Result Details',
        'Ensure all fields are filled'
      );
      return;
    }

    // A lecturer's result goes to the course's coordinator next, so it
    // cannot start without one. The field is read-only here, so say who can
    // fix it rather than asking the lecturer to fill it in.
    if (!courseCordinator && !this.isCourseAdvisor) {
      this.toast.showNotification(
        'error',
        'No Course Coordinator',
        'This course has no Course Coordinator yet. Ask your Head of Department to assign one before creating its result.'
      );
      return;
    }

    this.isLoading.set(true);
    const payload: ICreateResult = {
      course: this.selectedCourseId() || (courseCode as ICourse)?._id!,
      session: session || '',
      admissionYear: admissionYear || '',
      level: level || '',
      semester: semester || '',
      school: this.school()?._id!,
      department: department?._id,
      faculty: faculty?._id,
      status: ResultStatusEnum.DRAFT,
    };

    this.resultService
      .createResult(payload)
      .pipe(finalize(() => this.isLoading.set(false)))
      .subscribe({
        next: (resp) => {
          if (resp.status) {
            this.toast.showNotification(
              'success',
              'Result Created',
              'Your result has been created successfully'
            );
            this.router.navigate(['/my-result/upload-result'], {
              queryParams: { resultId: resp.data._id },
            });
          }
        },
      });
  }
}
