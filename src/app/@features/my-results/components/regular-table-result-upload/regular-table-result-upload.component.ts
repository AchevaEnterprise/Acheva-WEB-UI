import { TitleCasePipe } from '@angular/common';
import {
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  AbstractControl,
  FormArray,
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { MatMenuModule } from '@angular/material/menu';
import { MatTableModule } from '@angular/material/table';
import { ActivatedRoute } from '@angular/router';

import {
  cleanMissingMarks,
  gradeWithMissingMarks,
  MarkComponent,
} from '../../../../@core/utility/missing-marks';
import {
  IScoringPattern,
  partHeading,
  partMax,
} from '../../../../@core/utility/scoring-pattern';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { StatusBadgeComponent } from '../../../../@shared/components/status-badge/status-badge.component';
import { IStudentGrade } from '../../../students/models/student.model';
import {
  ILocalResultEntry,
  SyncStatus,
} from '../../sync/models/local-entry.model';
import { ResultEntryStore } from '../../sync/result-entry-store.service';
import { ResultSyncService } from '../../sync/result-sync.service';
import {
  applyMarksToRow,
  askMissingMarks,
  entryIdFor,
  isPartMissing,
  missingTagTitle,
  openEntryNotes,
} from '../../utils/row-missing-marks';

type GradeColumn = 'test' | 'lab' | 'exam';

@Component({
  selector: 'app-regular-table-result-upload',
  imports: [
    ReactiveFormsModule,
    MatTableModule,
    MatMenuModule,
    StatusBadgeComponent,
    EmptyStateComponent,
  ],
  templateUrl: './regular-table-result-upload.component.html',
  styleUrl: './regular-table-result-upload.component.scss',
  exportAs: 'regularTableResultUploadRef',
  providers: [TitleCasePipe],
})
export class RegularTableResultUploadComponent {
  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly titlecasePipe = inject(TitleCasePipe);
  private readonly host = inject(ElementRef);
  private readonly store = inject(ResultEntryStore);
  private readonly sync = inject(ResultSyncService);
  private readonly dialog = inject(MatDialog);

  students = input<Partial<IStudentGrade>[]>([]);
  searchValue = input<string | null>(null);
  refreshTable = input<boolean>(false);
  /** The result these entries belong to — enables local-first persistence. */
  resultId = input<string>('');
  /** When true the grade inputs render as read-only text (no editing). */
  readonly = input<boolean>(false);

  /**
   * How the course is assessed. On a PRACTICAL_ONLY course the test and exam
   * columns stay visible but are disabled — the template already renders a
   * disabled control as plain text — and the practical carries the whole mark.
   */
  assessmentShape = input<'THEORY' | 'PRACTICAL_ONLY'>('THEORY');

  /**
   * The course's scoring pattern (2026-12-09): each part's limit. A keystroke
   * past it is undone, the heading shows it, and a course with no lab part
   * (Lab 0) has no lab column. Null for a result from before patterns.
   */
  scoringPattern = input<IScoringPattern | null>(null);

  /** A theory course whose pattern gives the lab 0 marks has no lab column. */
  readonly hidesLab = computed(
    () =>
      this.assessmentShape() !== 'PRACTICAL_ONLY' &&
      this.scoringPattern()?.lab === 0
  );

  /** The score columns the arrow keys move between — the ones on screen. */
  private readonly navColumns = computed<readonly GradeColumn[]>(() =>
    this.hidesLab() ? ['test', 'exam'] : ['test', 'lab', 'exam']
  );

  /** The most a part may score (its pattern mark, else 100). */
  maxFor(part: GradeColumn): number {
    return partMax(this.scoringPattern(), part);
  }

  /** " / 20" after a column heading. */
  headingFor(part: GradeColumn): string {
    return partHeading(this.scoringPattern(), part);
  }

  /** A saved score above its part's limit (the pattern changed after it was typed). */
  overMax(row: FormGroup, part: GradeColumn): boolean {
    const value = row.getRawValue()[part] as number | null | undefined;
    return typeof value === 'number' && value > this.maxFor(part);
  }

  /**
   * Registration gating (Slice 4): when non-null, rows whose student is NOT
   * in this list are disabled and sorted to the bottom until the lecturer
   * explicitly enables them. `null` = no registration data → no gating.
   */
  registeredRegNos = input<string[] | null>(null);

  /** Kept for back-compat with the parent's "unsaved changes" guard. */
  hasChangesEvent = output<boolean>();

  /** Lecturer enabled an unregistered student's row — parent audits + notifies CA. */
  overrideEvent = output<{ registrationNumber: string; fullName: string }>();

  /** Rows the lecturer has explicitly enabled despite being unregistered. */
  private readonly overridden = signal<ReadonlySet<string>>(new Set());

  /** Bumped when hydration rewrites row values so the display recomputes. */
  private readonly displayRefresh = signal(0);

  allRows = signal<FormGroup[]>([]);
  dataSource = signal<FormGroup[]>([]);

  readonly status: string = this.route.snapshot.queryParamMap.get('status')!;

  /** Scores can be typed (and parts marked missing) only on an own first draft. */
  readonly editable = computed(
    () => !this.readonly() && (!this.status || this.status === 'DRAFT')
  );

  /** The row menu ("Mark missing…") exists only where scores can be typed. */
  readonly displayedColumns = computed(() => [
    'sn',
    'registrationNumber',
    'fullName',
    'test',
    ...(this.hidesLab() ? [] : ['lab']),
    'exam',
    'total',
    'grade',
    'status',
    ...(this.editable() ? ['actions'] : []),
  ]);

  form = this.fb.group({
    rows: this.fb.array<FormGroup>([]),
  });

  private readonly GRADE_COLUMNS: readonly GradeColumn[] = [
    'test',
    'lab',
    'exam',
  ];

  /** Last value a score cell held before the current keystroke, for clean undo. */
  private readonly lastAccepted = new Map<AbstractControl, number | null>();

  constructor() {
    // Build rows when students arrive, then hydrate from the durable store.
    effect(() => {
      const students = this.students();
      const refresh = this.refreshTable();

      // Only the inputs above may re-run this. The rebuild below reads and
      // writes the table's own signals (allRows, dataSource, readonly); left
      // tracked, a rebuild re-triggered itself forever and froze the tab —
      // which is what made Reference/Unregistered stop responding after an
      // upload, when refreshTable stays true.
      untracked(() => {
        if (refresh) {
          this.initializeFormRows(students);
          void this.hydrateAndActivate();
        } else if (students?.length > 0 && this.rows.length === 0) {
          this.initializeFormRows(students);
          void this.hydrateAndActivate();
        }
      });
    });

    // Registration gating: flag + disable unregistered rows. Touches form
    // controls only (never signals) so it cannot loop; readonly/non-DRAFT
    // tables keep their existing behaviour untouched.
    effect(() => {
      const regNos = this.registeredRegNos();
      const overridden = this.overridden();
      const rows = this.allRows();
      if (rows.length === 0 || !regNos) return;

      const baseEditable =
        !this.readonly() && (!this.status || this.status === 'DRAFT');

      const registered = new Set(regNos);
      for (const row of rows) {
        const regNo = String(row.getRawValue().registrationNumber ?? '');
        // A row that already holds a saved score was enabled on an earlier
        // visit — "Enable" is not stored server-side, only notified — so it
        // stays open. Re-gating it made the lecturer re-enable every scored
        // row on every visit, re-notifying the Course Advisor each time.
        const scored = this.GRADE_COLUMNS.some(
          (column) => (row.get(column)?.value ?? null) !== null
        );
        const gated =
          !registered.has(regNo) && !overridden.has(regNo) && !scored;
        row.patchValue({ unregistered: gated }, { emitEvent: false });
        if (!baseEditable) continue;
        for (const column of this.GRADE_COLUMNS) {
          const ctrl = row.get(column);
          if (!ctrl) continue;
          if (gated && ctrl.enabled) ctrl.disable({ emitEvent: false });
          // Never re-open a part marked missing, or a practical-only
          // course's test and exam.
          if (!gated && ctrl.disabled && this.typable(row, column))
            ctrl.enable({ emitEvent: false });
        }
      }
    });

    // Display: search filter + registered-first ordering (gated rows sink to
    // the bottom when registration data exists).
    effect(() => {
      this.displayRefresh(); // re-run after hydration rewrites
      const term = (this.searchValue() ?? '').trim().toLowerCase();
      const regNos = this.registeredRegNos();
      const overridden = this.overridden();
      const rows = this.allRows();

      const filtered = !term
        ? rows
        : rows.filter((row) => {
            const { registrationNumber, fullName } =
              row.getRawValue() as Partial<IStudentGrade>;
            return (
              registrationNumber?.toLowerCase().includes(term) ||
              fullName?.toLowerCase().includes(term)
            );
          });

      if (!regNos) {
        this.dataSource.set(filtered);
        return;
      }

      const registered = new Set(regNos);
      const gatedRank = (row: FormGroup): number => {
        const regNo = String(row.getRawValue().registrationNumber ?? '');
        return registered.has(regNo) || overridden.has(regNo) ? 0 : 1;
      };
      this.dataSource.set(
        [...filtered].sort((a, b) => {
          const rankDiff = gatedRank(a) - gatedRank(b);
          if (rankDiff !== 0) return rankDiff;
          return String(a.getRawValue().fullName ?? '').localeCompare(
            String(b.getRawValue().fullName ?? '')
          );
        })
      );
    });
  }

  get rows(): FormArray<FormGroup> {
    return this.form.get('rows') as FormArray<FormGroup>;
  }

  private initializeFormRows(students: Partial<IStudentGrade>[]): void {
    this.rows.clear({ emitEvent: false });

    const sorted = [...students].sort((a, b) =>
      (a.fullName ?? '').localeCompare(b.fullName ?? '')
    );

    sorted
      .map((stu) => this.buildStudentRow(stu))
      .forEach((row) => this.rows.push(row, { emitEvent: false }));

    this.rows.markAsPristine();
    this.allRows.set([...this.rows.controls]);
    this.dataSource.set([...this.rows.controls]);
  }

  private buildStudentRow(student: Partial<IStudentGrade>): FormGroup {
    const numberValidator = [
      Validators.required,
      Validators.min(0),
      Validators.max(100),
    ];

    // Read-only when the parent says so (e.g. a lecturer's result already sent
    // to the Course Coordinator) or when the result has moved past DRAFT.
    const isDisabled =
      this.readonly() || (!!this.status && this.status !== 'DRAFT');

    const practicalOnly = this.assessmentShape() === 'PRACTICAL_ONLY';
    const missing = cleanMissingMarks(
      student.missingMarks,
      this.assessmentShape()
    );

    const createNumberControl = (
      value: number | null | undefined,
      required = true,
      disabled = isDisabled
    ) =>
      new FormControl(
        { value: value ?? null, disabled },
        required ? numberValidator : [Validators.min(0), Validators.max(100)]
      );

    return this.fb.group({
      // The saved entry's id. Hydration seeds it as the row's serverId; without
      // it every seeded row had serverId null, so clearing a score saved in an
      // earlier visit only deleted it locally and the server kept it.
      _id: [student._id ?? null],
      registrationNumber: [student.registrationNumber, Validators.required],
      fullName: [
        this.titlecasePipe.transform(student.fullName),
        Validators.required,
      ],

      // On a practical-only course these two are disabled rather than removed:
      // the lecturer still sees the columns, so the layout is familiar and it
      // is obvious the course simply has no test or exam — where a vanished
      // column just looks like a bug.
      test: createNumberControl(
        student.test,
        !practicalOnly,
        isDisabled || practicalOnly || missing.includes('TEST')
      ),
      // Optional on a theory course — most have no lab. On a practical-only
      // course it is the whole assessment, so it becomes required.
      lab: createNumberControl(
        student.lab,
        practicalOnly,
        isDisabled || missing.includes('LAB')
      ),
      exam: createNumberControl(
        student.exam,
        !practicalOnly,
        isDisabled || practicalOnly || missing.includes('EXAM')
      ),

      total: [student.total, numberValidator],
      grade: [student.grade],
      status: [student.status],
      isEdited: [student.isEdited || false],
      moderated: [student.moderated || false],
      corrected: [student.corrected || false],
      voided: [student.voided || false],
      voidedReason: [student.voidedReason ?? null],
      unregistered: [false],
      // Parts recorded as missing — a lost script or score, counted as 0
      // (the user, 2026-12-09).
      missingMarks: [missing],
      // The saved entry's id — what a tag's "About this score" reads. A row
      // without a saved score carries the STUDENT's id in `_id`, so this is
      // set only when a score came with the row.
      entryId: [entryIdFor(student)],
    });
  }

  /** May this score box be typed into? Not when its part is missing. */
  private typable(row: FormGroup, column: GradeColumn): boolean {
    if (this.assessmentShape() === 'PRACTICAL_ONLY' && column !== 'lab')
      return false;
    const missing = (row.get('missingMarks')?.value ?? []) as string[];
    return !missing.includes(column.toUpperCase());
  }

  readonly missingTitle = missingTagTitle;
  readonly isMissing = isPartMissing;

  /**
   * The row menu's "Mark missing…": tick the lost parts. Ticked parts become
   * 0 and cannot be typed; a part unticked opens again, empty, for its score.
   */
  openMarkMissing(index: number): void {
    const row = this.dataSource()[index];
    if (!row || !this.editable()) return;
    askMissingMarks(this.dialog, row, this.assessmentShape()).subscribe(
      (marks) => {
        if (!marks) return;
        this.applyMarks(row, marks, true);
        this.handleRowInput(this.dataSource().indexOf(row));
      }
    );
  }

  private applyMarks(
    row: FormGroup,
    marks: readonly MarkComponent[],
    reopen: boolean
  ): void {
    applyMarksToRow(row, marks, {
      shape: this.assessmentShape(),
      reopen,
      mayEnable: (column) =>
        this.editable() &&
        !row.get('unregistered')?.value &&
        this.typable(row, column),
    });
  }

  /** A Missing or Moderated tag was clicked: what it means, in full. */
  openNotes(row: FormGroup): void {
    void openEntryNotes(this.dialog, this.store, this.resultId(), row);
  }

  /**
   * Lecturer override: the student wrote the exam without being registered —
   * enable their row for score entry. Audited upstream (CA notified).
   */
  enableUnregisteredRow(index: number): void {
    const row = this.dataSource()[index];
    if (!row) return;
    const { registrationNumber, fullName } = row.getRawValue() as {
      registrationNumber?: string;
      fullName?: string;
    };
    if (!registrationNumber) return;
    this.overridden.update((current) => {
      const next = new Set(current);
      next.add(String(registrationNumber));
      return next;
    });
    this.overrideEvent.emit({
      registrationNumber: String(registrationNumber),
      fullName: String(fullName ?? ''),
    });
  }

  /** Remember a cell's value when focused, so we can cleanly undo a bad keystroke. */
  onScoreFocus(index: number, controlName: string): void {
    const ctrl = this.dataSource()[index]?.get(controlName);
    if (ctrl) this.lastAccepted.set(ctrl, ctrl.value as number | null);
  }

  onControlInput(index: number, controlName: string): void {
    // Operate on the DISPLAYED row, not a positional FormArray index — this is
    // what keeps editing correct while a search filter is active.
    const row = this.dataSource()[index];
    if (!row) return;

    const ctrl = row.get(controlName);
    if (!ctrl) return;

    const value = ctrl.value as number | null;

    // Undo ONLY the offending keystroke — revert THIS cell to its last accepted
    // value and leave the other scores untouched (no data loss).
    const revert = (): void => {
      ctrl.setValue(this.lastAccepted.get(ctrl) ?? null, { emitEvent: false });
      ctrl.markAsTouched();
      ctrl.markAsDirty();
    };

    // A single score outside 0–100, or with a decimal — scores are whole
    // numbers; only GPA and CGPA may carry a fraction.
    if (
      value !== null &&
      (value < 0 ||
        value > this.maxFor(controlName as GradeColumn) ||
        !Number.isInteger(value))
    ) {
      revert();
      this.handleRowInput(index);
      return;
    }

    // The new keystroke pushes the row total over 100.
    const { test, lab, exam } = row.getRawValue() as Partial<IStudentGrade>;
    if ((test ?? 0) + (lab ?? 0) + (exam ?? 0) > 100) {
      revert();
      this.handleRowInput(index);
      return;
    }

    // Accepted — this is now the value we'd revert to next time.
    this.lastAccepted.set(ctrl, value);
    this.handleRowInput(index);
  }

  handleRowInput(index: number): void {
    const row = this.dataSource()[index];
    if (!row) return;

    const { test, lab, exam } = row.getRawValue() as Partial<IStudentGrade>;

    const isEmpty = (value: number | null | undefined): boolean =>
      value === null || value === undefined;
    const allEmpty =
      this.assessmentShape() === 'PRACTICAL_ONLY'
        ? isEmpty(lab)
        : isEmpty(test) && isEmpty(lab) && isEmpty(exam);

    // A practical-only course's total IS its practical score — never a sum
    // that quietly folds in a disabled test or exam.
    const total =
      this.assessmentShape() === 'PRACTICAL_ONLY'
        ? (lab ?? 0)
        : (test ?? 0) + (lab ?? 0) + (exam ?? 0);

    // onControlInput already prevents committing a >100 sum, so just bail
    // defensively — never wipe the row's other scores.
    if (total > 100) return;

    row.get('total')?.setValue(allEmpty ? null : total);

    if (row.valid) {
      // A missing exam is an F whatever the rest adds up to (2026-12-09).
      const { grade, status } = gradeWithMissingMarks(
        total,
        row.get('missingMarks')?.value
      );
      row.get('grade')?.setValue(grade);
      row.get('status')?.setValue(status);
      this.hasChangesEvent.emit(true);
    } else {
      // Incomplete row — drop stale grade/status so the display stays honest.
      row.get('grade')?.setValue(null);
      row.get('status')?.setValue(null);
    }

    this.persistRow(row);
  }

  /**
   * Durably save the row to IndexedDB (the "save to disk") and queue a
   * background sync. A complete, valid row is `dirty` (eligible to sync); an
   * incomplete row is `local` — still durable, but not sent until finished.
   */
  private persistRow(row: FormGroup): void {
    const rid = this.resultId();
    if (!rid) return;

    const raw = row.getRawValue() as Partial<IStudentGrade>;
    const reg = raw.registrationNumber;
    if (!reg) return;

    const syncStatus: SyncStatus = row.valid ? 'dirty' : 'local';
    const entry: ILocalResultEntry = {
      key: ResultEntryStore.buildKey(rid, reg),
      resultId: rid,
      category: 'REGULAR',
      registrationNumber: reg,
      fullName: raw.fullName ?? '',
      test: raw.test ?? null,
      lab: raw.lab ?? null,
      exam: raw.exam ?? null,
      total: raw.total ?? null,
      grade: raw.grade ?? null,
      status: raw.status ?? null,
      missingMarks: cleanMissingMarks(raw.missingMarks),
      syncStatus,
      updatedAt: Date.now(),
    };

    void this.sync.saveLocal(entry);
  }

  /**
   * On load, merge the durable store with the freshly-fetched server data:
   * unsynced local edits win; otherwise the server snapshot seeds a baseline.
   * Then bind the sync engine to this result so any leftovers drain.
   */
  private async hydrateAndActivate(): Promise<void> {
    const rid = this.resultId();
    // A coordinator sees the scores the server holds, never one typed on
    // this device and not saved.
    if (!rid || !this.sync.mayEdit()) return;

    const locals = await this.store.getByResult(rid);
    const byReg = new Map(locals.map((l) => [l.registrationNumber, l]));
    const toSeed: ILocalResultEntry[] = [];

    for (const row of this.rows.controls) {
      const raw = row.getRawValue() as Partial<IStudentGrade>;
      const reg = raw.registrationNumber;
      if (!reg) continue;

      const local = byReg.get(reg);

      if (local && local.syncStatus !== 'synced') {
        // Unsynced local edits win over the server snapshot.
        row.patchValue(
          {
            test: local.test,
            lab: local.lab,
            exam: local.exam,
            total: local.total,
            grade: local.grade,
            status: local.status,
          },
          { emitEvent: false }
        );
        // An older local copy carries no marks: the server's stand.
        if (local.missingMarks)
          this.applyMarks(row, cleanMissingMarks(local.missingMarks), false);
      } else if (
        local &&
        !local.serverId &&
        raw._id &&
        raw.total !== null &&
        raw.total !== undefined
      ) {
        // A baseline seeded before rows carried their entry id: backfill it,
        // or clearing this row would never reach the server. (Only for rows
        // with a saved entry — a row without one carries the STUDENT's id.)
        toSeed.push({ ...local, serverId: raw._id });
      } else if (!local && raw.total !== null && raw.total !== undefined) {
        // Seed a synced baseline from server-provided scores.
        toSeed.push({
          key: ResultEntryStore.buildKey(rid, reg),
          resultId: rid,
          category: 'REGULAR',
          registrationNumber: reg,
          fullName: raw.fullName ?? '',
          test: raw.test ?? null,
          lab: raw.lab ?? null,
          exam: raw.exam ?? null,
          total: raw.total ?? null,
          grade: raw.grade ?? null,
          status: raw.status ?? null,
          missingMarks: cleanMissingMarks(raw.missingMarks),
          serverId: raw._id ?? null,
          syncStatus: 'synced',
          updatedAt: Date.now(),
        });
      }
    }

    if (toSeed.length) await this.store.bulkPut(toSeed);
    // Recompute the displayed rows through the display effect so search and
    // registration ordering are preserved (never overwrite dataSource raw).
    this.displayRefresh.update((v) => v + 1);
    this.sync.setActiveResult(rid);
  }

  /**
   * Spreadsheet-style keyboard navigation across the grade inputs so lecturers
   * can move between cells without a mouse. Arrow keys move in all four
   * directions (left/right wrap into the adjacent row); Enter moves down. The
   * native number-spinner increment and implicit form submit are suppressed.
   */
  onGradeKeydown(
    event: KeyboardEvent,
    rowIndex: number,
    column: GradeColumn
  ): void {
    const navKeys = [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Enter',
    ];
    if (!navKeys.includes(event.key)) return;

    event.preventDefault();

    const colIndex = this.navColumns().indexOf(column);
    let targetRow = rowIndex;
    let targetCol = colIndex;

    switch (event.key) {
      case 'ArrowUp':
        targetRow = rowIndex - 1;
        break;
      case 'ArrowDown':
      case 'Enter':
        targetRow = rowIndex + 1;
        break;
      case 'ArrowLeft':
        targetCol = colIndex - 1;
        if (targetCol < 0) {
          targetCol = this.navColumns().length - 1;
          targetRow = rowIndex - 1;
        }
        break;
      case 'ArrowRight':
        targetCol = colIndex + 1;
        if (targetCol > this.navColumns().length - 1) {
          targetCol = 0;
          targetRow = rowIndex + 1;
        }
        break;
    }

    this.focusGradeCell(targetRow, this.navColumns()[targetCol]);
  }

  private focusGradeCell(rowIndex: number, column: GradeColumn): void {
    if (rowIndex < 0 || rowIndex >= this.dataSource().length) return;

    const input = this.host.nativeElement.querySelector(
      `input[data-row="${rowIndex}"][data-col="${column}"]`
    ) as HTMLInputElement | null;
    if (!input) return;

    input.focus();
    input.select();
  }
}
