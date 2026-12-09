import {
  actionLabel,
  formatDate,
  gpa,
  pageCode,
  sheetLine,
  statusLabel,
  statusTone,
  titleCase,
  totalsCells,
  whenLabel,
} from './sheet-format';

describe('sheet-format', () => {
  it('names each stage of the chain, from the Course Advisor to the DVC (Acad)', () => {
    expect(statusLabel('PENDING_HOD')).toBe('With the HOD');
    expect(statusLabel('RETURNED_TO_CA')).toBe('Returned to the Course Advisor');
    expect(statusLabel('PENDING_DVC')).toBe('With the DVC (Acad)');
    expect(statusLabel('RETURNED_TO_DEAN')).toBe('Returned to the Dean');
    expect(statusLabel('APPROVED')).toBe('Approved by the DVC (Acad)');
    // An old sheet the Dean "sent out" is simply approved.
    expect(statusLabel('RELEASED')).toBe('Approved by the DVC (Acad)');
  });

  it('marks in solid blue what waits on the viewer', () => {
    expect(statusTone('PENDING_DVC', ['PENDING_DVC'])).toBe('brand');
    expect(statusTone('PENDING_HOD', true)).toBe('brand');
    expect(statusTone('APPROVED', ['PENDING_DVC'])).toBe('tint');
    expect(statusTone('RETURNED_TO_DEAN', false)).toBe('outline');
  });

  it('words the trail by who acted', () => {
    expect(actionLabel('SENT', 'CA')).toBe('Sent to the HOD');
    expect(actionLabel('APPROVED', 'HOD')).toBe('Approved and sent to the Dean');
    expect(actionLabel('SENT_TO_DVC', 'DEAN')).toBe('Approved and sent to the DVC (Acad)');
    expect(actionLabel('APPROVED', 'DVC')).toBe('Approved by the DVC (Acad) — the official record');
    expect(actionLabel('RETURNED', 'HOD')).toBe('Returned to the Course Advisor');
    expect(actionLabel('SENT', 'HOD')).toBe('Sent to the Dean');
  });

  it('dates day first, whatever the machine\'s locale', () => {
    expect(formatDate('2026-11-03T10:00:00')).toBe('03/11/2026');
    expect(formatDate(null)).toBe('');
    expect(formatDate('not a date')).toBe('');
  });

  it('prints a GPA with two places and blanks an absent block', () => {
    expect(gpa(2.5)).toBe('2.50');
    expect(totalsCells({ tgp: 54, tnu: 21, gpa: 2.57 })).toEqual(['54', '21', '2.57']);
    expect(totalsCells(null)).toEqual(['', '', '']);
  });

  it('names a sheet the way the paper does', () => {
    expect(
      sheetLine({ department: 'MATHEMATICS', title: 'OMITTED RESULT', year: 'ONE', semester: 'HARMATTAN', session: '2016/2017' }),
    ).toBe('MATHEMATICS · OMITTED RESULT · YEAR ONE · HARMATTAN 2016/2017');
    expect(whenLabel({ kind: 'SEMESTER', year: 'FIVE EXTRA', semesterLabel: 'RAIN', session: '2023/2024' })).toBe(
      'Year FIVE EXTRA · Rain 2023/2024',
    );
    expect(pageCode(3)).toBe('IG 3');
    expect(pageCode(null)).toBe('');
    expect(titleCase('SCHOOL OF PHYSICAL SCIENCES')).toBe('School Of Physical Sciences');
  });
});
