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
}

export interface ICoordinatedCourses {
  readonly courses: readonly ICoordinatedCourse[];
  /** Courses still without a pattern; the coordinator is held until 0. */
  readonly required: number;
}
