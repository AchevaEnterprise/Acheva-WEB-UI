import {
  IDepartment,
  IFaculty,
  ISchool,
  LevelsEnum,
} from '../../../@core/models/school.model';

export interface IStudent {
  _id: string;
  fullName: string;
  registrationNumber: string;
  faculty: IFaculty | string;
  department: IDepartment | string;
  school: ISchool | string;
  email: string;
  session: string;
  level: string;
  accountType: 'STUDENT';
  emailVerified: boolean;
  /** false = withdrawn/suspended (read-only, skipped by registration). */
  isActive?: boolean;
  deactivatedAt?: string | null;
  /**
   * From the look-up by registration number: the advisor's student today, or
   * one from a set they once advised, whose record is there to read only.
   */
  advisedAs?: 'CURRENT' | 'PAST';
}

export interface ICreateStudent {
  fullName: string;
  registrationNumber: string;
}

export interface IStudentGrade {
  _id?: string;
  registrationNumber: string;
  fullName: string;
  test: number;
  lab: number;
  exam: number;
  total: number;
  grade: string;
  status: string;
  isEdited?: boolean;
  /** Set when the score was replaced through the moderation workflow. */
  moderated?: boolean;
  /** Corrected through Result Correction after it was published (2026-12-09). */
  corrected?: boolean;
  /**
   * Set when a CA unregistered this elective during post-publish
   * reconciliation. The entry is excluded from GPA, transcripts and the
   * carry-over ledger but is never deleted — without a chip it looks like an
   * ordinary score that silently stopped counting.
   */
  voided?: boolean;
  voidedReason?: string | null;
  /**
   * Parts recorded as missing — a lost exam script, test or lab score,
   * counted as 0 (2026-12-09). A missing exam makes the grade F.
   */
  missingMarks?: string[];
}

export interface IStudentQuery {
  school: string;
  department: string;
  level: string;
}

/** Response from GET `/students/school/academic-flags`. */
export interface IStudentAcademicFlags {
  studentIdsWithFailedCourses: string[];
}

/** What `POST /lecturers/students/import` actually did with the file. */
export interface IStudentImportSummary {
  readonly newStudentsCount: number;
  readonly updatedStudentsCount: number;
  readonly skippedCount?: number;
  readonly conflicts: ReadonlyArray<{
    readonly registrationNumber?: string;
    readonly reason?: string;
  }>;
}

export interface IStudentPerformance {
  _id: string;
  courseCode: string;
  total: number;
}

export interface StudentResultType {
  _id: string;
  test: number;
  lab: number;
  exam: number;
  total: number;
  grade: string;
  status: string;
  courseLoad: number;
  courseCode: string;
  /** Set when the score was replaced through the moderation workflow. */
  moderated?: boolean;
  /** Corrected through Result Correction after it was published (2026-12-09). */
  corrected?: boolean;
  /** Parts recorded as missing (a lost script or score), counted as 0. */
  missingMarks?: string[];
}

export interface IStudentResult {
  gpa: number;
  results: StudentResultType[];
}

export interface IStudentAnalytics {
  results: number;
  departmentalDues: number;
  hasPaidDues: boolean;
}

export interface IResultEntry {
  resultId: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  test: number;
  lab: number;
  exam: number;
  total: number;
  grade: string;
  status: string;
}

export interface IStudentSessionsResult {
  session: string;
  level: LevelsEnum;
  entries: IResultEntry[];
}
