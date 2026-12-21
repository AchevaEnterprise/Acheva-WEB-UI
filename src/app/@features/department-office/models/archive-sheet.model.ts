/**
 * Old result sheets a Department Office sends the Head (2026-12-13), as
 * `acheva-nestjs/src/old-results` returns them. The office's side lives in
 * the management portal (`features/old-results/old-results.model.ts`).
 */

export type ArchiveSheetKind = 'GRADE_REPORT' | 'SEMESTER_RESULT';
export type ArchiveSheetStatus =
  | 'DRAFT'
  | 'PENDING_HOD'
  | 'RETURNED'
  | 'APPROVED';
export type ArchiveReviewBox = 'waiting' | 'returned' | 'approved';

export interface IArchiveCourse {
  readonly code: string;
  readonly title: string | null;
  readonly units: number | null;
}

export interface IArchiveSheetSummary {
  readonly _id: string;
  readonly kind: ArchiveSheetKind;
  readonly levelLabel: string;
  readonly session: string;
  readonly semester: string;
  readonly course: IArchiveCourse | null;
  readonly columns: number;
  readonly students: number;
  readonly status: ArchiveSheetStatus;
  readonly submittedAt: string | null;
  readonly decidedAt: string | null;
  readonly returnReason: string | null;
  readonly admissionYear: string | null;
  /** Who sent it: "Mathematics Office" or "Exams & Records" (2026-12-21). */
  readonly from?: string;
}

export interface IArchiveReviewList {
  readonly sheets: IArchiveSheetSummary[];
  readonly counts: Record<ArchiveReviewBox, number>;
}

export interface IArchiveTotals {
  readonly tnu: number | null;
  readonly tgp: number | null;
  readonly gpa: number | null;
}

export interface IRowIssue {
  readonly field: string;
  readonly level: 'ERROR' | 'WARNING';
  readonly message: string;
}

export interface IArchiveRow {
  readonly regNo: string;
  readonly name: string;
  readonly test?: number | null;
  readonly lab?: number | null;
  readonly exam?: number | null;
  readonly total?: number | null;
  readonly grade?: string | null;
  readonly grades?: Readonly<Record<string, string>>;
  readonly current?: IArchiveTotals | null;
  readonly cumulative?: IArchiveTotals | null;
  readonly remark?: string | null;
  readonly issues?: readonly IRowIssue[];
}

export interface IArchiveFile {
  readonly index: number;
  readonly originalName: string;
  readonly mimeType: string | null;
  readonly size: number;
}

export interface IArchiveTrailEvent {
  readonly action: string;
  readonly byName: string;
  readonly at: string;
  readonly note: string | null;
}

export interface IArchiveSheet {
  readonly _id: string;
  readonly set: { readonly _id: string; readonly admissionYear: string | null };
  /** Who sent it: "Mathematics Office" or "Exams & Records" (2026-12-21). */
  readonly from?: string;
  readonly kind: ArchiveSheetKind;
  readonly kindName: string;
  readonly levelLabel: string;
  readonly session: string;
  readonly semester: string;
  readonly course: IArchiveCourse | null;
  readonly columns: readonly IArchiveCourse[];
  readonly status: ArchiveSheetStatus;
  readonly files: readonly IArchiveFile[];
  readonly rows: readonly IArchiveRow[];
  readonly sheetIssues: readonly IRowIssue[];
  readonly errors: number;
  readonly warnings: number;
  readonly returnReason: string | null;
  readonly submittedAt: string | null;
  readonly decidedAt: string | null;
  readonly trail: readonly IArchiveTrailEvent[];
}

export const ARCHIVE_STATUS_LABELS: Record<ArchiveSheetStatus, string> = {
  DRAFT: 'Draft',
  PENDING_HOD: 'Waiting on you',
  RETURNED: 'Returned',
  APPROVED: 'Approved',
};

export const ARCHIVE_TRAIL_LABELS: Record<string, string> = {
  CREATED: 'Uploaded',
  SUBMITTED: 'Sent to you',
  RETURNED: 'Returned',
  APPROVED: 'Approved',
};

/** "MTH 101 Official Grade Report" or "Semester Result". */
export function archiveSheetName(
  sheet: Pick<IArchiveSheetSummary, 'kind' | 'course'>
): string {
  return sheet.kind === 'GRADE_REPORT' && sheet.course
    ? `${sheet.course.code} Official Grade Report`
    : sheet.kind === 'GRADE_REPORT'
      ? 'Official Grade Report'
      : 'Semester Result';
}

/** "First semester" from "1ST SEMESTER". */
export function archiveSemesterLabel(semester: string): string {
  return semester.startsWith('1') ? 'First semester' : 'Second semester';
}
