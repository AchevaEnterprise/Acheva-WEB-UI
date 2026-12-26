/**
 * A Course Advisor's earlier results (the user, 2026-12-24): their class's
 * results from before Acheva, 100 Level up to the level the class is on
 * now, from a spreadsheet or photos of the paper. The Head approves each
 * sheet. Shapes as `acheva-nestjs/src/earlier-results` returns them.
 */

export type EarlierSheetKind = 'GRADE_REPORT' | 'SEMESTER_RESULT';
export type EarlierSheetStatus =
  | 'DRAFT'
  | 'PENDING_HOD'
  | 'RETURNED'
  | 'APPROVED';
export type EarlierSemester = '1ST SEMESTER' | '2ND SEMESTER';
export type EarlierReviewBox = 'waiting' | 'returned' | 'approved';

/** What the advisor records for a student of the class who is not on the sheet. */
export type AbsentMark = 'FAILED' | 'MISSING' | 'NOT_TAKEN';

export const SEMESTERS: readonly EarlierSemester[] = [
  '1ST SEMESTER',
  '2ND SEMESTER',
];

export const ABSENT_MARKS: readonly AbsentMark[] = [
  'FAILED',
  'MISSING',
  'NOT_TAKEN',
];

/** The API's labels (`ABSENT_MARK_LABELS`). */
export const ABSENT_MARK_LABELS: Readonly<Record<AbsentMark, string>> = {
  FAILED: 'Failed',
  MISSING: 'Missing result',
  NOT_TAKEN: 'Did not take it',
};

export const KIND_LABELS: Readonly<Record<EarlierSheetKind, string>> = {
  GRADE_REPORT: 'Official Grade Report',
  SEMESTER_RESULT: 'Semester Result',
};

export const STATUS_LABELS: Readonly<Record<EarlierSheetStatus, string>> = {
  DRAFT: 'Draft',
  PENDING_HOD: 'With the Head',
  RETURNED: 'Returned',
  APPROVED: 'Approved',
};

export const TRAIL_LABELS: Readonly<Record<string, string>> = {
  CREATED: 'Uploaded',
  SUBMITTED: 'Sent to the Head',
  RETURNED: 'Returned',
  APPROVED: 'Approved',
};

/** One level the class sat: 100 Level up to the level it is on now. */
export interface IClassLevel {
  level: number;
  /** "2023/2024". */
  session: string;
  /** "100 Level". */
  label: string;
}

export interface IEarlierClass {
  /** The admission year, "2023". */
  intake: string;
  currentLevel: number;
  levels: IClassLevel[];
  /** Students on the advisor's list. */
  students: number;
  department: { _id: string; name: string };
}

/** A sheet in a list: no rows. */
export interface IEarlierSheetSummary {
  _id: string;
  kind: EarlierSheetKind;
  kindName: string;
  /** "MTH 101 Official Grade Report" or "Semester Result". */
  name: string;
  level: number;
  levelLabel: string;
  session: string;
  semester: EarlierSemester;
  course: { code: string; title: string | null } | null;
  courses: number;
  students: number;
  status: EarlierSheetStatus;
  returnReason: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** The Head's list names the class and who sent it. */
  admissionYear?: string;
  from?: string;
}

export interface IEarlierContext {
  class: IEarlierClass;
  sheets: IEarlierSheetSummary[];
}

export interface IEarlierReviewList {
  sheets: IEarlierSheetSummary[];
  counts: Record<EarlierReviewBox, number>;
}

export interface ITotals {
  tnu: number | null;
  tgp: number | null;
  gpa: number | null;
}

/** `NOT_ON_LIST`: the row's student can be added to the list; `ABSENT`: students to mark. */
export interface IRowIssue {
  field: string;
  level: 'ERROR' | 'WARNING';
  message: string;
  code?: 'NOT_ON_LIST' | 'ABSENT';
}

export interface IEarlierRow {
  regNo: string;
  name: string;
  test?: number | null;
  lab?: number | null;
  exam?: number | null;
  total?: number | null;
  grade?: string | null;
  grades?: Record<string, string>;
  current?: ITotals | null;
  cumulative?: ITotals | null;
  remark?: string | null;
  issues?: IRowIssue[];
  /** The student of the class this row is, or null. */
  student?: string | null;
}

/** A course on the sheet. */
export interface IEarlierColumn {
  code: string;
  title: string | null;
  units: number | null;
  /** The catalogue's course; null when the code is not one of the university's. */
  course: string | null;
  /** The class already has a result for it this semester: not imported. */
  onRecord: boolean;
  /** The advisor left it out. */
  excluded: boolean;
}

/** A student of the class with no row on the sheet. */
export interface IAbsentStudent {
  student: string;
  name: string;
  regNo: string;
  mark: AbsentMark | null;
}

export interface IEarlierFile {
  index: number;
  originalName: string;
  mimeType: string | null;
  size: number;
}

export interface ITrailEvent {
  action: string;
  byName: string;
  at: string;
  note: string | null;
}

export interface IEarlierSheet {
  _id: string;
  department: { _id: string; name: string };
  admissionYear: string;
  level: number;
  levelLabel: string;
  session: string;
  semester: EarlierSemester;
  kind: EarlierSheetKind;
  kindName: string;
  name: string;
  /** "2023 class · 200 Level · 2024/2025 first semester". */
  where: string;
  course: IEarlierColumn | null;
  columns: IEarlierColumn[];
  status: EarlierSheetStatus;
  method: 'FILE' | 'PHOTO';
  files: IEarlierFile[];
  rows: IEarlierRow[];
  sheetIssues: IRowIssue[];
  absent: IAbsentStudent[];
  errors: number;
  warnings: number;
  /** The Course Advisor who uploaded or sent it. */
  from: string;
  returnReason: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  /** Results written on approval. */
  results: number;
  trail: ITrailEvent[];
  createdAt: string;
  updatedAt: string;
  actions: {
    edit: boolean;
    submit: boolean;
    delete: boolean;
    approve: boolean;
    return: boolean;
  };
}

/** "First semester" from "1ST SEMESTER". */
export function semesterLabel(semester: string): string {
  return semester.startsWith('1') ? 'First semester' : 'Second semester';
}

// ── Scanning a grade report (2026-12-23) ──────────────────────────────────
// Shapes as `acheva-nestjs/src/old-results/utils/archive-scan.ts` returns them.

export type ScanCellStatus = 'blank' | 'read' | 'uncertain' | 'unreadable';

export interface IScanCell {
  readonly status: ScanCellStatus;
  readonly value: string | number | null;
  /** Exactly what the reader saw, e.g. "S" or "6?". */
  readonly raw: string | null;
  readonly confidence: number | null;
}

export type ScanColumnKey =
  | 'serial'
  | 'registrationNumber'
  | 'name'
  | 'test'
  | 'lab'
  | 'exam'
  | 'total'
  | 'grade';

/** The cells a person may have to check against the paper. */
export type ScanField =
  | 'regNo'
  | 'name'
  | 'test'
  | 'lab'
  | 'exam'
  | 'total'
  | 'grade';

export interface IScanColumn {
  readonly key: ScanColumnKey;
  readonly header: string;
  /** Printed in the heading, e.g. "C.A (30)"; null when it does not say. */
  readonly maximum: number | null;
}

export interface IScannedRow {
  /** 1, 2, 3… down the whole sheet, across its pages. */
  readonly rowNumber: number;
  /** Which photo the row is on (1 for the first). */
  readonly page: number;
  /** What the photo gave, every unsure value left empty. */
  readonly row: IEarlierRow;
  readonly cells: Partial<Record<ScanColumnKey, IScanCell>>;
  /** Cells to check against the paper before the draft is made. */
  readonly check: readonly ScanField[];
  /** test + lab + exam against the printed total; null with no total. */
  readonly sumMatches: boolean | null;
}

/** One photo's own reading: a page can print its maximums differently. */
export interface IScanPage {
  readonly page: number;
  readonly columns: readonly IScanColumn[];
  readonly skewDegrees: number;
  readonly warnings: readonly string[];
  readonly rows: number;
  readonly ms: number;
}

export interface IGradeReportScan {
  /** Every column any page has. */
  readonly columns: readonly IScanColumn[];
  readonly pages: readonly IScanPage[];
  /** Named by page when there are several. */
  readonly warnings: readonly string[];
  readonly rows: readonly IScannedRow[];
  readonly rowsToCheck: number;
  readonly sumMismatches: number;
  readonly ms: number;
}
