import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { IGradeReportScan, IScanCell, IScannedRow } from '../models/earlier-results.model';
import { IScanReviewData, IScanReviewResult, ScanReviewDialog } from './scan-review-dialog.component';

/**
 * Checking a photographed grade report against the paper (a hand-kept copy of
 * the management portal's spec, for Earlier Results). The one thing it
 * must never do is let a cell the reader was unsure of reach the draft
 * without a person saying what is on the paper. These lock that gate.
 *
 * Built from the real FUTO sheet's row 35: TEST holds a stray "S", which the
 * reader returned as an uncertain 5 (the API leaves it empty and flags it).
 */

const read = (value: string | number): IScanCell => ({
  status: 'read',
  value,
  raw: String(value),
  confidence: 0.99,
});

const futoRow35: IScannedRow = {
  rowNumber: 35,
  page: 1,
  sumMatches: false,
  check: ['test'],
  row: {
    regNo: '20241486485',
    name: 'UZOMA PRECIOUS',
    test: null,
    lab: null,
    exam: 54,
    total: 54,
    grade: 'C',
  },
  cells: {
    registrationNumber: read('20241486485'),
    name: read('UZOMA PRECIOUS'),
    test: { status: 'uncertain', value: 5, raw: 'S', confidence: 0.62 },
    exam: read(54),
    total: read(54),
    grade: read('C'),
  },
};

const cleanRow: IScannedRow = {
  rowNumber: 1,
  page: 1,
  sumMatches: true,
  check: [],
  row: {
    regNo: '20241436385',
    name: 'AGBATA POSSIBLE SOPURU',
    test: 16,
    lab: null,
    exam: 65,
    total: 81,
    grade: 'A',
  },
  cells: {
    registrationNumber: read('20241436385'),
    name: read('AGBATA POSSIBLE SOPURU'),
    test: read(16),
    exam: read(65),
    total: read(81),
    grade: read('A'),
  },
};

const COLUMNS = [
  { key: 'name', header: 'NAMES', maximum: null },
  { key: 'registrationNumber', header: 'REG. NO.', maximum: null },
  { key: 'test', header: 'TEST', maximum: 30 },
  { key: 'exam', header: 'EXAM', maximum: null },
  { key: 'total', header: 'TOTAL', maximum: null },
  { key: 'grade', header: 'GRADE', maximum: null },
] as const;

const scanOf = (rows: IScannedRow[], pageCount = 1): IGradeReportScan => ({
  columns: [...COLUMNS],
  pages: Array.from({ length: pageCount }, (_, i) => ({
    page: i + 1,
    // Page 2 prints no maximum for TEST.
    columns: i === 0 ? [...COLUMNS] : COLUMNS.map((column) => ({ ...column, maximum: null })),
    skewDegrees: 0,
    warnings: [],
    rows: rows.filter((row) => row.page === i + 1).length,
    ms: 15000,
  })),
  warnings: [],
  rows,
  rowsToCheck: rows.filter((row) => row.check.length > 0).length,
  sumMismatches: 0,
  ms: 15000 * pageCount,
});

describe('ScanReviewDialog', () => {
  let closed: IScanReviewResult | null | 'not closed';
  let fixture: ComponentFixture<ScanReviewDialog>;
  let component: ScanReviewDialog;

  async function mount(rows: IScannedRow[], pageCount = 1) {
    closed = 'not closed';
    const data: IScanReviewData = {
      scan: scanOf(rows, pageCount),
      photos: Array.from(
        { length: pageCount },
        (_, i) => new File([new Uint8Array([1])], `page-${i + 1}.jpg`, { type: 'image/jpeg' }),
      ),
      courseCode: 'MTH 101',
    };
    await TestBed.configureTestingModule({
      imports: [ScanReviewDialog],
      providers: [
        { provide: MAT_DIALOG_DATA, useValue: data },
        {
          provide: MatDialogRef,
          useValue: { close: (value: IScanReviewResult | null) => (closed = value) },
        },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ScanReviewDialog);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  const row = (n: number) => component.rows.find((r) => r.rowNumber === n)!;

  it('starts an unsure cell empty and blocks the draft until it is dealt with', async () => {
    await mount([cleanRow, futoRow35]);
    expect(component.value(row(35), 'test')).toBe('');
    expect(component.isOpen(row(35), 'test')).toBeTrue();
    expect(component.outstanding()).toBe(1);
    component.finish();
    expect(closed).toBe('not closed');
  });

  it('shows what the reader saw and offers its guess, without filling it in', async () => {
    await mount([futoRow35]);
    expect(component.seen(row(35), 'test')).toBe('S');
    expect(component.suggestion(row(35), 'test')).toBe('5');
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Read as “S”');
    expect(text).toContain('Use 5');
  });

  it('records "blank on paper" as nothing written, and sends every row whole', async () => {
    await mount([cleanRow, futoRow35]);
    component.markBlank(row(35), 'test');
    expect(component.outstanding()).toBe(0);
    component.finish();
    const sent = closed as IScanReviewResult;
    expect(sent).toEqual([
      {
        regNo: '20241436385',
        name: 'AGBATA POSSIBLE SOPURU',
        test: 16,
        lab: null,
        exam: 65,
        total: 81,
        grade: 'A',
      },
      {
        regNo: '20241486485',
        name: 'UZOMA PRECIOUS',
        test: null,
        lab: null,
        exam: 54,
        total: 54,
        grade: 'C',
      },
    ]);
  });

  it('does not count clearing a typed value as "blank on paper"', async () => {
    await mount([futoRow35]);
    component.edit(row(35), 'test', '7');
    expect(component.outstanding()).toBe(0);
    component.edit(row(35), 'test', '');
    expect(component.outstanding()).toBe(1);
  });

  it('takes a half-mark, and refuses what cannot be a score', async () => {
    await mount([futoRow35]);
    component.edit(row(35), 'test', '12.5');
    expect(component.error(row(35), 'test')).toBeNull();
    component.edit(row(35), 'test', 'S');
    expect(component.error(row(35), 'test')).toBe('A number, e.g. 12 or 12.5');
    expect(component.outstanding()).toBe(1);
    // Over the printed maximum of 30.
    component.edit(row(35), 'test', '35');
    expect(component.error(row(35), 'test')).toBe('At most 30');
    component.useSuggestion(row(35), 'test');
    expect(component.value(row(35), 'test')).toBe('5');
    expect(component.outstanding()).toBe(0);
  });

  it('warns, without blocking, when the total does not add up', async () => {
    await mount([futoRow35]);
    component.edit(row(35), 'test', '5');
    expect(component.sumDisagrees(row(35))).toBeTrue();
    component.markBlank(row(35), 'test');
    expect(component.sumDisagrees(row(35))).toBeFalse();
  });

  it('asks for an unsure registration number and name to be confirmed or corrected', async () => {
    const unsure: IScannedRow = { ...cleanRow, check: ['regNo', 'name'] };
    await mount([unsure]);
    expect(component.value(row(1), 'regNo')).toBe('20241436385');
    expect(component.outstanding()).toBe(2);
    component.confirmAsRead(row(1), 'regNo');
    component.edit(row(1), 'name', 'AGBATA  POSSIBLE   S.');
    expect(component.outstanding()).toBe(0);
    component.finish();
    expect((closed as IScanReviewResult)[0].name).toBe('AGBATA POSSIBLE S.');
  });

  it('checks an unsure grade as a letter A to F', async () => {
    const unsureGrade: IScannedRow = {
      ...cleanRow,
      check: ['grade'],
      row: { ...cleanRow.row, grade: null },
      cells: {
        ...cleanRow.cells,
        grade: { status: 'uncertain', value: 'B', raw: '8', confidence: 0.5 },
      },
    };
    await mount([unsureGrade]);
    expect(component.suggestion(row(1), 'grade')).toBe('B');
    component.edit(row(1), 'grade', 'G');
    expect(component.error(row(1), 'grade')).toBe('A grade is a letter A–F');
    component.edit(row(1), 'grade', 'a');
    expect(component.outstanding()).toBe(0);
    component.finish();
    expect((closed as IScanReviewResult)[0].grade).toBe('A');
  });

  it('shows the page a row is on, and judges each row by its own page’s heading', async () => {
    const onPage2: IScannedRow = { ...futoRow35, rowNumber: 36, page: 2 };
    await mount([cleanRow, futoRow35, onPage2], 2);
    expect(component.photoUrls.length).toBe(2);
    expect(component.page()).toBe(1);
    component.showPage(onPage2.page);
    expect(component.page()).toBe(2);
    expect(component.photoUrl()).toBe(component.photoUrls[1]);

    // TEST (30) on page 1; page 2 prints no maximum, so 100 holds.
    component.edit(row(35), 'test', '35');
    expect(component.error(row(35), 'test')).toBe('At most 30');
    component.edit(row(36), 'test', '35');
    expect(component.error(row(36), 'test')).toBeNull();

    fixture.detectChanges();
    const text = ((fixture.nativeElement as HTMLElement).textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain('read from 2 pages');
    expect(text).toContain('p. 2');
  });

  it('lists only the rows to check at first, when there are any', async () => {
    await mount([cleanRow, futoRow35]);
    expect(component.visibleRows().map((r) => r.rowNumber)).toEqual([35]);
    component.onlyToCheck.set(false);
    expect(component.visibleRows().length).toBe(2);
  });
});
