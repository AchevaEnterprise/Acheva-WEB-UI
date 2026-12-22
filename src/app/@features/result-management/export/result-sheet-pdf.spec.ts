import { setBrandNow } from '../../../@core/brand/brand-now';
import { ACHEVA_BRAND, IPublicBrand } from '../../../@core/brand/brand-rules';
import { IResultSheet } from '../models/result-sheet.model';
import { buildResultSheetPdf, headStamps } from './result-sheet-pdf';
import { buildResultSheetRows } from './result-sheet-excel';
import { SHEET_COLUMNS, formatSheetDate } from './result-sheet-columns';

/**
 * Locks the shape of FUTO's Official Grade Report. The layout is copied from a
 * photo of the real form, so a change here means the printed sheet stops
 * matching the paper one departments already use.
 */

const sheet = (over: Partial<IResultSheet> = {}): IResultSheet => ({
  course: { code: 'GET 102', title: 'Engineering Graphics', unitLoad: 2, assessmentShape: 'THEORY' },
  institution: 'Federal University of Technology, Owerri',
  studentSchool: { name: 'School of Physical Sciences', code: 'SOPS' },
  offeringSchool: { name: 'School of Engineering', code: 'SEET' },
  department: { name: 'Mathematics', code: 'MTH' },
  session: '2024/2025',
  semester: '2ND SEMESTER',
  semesterLabel: 'RAIN',
  level: '100',
  status: 'PUBLISHED',
  publishedAt: '2025-12-18T10:00:00.000Z',
  lecturer: { name: 'Dr A Lecturer', role: 'LECTURER' },
  courseCoordinator: { name: 'Dr Nnamdi Araka', role: 'COURSE_COORDINATOR' },
  entries: [
    {
      serial: 1, registrationNumber: '20241436385', fullName: 'agbata possible',
      programme: 'MTH', test: 10, lab: 14, exam: 32, total: 56, grade: 'C',
      status: 'PASS', units: 2, category: 'REGULAR', moderated: false,
      voided: false, awaitingRegistrationDecision: false,
    },
    {
      serial: 2, registrationNumber: '20241483975', fullName: 'amaechi georgina',
      programme: 'MTH', test: 10, lab: null, exam: 23, total: 33, grade: 'F',
      status: 'FAIL', units: 2, category: 'REGULAR', moderated: false,
      voided: false, awaitingRegistrationDecision: false,
    },
  ],
  summary: {
    total: 2, totalPass: 1, totalFail: 1, averageTotal: 44.5,
    percentagePass: 50, percentageFail: 50,
    distribution: { A: 0, B: 0, C: 1, D: 0, E: 0, F: 1 },
  },
  approvals: [
    { action: 'APPROVED', name: 'Dr Nnamdi Araka', role: 'COURSE_COORDINATOR', date: '2025-12-10T09:00:00.000Z', comment: null },
    { action: 'APPROVED', name: 'Prof H O D', role: 'HOD', date: '2025-12-12T09:00:00.000Z', comment: null },
    { action: 'APPROVED', name: 'Prof D Ean', role: 'DEAN', date: '2025-12-15T09:00:00.000Z', comment: null },
  ],
  gradingScale: [
    { grade: 'A', min: 70, max: 100 }, { grade: 'B', min: 60, max: 69 },
    { grade: 'C', min: 50, max: 59 }, { grade: 'D', min: 45, max: 49 },
    { grade: 'E', min: 40, max: 44 }, { grade: 'F', min: 0, max: 39 },
  ],
  generatedAt: '2026-08-26T12:00:00.000Z',
  partial: false,
  categories: ['REGULAR'],
  ...over,
});

/** Every string in a nested pdfmake definition, flattened. */
function textOf(node: unknown): string[] {
  if (node === null || node === undefined) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(textOf);
  if (typeof node === 'object') {
    return Object.entries(node as Record<string, unknown>)
      .filter(([key]) => key !== 'style' && key !== 'layout')
      .flatMap(([, value]) => textOf(value));
  }
  return [];
}

describe('result sheet PDF — FUTO Official Grade Report', () => {
  it('carries the institution and document title', () => {
    const text = textOf(buildResultSheetPdf(sheet()).content);
    expect(text).toContain('FEDERAL UNIVERSITY OF TECHNOLOGY, OWERRI');
    expect(text).toContain('OFFICIAL GRADE REPORT');
  });

  it('prints both schools — the student\'s and the one offering the course', () => {
    const text = textOf(buildResultSheetPdf(sheet()).content).join(' ');
    expect(text).toContain('School of Student');
    expect(text).toContain('SOPS');
    expect(text).toContain('School Offering Course');
    expect(text).toContain('SEET');
  });

  it('prints the semester by FUTO\'s name, not the stored form', () => {
    const text = textOf(buildResultSheetPdf(sheet()).content).join(' ');
    expect(text).toContain('RAIN');
    expect(text).not.toContain('2ND SEMESTER');
  });

  it('uses the form\'s exact column order', () => {
    const content = buildResultSheetPdf(sheet()).content as Array<{
      table?: { body: Array<Array<{ text: string }>> };
    }>;
    const table = content.find((node) => node.table);
    expect(table?.table?.body[0].map((cell) => cell.text)).toEqual([
      'SN', 'NAMES', 'REG. NO.', 'PROGRAM', 'TEST', '*LAB', 'EXAM', 'TOTAL', 'GRADE', 'REMARK',
    ]);
  });

  it('leaves an unscored cell blank rather than printing 0', () => {
    const content = buildResultSheetPdf(sheet()).content as Array<{
      table?: { body: Array<Array<{ text: string }>> };
    }>;
    const rows = content.find((node) => node.table)!.table!.body;
    // Row 2 has no lab score; *LAB is the sixth column.
    expect(rows[2][5].text).toBe('');
  });

  it('names whoever held each office the day they approved (2026-12-08)', () => {
    // The server resolves the holder at the approval's date, so the name a
    // stamp carries never goes stale when the office changes hands.
    const text = textOf(buildResultSheetPdf(sheet()).content).join(' | ');
    expect(text).toContain('Prof H O D');
    expect(text).toContain('Prof D Ean');
    expect(text).toContain('Dr Nnamdi Araka');
    expect(text).toContain(formatSheetDate('2025-12-12T09:00:00.000Z'));
  });

  it('prints the office alone when no name was recorded', () => {
    const nameless = sheet({
      approvals: sheet().approvals.map((a) => ({ ...a, name: '' })),
    });
    const text = textOf(buildResultSheetPdf(nameless).content).join(' | ');
    expect(text).toContain('HOD MTH');
    expect(text).not.toContain('Prof H O D');
  });

  it('prints no name on a position nobody has approved yet', () => {
    const noDean = sheet({
      approvals: sheet().approvals.filter((a) => a.role !== 'DEAN'),
    });
    const text = textOf(buildResultSheetPdf(noDean).content).join(' | ');
    expect(text).not.toContain('Prof D Ean');
  });

  it('names each office to its own unit, never generically', () => {
    const text = textOf(buildResultSheetPdf(sheet()).content).join(' | ');
    expect(text).toContain('HOD MTH');
    expect(text).toContain('Dean of SEET');
    expect(text).not.toContain('Head of Department');
    expect(text).not.toContain('Dean of School');
  });

  describe('an external cohort — two Heads (2026-12-10)', () => {
    // MTH 103 for Mechanical Engineering: the Head of Mathematics approves
    // it (twice, either side of the Dean), then the Head of Mechanical
    // Engineering receives it. It once printed the Maths Head as "HOD MEE".
    const MTH = { id: 'd-mth', name: 'Mathematics', code: 'MTH' };
    const MEE = { id: 'd-mee', name: 'Mechanical Engineering', code: 'MEE' };
    const external = (approvals: IResultSheet['approvals']) =>
      sheet({ department: MEE, courseDepartment: MTH, approvals });
    const cc = { action: 'APPROVED', name: 'Dr Nnamdi Araka', role: 'COURSE_COORDINATOR', date: '2026-12-10T09:00:00.000Z', comment: null, unit: null };
    const obi1 = { action: 'APPROVED', name: 'Prof. Obi Martins', role: 'HOD', date: '2026-12-10T10:00:00.000Z', comment: null, unit: MTH };
    const dean = { action: 'APPROVED', name: 'Prof Nnnena Otti', role: 'DEAN', date: '2026-12-10T11:00:00.000Z', comment: null, unit: null };
    const obi2 = { ...obi1, date: '2026-12-10T12:00:00.000Z' };
    const mee = { action: 'APPROVED', name: 'Engr. Ada Eze', role: 'HOD', date: '2026-12-10T13:00:00.000Z', comment: null, unit: MEE };

    it('prints the course department\'s Head and the receiving Head, each named to their own unit', () => {
      const heads = headStamps(external([cc, obi1, dean, obi2]));
      expect(heads.map((h) => h.title)).toEqual(['HOD MTH', 'HOD MEE']);
      expect(heads[0].approval?.name).toBe('Prof. Obi Martins');
      // The receiving Head has not approved yet: the line waits, unsigned.
      expect(heads[1].approval).toBeNull();
    });

    it('never prints the Head of Mathematics as "HOD MEE"', () => {
      const content = buildResultSheetPdf(external([cc, obi1, dean, obi2])).content;
      const text = textOf(content).join(' | ');
      expect(text).toMatch(/Prof\. Obi Martins \| HOD MTH/);
      expect(text).not.toMatch(/Prof\. Obi Martins \| HOD MEE/);
      expect(text).toContain('HOD MEE');
      expect(text).toContain('Not yet approved');
    });

    it('signs the receiving Head\'s line once they approve', () => {
      const heads = headStamps(external([cc, obi1, dean, obi2, mee]));
      expect(heads[0].approval?.name).toBe('Prof. Obi Martins');
      expect(heads[1].approval?.name).toBe('Engr. Ada Eze');
      const text = textOf(buildResultSheetPdf(external([cc, obi1, dean, obi2, mee])).content).join(' | ');
      expect(text).toMatch(/Engr\. Ada Eze \| HOD MEE/);
    });

    it('keeps one Head line on an internal cohort', () => {
      const internal = sheet({ department: MTH, courseDepartment: MTH, approvals: [cc, obi1, dean, obi2] });
      expect(headStamps(internal).map((h) => h.title)).toEqual(['HOD MTH']);
    });

    it('names each Head to their own unit in the spreadsheet too', () => {
      const rows = buildResultSheetRows(external([cc, obi1, dean, obi2, mee])).map((r) => r.join(' '));
      expect(rows.some((r) => r.startsWith('HOD MTH APPROVED'))).toBeTrue();
      expect(rows.some((r) => r.startsWith('HOD MEE APPROVED'))).toBeTrue();
    });
  });

  it('signs with the Dean of the faculty that OWNS the course', () => {
    // A Maths student sitting ENG 101: the Engineering HOD submits it, so the
    // Engineering Dean signs — not the Dean of the student's own school.
    const crossSchool = sheet({
      department: { name: 'Mathematics', code: 'MTH' },
      studentSchool: { name: 'School of Physical Sciences', code: 'SOPS' },
      offeringSchool: { name: 'School of Engineering', code: 'SEET' },
    });
    const text = textOf(buildResultSheetPdf(crossSchool).content).join(' | ');
    expect(text).toContain('Dean of SEET');
    expect(text).not.toContain('Dean of SOPS');
  });

  it('falls back to the unit name when a code is missing', () => {
    const noCodes = sheet({
      department: { name: 'Mathematics', code: '' },
      studentSchool: { name: 'School of Physical Sciences', code: '' },
      offeringSchool: { name: 'School of Engineering', code: '' },
    });
    const text = textOf(buildResultSheetPdf(noCodes).content).join(' | ');
    expect(text).toContain('HOD Mathematics');
    expect(text).toContain('Dean of School of Engineering');
  });

  it('prints the pass and fail rates under the tally, not just the grades', () => {
    // The paper form stops at the tally, leaving the reader to work the pass
    // rate out by hand from forty names.
    const text = textOf(buildResultSheetPdf(sheet()).content).join(' | ');
    expect(text).toContain('Pass rate');
    expect(text).toContain('50%');
    expect(text).toContain('Fail rate');
    expect(text).toContain('Average');
    // A mark out of 100 is a percentage; print it as one.
    expect(text).toContain('44.5%');
  });

  it('marks each approval instead of faking a signature', () => {
    const text = textOf(buildResultSheetPdf(sheet()).content).join(' | ');
    expect(text).toContain('APPROVED');
    expect(text).toContain('HOD MTH');
    expect(text).toContain('Dean of SEET');
    expect(text).toContain('Examiner(s)');
  });

  it('marks an unapproved position rather than hiding it', () => {
    const noDean = sheet({
      approvals: sheet().approvals.filter((a) => a.role !== 'DEAN'),
    });
    const text = textOf(buildResultSheetPdf(noDean).content).join(' | ');
    expect(text).toContain('AWAITING APPROVAL');
    expect(text).toContain('Not yet approved');
  });

  it('never prints an email address anywhere on the sheet', () => {
    const nameless = sheet({
      approvals: sheet().approvals.map((a) => ({
        ...a,
        name: 'someone@example.com',
      })),
      courseCoordinator: { name: 'someone@example.com', role: 'COURSE_COORDINATOR' },
    });
    const text = textOf(buildResultSheetPdf(nameless).content).join(' | ');
    expect(text).not.toContain('@');
  });

  it('prints the grade tally and the grading legend', () => {
    const text = textOf(buildResultSheetPdf(sheet()).content).join(' | ');
    expect(text).toContain('C = 1');
    expect(text).toContain('F = 1');
    expect(text).toContain('Grading System:');
    expect(text).toContain('70% and Above: A');
    expect(text).toContain('Below 40%: F');
  });

  it('says so on its face when the copy is partial', () => {
    const full = textOf(buildResultSheetPdf(sheet()).content).join(' ');
    expect(full).not.toContain('PARTIAL LIST');

    const partial = textOf(
      buildResultSheetPdf(sheet({ partial: true })).content,
    ).join(' ');
    expect(partial).toContain('PARTIAL LIST');
  });

  it('footnotes a moderated or set-aside row instead of printing it as ordinary', () => {
    const base = sheet();
    const withFlags = sheet({
      entries: [
        { ...base.entries[0], moderated: true },
        { ...base.entries[1], voided: true },
        { ...base.entries[1], missingMarks: ['EXAM'] },
        { ...base.entries[0], corrected: true },
      ],
    });
    const text = textOf(buildResultSheetPdf(withFlags).content).join(' | ');
    expect(text).toContain('Moderated');
    expect(text).toContain('Corrected after publication');
    expect(text).toContain('Set aside — does not count toward GPA');
    expect(text).toContain('Missing exam script');
  });
});

describe('result sheet spreadsheet', () => {
  it('uses the same columns, in the same order, as the PDF', () => {
    const rows = buildResultSheetRows(sheet());
    const header = rows.find(
      (row) => Array.isArray(row) && row[0] === 'SN',
    );
    expect(header).toEqual(SHEET_COLUMNS.map((column) => column.header));
  });

  it('writes scores as numbers but keeps registration numbers as text', () => {
    const rows = buildResultSheetRows(sheet());
    const headerIndex = rows.findIndex((row) => row[0] === 'SN');
    const first = rows[headerIndex + 1];
    expect(typeof first[2]).toBe('string'); // REG. NO.
    expect(typeof first[4]).toBe('number'); // TEST
  });

  it('repeats the header block, tally and legend the PDF prints', () => {
    const flat = buildResultSheetRows(sheet()).flat().join(' | ');
    expect(flat).toContain('OFFICIAL GRADE REPORT');
    expect(flat).toContain('School Offering Course:');
    expect(flat).toContain('RAIN');
    expect(flat).toContain('C = 1');
    expect(flat).toContain('Grading System:');
    expect(flat).toContain('Approvals');
  });
});

/** A partner's brand, as `BrandService` keeps it on that partner's address. */
const REDLINE: IPublicBrand = {
  ...ACHEVA_BRAND,
  default: false,
  name: 'Redline',
  shortName: 'Redline',
  colors: {
    ...ACHEVA_BRAND.colors,
    '--brand-primary': '#C62828',
    '--brand-primary-rgb': '198, 40, 40',
    '--brand-secondary': '#EF9A9A',
    '--brand-secondary-rgb': '239, 154, 154',
  },
  showPoweredBy: true,
};

describe("result sheet on a partner's address (white-label §3)", () => {
  afterEach(() => setBrandNow(ACHEVA_BRAND));

  it('names the partner, with Powered by Acheva, in the PDF and the spreadsheet', () => {
    setBrandNow(REDLINE);
    const pdf = textOf(buildResultSheetPdf(sheet()).content).join(' ');
    const rows = buildResultSheetRows(sheet()).flat().join(' | ');
    expect(pdf).toContain('Generated from Redline on');
    expect(pdf).toContain(' · Powered by Acheva.');
    expect(rows).toContain('Issued from Redline on');
    expect(rows).toContain(' · Powered by Acheva.');
  });

  it('says nothing of Acheva when Acheva has not switched "Powered by" on', () => {
    setBrandNow({ ...REDLINE, showPoweredBy: false });
    expect(textOf(buildResultSheetPdf(sheet()).content).join(' ')).not.toContain('Acheva');
    expect(buildResultSheetRows(sheet()).flat().join(' | ')).not.toContain('Acheva');
  });
});
