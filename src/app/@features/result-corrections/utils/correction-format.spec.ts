import { gradePreview, statusLabel, titleCase, fileSize } from './correction-format';

describe('result correction — the live grade', () => {
  const original = { test: 20, lab: 0, exam: 18 };

  it('grades the new total the way the server does', () => {
    const preview = gradePreview({ test: 20, lab: 0, exam: 34 }, 'THEORY', original);
    expect(preview).toEqual(
      jasmine.objectContaining({ total: 54, grade: 'C', status: 'PASS', problem: null })
    );
  });

  it('refuses a total over 100 and scores out of range', () => {
    expect(gradePreview({ test: 30, lab: 20, exam: 60 }, 'THEORY', original).problem).toContain('100');
    expect(gradePreview({ test: -1 }, 'THEORY', original).problem).toContain('0 to 100');
  });

  it('says so when nothing changed', () => {
    expect(gradePreview({ ...original }, 'THEORY', original).problem).toContain('same');
  });

  it('scores only the lab on a practical-only course', () => {
    const preview = gradePreview({ test: 30, lab: 45, exam: 30 }, 'PRACTICAL_ONLY', { lab: 30 });
    expect(preview.total).toBe(45);
    expect(preview.grade).toBe('D');
  });
});

describe('result correction — words', () => {
  it('never shows a raw status', () => {
    expect(statusLabel('WITH_ADVISOR')).toBe('Ready to publish');
    expect(statusLabel('DRAFT', true)).toBe('Returned to you');
  });

  it('title-cases names stored in capitals', () => {
    expect(titleCase('IFEANYI UGOCHUKWU')).toBe('Ifeanyi Ugochukwu');
  });

  it('prints file sizes', () => {
    expect(fileSize(1536)).toBe('2 KB');
    expect(fileSize(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });
});
