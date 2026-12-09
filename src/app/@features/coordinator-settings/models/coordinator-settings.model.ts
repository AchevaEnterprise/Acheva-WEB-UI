import { IScoringPattern } from '../../../@core/utility/scoring-pattern';

/** One of a coordinator's courses, as `GET /courses/coordinated` lists it. */
export interface ICoordinatedCourse {
  readonly _id: string;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly level: string;
  readonly semester?: string;
  readonly courseLoad?: number;
  readonly assessmentShape?: 'THEORY' | 'PRACTICAL_ONLY';
  readonly isActive?: boolean;
  readonly department?: {
    readonly name?: string;
    readonly code?: string;
  } | null;
  readonly scoringPattern: IScoringPattern | null;
  readonly scoringPatternSetAt?: string | null;
  /** A practical-only course: Lab 100 by its shape, nothing to choose. */
  readonly fixedPattern: boolean;
  /**
   * A result has been created for the course, so its weight is fixed (the
   * user, 2026-12-09). The server refuses a change; the page shows it read-only.
   */
  readonly locked?: boolean;
  /** How many results the course has. */
  readonly resultCount?: number;
}

export interface ICoordinatedCourses {
  readonly courses: readonly ICoordinatedCourse[];
  /** Courses still without a pattern; the coordinator is held until 0. */
  readonly required: number;
}
