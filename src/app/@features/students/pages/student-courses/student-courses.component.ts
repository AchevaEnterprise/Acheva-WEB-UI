import { NgTemplateOutlet, TitleCasePipe } from '@angular/common';
import { Component, inject, OnInit, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute } from '@angular/router';
import { finalize, Subscription } from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import { LevelsEnum } from '../../../../@core/models/school.model';
import { BackButtonComponent } from '../../../../@shared/components/back-button/back-button.component';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import {
  StatusBadgeComponent,
  StatusBadgeTone,
} from '../../../../@shared/components/status-badge/status-badge.component';
import {
  IStudentRegistration,
  IStudentRegistrationEntry,
  RegistrationEntryStatus,
  RegistrationEntryType,
  RegistrationStatus,
} from '../../../registration/models/registration.model';
import { RegistrationService } from '../../../registration/services/registration.service';
import { IStudent } from '../../models/student.model';
import { StudentService } from '../../services/student.service';
import { studentLookupMessage } from '../../utils/student-lookup-message';

interface ICourseRow {
  id: string;
  code: string;
  title: string;
  units: number;
  type: string;
  /** Where a carry-over came from, or why a course is no longer registered. */
  note: string;
}

interface ISemesterBlock {
  id: string;
  session: string;
  semester: string;
  level: string;
  units: number;
  status: string;
  tone: StatusBadgeTone;
  registered: ICourseRow[];
  dropped: ICourseRow[];
}

/**
 * The courses a student registered, one block per semester. Read only: the
 * Course Registration pages are where an advisor changes them.
 */
@Component({
  selector: 'app-student-courses',
  imports: [
    NgTemplateOutlet,
    TitleCasePipe,
    MatIconModule,
    BackButtonComponent,
    ButtonComponent,
    EmptyStateComponent,
    SkeletonTableComponent,
    StatusBadgeComponent,
  ],
  templateUrl: './student-courses.component.html',
  styleUrl: './student-courses.component.scss',
})
export class StudentCoursesComponent implements OnInit {
  private readonly studentService = inject(StudentService);
  private readonly registrationService = inject(RegistrationService);
  private readonly route = inject(ActivatedRoute);

  loading = signal(true);
  student = signal<IStudent | null>(null);
  /** Why the student could not be opened, in words for the page. */
  lookupError = signal('');
  /** The student opened but their courses did not. */
  coursesFailed = signal(false);
  semesters = signal<ISemesterBlock[]>([]);

  /** The courses request in flight, dropped when a newer one goes out. */
  private request?: Subscription;

  constructor() {
    keepFresh(() => this.loadCourses(true));
  }

  ngOnInit(): void {
    const regNo = this.route.snapshot.paramMap.get('regNo');
    if (!regNo) {
      this.loading.set(false);
      return;
    }

    this.studentService.getStudentByRegNo(regNo).subscribe({
      next: (resp) => {
        this.student.set(resp.data);
        this.loadCourses();
      },
      error: (err: unknown) => {
        this.lookupError.set(studentLookupMessage(err));
        this.loading.set(false);
      },
    });
  }

  loadCourses(quiet = false): void {
    const student = this.student();
    if (!student) return;
    const loud = !quiet || this.loading() || this.coursesFailed();
    this.request?.unsubscribe();
    if (loud) {
      this.loading.set(true);
      this.coursesFailed.set(false);
    }
    this.request = this.registrationService
      .forStudent(student._id)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (resp) => this.semesters.set(resp.data.map(toBlock)),
        error: () => {
          if (loud) this.coursesFailed.set(true);
        },
      });
  }
}

const STATUS: Record<
  RegistrationStatus,
  { label: string; tone: StatusBadgeTone }
> = {
  [RegistrationStatus.ACTIVE]: { label: 'Registered', tone: 'brand' },
  [RegistrationStatus.PENDING_CA_APPROVAL]: {
    label: 'Awaiting approval',
    tone: 'neutral',
  },
  [RegistrationStatus.NEEDS_ATTENTION]: {
    label: 'Needs attention',
    tone: 'negative',
  },
};

const TYPE: Record<RegistrationEntryType, string> = {
  [RegistrationEntryType.COMPULSORY]: 'Compulsory',
  [RegistrationEntryType.ELECTIVE]: 'Elective',
  [RegistrationEntryType.SIWES]: 'SIWES',
  [RegistrationEntryType.CARRYOVER]: 'Carryover',
};

function toBlock(registration: IStudentRegistration): ISemesterBlock {
  const extraYear = registration.level === LevelsEnum.EXCEPTION;
  const rows = (status: RegistrationEntryStatus) =>
    registration.entries
      .filter((entry) => entry.status === status)
      .map((entry) => toRow(entry, extraYear));
  return {
    id: registration._id,
    session: registration.session,
    semester: registration.semester,
    level: extraYear ? 'Extra year' : `${registration.level} Level`,
    units: registration.totalUnits,
    status: STATUS[registration.status].label,
    tone: STATUS[registration.status].tone,
    registered: rows(RegistrationEntryStatus.REGISTERED),
    dropped: rows(RegistrationEntryStatus.DROPPED),
  };
}

function toRow(
  entry: IStudentRegistrationEntry,
  extraYear: boolean
): ICourseRow {
  // In an extra year an elective is a course borrowed to make up the load.
  const borrowed = extraYear && entry.type === RegistrationEntryType.ELECTIVE;
  return {
    id: entry._id,
    code: entry.courseCode,
    title: entry.courseTitle,
    units: entry.units,
    type: borrowed ? 'Borrowed' : TYPE[entry.type],
    note: note(entry),
  };
}

function note(entry: IStudentRegistrationEntry): string {
  if (entry.status === RegistrationEntryStatus.DROPPED) {
    if (entry.excused) return 'Excused from the exam';
    if (entry.deferred) {
      return `Moved to ${entry.deferredToSession ?? 'a later session'}`;
    }
    return entry.droppedReason ?? '';
  }
  return entry.carriedFromSession
    ? `Carried over from ${entry.carriedFromSession}`
    : '';
}
