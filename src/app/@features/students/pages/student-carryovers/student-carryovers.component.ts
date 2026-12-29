import { TitleCasePipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize } from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import { LevelsEnum } from '../../../../@core/models/school.model';
import { BackButtonComponent } from '../../../../@shared/components/back-button/back-button.component';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { StatusBadgeComponent } from '../../../../@shared/components/status-badge/status-badge.component';
import { ResultsService } from '../../../result-management/services/results.service';
import { IStudent, IStudentSessionsResult } from '../../models/student.model';
import { StudentService } from '../../services/student.service';
import { studentLookupMessage } from '../../utils/student-lookup-message';
import { FeaturesService } from '../../../../@core/features/features.service';

export interface ICarryoverRow {
  resultId: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  /** Numeric level e.g. `"100"` (matches `LevelsEnum` values). */
  level: string;
  session: string;
  test: number;
  lab: number;
  exam: number;
  total: number;
  grade: string;
  status: string;
}

@Component({
  selector: 'app-student-carryovers',
  imports: [
    TitleCasePipe,
    BackButtonComponent,
    ButtonComponent,
    EmptyStateComponent,
    SkeletonTableComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './student-carryovers.component.html',
  styleUrl: './student-carryovers.component.scss',
})
export class StudentCarryoversComponent implements OnInit {
  private readonly studentService = inject(StudentService);
  private readonly resultsService = inject(ResultsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly features = inject(FeaturesService);
  /** Moderation is a feature a university can switch off (white-label §7). */
  readonly moderationOn = computed(() => this.features.allows('moderation'));

  loading = signal(true);
  student = signal<IStudent | null>(null);
  /** Only the student's advisor today raises a moderation, never a past one. */
  readonly canModerate = computed(
    () => this.moderationOn() && this.student()?.advisedAs !== 'PAST'
  );
  /** Why the student could not be opened, in words for the page. */
  lookupError = signal('');
  carryovers = signal<ICarryoverRow[]>([]);

  constructor() {
    keepFresh(() => this.load());
  }

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    const regNo = this.route.snapshot.paramMap.get('regNo');
    if (!regNo) {
      this.loading.set(false);
      return;
    }

    this.studentService.getStudentByRegNo(regNo).subscribe({
      next: (resp) => {
        this.lookupError.set('');
        this.student.set(resp.data);
        this.resultsService
          .getStudentResultsBySessions(resp.data._id)
          .pipe(finalize(() => this.loading.set(false)))
          .subscribe({
            next: (sessions) => {
              const rows: ICarryoverRow[] = [];
              for (const block of sessions.data as IStudentSessionsResult[]) {
                const level = this.normalizeLevel(block.level);
                for (const entry of block.entries) {
                  if (entry.status?.toLowerCase() !== 'fail') continue;
                  rows.push({
                    resultId: entry.resultId,
                    courseId: entry.courseId,
                    courseCode: entry.courseCode,
                    courseTitle: entry.courseTitle ?? entry.courseCode,
                    level,
                    session: block.session,
                    test: entry.test,
                    lab: entry.lab,
                    exam: entry.exam,
                    total: entry.total,
                    grade: entry.grade,
                    status: entry.status,
                  });
                }
              }
              this.carryovers.set(rows);
            },
            // The list on screen stays when it could not be read again.
            error: () => undefined,
          });
      },
      error: (err: unknown) => {
        if (this.student()) return;
        this.lookupError.set(studentLookupMessage(err));
        this.loading.set(false);
      },
    });
  }

  private normalizeLevel(raw: LevelsEnum | string): string {
    return String(raw).trim().replace(/L$/i, '');
  }

  moderate(row: ICarryoverRow): void {
    const regNo = this.route.snapshot.paramMap.get('regNo');
    if (!regNo) return;
    void this.router.navigate(['/students', regNo, 'moderate', row.courseId], {
      queryParams: { resultId: row.resultId },
    });
  }

  trackRow(_i: number, row: ICarryoverRow): string {
    return `${row.resultId}-${row.courseId}`;
  }
}
