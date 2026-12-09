import {
  ISheetHeader,
  ISheetRow,
  ISheetSummary,
  ISheetTotals,
  SheetKind,
  SheetStatus,
} from '../models/dvc-result.model';

/**
 * Words for the DVC sheets — shared by the list, the sheet view and the PDF.
 * A hand-kept copy of acheva-management-WEB-UI's; change one, change both.
 */

const STATUS_LABELS: Record<SheetStatus, string> = {
  PENDING_HOD: 'With the HOD',
  RETURNED_TO_CA: 'Returned to the Course Advisor',
  PENDING_DEAN: 'With the Dean',
  RETURNED_TO_HOD: 'Returned to the HOD',
  PENDING_DVC: 'With the DVC (Acad)',
  RETURNED_TO_DEAN: 'Returned to the Dean',
  APPROVED: 'Approved by the DVC (Acad)',
  // Sheets from before 2026-12-08, which the Dean "sent out".
  RELEASED: 'Approved by the DVC (Acad)',
  WITHDRAWN: 'Withdrawn',
};

export function statusLabel(status: SheetStatus): string {
  return STATUS_LABELS[status] ?? status;
}

/** Approved by the DVC — the official record. */
export function isOfficial(status: SheetStatus): boolean {
  return status === 'APPROVED' || status === 'RELEASED';
}

/** Solid brand blue when it waits on the viewer, a tint once official, an outline otherwise. */
export function statusTone(
  status: SheetStatus,
  waitingOnMe: readonly SheetStatus[] | boolean
): 'brand' | 'tint' | 'outline' {
  const mine =
    typeof waitingOnMe === 'boolean'
      ? waitingOnMe
      : waitingOnMe.includes(status);
  if (mine) return 'brand';
  if (isOfficial(status)) return 'tint';
  return 'outline';
}

const KIND_LABELS: Record<SheetKind, string> = {
  SEMESTER: 'Semester Result',
  OMITTED: 'Omitted Result',
  DEGREE: 'Degree Result',
  CORRECTED: 'Corrected Result',
};

export function kindLabel(kind: SheetKind): string {
  return KIND_LABELS[kind] ?? kind;
}

/** "Year ONE · Harmattan 2025/2026" — or the session alone for a Degree Result. */
export function whenLabel(
  sheet: Pick<ISheetSummary, 'kind' | 'year' | 'semesterLabel' | 'session'>
): string {
  const semester = sheet.semesterLabel ? titleCase(sheet.semesterLabel) : '';
  return [`Year ${sheet.year}`, `${semester} ${sheet.session}`.trim()]
    .filter(Boolean)
    .join(' · ');
}

/** "MATHEMATICS · SEMESTER RESULT · YEAR ONE · HARMATTAN 2025/2026" — as the emails name it. */
export function sheetLine(
  header: Pick<
    ISheetHeader,
    'department' | 'title' | 'year' | 'semester' | 'session'
  >
): string {
  return [
    header.department,
    header.title,
    `YEAR ${header.year}`,
    `${header.semester} ${header.session}`,
  ].join(' · ');
}

export function titleCase(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(
      /(^|[\s(-])([a-z])/g,
      (_match, lead: string, letter: string) => lead + letter.toUpperCase()
    );
}

/** "13/11/2026" — day first, never the runtime's locale (see the messaging notes). */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/** "13/11/2026, 14:05" */
export function formatDateTime(
  value: string | Date | null | undefined
): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${formatDate(date)}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A GPA always prints with two places: 2.5 → "2.50". */
export function gpa(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? value.toFixed(2)
    : '';
}

/** The three cells of a CURRENT / PREVIOUS / CUMMULATIVE block; blank when absent. */
export function totalsCells(
  totals: ISheetTotals | null
): [string, string, string] {
  if (!totals) return ['', '', ''];
  return [String(totals.tgp), String(totals.tnu), gpa(totals.gpa)];
}

/** A grade from a lost script or score prints with this (2026-12-09). */
export const MISSING_MARK = '*';

/** What the * means — printed under a sheet that has one. */
export const MISSING_MARK_NOTE =
  '* A score recorded as missing — a lost exam script, test or lab score — counted as 0 until it is corrected. A missing exam is graded F.';

/** One grade cell: the grade, marked * when a part of its score is missing. */
export function gradeCell(row: ISheetRow, courseId: string): string {
  const grade = row.grades?.[courseId] ?? '';
  return grade && row.missingMarks?.[courseId]?.length
    ? `${grade}${MISSING_MARK}`
    : grade;
}

/** Does any row carry a missing mark? Then the sheet prints the note. */
export function hasMissingMarks(rows: readonly ISheetRow[]): boolean {
  return rows.some((row) => Object.keys(row.missingMarks ?? {}).length > 0);
}

/** "IG 3" — the sheet's place in what the Dean sent together. */
export function pageCode(pageNumber: number | null | undefined): string {
  return pageNumber ? `IG ${pageNumber}` : '';
}

/**
 * The trail's words. The same action reads differently by desk: a Course
 * Advisor's SENT went to the HOD; the HOD's APPROVED went on to the Dean;
 * the DVC's APPROVED made it official.
 */
const ACTIONS: Record<string, string> = {
  'CA:SENT': 'Sent to the HOD',
  'CA:RESENT': 'Rebuilt and sent to the HOD again',
  'CA:WITHDRAWN': 'Withdrawn by the Course Advisor',
  'HOD:APPROVED': 'Approved and sent to the Dean',
  'HOD:RETURNED': 'Returned to the Course Advisor',
  // Sheets from before 2026-12-08, which the HOD prepared.
  'HOD:SENT': 'Sent to the Dean',
  'HOD:RESENT': 'Sent to the Dean again',
  'HOD:WITHDRAWN': 'Withdrawn by the HOD',
  'DEAN:SENT_TO_DVC': 'Approved and sent to the DVC (Acad)',
  'DEAN:RETURNED': 'Returned to the HOD',
  'DEAN:RELEASED': 'Sent out to the HOD and Course Advisors',
  'DVC:APPROVED': 'Approved by the DVC (Acad) — the official record',
  'DVC:RETURNED': 'Returned to the Dean',
  'EXAMS_RECORDS:FILED': 'Filed by Exams & Records',
};

const PLAIN: Record<string, string> = {
  SENT: 'Sent',
  RESENT: 'Sent again',
  RETURNED: 'Returned',
  SENT_TO_DVC: 'Sent to the DVC (Acad)',
  APPROVED: 'Approved',
  RELEASED: 'Sent out',
  FILED: 'Filed',
  WITHDRAWN: 'Withdrawn',
};

export function actionLabel(action: string, desk?: string): string {
  return ACTIONS[`${desk}:${action}`] ?? PLAIN[action] ?? action;
}
