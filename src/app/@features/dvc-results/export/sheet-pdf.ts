import { ISheet, ISignature, ISignOff } from '../models/dvc-result.model';
import {
  formatDate,
  gpa,
  gradeCell,
  hasMissingMarks,
  MISSING_MARK_NOTE,
  pageCode,
  totalsCells,
} from '../utils/sheet-format';

/**
 * The DVC sheet as a pdfmake document — the user's paper, A4 landscape (A3
 * when the courses would not fit), with four sign lines — Course Advisor, HOD, Dean and DVC,
 * each with its date — and, once the DVC approves, an APPROVED watermark
 * (2026-12-08). Pure: the caller hands in `codeImage`, which draws a course
 * code standing on end (pdfmake cannot rotate text), so this stays free of
 * the browser and is tested directly.
 *
 * Hand-kept copy of acheva-management-WEB-UI's; change one, change both.
 */
export interface SheetPdfInput {
  readonly sheet: ISheet;
  readonly pageNumber?: number | null;
  readonly signOff?: ISignOff | null;
  /** Approved by the DVC: the official record, watermarked APPROVED. */
  readonly official?: boolean;
  readonly generatedAt?: Date;
}

export interface SheetPdfDocument {
  content: unknown[];
  [key: string]: unknown;
}

/** A PNG data URI of `code` written bottom-to-top. */
export type CodeImage = (code: string) => string;

const MARGIN = 24;
/** Landscape widths in points: A4, and A3 for a sheet with many courses. */
const PAGE_WIDTHS = { A4: 842, A3: 1191 } as const;
export type SheetPageSize = keyof typeof PAGE_WIDTHS;
const PAGE_WIDTH = PAGE_WIDTHS.A4 - 2 * MARGIN;
const CODE_HEIGHT = 46;
const DOTS = '…………………………………';

type Cell = Record<string, unknown> | string;

const th = (text: string, extra: Record<string, unknown> = {}): Cell => ({
  text,
  style: 'th',
  ...extra,
});
const td = (text: unknown, extra: Record<string, unknown> = {}): Cell => ({
  text: text === null || text === undefined ? '' : String(text),
  style: 'td',
  ...extra,
});

// SN, REG. NO., the names (at least), CURRENT/PREVIOUS/CUMMULATIVE, REMARK.
const FIXED_WIDTHS = 18 + 62 + 112 + 3 * (28 + 24 + 28) + 32;
const FIXED_COLUMNS = 3 + 9 + 1;
/** Every column costs 2 + 2 of padding and a 1 pt rule besides its width. */
const PER_COLUMN = 5;
const MIN_COURSE = 9;
const MAX_COURSE = 24;

const roomPerCourse = (size: SheetPageSize, columns: number): number =>
  (PAGE_WIDTHS[size] -
    2 * MARGIN -
    FIXED_WIDTHS -
    PER_COLUMN * (FIXED_COLUMNS + columns) -
    1) /
  columns;

/**
 * A4 landscape, like the paper — unless the class took so many courses that
 * their columns would be too narrow to read; then A3 (2026-12-08: with every
 * student on the sheet, a class of carry-overs reached 18 courses and the
 * table ran off an A4 page).
 */
export function sheetPageSize(columns: number): SheetPageSize {
  return columns === 0 || roomPerCourse('A4', columns) >= MIN_COURSE
    ? 'A4'
    : 'A3';
}

/** Course columns narrow as they multiply, so the sheet always fits the page. */
export function courseWidth(
  columns: number,
  size: SheetPageSize = sheetPageSize(columns)
): number {
  if (columns === 0) return 15;
  return Math.max(
    MIN_COURSE,
    Math.min(MAX_COURSE, Math.floor(roomPerCourse(size, columns)))
  );
}

function semesterTable(sheet: ISheet, codeImage: CodeImage) {
  const columns = sheet.columns;
  const n = Math.max(columns.length, 1);
  const width = courseWidth(columns.length);
  // Labels sit at the foot of their spanned cells, as on the paper.
  const low = (rows: number) => ({
    margin: [0, rows === 3 ? CODE_HEIGHT + 4 : CODE_HEIGHT - 8, 0, 0],
  });

  const first: Cell[] = [
    th('SN', { rowSpan: 3, ...low(3) }),
    th('REG. NO.', { rowSpan: 3, ...low(3) }),
    th('NAMES OF STUDENTS', { rowSpan: 3, ...low(3) }),
    th('COURSES AND UNITS OFFERED', { colSpan: n }),
    ...Array.from({ length: n - 1 }, () => ''),
  ];
  for (const label of ['CURRENT', 'PREVIOUS', 'CUMMULATIVE']) {
    first.push(th(label, { colSpan: 3, rowSpan: 2, ...low(2) }), '', '');
  }
  first.push(th('REMARK', { rowSpan: 2, ...low(2) }));

  const second: Cell[] = ['', '', ''];
  if (columns.length) {
    for (const column of columns) {
      second.push({
        image: codeImage(column.code),
        width: 8,
        height: CODE_HEIGHT,
        alignment: 'center',
      });
    }
  } else {
    second.push('');
  }
  second.push(...Array.from({ length: 10 }, () => ''));

  const third: Cell[] = ['', '', ''];
  if (columns.length)
    for (const column of columns)
      third.push(th(column.units === null ? '' : String(column.units)));
  else third.push('');
  for (let block = 0; block < 3; block += 1)
    third.push(th('TGP'), th('TNU'), th('GPA'));
  third.push('');

  const body: Cell[][] = [first, second, third];
  for (const row of sheet.rows) {
    body.push([
      td(row.sn),
      td(row.registrationNumber),
      td(row.name, { alignment: 'left' }),
      ...(columns.length
        ? columns.map((column) => td(gradeCell(row, column.courseId)))
        : [td('')]),
      ...totalsCells(row.current).map((cell) => td(cell)),
      ...totalsCells(row.previous).map((cell) => td(cell)),
      ...totalsCells(row.cumulative).map((cell) => td(cell)),
      td(row.remark),
    ]);
  }

  return {
    table: {
      headerRows: 3,
      dontBreakRows: true,
      widths: [
        18,
        62,
        '*',
        ...Array.from({ length: n }, () => width),
        ...[28, 24, 28, 28, 24, 28, 28, 24, 28],
        32,
      ],
      body,
    },
    layout: gridLayout,
  };
}

function degreeTable(sheet: ISheet) {
  const years = sheet.degreeColumns;
  const first: Cell[] = [th('', { colSpan: 3 }), '', ''];
  for (const column of years)
    first.push(th(`${column.label}\n${column.session}`, { colSpan: 2 }), '');
  first.push(
    th('TOTAL', { colSpan: 2, margin: [0, 8, 0, 0] }),
    '',
    th('CGPA', { rowSpan: 2, margin: [0, 8, 0, 0] }),
    th('CLASS OF DEGREE', { rowSpan: 2, margin: [0, 8, 0, 0] })
  );

  const second: Cell[] = [th('S/N'), th('REG. NO.'), th('NAMES OF STUDENT')];
  for (let i = 0; i < years.length; i += 1) second.push(th('TGP'), th('TNU'));
  second.push(th('TGP'), th('TNU'), '', '');

  const body: Cell[][] = [first, second];
  for (const row of sheet.degreeRows) {
    const cells: Cell[] = [
      td(row.sn),
      td(row.registrationNumber),
      td(row.fullName, { alignment: 'left' }),
    ];
    for (const column of years) {
      const year = row.years[column.session];
      cells.push(td(year?.tgp ?? ''), td(year?.tnu ?? ''));
    }
    cells.push(
      td(row.total.tgp),
      td(row.total.tnu),
      td(gpa(row.cgpa)),
      td(row.classOfDegree, { alignment: 'left' })
    );
    body.push(cells);
  }
  const yearWidth = Math.max(
    18,
    Math.min(
      26,
      Math.floor(
        (PAGE_WIDTH - (22 + 62 + 150 + 26 + 26 + 30 + 104)) /
          Math.max(years.length * 2, 1)
      ) - 2
    )
  );
  return {
    table: {
      headerRows: 2,
      dontBreakRows: true,
      widths: [
        22,
        62,
        '*',
        ...Array.from({ length: years.length * 2 }, () => yearWidth),
        26,
        26,
        30,
        104,
      ],
      body,
    },
    layout: gridLayout,
  };
}

/**
 * A CORRECTED RESULT (2026-12-09): one row per corrected score, the old and
 * the new side by side — score, grade, the semester's GPA, the CGPA, and the
 * CGPA today when the student has sat semesters since — then the reason.
 */
function correctionTable(sheet: ISheet) {
  const rows = sheet.correctionRows ?? [];
  const today = rows.some((row) => !!row.currentCgpa);
  const groups = [
    'SCORE',
    'GRADE',
    'GPA',
    'CGPA',
    ...(today ? ['CGPA TODAY'] : []),
  ];
  const low = { rowSpan: 2, margin: [0, 6, 0, 0] };
  const first: Cell[] = [
    th('SN', low),
    th('REG. NO.', low),
    th('NAMES OF STUDENTS', low),
    th('COURSE', low),
    th('UNITS', low),
  ];
  for (const group of groups) first.push(th(group, { colSpan: 2 }), '');
  first.push(th('REASON', low));
  const second: Cell[] = ['', '', '', '', ''];
  for (let i = 0; i < groups.length; i += 1) second.push(th('WAS'), th('NOW'));
  second.push('');

  const body: Cell[][] = [first, second];
  for (const row of rows) {
    body.push([
      td(row.sn),
      td(row.registrationNumber),
      td(row.name, { alignment: 'left' }),
      td(row.code),
      td(row.units ?? ''),
      td(row.score.before ?? ''),
      td(row.score.after ?? ''),
      td(row.grade.before ?? ''),
      td(row.grade.after ?? ''),
      td(gpa(row.gpa.before)),
      td(gpa(row.gpa.after)),
      td(gpa(row.cgpa.before)),
      td(gpa(row.cgpa.after)),
      ...(today
        ? [td(gpa(row.currentCgpa?.before)), td(gpa(row.currentCgpa?.after))]
        : []),
      td(row.reason, { alignment: 'left' }),
    ]);
  }
  return {
    table: {
      headerRows: 2,
      dontBreakRows: true,
      widths: [
        18,
        62,
        110,
        44,
        28,
        ...Array.from({ length: groups.length * 2 }, () => 28),
        '*',
      ],
      body,
    },
    layout: gridLayout,
  };
}

/** Heavy black rules, as the paper prints them. */
const gridLayout = {
  hLineWidth: () => 1,
  vLineWidth: () => 1,
  hLineColor: () => '#000000',
  vLineColor: () => '#000000',
  paddingLeft: () => 2,
  paddingRight: () => 2,
  paddingTop: () => 2,
  paddingBottom: () => 2,
};

/** "HOD: Dr. Ada Obi" over "DATE: 08/12/2026" — or the dotted lines, unsigned. */
function signColumn(label: string, signature: ISignature | null | undefined) {
  return {
    width: '*',
    stack: [
      { text: [`${label}: `, { text: signature?.name ?? DOTS, bold: false }] },
      {
        text: [
          `DATE: `,
          { text: signature ? formatDate(signature.at) : DOTS, bold: false },
        ],
        margin: [0, 4, 0, 0],
      },
    ],
  };
}

export function buildSheetPdf(
  input: SheetPdfInput,
  codeImage: CodeImage
): SheetPdfDocument {
  const { sheet } = input;
  const header = sheet.header;
  const degree =
    sheet.degreeRows.length > 0 || header.title === 'DEGREE RESULT';
  const corrected =
    !degree &&
    ((sheet.correctionRows?.length ?? 0) > 0 ||
      header.title === 'CORRECTED RESULT');
  const code = pageCode(input.pageNumber);
  const generated = formatDate(input.generatedAt ?? new Date());

  const content: unknown[] = [
    { text: header.institution, style: 'institution' },
    { text: header.faculty, style: 'faculty' },
    { text: header.title, style: 'title' },
    {
      columns: [
        {
          stack: [`DEPT: ${header.department}`, `YEAR: ${header.year}`],
          width: '*',
        },
        {
          stack: [`SEMESTER: ${header.semester}`, `SESSION: ${header.session}`],
          width: 'auto',
          alignment: 'right',
        },
      ],
      style: 'meta',
    },
    degree
      ? degreeTable(sheet)
      : corrected
        ? correctionTable(sheet)
        : semesterTable(sheet, codeImage),
  ];

  if (!degree && hasMissingMarks(sheet.rows))
    content.push({ text: MISSING_MARK_NOTE, style: 'reason' });
  if (sheet.reason)
    content.push({ text: `REASON: ${sheet.reason}`, style: 'reason' });

  const sign = input.signOff;
  content.push({
    columns: [
      signColumn('COURSE ADVISOR', sign?.ca),
      signColumn('HOD', sign?.hod),
      signColumn(`DEAN, ${header.facultyCode}`, sign?.dean),
      signColumn('DVC', sign?.dvc),
    ],
    columnGap: 16,
    style: 'signs',
  });
  if (input.official) {
    content.push({
      text: 'Approved by the DVC — this sheet is the official record of these results.',
      style: 'official',
    });
  }

  return {
    pageSize: degree || corrected ? 'A4' : sheetPageSize(sheet.columns.length),
    pageOrientation: 'landscape',
    pageMargins: [MARGIN, 34, MARGIN, 30],
    ...(input.official
      ? {
          watermark: {
            text: 'APPROVED',
            color: '#2793FF',
            opacity: 0.1,
            bold: false,
            angle: -24,
          },
        }
      : {}),
    info: {
      title: `${header.department} ${header.title} ${header.year} ${header.semester} ${header.session}`,
    },
    header: () =>
      code
        ? {
            text: code,
            alignment: 'right',
            margin: [24, 14, 30, 0],
            fontSize: 10,
          }
        : '',
    footer: (page: number, pages: number) => ({
      columns: [
        {
          text: `Prepared on Acheva · ${generated}`,
          fontSize: 7,
          color: '#555555',
        },
        {
          text: pages > 1 ? `Page ${page} of ${pages}` : '',
          fontSize: 7,
          color: '#555555',
          alignment: 'right',
        },
      ],
      margin: [24, 8, 24, 0],
    }),
    defaultStyle: { font: 'Roboto', fontSize: 8 },
    styles: {
      institution: { fontSize: 13, bold: true, alignment: 'center' },
      faculty: {
        fontSize: 12,
        bold: true,
        alignment: 'center',
        margin: [0, 2, 0, 14],
      },
      title: {
        fontSize: 11,
        bold: true,
        alignment: 'center',
        margin: [0, 0, 0, 6],
      },
      meta: { fontSize: 9, margin: [0, 0, 0, 2] },
      th: { fontSize: 7.5, bold: true, alignment: 'center' },
      td: { fontSize: 8, alignment: 'center' },
      reason: { fontSize: 9, margin: [60, 14, 0, 0] },
      signs: { fontSize: 9, bold: true, margin: [0, 26, 0, 0] },
      official: { fontSize: 8, color: '#2793FF', margin: [0, 10, 0, 0] },
    },
    content,
  };
}

/** "MATHEMATICS SEMESTER RESULT ONE HARMATTAN 2025-2026" — safe as a file name. */
export function sheetFileName(
  sheet: ISheet,
  pageNumber?: number | null
): string {
  const h = sheet.header;
  return [
    pageCode(pageNumber),
    h.department,
    h.title,
    `YEAR ${h.year}`,
    h.semester,
    h.session,
  ]
    .filter(Boolean)
    .join(' ')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}
