import { setBrandNow } from '../../../@core/brand/brand-now';
import { ACHEVA_BRAND, IPublicBrand } from '../../../@core/brand/brand-rules';
import { ISheet } from '../models/dvc-result.model';
import {
  buildSheetPdf,
  courseWidth,
  linesFor,
  pagesOf,
  ROWS_PER_PAGE,
  sheetFileName,
  sheetPageSize,
} from './sheet-pdf';

const header = {
  institution: 'FEDERAL UNIVERSITY OF TECHNOLOGY, OWERRI',
  faculty: 'SCHOOL OF PHYSICAL SCIENCES',
  facultyCode: 'SOPS',
  department: 'MATHEMATICS',
  departmentCode: 'MTH',
  title: 'OMITTED RESULT',
  year: 'ONE',
  semester: 'HARMATTAN',
  session: '2016/2017',
};

const sheet: ISheet = {
  header,
  columns: [
    { courseId: 'c1', code: 'MTH 101', units: 4 },
    { courseId: 'c2', code: 'GST 103', units: 1 },
  ],
  rows: [
    {
      sn: 1,
      studentId: 's1',
      registrationNumber: '20161131315',
      name: 'IFEANYI U. C.',
      grades: { c1: 'D', c2: 'F' },
      current: { tgp: 8, tnu: 5, gpa: 1.6 },
      previous: null,
      cumulative: { tgp: 8, tnu: 5, gpa: 1.6 },
      remark: '1F',
    },
  ],
  degreeColumns: [],
  degreeRows: [],
  reason: 'THE STUDENT DID NOT OBTAIN REG. NO ON TIME',
};

const codes: string[] = [];
const codeImage = (code: string) => {
  codes.push(code);
  return `data:image/png;base64,${code}`;
};

/** Every string in a pdfmake fragment, flattened. */
function texts(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(texts);
  if (node && typeof node === 'object') return Object.values(node as Record<string, unknown>).flatMap(texts);
  return [];
}

interface TableNode {
  table: { body: unknown[][]; widths: unknown[]; headerRows: number };
}
const tablesOf = (content: unknown[]) => content.filter((node): node is TableNode => !!(node as TableNode)?.table);

const verification = {
  serial: 'ACV-7F3A-91BD-4KX2',
  verifyUrl: 'https://verify.acheva.app/ACV-7F3A-91BD-4KX2',
  qrDataUrl: 'data:image/png;base64,QR',
};

/** A class of `count`, one row each. */
const classOf = (count: number): ISheet => ({
  ...sheet,
  rows: Array.from({ length: count }, (_, i) => ({ ...sheet.rows[0], sn: i + 1, studentId: `s${i}` })),
});

describe('buildSheetPdf', () => {
  beforeEach(() => (codes.length = 0));

  it('lays the sheet out as the paper does', () => {
    const doc = buildSheetPdf(
      { sheet, pageNumber: 1, signOff: { hod: { name: 'HOD MTH', at: '2026-11-13T10:00:00' }, dean: null, dvc: null } },
      codeImage,
    );
    const all = texts(doc.content);
    for (const expected of [
      'FEDERAL UNIVERSITY OF TECHNOLOGY, OWERRI',
      'SCHOOL OF PHYSICAL SCIENCES',
      'OMITTED RESULT',
      'DEPT: MATHEMATICS',
      'YEAR: ONE',
      'SEMESTER: HARMATTAN',
      'SESSION: 2016/2017',
      'COURSES AND UNITS OFFERED',
      'CUMMULATIVE',
      'REASON: THE STUDENT DID NOT OBTAIN REG. NO ON TIME',
      'HOD MTH',
      '13/11/2026',
      'DEAN, SOPS: ',
    ]) {
      expect(all).toContain(expected);
    }
    expect(doc['pageOrientation']).toBe('landscape');
    expect(codes).toEqual(['MTH 101', 'GST 103']);
  });

  it('keeps every row the width of the header', () => {
    const doc = buildSheetPdf({ sheet }, codeImage);
    const table = tablesOf(doc.content)[0].table;
    for (const row of table.body) expect(row.length).toBe(table.widths.length);
    // A first semester leaves PREVIOUS blank, as IG 1 does.
    const cells = table.body[3].map((cell) => (typeof cell === 'string' ? cell : (cell as { text: string }).text));
    expect(cells.slice(0, 12)).toEqual(['1', '20161131315', 'IFEANYI U. C.', 'D', 'F', '8', '5', '1.60', '', '', '', '8']);
  });

  // The user's supervisor, 2026-12-09: the Course Advisor does not sign.
  it('prints three sign lines — HOD, Dean, DVC (Acad) — dotted until each signs, and none for the Course Advisor', () => {
    const unsigned = texts(buildSheetPdf({ sheet }, codeImage).content);
    for (const label of ['HOD: ', 'DEAN, SOPS: ', 'DVC (Acad): ']) expect(unsigned).toContain(label);
    expect(unsigned).not.toContain('COURSE ADVISOR: ');
    expect(unsigned.filter((text) => text.startsWith('…')).length).toBe(6);
    const signed = texts(
      buildSheetPdf(
        {
          sheet,
          signOff: {
            hod: { name: 'Dr. Ada Obi', at: '2026-12-08T09:00:00' },
            dean: { name: 'Prof. Emeka N. Eze', at: '2026-12-09T09:00:00' },
            dvc: null,
          },
        },
        codeImage,
      ).content,
    );
    expect(signed).toContain('Dr. Ada Obi');
    expect(signed).toContain('08/12/2026');
    expect(signed).toContain('Prof. Emeka N. Eze');
    expect(signed).toContain('09/12/2026');
  });

  it('lists twenty students a page, each page with its heading, its sign lines and its QR', () => {
    const doc = buildSheetPdf({ sheet: classOf(54), pageNumber: 2, verification }, codeImage);
    const tables = tablesOf(doc.content);
    expect(tables.map((node) => node.table.body.length - node.table.headerRows)).toEqual([20, 20, 14]);
    const all = texts(doc.content);
    expect(all.filter((text) => text === 'FEDERAL UNIVERSITY OF TECHNOLOGY, OWERRI').length).toBe(3);
    expect(all.filter((text) => text === 'DVC (Acad): ').length).toBe(3);
    expect(all.filter((text) => text === verification.serial).length).toBe(3);
    expect(all.filter((text) => text === verification.qrDataUrl).length).toBe(3);
    // Each list after the first begins a new page; S/N carries on.
    expect(doc.content.filter((node) => (node as { pageBreak?: string }).pageBreak === 'before').length).toBe(2);
    expect((tables[1].table.body[3][0] as { text: string }).text).toBe('21');
    expect(ROWS_PER_PAGE).toBe(20);
  });

  it('says on every page which page it is, and where to verify it', () => {
    const doc = buildSheetPdf({ sheet: classOf(21), verification }, codeImage);
    const footer = (doc['footer'] as (page: number, pages: number) => unknown)(2, 2);
    const words = texts(footer).join(' ');
    expect(words).toContain('Page 2 of 2');
    expect(words).toContain('Serial ACV-7F3A-91BD-4KX2');
    expect(words).toContain('verify.acheva.app');
    // Without a serial (never issued), no promise of one.
    const plain = texts((buildSheetPdf({ sheet }, codeImage)['footer'] as (p: number, n: number) => unknown)(1, 1));
    expect(plain.join(' ')).not.toContain('Serial');
  });

  it('marks the Course Advisor\'s unsent sheet DRAFT, never as a record', () => {
    const doc = buildSheetPdf({ sheet, draft: true, verification }, codeImage);
    expect(doc['watermark']).toEqual(jasmine.objectContaining({ text: 'DRAFT' }));
    const top = texts((doc['header'] as () => unknown)()).join(' ');
    expect(top).toContain('not yet sent');
  });

  it('gives fewer than twenty to a page only when the rows are tall', () => {
    const tall = (row: { tall: boolean }) => (row.tall ? 40 : 14);
    const short = Array.from({ length: 45 }, () => ({ tall: false }));
    expect(pagesOf(short, tall, 300).map((page) => page.length)).toEqual([20, 20, 5]);
    const long = Array.from({ length: 12 }, () => ({ tall: true }));
    expect(pagesOf(long, tall, 300).map((page) => page.length)).toEqual([7, 5]);
    expect(pagesOf([])).toEqual([[]]);
  });

  it('knows where pdfmake will wrap a name', () => {
    expect(linesFor('IFEANYI U. C.', 112)).toBe(1);
    expect(linesFor('OKONKWO-NWACHUKWU CHIDIEBERE AMARACHUKWU EMMANUEL', 130)).toBe(3);
    expect(linesFor('', 50)).toBe(1);
  });

  it('watermarks an approved sheet APPROVED, in brand blue, with the DVC (Acad) on the last line', () => {
    expect(buildSheetPdf({ sheet }, codeImage)['watermark']).toBeUndefined();
    const doc = buildSheetPdf(
      {
        sheet,
        official: true,
        signOff: { hod: null, dean: null, dvc: { name: 'Prof. Ada Obi', at: '2026-12-10T09:00:00' } },
      },
      codeImage,
    );
    expect(doc['watermark']).toEqual(jasmine.objectContaining({ text: 'APPROVED', color: '#2793FF' }));
    const all = texts(doc.content);
    expect(all).toContain('Prof. Ada Obi');
    expect(all).toContain('10/12/2026');
    // Said in the top margin of every page, where it costs the rows nothing.
    expect(texts((doc['header'] as () => unknown)())).toContain(
      'Approved by the DVC (Acad) — this sheet is the official record of these results.',
    );
  });

  it('prints a Degree Result with each year\'s TGP and TNU and the class', () => {
    const degree: ISheet = {
      ...sheet,
      header: { ...header, title: 'DEGREE RESULT', year: 'FIVE EXTRA', semester: 'RAIN', session: '2023/2024' },
      rows: [],
      columns: [],
      reason: null,
      degreeColumns: [
        { session: '2016/2017', label: '1ST YEAR' },
        { session: '2022/2023', label: '5TH EXTRA YEAR' },
      ],
      degreeRows: [
        {
          sn: 1,
          studentId: 's1',
          registrationNumber: '20161131315',
          fullName: 'IFEANYI UGOCHUKWU CHRISTIAN',
          years: { '2016/2017': { tgp: 103, tnu: 41 }, '2022/2023': null },
          total: { tgp: 103, tnu: 41 },
          cgpa: 2.51,
          classOfDegree: '2ND CLASS HONOURS (LOWER DIVISION)',
        },
      ],
    };
    const doc = buildSheetPdf({ sheet: degree }, codeImage);
    const table = tablesOf(doc.content)[0].table;
    for (const row of table.body) expect(row.length).toBe(table.widths.length);
    const all = texts(doc.content);
    expect(all).toContain('1ST YEAR\n2016/2017');
    expect(all).toContain('CLASS OF DEGREE');
    expect(all).toContain('2.51');
    expect(all).toContain('2ND CLASS HONOURS (LOWER DIVISION)');
  });

  it('narrows course columns as they multiply', () => {
    expect(courseWidth(9)).toBe(20);
    expect(courseWidth(30)).toBeLessThan(20);
    expect(courseWidth(80)).toBe(9);
  });

  // Found 2026-12-08: with every student on the sheet a class reached 18
  // courses and REMARK ran off an A4 page — padding and rules were not counted.
  it('fits the whole table on the page it is printed on, padding and rules counted', () => {
    const pageWidth = { A4: 842, A3: 1191 };
    for (const columns of [1, 9, 14, 18, 24, 30, 40]) {
      const size = sheetPageSize(columns);
      const widths = 18 + 62 + 112 + columns * courseWidth(columns) + 3 * (28 + 24 + 28) + 32;
      const extras = 5 * (13 + columns) + 1;
      expect(widths + extras).toBeLessThanOrEqual(pageWidth[size] - 48);
    }
  });

  it('prints on A4 like the paper, and on A3 only when the courses would not fit', () => {
    expect(sheetPageSize(9)).toBe('A4');
    expect(sheetPageSize(18)).toBe('A4');
    expect(sheetPageSize(19)).toBe('A3');
    expect(courseWidth(18)).toBeGreaterThanOrEqual(9);
  });

  it('marks a grade from a lost script with * and says what it means', () => {
    const marked: ISheet = {
      ...sheet,
      rows: [{ ...sheet.rows[0], missingMarks: { c2: ['EXAM'] } }],
    };
    const all = texts(buildSheetPdf({ sheet: marked, pageNumber: 1 }, codeImage).content);
    expect(all).toContain('F*');
    expect(all).toContain('D');
    expect(all.some((text) => text.startsWith('* A score recorded as missing'))).toBeTrue();
    // Nothing missing, no note.
    const plain = texts(buildSheetPdf({ sheet, pageNumber: 1 }, codeImage).content);
    expect(plain.some((text) => text.startsWith('* A score recorded as missing'))).toBeFalse();
  });

  it('prints a Corrected Result: each corrected score old and new, GPA and CGPA, and why', () => {
    const corrected: ISheet = {
      header: { ...header, title: 'CORRECTED RESULT' },
      columns: [],
      rows: [],
      degreeColumns: [],
      degreeRows: [],
      reason: null,
      correctionRows: [
        {
          sn: 1,
          correctionId: 'k1',
          studentId: 's1',
          registrationNumber: '20161131315',
          name: 'IFEANYI U. C.',
          courseId: 'c2',
          code: 'CHM 102',
          units: 3,
          score: { before: 38, after: 54 },
          grade: { before: 'F', after: 'C' },
          reason: 'MISSING SCRIPT OR SCORE FOUND — THE EXAM SCRIPT WAS FOUND',
          gpa: { before: 2.45, after: 3.05 },
          cgpa: { before: 2.51, after: 2.8 },
          currentCgpa: { before: 2.16, after: 2.36 },
        },
      ],
    };
    const doc = buildSheetPdf({ sheet: corrected, pageNumber: 4 }, codeImage);
    const all = texts(doc.content);
    for (const expected of [
      'CORRECTED RESULT',
      'CHM 102',
      'WAS',
      'NOW',
      'CGPA TODAY',
      '38',
      '54',
      'F',
      'C',
      '2.45',
      '3.05',
      '2.80',
      '2.36',
      'MISSING SCRIPT OR SCORE FOUND — THE EXAM SCRIPT WAS FOUND',
    ]) {
      expect(all).toContain(expected);
    }
    // No course codes on end, no semester blocks: a row per corrected score.
    expect(codes.length).toBe(0);
    expect(all).not.toContain('COURSES AND UNITS OFFERED');
    expect(doc['pageSize']).toBe('A4');
    const table = tablesOf(doc.content)[0].table;
    for (const row of table.body) expect(row.length).toBe(table.widths.length);
    // Without later semesters, there is no CGPA TODAY column.
    const earlier = buildSheetPdf(
      { sheet: { ...corrected, correctionRows: [{ ...corrected.correctionRows![0], currentCgpa: null }] }, pageNumber: 4 },
      codeImage,
    );
    expect(texts(earlier.content)).not.toContain('CGPA TODAY');
  });

  it('names the file after the sheet', () => {
    expect(sheetFileName(sheet, 2)).toBe('IG 2 MATHEMATICS OMITTED RESULT YEAR ONE HARMATTAN 2016-2017');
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

describe("buildSheetPdf on a partner's address (white-label §3)", () => {
  afterEach(() => setBrandNow(ACHEVA_BRAND));

  const footerOf = (doc: ReturnType<typeof buildSheetPdf>) =>
    texts((doc['footer'] as (p: number, n: number) => unknown)(1, 1)).join(' ');

  it("names the partner, adds Powered by Acheva, and marks the sheet in the partner's colours", () => {
    setBrandNow(REDLINE);
    const approved = buildSheetPdf({ sheet, official: true, verification }, codeImage);
    expect(footerOf(approved)).toContain('Prepared on Redline · Powered by Acheva ·');
    expect(approved['watermark']).toEqual(jasmine.objectContaining({ text: 'APPROVED', color: '#C62828' }));
    expect(JSON.stringify((approved['header'] as () => unknown)())).toContain('#C62828');
    const draft = buildSheetPdf({ sheet, draft: true }, codeImage);
    expect(draft['watermark']).toEqual(jasmine.objectContaining({ text: 'DRAFT', color: '#EF9A9A' }));
    expect(JSON.stringify([approved, draft]).toUpperCase()).not.toContain('#2793FF');
  });

  it('says nothing of Acheva when Acheva has not switched "Powered by" on', () => {
    setBrandNow({ ...REDLINE, showPoweredBy: false });
    const doc = buildSheetPdf({ sheet }, codeImage);
    expect(footerOf(doc)).toContain('Prepared on Redline ·');
    expect(footerOf(doc) + texts(doc.content).join(' ')).not.toContain('Acheva');
  });
});
