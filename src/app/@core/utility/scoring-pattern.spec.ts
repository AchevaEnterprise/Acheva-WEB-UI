import {
  describePattern,
  partHeading,
  partMax,
  patternOfResult,
  readPattern,
  scoringPatternProblem,
} from './scoring-pattern';

describe('scoring pattern (staff copy)', () => {
  it('accepts a pattern adding up to 100 and says what a wrong one came to', () => {
    expect(scoringPatternProblem({ test: 20, lab: 30, exam: 50 }, false)).toBeNull();
    expect(scoringPatternProblem({ test: 30, lab: 30, exam: 50 }, false)).toBe(
      'Test 30 + Lab 30 + Exam 50 comes to 110. The three must add up to 100.'
    );
  });

  it('refuses fractions and a theory course without an exam', () => {
    expect(scoringPatternProblem({ test: 20.5, lab: 29.5, exam: 50 }, false)).toMatch(/whole number/);
    expect(scoringPatternProblem({ test: 50, lab: 50, exam: 0 }, false)).toMatch(/exam mark above 0/);
  });

  it('holds a practical-only course to Lab 100', () => {
    expect(scoringPatternProblem({ test: 0, lab: 100, exam: 0 }, true)).toBeNull();
    expect(scoringPatternProblem({ test: 30, lab: 0, exam: 70 }, true)).toMatch(/Lab 100/);
  });

  it('describes a pattern without the parts the course lacks', () => {
    expect(describePattern({ test: 30, lab: 0, exam: 70 })).toBe('Test 30 · Exam 70');
  });

  it("reads a draft from the course and a sent result from its own copy", () => {
    const course = { scoringPattern: { test: 20, lab: 30, exam: 50 } };
    const fixed = { test: 30, lab: 0, exam: 70 };
    expect(patternOfResult({ hasBeenSent: false, course, scoringPattern: fixed })).toEqual(course.scoringPattern);
    expect(patternOfResult({ hasBeenSent: true, course, scoringPattern: fixed })).toEqual(fixed);
    expect(patternOfResult({ hasBeenSent: true, course })).toEqual(course.scoringPattern);
    expect(patternOfResult({ course: {} })).toBeNull();
  });

  it('gives each column its limit and heading', () => {
    const pattern = readPattern({ test: 20, lab: 30, exam: 50 });
    expect(partMax(pattern, 'test')).toBe(20);
    expect(partMax(null, 'test')).toBe(100);
    expect(partHeading(pattern, 'exam')).toBe(' / 50');
    expect(partHeading(null, 'exam')).toBe('');
  });
});
