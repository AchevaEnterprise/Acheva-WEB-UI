import { MarkComponent } from '../utility/missing-marks';

/** Who did something, named as the office was held that day. */
export interface INoteActor {
  readonly name: string;
  /** "HOD MTH" · "DEAN SOPS" — null for someone holding neither office. */
  readonly office: string | null;
  readonly at: string | null;
}

export interface INoteScores {
  readonly test: number | null;
  readonly lab: number | null;
  readonly exam: number | null;
  readonly total: number | null;
  readonly grade: string | null;
  readonly status: string | null;
}

/**
 * The story behind an entry's tags — `GET /results/entries/:id/notes`
 * (staff) and `GET /students/my-results/entries/:id/notes` (the student).
 */
export interface IEntryNotes {
  readonly entryId: string;
  readonly student: {
    readonly name: string;
    readonly registrationNumber: string;
  };
  readonly course: { readonly code: string; readonly title: string };
  readonly session: string;
  readonly semester: string;
  readonly scores: INoteScores;
  readonly missing: {
    readonly parts: MarkComponent[];
    readonly label: string;
    readonly effect: string;
    readonly markedBy: INoteActor | null;
  } | null;
  readonly moderated: {
    readonly before: INoteScores | null;
    /** "Missing exam script" when the original score carried missing parts. */
    readonly beforeMissing: string | null;
    readonly after: INoteScores;
    readonly enteredAt: string | null;
    readonly publishedAt: string | null;
    readonly requestedBy: INoteActor | null;
    readonly moderatedBy: INoteActor | null;
    readonly approvedBy: INoteActor | null;
    readonly publishedBy: INoteActor | null;
    readonly scope: string;
  } | null;
  /**
   * Every published correction of the score, newest first (Result
   * Correction, 2026-12-09). The student's copy carries no description and
   * no names. Absent from a server older than the module.
   */
  readonly corrections?: readonly IEntryCorrectionNote[];
}

export interface IEntryCorrectionNote {
  readonly id: string;
  readonly kind: 'MISSING' | 'OTHER';
  readonly kindLabel: string;
  readonly description: string | null;
  readonly before: INoteScores;
  readonly beforeMissing: string | null;
  readonly after: INoteScores;
  readonly requestedBy: INoteActor | null;
  readonly approvedBy: readonly INoteActor[];
  readonly publishedBy: INoteActor | null;
  readonly publishedAt: string | null;
}

/**
 * How many students on a WHOLE result carry missing marks, and which parts —
 * `missingMarks` on `GET /results/:id/entries` (2026-12-09).
 */
export interface IMissingMarksSummary {
  readonly students: number;
  readonly exam: number;
  readonly test: number;
  readonly lab: number;
}
