import { Component, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { finalize, forkJoin, Subscription } from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import {
  LevelsEnum,
  SemesterEnum,
} from '../../../../@core/models/school.model';
import { BackButtonComponent } from '../../../../@shared/components/back-button/back-button.component';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { ResultsService } from '../../../result-management/services/results.service';
import {
  IResultSessions,
  ResultListComponent,
} from '../../components/result-list/result-list.component';
import { ResultPreviewComponent } from '../../components/result-preview/result-preview.component';
import { ResultViewComponent } from '../../components/result-view/result-view.component';
import {
  IStudent,
  IStudentResult,
  StudentResultType,
} from '../../models/student.model';
import { StudentService } from '../../services/student.service';
import { studentLookupMessage } from '../../utils/student-lookup-message';

export interface IStudentResultSemesterRecords {
  firstSemsterResult: IStudentResult | null;
  secondSemesterResult: IStudentResult | null;
}

@Component({
  selector: 'app-student-result',
  imports: [
    ResultListComponent,
    ResultViewComponent,
    ResultPreviewComponent,
    BackButtonComponent,
    EmptyStateComponent,
    SkeletonTableComponent,
  ],
  templateUrl: './student-result.component.html',
  styleUrl: './student-result.component.scss',
})
export class StudentResultComponent implements OnInit {
  private readonly studentService = inject(StudentService);
  private readonly resultService = inject(ResultsService);
  private readonly route = inject(ActivatedRoute);

  GPA = signal<number>(0);
  preview = signal<StudentResultType[]>([]);
  semester = signal<SemesterEnum>(SemesterEnum.FIRST);
  student = signal<IStudent | null>(null);
  /** Why the student could not be opened, in words for the page. */
  lookupError = signal('');

  results = signal<IStudentResultSemesterRecords>({
    firstSemsterResult: null,
    secondSemesterResult: null,
  });

  loading = signal(false);

  filter = signal({
    session: '',
    level: LevelsEnum.YEAR_ONE,
  });

  /** The result request in flight, dropped when a newer one goes out. */
  private request?: Subscription;
  /** The semester whose scores are on screen. */
  private shown = SemesterEnum.FIRST;

  constructor() {
    keepFresh(() => {
      if (this.filter().session) this.getResult(true);
    });
  }

  ngOnInit(): void {
    this.getStudent();
  }

  getStudent() {
    const regNo = this.route.snapshot.paramMap.get('regNo')!;

    this.studentService.getStudentByRegNo(regNo).subscribe({
      next: (resp) => {
        this.student.set(resp.data);
      },
      error: (err: unknown) => this.lookupError.set(studentLookupMessage(err)),
    });
  }

  getResult(quiet = false) {
    const loud = !quiet || this.loading();
    this.request?.unsubscribe();
    if (loud) this.loading.set(true);
    const { session, level } = this.filter();
    const { _id } = this.student()!;

    const semesterResults = [
      this.resultService.getStudentResult(
        _id,
        level,
        session,
        SemesterEnum.FIRST
      ),
      this.resultService.getStudentResult(
        _id,
        level,
        session,
        SemesterEnum.SECOND
      ),
    ];

    this.request = forkJoin(semesterResults)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ([firstSemesterResult, secondSemesterResult]) => {
          // Opening a level shows its first semester; a refresh keeps the
          // semester being read.
          if (loud) this.shown = SemesterEnum.FIRST;
          const { gpa, results } =
            this.shown === SemesterEnum.SECOND
              ? secondSemesterResult.data
              : firstSemesterResult.data;
          this.GPA.set(gpa);
          this.preview.set(results);

          this.results.update((results) => {
            results.firstSemsterResult = firstSemesterResult.data;
            results.secondSemesterResult = secondSemesterResult.data;

            return results;
          });
        },
        error: () => undefined,
      });
  }

  viewResult(sessionData: IResultSessions) {
    const { session, level } = sessionData;
    this.filter.update((filter) => {
      filter.session = session;
      filter.level = level;

      return filter;
    });

    this.getResult();
  }

  getSemesterResult(
    studentResult: IStudentResult & { semester: SemesterEnum }
  ) {
    const { gpa, results, semester } = studentResult;
    this.GPA.set(gpa);
    this.semester.set(semester);
    this.shown = semester;
    this.preview.set(results);
  }
}
