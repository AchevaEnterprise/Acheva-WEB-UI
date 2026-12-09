/**
 * A course's scoring pattern (the user, 2026-12-09): how the 100 marks split
 * between test, lab and exam. The course coordinator sets it; every score
 * typed for the course is held to it.
 *
 * Hand-kept copy of `acheva-nestjs/src/courses/utils/scoring-pattern.ts` —
 * change one, change both. The server enforces it whatever this file says.
 */
export interface IScoringPattern {
  readonly test: number;
  readonly lab: number;
  readonly exam: number;
}

export type ScorePart = keyof IScoringPattern;

export const SCORE_PARTS: readonly ScorePart[] = ['test', 'lab', 'exam'];

const LABELS: Record<ScorePart, string> = {
  test: 'Test',
  lab: 'Lab',
  exam: 'Exam',
};

export function partLabel(part: ScorePart): string {
  return LABELS[part];
}

/** "Test 20 · Lab 30 · Exam 50", leaving out a part the course does not have. */
export function describePattern(pattern: IScoringPattern): string {
  return SCORE_PARTS.filter((part) => pattern[part] > 0)
    .map((part) => `${LABELS[part]} ${pattern[part]}`)
    .join(' · ');
}

/** Why a proposed pattern cannot be saved, or null when it can. */
export function scoringPatternProblem(
  pattern: Partial<Record<ScorePart, number | null>>,
  practicalOnly: boolean
): string | null {
  for (const part of SCORE_PARTS) {
    const value = pattern[part];
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      return `The ${LABELS[part].toLowerCase()} mark must be a whole number (0 if the course has none).`;
    }
    if (value < 0 || value > 100) {
      return `The ${LABELS[part].toLowerCase()} mark must be between 0 and 100.`;
    }
  }
  const { test, lab, exam } = pattern as IScoringPattern;
  const sum = test + lab + exam;
  if (sum !== 100) {
    return `Test ${test} + Lab ${lab} + Exam ${exam} comes to ${sum}. The three must add up to 100.`;
  }
  if (practicalOnly) {
    return test === 0 && lab === 100 && exam === 0
      ? null
      : 'This course is assessed by practical work only, so its pattern is Lab 100.';
  }
  if (exam === 0) return 'A theory course needs an exam mark above 0.';
  return null;
}

/** A stored pattern, or null when the value is not a complete one. */
export function readPattern(value: unknown): IScoringPattern | null {
  if (!value || typeof value !== 'object') return null;
  const { test, lab, exam } = value as Record<string, unknown>;
  return [test, lab, exam].every(
    (part) => typeof part === 'number' && Number.isFinite(part)
  )
    ? { test: test as number, lab: lab as number, exam: exam as number }
    : null;
}

/**
 * The pattern a result's scores are held to: while the lecturer drafts, the
 * course's as it stands; once sent, the copy fixed on the result.
 */
export function patternOfResult(
  result:
    | {
        hasBeenSent?: boolean;
        scoringPattern?: unknown;
        course?: unknown;
      }
    | null
    | undefined
): IScoringPattern | null {
  if (!result) return null;
  const course = result.course as { scoringPattern?: unknown } | null;
  const onCourse = readPattern(course?.scoringPattern);
  const onResult = readPattern(result.scoringPattern);
  return result.hasBeenSent ? (onResult ?? onCourse) : (onCourse ?? onResult);
}

/** The most a part may score under a pattern (100 when there is none). */
export function partMax(
  pattern: IScoringPattern | null,
  part: ScorePart
): number {
  return pattern ? pattern[part] : 100;
}

/** " / 20" for a column heading, or nothing when there is no pattern. */
export function partHeading(
  pattern: IScoringPattern | null,
  part: ScorePart
): string {
  return pattern ? ` / ${pattern[part]}` : '';
}
