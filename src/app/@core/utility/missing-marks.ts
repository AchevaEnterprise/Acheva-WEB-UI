/**
 * Missing marks (the user, 2026-12-09) — a hand-kept copy of
 * `acheva-nestjs/src/results/utils/missing-marks.ts` (the student portal has
 * one too): change one, change all three.
 *
 * A lost exam script, test or lab score counts as 0, and the entry says
 * which part is missing so a fail from a lost script is never mistaken for a
 * fail the student earned. **A missing exam is always an F**, whatever the
 * test and lab add up to. A practical-only course can only miss its lab.
 */
export const MARK_COMPONENTS = ['TEST', 'LAB', 'EXAM'] as const;
export type MarkComponent = (typeof MARK_COMPONENTS)[number];

/** The score field each part is stored in. */
export const MARK_FIELD: Readonly<
  Record<MarkComponent, 'test' | 'lab' | 'exam'>
> = {
  TEST: 'test',
  LAB: 'lab',
  EXAM: 'exam',
};

/** How a part reads in a checkbox and a sentence. */
export const MARK_NAMES: Readonly<Record<MarkComponent, string>> = {
  TEST: 'test score',
  LAB: 'lab score',
  EXAM: 'exam script',
};

/** Which parts a course is assessed on — the only parts that can be missing. */
export function componentsFor(
  shape: string | null | undefined
): readonly MarkComponent[] {
  return shape === 'PRACTICAL_ONLY' ? ['LAB'] : MARK_COMPONENTS;
}

/** Known parts only, each once, in table order, and only those the course has. */
export function cleanMissingMarks(
  marks: readonly unknown[] | null | undefined,
  shape?: string | null
): MarkComponent[] {
  const allowed = componentsFor(shape);
  const given = new Set(
    (marks ?? []).map((mark) => String(mark).toUpperCase())
  );
  return MARK_COMPONENTS.filter(
    (component) => allowed.includes(component) && given.has(component)
  );
}

const listOf = (items: readonly string[]): string =>
  items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/**
 * "Missing exam script" · "Missing test and lab scores" ·
 * "Missing exam script, test score and lab score".
 */
export function missingMarksLabel(
  marks: readonly unknown[] | null | undefined
): string {
  const clean = cleanMissingMarks(marks);
  if (clean.length === 0) return '';
  if (!clean.includes('EXAM') && clean.length === 2)
    return 'Missing test and lab scores';
  const ordered = [
    ...clean.filter((component) => component === 'EXAM'),
    ...clean.filter((component) => component !== 'EXAM'),
  ];
  return `Missing ${listOf(ordered.map((component) => MARK_NAMES[component]))}`;
}

/** What the missing parts did to the result, in a sentence. */
export function missingMarksEffect(
  marks: readonly unknown[] | null | undefined
): string {
  const clean = cleanMissingMarks(marks);
  if (clean.length === 0) return '';
  if (clean.includes('EXAM'))
    return 'The exam counts as 0, so the course is graded F until it is corrected.';
  return clean.length > 1
    ? 'These count as 0 in the total until they are corrected.'
    : 'It counts as 0 in the total until it is corrected.';
}

/** FUTO's bands. */
export function gradeForTotal(total: number): string {
  if (total >= 70) return 'A';
  if (total >= 60) return 'B';
  if (total >= 50) return 'C';
  if (total >= 45) return 'D';
  if (total >= 40) return 'E';
  return 'F';
}

/** Grade and pass/fail from the total — an F whenever the exam is missing. */
export function gradeWithMissingMarks(
  total: number,
  marks: readonly unknown[] | null | undefined
): { grade: string; status: 'PASS' | 'FAIL' } {
  if (cleanMissingMarks(marks).includes('EXAM'))
    return { grade: 'F', status: 'FAIL' };
  return { grade: gradeForTotal(total), status: total >= 40 ? 'PASS' : 'FAIL' };
}
