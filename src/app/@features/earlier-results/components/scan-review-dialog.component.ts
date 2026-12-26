import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import {
  MAT_DIALOG_DATA,
  MatDialogConfig,
  MatDialogRef,
} from '@angular/material/dialog';
import {
  IEarlierRow,
  IGradeReportScan,
  IScanColumn,
  IScannedRow,
  ScanField,
} from '../models/earlier-results.model';

export interface IScanReviewData {
  readonly scan: IGradeReportScan;
  /** The photos, one per page in order, shown from this device: none is uploaded to be kept. */
  readonly photos: readonly File[];
  /** "MTH 101", for the heading. */
  readonly courseCode: string;
}

/** The checked rows, as the draft will be made from them. */
export type IScanReviewResult = IEarlierRow[];

/** Photo beside the table: as wide and tall as the screen allows. */
export const SCAN_REVIEW_DIALOG: MatDialogConfig = {
  width: 'min(1280px, 96vw)',
  maxWidth: '96vw',
  height: '90vh',
  disableClose: true,
};

type ScoreField = 'test' | 'lab' | 'exam' | 'total';
const SCORE_ORDER: readonly ScoreField[] = ['test', 'lab', 'exam', 'total'];
const LABELS: Record<ScanField, string> = {
  regNo: 'Reg. No.',
  name: 'Name',
  test: 'Test',
  lab: 'Lab',
  exam: 'Exam',
  total: 'Total',
  grade: 'Grade',
};
/** Where each field's reading sits in the scan's cells. */
const CELL_OF: Record<ScanField, keyof IScannedRow['cells']> = {
  regNo: 'registrationNumber',
  name: 'name',
  test: 'test',
  lab: 'lab',
  exam: 'exam',
  total: 'total',
  grade: 'grade',
};

/**
 * A hand-kept copy of the management portal's `scan-review-dialog` (old
 * results), for a Course Advisor's earlier results (2026-12-26): change
 * one, change both.
 *
 * Checking a photographed Official Grade Report against the paper
 * (2026-12-23), before it becomes a draft.
 *
 * The photo sits beside what was read from it. Every cell the reader was not
 * sure of is highlighted. An unsure score or grade starts EMPTY: the person
 * types it from the paper, takes the reader's guess, or says the cell is
 * blank on the paper; each a deliberate act. An unsure registration number or
 * name is shown as read and must be confirmed or corrected. Nothing the
 * reader guessed reaches the draft on its own. (On the real FUTO sheet a
 * stray "S" in an empty TEST cell came back as an uncertain 5.)
 *
 * Clearing a cell back to empty does NOT count as "blank on paper": that has
 * to be said on purpose. Everything else (whose number it is, a grade that
 * disagrees with its total) is for the draft's own checks, as with a typed-up
 * sheet.
 */
@Component({
  selector: 'app-scan-review-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet],
  templateUrl: './scan-review-dialog.component.html',
  styleUrl: './scan-review-dialog.component.scss',
})
export class ScanReviewDialog {
  private readonly ref =
    inject<MatDialogRef<ScanReviewDialog, IScanReviewResult | null>>(
      MatDialogRef
    );
  readonly data = inject<IScanReviewData>(MAT_DIALOG_DATA);
  readonly scan = this.data.scan;
  readonly labels = LABELS;

  // ── The photo ─────────────────────────────────────────────────────────

  readonly photoUrls = this.data.photos.map((photo) =>
    URL.createObjectURL(photo)
  );
  /** The page shown beside the table, 1 for the first. */
  readonly page = signal(1);
  readonly photoUrl = computed(
    () => this.photoUrls[this.page() - 1] ?? this.photoUrls[0]
  );
  /** 1 = the photo's width fits the pane. */
  readonly zoom = signal(1);

  constructor() {
    inject(DestroyRef).onDestroy(() =>
      this.photoUrls.forEach((url) => URL.revokeObjectURL(url))
    );
  }

  showPage(page: number): void {
    if (page >= 1 && page <= this.photoUrls.length) this.page.set(page);
  }

  zoomIn(): void {
    this.zoom.update((z) => Math.min(4, z + 0.5));
  }

  zoomOut(): void {
    this.zoom.update((z) => Math.max(1, z - 0.5));
  }

  // ── Rows and columns ──────────────────────────────────────────────────

  readonly rows: readonly IScannedRow[] = this.scan.rows;

  /** The score columns this sheet has, in the grade report's order. */
  readonly scoreColumns: readonly IScanColumn[] = SCORE_ORDER.map((key) =>
    this.scan.columns.find((column) => column.key === key)
  ).filter((column): column is IScanColumn => !!column);

  /** An old result keeps the paper's grade, when the sheet has one. */
  readonly showGrade = this.scan.columns.some(
    (column) => column.key === 'grade'
  );

  /** Every field a row has here, in the order shown. */
  readonly fields: readonly ScanField[] = [
    'regNo',
    'name',
    ...this.scoreColumns.map((column) => column.key as ScoreField),
    ...(this.showGrade ? (['grade'] as const) : []),
  ];

  /** What each cell holds now, as typed. Keyed `row:field`. */
  private readonly values = signal<Readonly<Record<string, string>>>(
    this.initialValues()
  );

  /** Flagged cells dealt with on purpose. */
  private readonly settled = signal<ReadonlySet<string>>(new Set());

  readonly onlyToCheck = signal(this.scan.rowsToCheck > 0);

  readonly visibleRows = computed(() =>
    this.onlyToCheck()
      ? this.rows.filter((row) => row.check.length > 0)
      : this.rows
  );

  // ── Cells ─────────────────────────────────────────────────────────────

  value(row: IScannedRow, field: ScanField): string {
    return this.values()[key(row, field)] ?? '';
  }

  isFlagged(row: IScannedRow, field: ScanField): boolean {
    return row.check.includes(field);
  }

  isSettled(row: IScannedRow, field: ScanField): boolean {
    return this.settled().has(key(row, field));
  }

  /** Flagged, and still waiting for a person. */
  isOpen(row: IScannedRow, field: ScanField): boolean {
    return this.isFlagged(row, field) && !this.isSettled(row, field);
  }

  isBlankOnPaper(row: IScannedRow, field: ScanField): boolean {
    return this.isSettled(row, field) && this.value(row, field) === '';
  }

  label(field: ScanField): string {
    return LABELS[field];
  }

  /** A registration number or name: shown as read, confirmed rather than retyped. */
  isText(field: ScanField): boolean {
    return field === 'regNo' || field === 'name';
  }

  /** Exactly what the reader saw, so the person knows where to look. */
  seen(row: IScannedRow, field: ScanField): string | null {
    const raw = row.cells[CELL_OF[field]]?.raw;
    return raw ? raw : null;
  }

  /** The reader's guess at an unsure score or grade, offered but never filled in. */
  suggestion(row: IScannedRow, field: ScanField): string | null {
    if (this.isText(field)) return null;
    const cell = row.cells[CELL_OF[field]];
    if (!cell || cell.status !== 'uncertain' || cell.value === null)
      return null;
    const value = String(cell.value).toUpperCase();
    return this.problem(field, value, row.page) ? null : value;
  }

  edit(row: IScannedRow, field: ScanField, value: string): void {
    const k = key(row, field);
    const typed =
      field === 'name' ? value.replace(/\s+/g, ' ').trimStart() : value.trim();
    this.values.update((values) => ({ ...values, [k]: typed }));
    // Typing a value settles the cell; emptying it again does not.
    this.settled.update((set) => {
      const next = new Set(set);
      if (typed.trim() !== '') next.add(k);
      else next.delete(k);
      return next;
    });
  }

  useSuggestion(row: IScannedRow, field: ScanField): void {
    const suggestion = this.suggestion(row, field);
    if (suggestion !== null) this.edit(row, field, suggestion);
  }

  markBlank(row: IScannedRow, field: ScanField): void {
    const k = key(row, field);
    this.values.update((values) => ({ ...values, [k]: '' }));
    this.settled.update((set) => new Set(set).add(k));
  }

  /** "It is right as shown", for an unsure registration number or name. */
  confirmAsRead(row: IScannedRow, field: ScanField): void {
    if (this.value(row, field).trim() === '') return;
    this.settled.update((set) => new Set(set).add(key(row, field)));
  }

  error(row: IScannedRow, field: ScanField): string | null {
    return this.problem(field, this.value(row, field), row.page);
  }

  /** The maximum a page's heading prints for a column ("TEST (30)"), else 100. */
  private maximumFor(field: ScanField, page: number): number {
    const columns = this.scan.pages?.[page - 1]?.columns ?? this.scan.columns;
    const printed = columns.find((column) => column.key === field)?.maximum;
    return Math.min(100, printed ?? 100);
  }

  private problem(
    field: ScanField,
    value: string,
    page: number
  ): string | null {
    const text = value.trim();
    if (field === 'regNo') {
      if (!text) return 'Type the registration number';
      return text.length > 30 ? 'Too long for a registration number' : null;
    }
    if (field === 'name') {
      if (!text) return 'Type the name';
      return text.length > 120 ? 'Too long for a name' : null;
    }
    if (text === '') return null;
    if (field === 'grade')
      return /^[A-F]$/i.test(text) ? null : 'A grade is a letter A–F';
    // Old sheets carry moderated half-marks.
    if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return 'A number, e.g. 12 or 12.5';
    const maximum = this.maximumFor(field, page);
    return Number(text) > maximum ? `At most ${maximum}` : null;
  }

  /**
   * Test + lab + exam against the total, as the cells stand now. A warning,
   * not a block: paper sheets carry moderated totals.
   */
  sumDisagrees(row: IScannedRow): boolean {
    const total = this.number(row, 'total');
    if (total === null) return false;
    const parts = (['test', 'lab', 'exam'] as const).map((field) =>
      this.number(row, field)
    );
    if (parts.every((part) => part === null)) return false;
    const sum = parts.reduce<number>((acc, part) => acc + (part ?? 0), 0);
    return Math.abs(sum - total) > 0.5;
  }

  private number(row: IScannedRow, field: ScoreField): number | null {
    if (!this.scoreColumns.some((column) => column.key === field)) return null;
    const value = this.value(row, field);
    if (value === '' || this.problem(field, value, row.page)) return null;
    return Number(value);
  }

  // ── Gate ──────────────────────────────────────────────────────────────

  /** Cells still open, or holding something that cannot go on the sheet. */
  readonly outstanding = computed(() => {
    this.values();
    this.settled();
    let count = 0;
    for (const row of this.rows) {
      for (const field of this.fields)
        if (this.isOpen(row, field) || this.error(row, field)) count++;
    }
    return count;
  });

  readonly rowsLeft = computed(() => {
    this.values();
    this.settled();
    return this.rows.filter((row) =>
      this.fields.some(
        (field) => this.isOpen(row, field) || this.error(row, field)
      )
    ).length;
  });

  finish(): void {
    if (this.outstanding() > 0) return;
    this.ref.close(
      this.rows.map((row) => ({
        regNo: this.value(row, 'regNo').trim(),
        name: this.value(row, 'name').trim(),
        test: this.number(row, 'test'),
        lab: this.number(row, 'lab'),
        exam: this.number(row, 'exam'),
        total: this.number(row, 'total'),
        grade: this.showGrade
          ? this.value(row, 'grade').toUpperCase() || null
          : null,
      }))
    );
  }

  cancel(): void {
    this.ref.close(null);
  }

  private initialValues(): Record<string, string> {
    const values: Record<string, string> = {};
    for (const scanned of this.scan.rows) {
      // The API already leaves every unsure score and grade empty; an unsure
      // registration number or name comes as read, to be confirmed.
      const row = scanned.row;
      values[key(scanned, 'regNo')] = row.regNo ?? '';
      values[key(scanned, 'name')] = row.name ?? '';
      for (const field of SCORE_ORDER) {
        const v = row[field];
        values[key(scanned, field)] =
          v === null || v === undefined ? '' : String(v);
      }
      values[key(scanned, 'grade')] = row.grade ?? '';
    }
    return values;
  }
}

function key(row: Pick<IScannedRow, 'rowNumber'>, field: ScanField): string {
  return `${row.rowNumber}:${field}`;
}
