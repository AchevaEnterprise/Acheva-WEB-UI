import {
  cleanMissingMarks,
  componentsFor,
  gradeWithMissingMarks,
  missingMarksEffect,
  missingMarksLabel,
} from './missing-marks';

describe('missing marks (copy of the backend rules)', () => {
  it('a practical-only course can only miss its lab', () => {
    expect(componentsFor('PRACTICAL_ONLY')).toEqual(['LAB']);
    expect(componentsFor('THEORY')).toEqual(['TEST', 'LAB', 'EXAM']);
    expect(cleanMissingMarks(['EXAM', 'LAB'], 'PRACTICAL_ONLY')).toEqual(['LAB']);
  });

  it('keeps known parts once, in table order', () => {
    expect(cleanMissingMarks(['exam', 'TEST', 'EXAM', 'nope'])).toEqual([
      'TEST',
      'EXAM',
    ]);
    expect(cleanMissingMarks(null)).toEqual([]);
  });

  it('names the parts the way the backend does', () => {
    expect(missingMarksLabel(['EXAM'])).toBe('Missing exam script');
    expect(missingMarksLabel(['TEST', 'LAB'])).toBe('Missing test and lab scores');
    expect(missingMarksLabel(['TEST', 'LAB', 'EXAM'])).toBe(
      'Missing exam script, test score and lab score'
    );
    expect(missingMarksLabel([])).toBe('');
  });

  it('a missing exam is an F even when the total passes', () => {
    expect(gradeWithMissingMarks(55, ['EXAM'])).toEqual({
      grade: 'F',
      status: 'FAIL',
    });
    expect(gradeWithMissingMarks(55, ['TEST'])).toEqual({
      grade: 'C',
      status: 'PASS',
    });
    expect(gradeWithMissingMarks(39, [])).toEqual({ grade: 'F', status: 'FAIL' });
  });

  it('says what the missing parts did', () => {
    expect(missingMarksEffect(['EXAM', 'TEST'])).toContain('graded F');
    expect(missingMarksEffect(['LAB'])).toBe(
      'It counts as 0 in the total until it is corrected.'
    );
  });
});
