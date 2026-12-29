/** Mirrors `acheva-nestjs/src/registration` + `src/curriculum`. */

export enum RegistrationStatus {
  ACTIVE = 'ACTIVE',
  PENDING_CA_APPROVAL = 'PENDING_CA_APPROVAL',
  NEEDS_ATTENTION = 'NEEDS_ATTENTION',
}

export enum RegistrationEntryType {
  COMPULSORY = 'COMPULSORY',
  ELECTIVE = 'ELECTIVE',
  SIWES = 'SIWES',
  CARRYOVER = 'CARRYOVER',
}

export enum RegistrationEntryStatus {
  REGISTERED = 'REGISTERED',
  DROPPED = 'DROPPED',
}

export interface IRegistrationEntry {
  readonly _id: string;
  readonly course: string;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly units: number;
  readonly type: RegistrationEntryType;
  readonly status: RegistrationEntryStatus;
  readonly source: string;
  readonly electiveGroup: string | null;
  readonly carriedFromSession: string | null;
  readonly note: string | null;
  readonly droppedReason: string | null;
  /**
   * Dropped because the school excused the student from the exam. No grade,
   * no CGPA impact — but the course stays outstanding and comes back as a
   * fresh registration, never a carry-over.
   */
  readonly excused?: boolean;
  readonly excusedAt?: string | null;
  /**
   * Pushed to a later session: carry-overs come first and the engine stops
   * at 24 units (2026-12-13). Owed until passed, registered for them again.
   */
  readonly deferred?: boolean;
  readonly deferredToSession?: string | null;
}

/** A course the student was excused from and must still take. */
export interface IOutstandingExcusedCourse {
  readonly courseId: string;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly units: number;
  readonly courseSemester: string;
  /** The type it will return as — never CARRYOVER. */
  readonly originalType: RegistrationEntryType;
  /** Excused from the exam, or pushed for lack of room (2026-12-13). */
  readonly owedBecause?: 'EXCUSED' | 'DEFERRED';
  readonly excusedInSession: string;
  readonly excusedInLevel: string;
  readonly excusedAt: string | null;
}

export interface IUnplacedCarryOver {
  readonly course: string;
  readonly courseCode: string;
  readonly units: number;
  readonly failedInSession: string | null;
  readonly reason: string;
  readonly suggestions: string[];
}

export interface IRegistrationStudent {
  readonly _id: string;
  readonly fullName: string;
  readonly registrationNumber: string;
  /** The department option they chose, by name, and its id. */
  readonly programmeOption?: string | null;
  readonly programmeOptionId?: string | null;
}

export interface ICourseRegistration {
  readonly _id: string;
  readonly student: IRegistrationStudent | string;
  readonly session: string;
  readonly semester: string;
  readonly level: string;
  readonly entries: IRegistrationEntry[];
  readonly totalUnits: number;
  readonly nonSiwesUnits: number;
  readonly status: RegistrationStatus;
  readonly overloadApproval: { approvedBy: string; approvedAt: string } | null;
  readonly unplacedCarryOvers: IUnplacedCarryOver[];
  readonly decisionTrace: string[];
  readonly createdAt: string;
}

/** One semester of `GET /registrations/student/:studentId`: what the list shows. */
export interface IStudentRegistration extends Pick<
  ICourseRegistration,
  '_id' | 'session' | 'semester' | 'level' | 'status' | 'totalUnits'
> {
  readonly entries: IStudentRegistrationEntry[];
}

export type IStudentRegistrationEntry = Pick<
  IRegistrationEntry,
  | '_id'
  | 'courseCode'
  | 'courseTitle'
  | 'units'
  | 'type'
  | 'status'
  | 'carriedFromSession'
  | 'droppedReason'
  | 'excused'
  | 'deferred'
  | 'deferredToSession'
>;

export interface IRunReport {
  readonly batchId: string;
  readonly cohortSize: number;
  readonly registered: number;
  readonly pendingApproval: number;
  readonly needsAttention: number;
  readonly skippedExisting: number;
  readonly errors: string[];
}

export interface IOutstandingCarryOver {
  readonly courseId: string;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly units: number;
  readonly courseSemester: string;
  readonly failedInSession: string;
  readonly failedInLevel: string;
  readonly attempts: number;
}

export interface IStudentCgpa {
  readonly cgpa: number | null;
  readonly totalUnits: number;
  readonly sessions: ReadonlyArray<{
    session: string;
    gpa: number;
    units: number;
  }>;
}

export interface ICurriculumEntry {
  readonly _id: string;
  readonly course: {
    _id: string;
    courseCode: string;
    courseTitle: string;
  };
  readonly units: number;
  readonly courseType: 'COMPULSORY' | 'ELECTIVE' | 'SIWES';
  readonly electiveGroup: string | null;
  readonly groupMinRequired: number | null;
  readonly level: string;
  readonly semester: string;
  /** The department options the course is for; empty is every student. */
  readonly options?: readonly string[];
  readonly optionNames?: readonly string[];
}

export interface ICurriculumImportReport {
  readonly rowsReceived: number;
  readonly entriesCreated: number;
  readonly entriesUpdated: number;
  readonly coursesCreated: number;
  readonly blockIssues: ReadonlyArray<{
    department: string;
    level: string;
    semester: string;
    issue: string;
  }>;
  readonly rowErrors: string[];
  /**
   * Semesters not imported: their compulsory courses and required electives
   * come to more than their minimum (2026-12-13). Importing again with
   * `raiseMinimums` raises each and imports them.
   */
  readonly minimumsBelowRequired?: ReadonlyArray<{
    department: string;
    level: string;
    semester: string;
    currentMinimum: number;
    requiredMinimum: number;
  }>;
  readonly minimumsRaised?: ReadonlyArray<{
    department: string;
    level: string;
    semester: string;
    from: number;
    to: number;
  }>;
}

export interface IElectiveReview {
  readonly _id: string;
  readonly student: IRegistrationStudent | string;
  readonly courseCode: string;
  readonly units: number;
  readonly session: string;
  readonly level: string;
  /**
   * Outcome kinds (FAILED / LOW_GRADE) are decided KEEP vs UNREGISTER.
   * Mismatch kinds — the student sat something they were not registered for
   * — are decided APPROVE vs REJECT, and are never applied automatically.
   */
  readonly kind:
    | 'FAILED'
    | 'LOW_GRADE'
    | 'ELECTIVE_MISMATCH'
    | 'UNREGISTERED_WRITE'
    | 'DROPPED_WRITE'
    /**
     * Sat a course in a semester they hold no registration for (2026-12-12:
     * registration is compulsory). The result is hidden from the student
     * until the advisor registers it or declines it.
     */
    | 'NOT_REGISTERED';
  /** ELECTIVE_MISMATCH — the registered course the student did not write. */
  readonly relatedCourseCode?: string | null;
  readonly electiveGroup?: string | null;
  readonly grade: string;
  readonly total: number;
  readonly status:
    | 'PENDING'
    | 'KEPT'
    | 'UNREGISTERED'
    | 'APPROVED'
    | 'REJECTED';
  readonly createdAt?: string;
  /** CGPA with the grade counted vs. projected if unregistered. */
  readonly currentCgpa?: number | null;
  readonly projectedCgpa?: number | null;
  /** Populated on the recently-decided list only — drives the undo panel. */
  readonly decidedAt?: string | null;
  readonly decidedBy?: { firstname: string; lastname: string } | string | null;
  readonly note?: string | null;
}
