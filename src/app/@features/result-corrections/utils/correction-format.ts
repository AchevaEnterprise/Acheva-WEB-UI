import { gradeForTotal } from '../../../@core/utility/missing-marks';
import {
  CorrectionKind,
  CorrectionOffice,
  CorrectionStatus,
  ICorrectionEvent,
  ICorrectionScoresInput,
} from '../models/result-correction.model';

/** Where it is, in words. Raw tokens never reach a template. */
export const STATUS_LABELS: Readonly<Record<CorrectionStatus, string>> = {
  DRAFT: 'Draft',
  WITH_COORDINATOR: 'With the course coordinator',
  WITH_HOD: 'With the HOD',
  WITH_DEAN: 'With the Dean',
  WITH_HOD_FINAL: 'With the HOD (after the Dean)',
  WITH_STUDENTS_HOD: "With the students' HOD",
  WITH_ADVISOR: 'Ready to publish',
  PUBLISHED: 'Published',
  CANCELLED: 'Cancelled',
};

export function statusLabel(
  status: CorrectionStatus,
  returned = false
): string {
  if (status === 'DRAFT' && returned) return 'Returned to you';
  return STATUS_LABELS[status] ?? status;
}

export const KIND_LABELS: Readonly<Record<CorrectionKind, string>> = {
  MISSING: 'Missing script or score found',
  OTHER: 'Correction of a mistake',
};

/** The desk at each step of the route line. */
export function officeLabel(
  status: CorrectionStatus,
  office: CorrectionOffice | null
): string {
  switch (status) {
    case 'DRAFT':
      return office === 'COURSE_COORDINATOR'
        ? 'Course coordinator (author)'
        : 'Lecturer (author)';
    case 'WITH_COORDINATOR':
      return 'Course coordinator';
    case 'WITH_HOD':
      return 'HOD';
    case 'WITH_DEAN':
      return 'Dean';
    case 'WITH_HOD_FINAL':
      return 'HOD, after the Dean';
    case 'WITH_STUDENTS_HOD':
      return "Students' HOD";
    case 'WITH_ADVISOR':
      return 'Course Advisor publishes';
    default:
      return '';
  }
}

/** "Sent by Dr. Ada Obi" — one line of the trail. */
export function eventLabel(event: ICorrectionEvent): string {
  switch (event.action) {
    case 'CREATED':
      return `Started by ${event.name}`;
    case 'SENT':
      return `Sent for approval by ${event.name}`;
    case 'APPROVED':
      return `Approved by ${event.name}`;
    case 'RETURNED':
      return `Returned by ${event.name}`;
    case 'PUBLISHED':
      return `Published by ${event.name}`;
    case 'CANCELLED':
      return `Withdrawn by ${event.name}`;
    default:
      return event.name;
  }
}

export interface IGradedPreview {
  readonly test: number;
  readonly lab: number;
  readonly exam: number;
  readonly total: number;
  readonly grade: string | null;
  readonly status: 'PASS' | 'FAIL' | null;
  /** Why it cannot be saved; null when it can. */
  readonly problem: string | null;
}

const round = (value: number | null | undefined): number =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value * 100) / 100
    : 0;

/**
 * The corrected score as the server will grade it — the same parts, total
 * and bands (`correction-rules.ts` in the backend). A practical-only course
 * scores the lab alone. Shown live as the lecturer types.
 */
export function gradePreview(
  scores: ICorrectionScoresInput,
  shape: string | null | undefined,
  original: ICorrectionScoresInput
): IGradedPreview {
  const practicalOnly = shape === 'PRACTICAL_ONLY';
  for (const part of ['test', 'lab', 'exam'] as const) {
    const value = scores[part];
    if (value === undefined || value === null) continue;
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      return {
        test: 0,
        lab: 0,
        exam: 0,
        total: 0,
        grade: null,
        status: null,
        problem: `The ${part} score must be a number from 0 to 100.`,
      };
    }
  }
  const test = practicalOnly ? 0 : round(scores.test);
  const lab = round(scores.lab);
  const exam = practicalOnly ? 0 : round(scores.exam);
  const total = round(test + lab + exam);
  if (total > 100) {
    return {
      test,
      lab,
      exam,
      total,
      grade: null,
      status: null,
      problem: `The total comes to ${total}; it cannot be more than 100.`,
    };
  }
  const grade = gradeForTotal(total);
  const unchanged =
    test === (practicalOnly ? 0 : round(original.test)) &&
    lab === round(original.lab) &&
    exam === (practicalOnly ? 0 : round(original.exam));
  return {
    test,
    lab,
    exam,
    total,
    grade,
    status: total < 40 ? 'FAIL' : 'PASS',
    problem: unchanged
      ? 'The new scores are the same as the published ones — change at least one.'
      : null,
  };
}

/** "First semester" · "Second semester". */
export function semesterLabel(semester: string): string {
  return String(semester ?? '')
    .replace('1ST SEMESTER', 'First semester')
    .replace('2ND SEMESTER', 'Second semester')
    .replace('3RD SEMESTER', 'Third semester');
}

/** "Ifeanyi Ugochukwu" — names are stored as typed. */
export function titleCase(text: string | null | undefined): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/(^|[\s'-])\p{L}/gu, (match) => match.toUpperCase());
}

/** 1.2 MB · 340 KB. */
export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The server's message, or a fallback. */
export function messageOf(err: unknown, fallback: string): string {
  const message = (err as { error?: { message?: unknown } })?.error?.message;
  if (Array.isArray(message)) return String(message[0] ?? fallback);
  return typeof message === 'string' ? message : fallback;
}

/** What the script picker accepts — the server checks the bytes again. */
export const SCRIPT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
];
export const SCRIPT_ACCEPT =
  '.jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf';
export const MAX_SCRIPT_BYTES = 5 * 1024 * 1024;
export const MAX_SCRIPTS = 10;
export const DESCRIPTION_MIN = 10;
export const DESCRIPTION_MAX = 2000;

/** "13/11/2026" — day first, whatever the browser's locale. */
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
