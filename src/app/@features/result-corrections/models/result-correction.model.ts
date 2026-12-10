/**
 * Result Correction (backend `result-corrections`, the user, 2026-12-09): a
 * published score corrected by the lecturer who uploaded it or the course
 * coordinator who handled it, up the same chain a result climbs.
 */

export type CorrectionKind = 'MISSING' | 'OTHER';

export type CorrectionStatus =
  | 'DRAFT'
  | 'WITH_COORDINATOR'
  | 'WITH_HOD'
  | 'WITH_DEAN'
  | 'WITH_HOD_FINAL'
  | 'WITH_STUDENTS_HOD'
  | 'WITH_ADVISOR'
  | 'PUBLISHED'
  | 'CANCELLED';

export type CorrectionOffice =
  | 'LECTURER'
  | 'COURSE_COORDINATOR'
  | 'HOD'
  | 'DEAN'
  | 'COURSE_ADVISOR';

export type CorrectionAction =
  | 'EDIT'
  | 'SEND'
  | 'CANCEL'
  | 'APPROVE'
  | 'RETURN'
  | 'PUBLISH';

export type CorrectionBox = 'action' | 'progress' | 'done';

export interface ICorrectionScores {
  readonly test: number;
  readonly lab: number;
  readonly exam: number;
  readonly total: number;
  readonly grade: string | null;
  readonly status: string | null;
  readonly missingMarks?: readonly string[];
}

/** A published result the caller may correct. */
export interface ICorrectableResult {
  readonly _id: string;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly session: string;
  readonly semester: string;
  readonly level: string | null;
  readonly department: string | null;
  readonly publishedAt: string | null;
  readonly uploadedByMe: boolean;
  readonly students: number;
  readonly openCorrections: number;
}

export interface IPage<T> {
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly data: readonly T[];
}

/** One student's published score on that result. */
export interface ICorrectableStudent {
  readonly entryId: string;
  readonly studentId: string | null;
  readonly fullName: string;
  readonly registrationNumber: string;
  readonly category: string;
  readonly test: number;
  readonly lab: number;
  readonly exam: number;
  readonly total: number;
  readonly grade: string | null;
  readonly status: string | null;
  readonly missingMarks: readonly string[];
  readonly moderated: boolean;
  readonly corrected: boolean;
  /** A correction already open on this score — open it rather than start another. */
  readonly openCorrection: {
    readonly _id: string;
    readonly status: CorrectionStatus;
  } | null;
  /** Why this score cannot be corrected now; null when it can. */
  readonly blocked: string | null;
}

export interface IResultStudents {
  readonly result: {
    readonly _id: string;
    readonly courseCode: string;
    readonly courseTitle: string;
    readonly assessmentShape: string | null;
    readonly session: string;
    readonly semester: string;
    readonly level: string | null;
  };
  readonly students: readonly ICorrectableStudent[];
}

/** A correction as a list shows it. */
export interface ICorrectionRow {
  readonly _id: string;
  readonly status: CorrectionStatus;
  readonly kind: CorrectionKind;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly session: string;
  readonly semester: string;
  readonly level: string | null;
  readonly category: string | null;
  readonly result: string;
  readonly entry: string;
  readonly student: {
    readonly _id: string;
    readonly name: string;
    readonly registrationNumber: string;
  };
  readonly before: { readonly total: number; readonly grade: string | null };
  readonly after: { readonly total: number; readonly grade: string | null };
  readonly scriptCount: number;
  readonly returned: boolean;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
  readonly sentAt: string | null;
  readonly publishedAt: string | null;
  /** On the viewer's desk now, in the office they are acting in. */
  readonly mine: boolean;
  /**
   * On the viewer's desk, but in another of their offices: the office to
   * switch to ("Course Advisor"). Actions are taken only from that office.
   */
  readonly switchOffice?: string | null;
  readonly holder?: string | null;
  readonly author?: string | null;
}

export interface ICorrectionScript {
  readonly _id: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
  readonly uploadedAt: string;
}

export interface ICorrectionRouteStep {
  readonly status: CorrectionStatus;
  readonly office: CorrectionOffice | null;
  readonly state: 'done' | 'current' | 'next';
}

export interface ICorrectionEvent {
  readonly action:
    | 'CREATED'
    | 'SENT'
    | 'APPROVED'
    | 'RETURNED'
    | 'PUBLISHED'
    | 'CANCELLED';
  readonly name: string;
  readonly office: CorrectionOffice;
  readonly from: CorrectionStatus;
  readonly to: CorrectionStatus;
  readonly at: string;
  readonly comment: string | null;
}

export interface ICorrectionDetail
  extends Omit<ICorrectionRow, 'holder' | 'author'> {
  readonly description: string;
  readonly kindLabel: string;
  /** PRACTICAL_ONLY scores the lab alone. */
  readonly assessmentShape: string | null;
  readonly original: ICorrectionScores;
  readonly corrected: ICorrectionScores;
  readonly scripts: readonly ICorrectionScript[];
  readonly author: {
    readonly _id: string;
    readonly name: string | null;
    readonly office: CorrectionOffice;
  };
  readonly coordinator: {
    readonly _id: string;
    readonly name: string | null;
  } | null;
  readonly holder: {
    readonly _id: string;
    readonly name: string | null;
  } | null;
  readonly external: boolean;
  readonly route: readonly ICorrectionRouteStep[];
  readonly history: readonly ICorrectionEvent[];
  readonly lastReturn: {
    readonly name: string;
    readonly reason: string;
    readonly at: string;
  } | null;
  readonly actions: readonly CorrectionAction[];
}

/** The scores the page sends. */
export interface ICorrectionScoresInput {
  readonly test?: number;
  readonly lab?: number;
  readonly exam?: number;
}

export interface ICreateCorrection extends ICorrectionScoresInput {
  readonly entryId: string;
  readonly kind: CorrectionKind;
  readonly description: string;
}

export interface IUpdateCorrection extends ICorrectionScoresInput {
  readonly kind?: CorrectionKind;
  readonly description?: string;
}
