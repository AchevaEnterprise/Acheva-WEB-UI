/**
 * The DVC sheets as the API sends them (`acheva-nestjs/src/result-submissions`).
 * Every figure is computed by the server and frozen when the Course Advisor
 * sends the sheet; this app only lays them out. A hand-kept copy lives in
 * the management portal — change one, change both.
 */
export type SheetKind = 'SEMESTER' | 'OMITTED' | 'DEGREE' | 'CORRECTED';

export type SheetStatus =
  | 'PENDING_HOD'
  | 'RETURNED_TO_CA'
  | 'PENDING_DEAN'
  | 'RETURNED_TO_HOD'
  | 'PENDING_DVC'
  | 'RETURNED_TO_DEAN'
  | 'APPROVED'
  | 'RELEASED'
  | 'WITHDRAWN';

export interface ISheetTotals {
  tgp: number;
  tnu: number;
  gpa: number;
}

export interface ISheetColumn {
  courseId: string;
  code: string;
  units: number | null;
}

export interface ISheetRow {
  sn: number;
  studentId: string;
  registrationNumber: string;
  name: string;
  /**
   * Grade per course id. Absent on a row saved before 2026-12-08 whose
   * results were all still out (the database dropped the empty object).
   */
  grades?: Record<string, string | null>;
  /** Courses whose result is not out yet — blank cells (2026-12-08). */
  missing?: string[];
  /**
   * Course id → parts recorded as missing (a lost exam script, test or lab
   * score, 2026-12-09). The grade prints with a * and the sheet says why.
   */
  missingMarks?: Record<string, string[]>;
  current: ISheetTotals | null;
  previous: ISheetTotals | null;
  cumulative: ISheetTotals | null;
  remark: string;
}

export interface IDegreeColumn {
  session: string;
  label: string;
}

export interface IDegreeRow {
  sn: number;
  studentId: string;
  registrationNumber: string;
  fullName: string;
  years: Record<string, { tgp: number; tnu: number } | null>;
  total: { tgp: number; tnu: number };
  cgpa: number;
  classOfDegree: string;
}

export interface ISheetHeader {
  institution: string;
  faculty: string;
  facultyCode: string;
  department: string;
  departmentCode: string;
  title: string;
  year: string;
  semester: string;
  session: string;
}

/** Before and after, side by side. */
export interface IBeforeAfter<T> {
  before: T;
  after: T;
}

/**
 * One corrected score on a CORRECTED RESULT (2026-12-09): the grade the
 * DVC's earlier sheet carried and the grade now, why, and the semester's GPA
 * and the CGPA before and after.
 */
export interface ICorrectionSheetRow {
  sn: number;
  correctionId: string;
  studentId: string;
  registrationNumber: string;
  /** "IFEANYI U. C." */
  name: string;
  courseId: string;
  code: string;
  units: number | null;
  score: IBeforeAfter<number | null>;
  grade: IBeforeAfter<string | null>;
  reason: string;
  gpa: IBeforeAfter<number | null>;
  /** CGPA at the end of the corrected semester. */
  cgpa: IBeforeAfter<number | null>;
  /** CGPA today — only when the student has sat later semesters. */
  currentCgpa: IBeforeAfter<number | null> | null;
}

export interface ISheet {
  header: ISheetHeader;
  columns: ISheetColumn[];
  rows: ISheetRow[];
  degreeColumns: IDegreeColumn[];
  degreeRows: IDegreeRow[];
  reason: string | null;
  /** A Corrected Result's rows (2026-12-09); absent on every other sheet. */
  correctionRows?: ICorrectionSheetRow[];
}

export interface ISignature {
  /** The name as it signs (every title, middle initial); null when none was recorded — the line prints dots. */
  name: string | null;
  at: string;
}

export type SheetDesk = 'CA' | 'HOD' | 'DEAN' | 'DVC' | 'EXAMS_RECORDS';

/**
 * The three sign lines: HOD, Dean and DVC, each with a date. The Course
 * Advisor prepares and sends the sheet but does not sign it (the user's
 * supervisor, 2026-12-09).
 */
export interface ISignOff {
  hod: ISignature | null;
  dean: ISignature | null;
  dvc: ISignature | null;
}

/** The serial a downloaded copy carries, answered at verify.acheva.app. */
export interface ISheetVerification {
  serial: string;
  verifyUrl: string;
  issuedAt: string;
}

/**
 * A download (2026-12-09): the sheet exactly as the server recorded it under
 * a new serial — so the PDF prints what verify.acheva.app will show. `status`
 * is null for the Course Advisor's draft, which was never sent.
 */
export interface ISheetIssue {
  verification: ISheetVerification;
  kind: SheetKind;
  status: SheetStatus | null;
  official: boolean;
  pageNumber: number | null;
  studentCount: number;
  sheet: ISheet;
  signOff: ISignOff;
}

export interface IReturnNote {
  desk: SheetDesk;
  name: string;
  reason: string;
  at: string;
}

export interface ISheetSummary {
  _id: string;
  kind: SheetKind;
  sequence: number;
  title: string;
  level: string;
  year: string;
  session: string;
  semester: string;
  semesterLabel: string;
  department: { _id: string; name: string; code: string };
  faculty: { _id: string; name: string; code: string };
  status: SheetStatus;
  /** Approved by the DVC: the official record. */
  official: boolean;
  /** It is on this viewer's desk now — show it first, marked. */
  waitingOnMe: boolean;
  studentCount: number;
  /** The Course Advisor who generated it. */
  preparedByName: string | null;
  pageNumber: number | null;
  dispatchId: string | null;
  sentToHodAt: string | null;
  sentToDeanAt: string | null;
  sentToDvcAt: string | null;
  approvedAt: string | null;
  releasedAt: string | null;
  filedAt: string | null;
  filedByName: string | null;
  lastReturn: IReturnNote | null;
  updatedAt: string;
}

export interface ISheetEvent {
  action:
    | 'SENT'
    | 'RESENT'
    | 'RETURNED'
    | 'SENT_TO_DVC'
    | 'APPROVED'
    | 'RELEASED'
    | 'FILED'
    | 'WITHDRAWN';
  desk: SheetDesk;
  name: string;
  at: string;
  comment: string | null;
}

export interface ISheetDetail extends ISheetSummary {
  sheet: ISheet;
  fileNote: string | null;
  history: ISheetEvent[];
  signOff: ISignOff;
  /**
   * What this viewer may do now: CA_RESEND · CA_WITHDRAW · HOD_APPROVE ·
   * HOD_RETURN · DEAN_SEND · DEAN_RETURN · DVC_APPROVE · DVC_RETURN ·
   * RECORDS_FILE.
   */
  actions: string[];
}

export type ManagementBox =
  | 'to-review'
  | 'returned'
  | 'approved'
  | 'to-file'
  | 'filed'
  | 'all';

export interface ISheetList {
  desk: 'DVC' | 'EXAMS_RECORDS';
  counts: Partial<Record<ManagementBox, number>>;
  page: number;
  limit: number;
  total: number;
  sheets: ISheetSummary[];
}

export interface ISheetFilters {
  faculties: { _id: string; name: string; code: string }[];
  departments: { _id: string; name: string; code: string; faculty: string }[];
  sessions: string[];
}

// ── The staff side (Course Advisor, HOD, Dean) ───────────────────────────

/** A student whose semester is not all out: on the sheet with blank cells. */
export interface IWaitingStudent {
  studentId: string;
  registrationNumber: string;
  name: string;
  waitingOn: string[];
}

/** One of the Course Advisor's classes for one semester. */
export interface IClassOverview {
  level: string;
  /** "100 Level" · "500 Level (final)" · "Extra year" */
  year: string;
  /** Students with a result or a registration this semester. */
  members: number;
  onSheet: number;
  notOnSheet: number;
  /** Every result of the semester is out. */
  complete: number;
  /** Results still to come out — blank cells on the sheet. */
  waiting: IWaitingStudent[];
  semesterSheet: { _id: string; status: SheetStatus } | null;
  /** Students with results that came out after the Semester Result went. */
  omittedReady: number;
  degreeReady: number;
  /** Corrected scores whose class's sheet went before the correction (2026-12-09). */
  correctedReady?: number;
  sheets: ISheetSummary[];
}

export interface IAdvisorOverview {
  department: { _id: string; name: string; code: string };
  finalLevel: number | null;
  sessions: string[];
  session: string;
  semester: string;
  classes: IClassOverview[];
}

export interface ISheetRequest {
  session: string;
  semester: string;
  level: string;
  kind: SheetKind;
  students?: string[];
  reason?: string;
}

/** "Generate": the sheet as it would be sent, and who is still waiting. */
export interface ISheetPreview {
  sheet: ISheet;
  studentCount: number;
  waiting: IWaitingStudent[];
}

export interface IStaffSheetList {
  desk: 'CA' | 'HOD' | 'DEAN';
  counts: Partial<Record<SheetStatus, number>>;
  /** Sheets on this viewer's desk — the menu badge's figure. */
  waiting: number;
  sheets: ISheetSummary[];
}
