import { DecimalPipe, TitleCasePipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize, firstValueFrom, Subscription } from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import {
  IDepartment,
  LevelsEnum,
  SemesterEnum,
} from '../../../../@core/models/school.model';
import { missingMarksLabel } from '../../../../@core/utility/missing-marks';
import {
  EntryNotesComponent,
  IEntryNotesData,
} from '../../../../@shared/components/entry-notes/entry-notes.component';
import { BackButtonComponent } from '../../../../@shared/components/back-button/back-button.component';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonComponent } from '../../../../@shared/components/skeleton/skeleton.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { StatusBadgeComponent } from '../../../../@shared/components/status-badge/status-badge.component';
import { ToastService } from '../../../../@core/utility/toast.service';
import { ResultsService } from '../../../result-management/services/results.service';
import { AiInsightCardComponent } from '../../components/ai-insight-card/ai-insight-card.component';
import { StudentStatCardComponent } from '../../components/student-stat-card/student-stat-card.component';
import {
  IStudent,
  IStudentResult,
  IStudentSessionsResult,
  StudentResultType,
} from '../../models/student.model';
import { StudentService } from '../../services/student.service';
import { studentLookupMessage } from '../../utils/student-lookup-message';
import { TranscriptExportService } from '../../../transcript/export/transcript-export.service';
import { FeaturesService } from '../../../../@core/features/features.service';

interface LevelTab {
  value: LevelsEnum;
  label: string;
}

@Component({
  selector: 'app-student-profile',
  imports: [
    TitleCasePipe,
    DecimalPipe,
    MatIconModule,
    MatSelectModule,
    BackButtonComponent,
    ButtonComponent,
    EmptyStateComponent,
    SkeletonComponent,
    SkeletonTableComponent,
    StatusBadgeComponent,
    StudentStatCardComponent,
    AiInsightCardComponent,
  ],
  templateUrl: './student-profile.component.html',
  styleUrl: './student-profile.component.scss',
})
export class StudentProfileComponent implements OnInit {
  private readonly studentService = inject(StudentService);
  private readonly resultsService = inject(ResultsService);
  private readonly toastService = inject(ToastService);
  private readonly transcriptService = inject(TranscriptExportService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);

  // ── Template constants ─────────────────────────────────────────────────────
  readonly SemesterEnum = SemesterEnum;
  readonly levelTabs: LevelTab[] = [
    { value: LevelsEnum.YEAR_ONE, label: '100LVL' },
    { value: LevelsEnum.YEAR_TWO, label: '200LVL' },
    { value: LevelsEnum.YEAR_THREE, label: '300LVL' },
    { value: LevelsEnum.YEAR_FOUR, label: '400LVL' },
    { value: LevelsEnum.YEAR_FIVE, label: '500LVL' },
    { value: LevelsEnum.YEAR_SIX, label: '600LVL' },
  ];

  // ── State ──────────────────────────────────────────────────────────────────
  loadingStudent = signal(true);
  loadingResults = signal(false);
  downloadingTranscript = signal(false);
  private readonly features = inject(FeaturesService);
  /** The academic record PDF is a feature a university can switch off (white-label §7). */
  readonly transcriptsOn = computed(() => this.features.allows('transcripts'));
  readonly registrationOn = computed(() =>
    this.features.allows('registration')
  );

  student = signal<IStudent | null>(null);
  /** Why the student could not be opened, in words for the page. */
  lookupError = signal('');
  /** Per-level → session map populated by `getStudentResultsBySessions`. */
  sessionsByLevel = signal<Map<LevelsEnum, IStudentSessionsResult>>(new Map());

  activeLevel = signal<LevelsEnum>(LevelsEnum.YEAR_ONE);
  activeSemester = signal<SemesterEnum>(SemesterEnum.FIRST);

  semesterResults = signal<StudentResultType[]>([]);
  /** GPA of the level/semester currently selected in the tabs. */
  gpa = signal<number>(0);
  /** Cumulative GPA across the student's whole record. */
  cgpa = signal<string | null>(null);

  // ── Derived view-model bits ────────────────────────────────────────────────
  departmentName = computed<string>(() => {
    const dept = this.student()?.department;
    return typeof dept === 'object' && dept !== null
      ? (dept as IDepartment).name
      : '';
  });

  levelLabel = computed<string>(() => {
    const lvl = this.student()?.level;
    return lvl ? `${lvl}LVL` : '';
  });

  /** Session string used in the header chip. */
  studentSession = computed<string>(() => this.student()?.session ?? '');

  /** Count of failed courses across all loaded sessions. Drives the
   *  Carryover Warning insight. */
  carryoverCount = computed<number>(() => {
    let count = 0;
    for (const session of this.sessionsByLevel().values()) {
      for (const entry of session.entries) {
        if (entry.status?.toLowerCase() === 'fail') count++;
      }
    }
    return count;
  });

  carryoverDescription = computed<string>(() => {
    const count = this.carryoverCount();
    if (count === 0)
      return 'No outstanding courses. Student is up to date with their results.';
    return `${count} course${count > 1 ? 's' : ''} still pending. Failure to clear may delay graduation.`;
  });

  unitLoadCurrent = computed<number>(() => {
    return this.semesterResults().reduce(
      (sum, r) => sum + (Number(r.courseLoad) || 0),
      0
    );
  });

  coursesEnrolled = computed<number>(() => {
    let total = 0;
    for (const session of this.sessionsByLevel().values()) {
      total += session.entries.length;
    }
    return total;
  });

  /** The semester table's request in flight, dropped when a newer one goes out. */
  private resultsRequest?: Subscription;

  // ── Lifecycle ──────────────────────────────────────────────────────────────
  constructor() {
    keepFresh(() => this.fetchStudent(true));
  }

  ngOnInit(): void {
    this.fetchStudent();
  }

  // ── Data fetching ──────────────────────────────────────────────────────────
  /** Quiet: the same level and semester again, over what is on screen. */
  private fetchStudent(quiet = false): void {
    const regNo = this.route.snapshot.paramMap.get('regNo');

    if (!regNo) {
      this.loadingStudent.set(false);
      return;
    }

    this.studentService
      .getStudentByRegNo(regNo)
      .pipe(finalize(() => this.loadingStudent.set(false)))
      .subscribe({
        next: (resp) => {
          const first = !this.student();
          this.lookupError.set('');
          this.student.set(resp.data);
          if (first) {
            this.activeLevel.set(this.resolveDefaultLevel(resp.data.level));
          }
          this.fetchSessionsAndResults(quiet && !first);
          this.fetchCgpa();
        },
        error: (err: unknown) => {
          if (this.student()) return;
          this.lookupError.set(studentLookupMessage(err));
        },
      });
  }

  /** Is this part of the score marked missing (a lost script or score)? */
  partMissing(
    result: StudentResultType,
    part: 'TEST' | 'LAB' | 'EXAM'
  ): boolean {
    return (result.missingMarks ?? []).includes(part);
  }

  missingTitle(result: StudentResultType): string {
    return `${missingMarksLabel(result.missingMarks)} — open for details`;
  }

  /** A Missing or Moderated tag: the old score, who did what and when. */
  openNotes(result: StudentResultType): void {
    const data: IEntryNotesData = { entryId: result._id };
    this.dialog.open(EntryNotesComponent, {
      width: '36rem',
      maxWidth: '95vw',
      data,
    });
  }

  /**
   * Loads the per-level sessions map (used to populate the level tabs and
   * derive carryover counts) and the active semester table in parallel.
   */
  private fetchSessionsAndResults(quiet = false): void {
    const studentId = this.student()?._id;
    if (!studentId) return;

    this.resultsService.getStudentResultsBySessions(studentId).subscribe({
      next: (resp) => {
        const map = new Map<LevelsEnum, IStudentSessionsResult>();
        for (const session of resp.data) {
          map.set(session.level, session);
        }
        this.sessionsByLevel.set(map);
        this.fetchActiveSemesterResults(quiet);
      },
      error: () => undefined,
    });
  }

  private fetchActiveSemesterResults(quiet = false): void {
    const loud = !quiet || this.loadingResults();
    this.resultsRequest?.unsubscribe();
    const studentId = this.student()?._id;
    const session = this.sessionsByLevel().get(this.activeLevel())?.session;
    if (!studentId || !session) {
      this.semesterResults.set([]);
      this.gpa.set(0);
      return;
    }

    if (loud) this.loadingResults.set(true);
    this.resultsRequest = this.resultsService
      .getStudentResult(
        studentId,
        this.activeLevel(),
        session,
        this.activeSemester()
      )
      .pipe(finalize(() => this.loadingResults.set(false)))
      .subscribe({
        next: (resp: { data: IStudentResult }) => {
          this.semesterResults.set(resp.data?.results ?? []);
          this.gpa.set(resp.data?.gpa ?? 0);
        },
        error: () => undefined,
      });
  }

  private fetchCgpa(): void {
    const studentId = this.student()?._id;
    if (!studentId) return;

    this.studentService.getStudentCGPA(studentId).subscribe({
      next: (resp) => this.cgpa.set(resp.data?.cgpa ?? null),
      error: () => undefined,
    });
  }

  /** Falls back to 100 level if the student record has no level set. */
  private resolveDefaultLevel(level: string | undefined): LevelsEnum {
    const match = this.levelTabs.find((t) => t.value === level);
    return match ? match.value : LevelsEnum.YEAR_ONE;
  }

  // ── User actions ───────────────────────────────────────────────────────────
  setLevel(level: LevelsEnum): void {
    if (this.activeLevel() === level) return;
    this.activeLevel.set(level);
    this.fetchActiveSemesterResults();
  }

  setSemester(semester: SemesterEnum): void {
    if (this.activeSemester() === semester) return;
    this.activeSemester.set(semester);
    this.fetchActiveSemesterResults();
  }

  /**
   * Future: navigates to the carryover detail page where the CA can pick a
   * failed course to moderate. The destination is built in a later phase.
   */
  openCarryovers(): void {
    if (this.carryoverCount() === 0) return;
    const regNo = this.route.snapshot.paramMap.get('regNo');
    if (!regNo) return;
    void this.router.navigate(['/students', regNo, 'carryovers']);
  }

  // ── Stubs for future features (kept here so the next phases can plug in
  //    without touching the template) ─────────────────────────────────────────
  editProfile(): void {
    this.notifyComingSoon(
      'Editing student profiles will be available shortly.'
    );
  }

  toggleDeactivate(): void {
    this.notifyComingSoon('Activate / deactivate is not yet enabled.');
  }

  /**
   * The student's whole published record as one PDF, carrying a serial and QR
   * that resolve to the public verifier.
   *
   * Issue and download are one action: the serial is minted for a copy that is
   * about to exist, and the response carries the exact snapshot it vouches
   * for — so the file written here is the file the verifier will show. A
   * preview would mint nothing, which is why nothing previews.
   */
  async downloadTranscript(): Promise<void> {
    const studentId = this.student()?._id;
    if (!studentId || this.downloadingTranscript()) return;

    this.downloadingTranscript.set(true);

    try {
      const response = await firstValueFrom(
        this.transcriptService.issue(studentId)
      );
      const issued = response.data;

      if (issued.transcript.sessions.length === 0) {
        this.toastService.showNotification(
          'warning',
          'Nothing to print yet',
          'This student has no published results, so there is no academic ' +
            'record to issue.'
        );
        return;
      }

      const qrDataUrl = await this.transcriptService.qrDataUrl(
        issued.verifyUrl
      );

      await this.transcriptService.downloadPdf(issued.transcript, {
        serial: issued.serial,
        verifyUrl: issued.verifyUrl,
        qrDataUrl,
      });

      this.toastService.showNotification(
        'success',
        'Academic record issued',
        `Serial ${issued.serial}. Whoever receives it can check it at ` +
          'verify.acheva.app.'
      );
    } catch {
      this.toastService.showNotification(
        'error',
        'Could not issue the record',
        'Something went wrong building the document. Please try again.'
      );
    } finally {
      this.downloadingTranscript.set(false);
    }
  }

  viewRegisteredCourses(): void {
    const regNo = this.route.snapshot.paramMap.get('regNo');
    if (!regNo) return;
    void this.router.navigate(['/students', regNo, 'courses']);
  }

  private notifyComingSoon(message: string): void {
    this.toastService.showNotification('warning', 'Coming soon', message);
  }

  trackEntry(_index: number, entry: StudentResultType): string {
    return entry._id ?? entry.courseCode;
  }
}
