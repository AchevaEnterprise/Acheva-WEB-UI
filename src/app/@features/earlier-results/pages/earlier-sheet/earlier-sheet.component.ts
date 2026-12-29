import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, Router } from '@angular/router';
import {
  filter,
  finalize,
  Observable,
  of,
  Subscription,
  switchMap,
} from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import { saveFile } from '../../../../@core/utility/save-file';
import { ToastService } from '../../../../@core/utility/toast.service';
import { ConfirmationComponent } from '../../../../@shared/components/confirmation/confirmation.component';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { RoleEnum } from '../../../auth/model/auth.model';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { ArchiveReturnDialogComponent } from '../../../department-office/components/archive-return-dialog.component';
import { MessagingService } from '../../../messaging/services/messaging.service';
import {
  AddStudentDialogComponent,
  IAddStudentPrefill,
} from '../../../students/components/add-student-dialog/add-student-dialog.component';
import {
  messageOf,
  numberText,
  plural,
  readNumberInput,
} from '../../earlier-results-format';
import {
  ABSENT_MARK_LABELS,
  ABSENT_MARKS,
  AbsentMark,
  IAbsentStudent,
  IEarlierColumn,
  IEarlierFile,
  IEarlierRow,
  IEarlierSheet,
  IRowIssue,
  ITotals,
  semesterLabel,
  STATUS_LABELS,
  TRAIL_LABELS,
} from '../../models/earlier-results.model';
import { EarlierResultsBadgeService } from '../../services/earlier-results-badge.service';
import { EarlierResultsService } from '../../services/earlier-results.service';

type ScorePart = 'test' | 'lab' | 'exam' | 'total';
type TotalsKey = 'current' | 'cumulative';
type Filter = 'all' | 'errors' | 'warnings';

/**
 * One earlier-results sheet (the user, 2026-12-26). The Course Advisor
 * checks every row against their students list: a row whose student is not
 * on it can be added to the list or removed, and each student on the list
 * the sheet leaves out is marked failed, missing or not taken. Then it goes
 * to the Head, who approves it (its grades go on the students' records) or
 * returns it with a reason. Solid blue: must be fixed. Tinted: worth a look.
 */
@Component({
  selector: 'app-earlier-sheet',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  // A box counts as changed from the first key, not only on leaving it, so a
  // refresh never writes over a cell being typed in.
  host: { '(input)': 'dirty.set(true)' },
  imports: [
    DatePipe,
    ButtonComponent,
    SkeletonTableComponent,
    MatFormFieldModule,
    MatSelectModule,
  ],
  templateUrl: './earlier-sheet.component.html',
  styleUrl: './earlier-sheet.component.scss',
})
export class EarlierSheetComponent implements OnInit {
  private readonly api = inject(EarlierResultsService);
  private readonly badge = inject(EarlierResultsBadgeService);
  private readonly messaging = inject(MessagingService);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthenticationService);
  private readonly id =
    inject(ActivatedRoute).snapshot.paramMap.get('id') ?? '';

  readonly isHead = computed(
    () => this.auth.activeAccount()?.role === RoleEnum.HOD
  );

  readonly sheet = signal<IEarlierSheet | null>(null);
  readonly rows = signal<IEarlierRow[]>([]);
  readonly course = signal<IEarlierColumn | null>(null);
  readonly columns = signal<IEarlierColumn[]>([]);
  readonly absent = signal<IAbsentStudent[]>([]);
  readonly dirty = signal(false);
  readonly busy = signal(false);
  readonly filter = signal<Filter>('all');

  readonly statusLabels = STATUS_LABELS;
  readonly semesterLabel = semesterLabel;
  readonly absentMarks = ABSENT_MARKS;
  readonly absentLabels = ABSENT_MARK_LABELS;
  readonly num = numberText;
  readonly plural = plural;
  readonly totalsFields: (keyof ITotals)[] = ['tnu', 'tgp', 'gpa'];

  readonly editable = computed(
    () => !this.isHead() && !!this.sheet()?.actions.edit
  );
  readonly gradeReport = computed(() => this.sheet()?.kind === 'GRADE_REPORT');

  /** The score columns a grade report carries; every one while it can be edited. */
  readonly parts = computed<ScorePart[]>(() => {
    if (this.editable()) return ['test', 'lab', 'exam', 'total'];
    const rows = this.rows();
    const has = (part: ScorePart) =>
      rows.some((row) => row[part] !== null && row[part] !== undefined);
    return [...(['test', 'lab', 'exam'] as const).filter(has), 'total'];
  });
  readonly hasCumulative = computed(() =>
    this.rows().some((row) => !!row.cumulative)
  );
  readonly hasRemark = computed(
    () => this.editable() || this.rows().some((row) => !!row.remark)
  );
  /** The semester result's columns that are imported: not left out, not on record. */
  readonly shownColumns = computed(() =>
    this.columns().filter((column) => !column.excluded && !column.onRecord)
  );

  readonly counts = computed(() => {
    const rows = this.rows();
    const has = (row: IEarlierRow, level: IRowIssue['level']) =>
      !!row.issues?.some((issue) => issue.level === level);
    return {
      all: rows.length,
      errors: rows.filter((row) => has(row, 'ERROR')).length,
      warnings: rows.filter((row) => has(row, 'WARNING')).length,
    };
  });

  /** The rows on show, with their place on the sheet (edits go by it). */
  readonly visible = computed(() => {
    const filter = this.filter();
    return this.rows()
      .map((row, index) => ({ row, index }))
      .filter(({ row }) =>
        filter === 'all'
          ? true
          : row.issues?.some(
              (issue) =>
                issue.level === (filter === 'errors' ? 'ERROR' : 'WARNING')
            )
      );
  });

  readonly unmarked = computed(
    () => this.absent().filter((student) => !student.mark).length
  );

  /** Problems with the sheet as a whole, but not the absent students: their section says it. */
  readonly sheetIssues = computed(() =>
    (this.sheet()?.sheetIssues ?? []).filter((issue) => issue.code !== 'ABSENT')
  );

  private request?: Subscription;

  constructor() {
    // Never over changes that are not saved yet.
    keepFresh(() => {
      if (!this.busy() && !this.dirty()) this.load(true);
    });
  }

  ngOnInit(): void {
    this.load();
    // The Head may approve or return it, or another tab may act on it.
    this.messaging.earlierResultsChanged$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.busy() && !this.dirty()) this.load(true);
      });
  }

  // ── Cells ─────────────────────────────────────────────────────────────

  cellClass(row: IEarlierRow, field: string): string {
    const issues = row.issues ?? [];
    if (issues.some((i) => i.field === field && i.level === 'ERROR')) {
      return 'cell cell--error';
    }
    if (issues.some((i) => i.field === field && i.level === 'WARNING')) {
      return 'cell cell--warning';
    }
    return 'cell';
  }

  issuesOf(row: IEarlierRow): IRowIssue[] {
    return [...(row.issues ?? [])].sort((a, b) =>
      a.level === b.level ? 0 : a.level === 'ERROR' ? -1 : 1
    );
  }

  notOnList(row: IEarlierRow): boolean {
    return !!row.issues?.some((issue) => issue.code === 'NOT_ON_LIST');
  }

  totals(row: IEarlierRow, which: TotalsKey, field: keyof ITotals): string {
    return numberText(row[which]?.[field]);
  }

  setText(
    index: number,
    field: 'regNo' | 'name' | 'remark',
    value: string
  ): void {
    this.patchRow(index, { [field]: value });
  }

  setPart(index: number, part: ScorePart, value: string): void {
    this.patchRow(index, { [part]: readNumberInput(value) });
  }

  setLetter(index: number, value: string): void {
    this.patchRow(index, { grade: value.trim().toUpperCase() || null });
  }

  setCourseGrade(index: number, code: string, value: string): void {
    const row = this.rows()[index];
    const grades = { ...(row.grades ?? {}) };
    const letter = value.trim().toUpperCase();
    if (letter) grades[code] = letter;
    else delete grades[code];
    this.patchRow(index, { grades });
  }

  setTotal(
    index: number,
    which: TotalsKey,
    field: keyof ITotals,
    value: string
  ): void {
    const row = this.rows()[index];
    const next: ITotals = {
      tnu: null,
      tgp: null,
      gpa: null,
      ...(row[which] ?? {}),
      [field]: readNumberInput(value),
    };
    const empty = next.tnu === null && next.tgp === null && next.gpa === null;
    this.patchRow(index, { [which]: empty ? null : next });
  }

  addRow(): void {
    const blank: IEarlierRow = this.gradeReport()
      ? {
          regNo: '',
          name: '',
          test: null,
          lab: null,
          exam: null,
          total: null,
          grade: null,
          issues: [],
        }
      : {
          regNo: '',
          name: '',
          grades: {},
          current: null,
          cumulative: null,
          issues: [],
        };
    this.rows.update((rows) => [...rows, blank]);
    this.filter.set('all');
    this.dirty.set(true);
  }

  removeRow(index: number): void {
    this.rows.update((rows) => rows.filter((_, i) => i !== index));
    this.dirty.set(true);
  }

  setCourseUnits(value: string): void {
    const course = this.course();
    if (!course) return;
    this.course.set({ ...course, units: readNumberInput(value) });
    this.dirty.set(true);
  }

  setColumnUnits(code: string, value: string): void {
    this.patchColumn(code, { units: readNumberInput(value) });
  }

  setColumnExcluded(code: string, excluded: boolean): void {
    this.patchColumn(code, { excluded });
  }

  setAbsentMark(student: string, mark: AbsentMark | null): void {
    this.absent.update((list) =>
      list.map((entry) =>
        entry.student === student ? { ...entry, mark } : entry
      )
    );
    this.dirty.set(true);
  }

  // ── Actions ───────────────────────────────────────────────────────────

  /**
   * A row's student is not on the list: add them with the row's name and
   * number, then check the sheet again so the row finds them.
   */
  addToList(row: IEarlierRow): void {
    const data: IAddStudentPrefill = {
      fullName: row.name,
      registrationNumber: row.regNo,
    };
    this.dialog
      .open(AddStudentDialogComponent, {
        data,
        width: '480px',
        maxWidth: '92vw',
      })
      .afterClosed()
      .pipe(filter((added) => !!added))
      .subscribe(() => this.save(true));
  }

  save(quiet = false): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.saved$(true)
      .pipe(finalize(() => this.busy.set(false)))
      .subscribe({
        next: (sheet) => {
          this.show(sheet);
          if (quiet) return;
          this.toast.showNotification(
            'success',
            'Saved',
            sheet.errors
              ? `${plural(sheet.errors, 'problem')} still to fix.`
              : 'Saved and checked.'
          );
        },
        error: (err: HttpErrorResponse) =>
          this.fail(
            'Not saved',
            messageOf(err, 'The sheet could not be saved.')
          ),
      });
  }

  send(): void {
    const sheet = this.sheet();
    if (!sheet || this.busy()) return;
    this.dialog
      .open(ConfirmationComponent, {
        data: {
          message: 'Send this sheet to your Head?',
          subTitle: `${plural(this.rows().length, 'student')}. You cannot change it while your Head reviews it. Once approved, these grades go on your students' records`,
        },
      })
      .afterClosed()
      .pipe(
        filter((yes: boolean) => yes === true),
        switchMap(() => {
          this.busy.set(true);
          return this.saved$(false).pipe(
            switchMap((saved) =>
              saved.errors ? of(saved) : this.api.submit(this.id)
            ),
            finalize(() => this.busy.set(false))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (result) => {
          this.show(result);
          this.badge.refresh();
          if (result.status === 'PENDING_HOD') {
            this.toast.showNotification(
              'success',
              'Sent',
              'Your Head has it and will be told.'
            );
          } else {
            this.fail(
              'Not sent',
              `Fix the ${plural(result.errors, 'problem')} marked first.`
            );
          }
        },
        error: (err: HttpErrorResponse) => {
          this.fail('Not sent', messageOf(err, 'The sheet could not be sent.'));
          this.load();
        },
      });
  }

  remove(): void {
    if (!this.sheet() || this.busy()) return;
    this.dialog
      .open(ConfirmationComponent, {
        data: {
          message: 'Delete this sheet?',
          subTitle:
            'What was read from it goes, and so does the uploaded file. Nothing approved is touched',
        },
      })
      .afterClosed()
      .pipe(
        filter((yes: boolean) => yes === true),
        switchMap(() => {
          this.busy.set(true);
          return this.api
            .remove(this.id)
            .pipe(finalize(() => this.busy.set(false)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.toast.showNotification('success', 'Deleted', 'Sheet deleted.');
          void this.router.navigate(['/earlier-results']);
        },
        error: (err: HttpErrorResponse) =>
          this.fail(
            'Not deleted',
            messageOf(err, 'The sheet could not be deleted.')
          ),
      });
  }

  approve(): void {
    const sheet = this.sheet();
    if (!sheet || this.busy()) return;
    this.dialog
      .open(ConfirmationComponent, {
        data: {
          message: 'Approve this sheet?',
          subTitle: `The grades of its ${plural(sheet.rows.length, 'student')} go on their records for ${sheet.levelLabel}, ${sheet.session}. An approved sheet stays approved`,
        },
      })
      .afterClosed()
      .pipe(
        filter((yes: boolean) => yes === true),
        switchMap(() => {
          this.busy.set(true);
          return this.api
            .approve(this.id)
            .pipe(finalize(() => this.busy.set(false)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (approved) => {
          this.show(approved);
          this.badge.refresh();
          this.toast.showNotification(
            'success',
            'Approved',
            `${plural(approved.results, 'result')} now on the students' records.`
          );
        },
        error: (err: HttpErrorResponse) =>
          this.fail('Not approved', messageOf(err, 'Please try again.')),
      });
  }

  returnSheet(): void {
    if (!this.sheet() || this.busy()) return;
    this.dialog
      .open(ArchiveReturnDialogComponent, {
        width: '480px',
        maxWidth: '92vw',
        data: { to: 'the Course Advisor' },
      })
      .afterClosed()
      .pipe(
        filter(
          (reason: unknown): reason is string =>
            typeof reason === 'string' && !!reason.trim()
        ),
        switchMap((reason) => {
          this.busy.set(true);
          return this.api
            .returnSheet(this.id, reason.trim())
            .pipe(finalize(() => this.busy.set(false)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (returned) => {
          this.show(returned);
          this.badge.refresh();
          this.toast.showNotification(
            'success',
            'Returned',
            'The Course Advisor has your reason and will send it again.'
          );
        },
        error: (err: HttpErrorResponse) =>
          this.fail('Not returned', messageOf(err, 'Please try again.')),
      });
  }

  openFile(file: IEarlierFile): void {
    this.api
      .file(this.id, file.index, this.isHead() ? 'HEAD' : 'ADVISOR')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => void saveFile(blob, file.originalName),
        error: () =>
          this.fail('Not opened', 'The original file could not be opened.'),
      });
  }

  trailLabel(action: string): string {
    return TRAIL_LABELS[action] ?? action;
  }

  // ── Loading ───────────────────────────────────────────────────────────

  /**
   * Save first when there are changes; otherwise the sheet as it stands.
   * `always`: save anyway, so the API checks the rows again (after a student
   * was added to the list).
   */
  private saved$(always: boolean): Observable<IEarlierSheet> {
    const sheet = this.sheet() as IEarlierSheet;
    if (!this.editable() || (!always && !this.dirty())) return of(sheet);
    const course = this.course();
    return this.api.save(this.id, {
      rows: this.rows(),
      ...(this.gradeReport() && course ? { course } : {}),
      ...(!this.gradeReport() ? { columns: this.columns() } : {}),
      absent: this.absent().map(({ student, mark }) => ({ student, mark })),
    });
  }

  private patchRow(index: number, patch: Partial<IEarlierRow>): void {
    this.rows.update((rows) =>
      rows.map((row, i) => (i === index ? { ...row, ...patch } : row))
    );
    this.dirty.set(true);
  }

  private patchColumn(code: string, patch: Partial<IEarlierColumn>): void {
    this.columns.update((columns) =>
      columns.map((column) =>
        column.code === code ? { ...column, ...patch } : column
      )
    );
    this.dirty.set(true);
  }

  private show(sheet: IEarlierSheet): void {
    this.sheet.set(sheet);
    this.rows.set(sheet.rows);
    this.course.set(sheet.course);
    this.columns.set(sheet.columns ?? []);
    this.absent.set(sheet.absent ?? []);
    this.dirty.set(false);
    if (this.filter() !== 'all' && !this.visible().length) {
      this.filter.set('all');
    }
  }

  private load(quiet = false): void {
    this.request?.unsubscribe();
    const sheet$ = this.isHead()
      ? this.api.reviewSheet(this.id)
      : this.api.sheet(this.id);
    this.request = sheet$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (sheet) => {
        if (quiet && (this.busy() || this.dirty())) return;
        this.show(sheet);
      },
      error: () => {
        if (quiet && this.sheet()) return;
        void this.router.navigate(['/earlier-results']);
      },
    });
  }

  private fail(title: string, message: string): void {
    this.toast.showNotification('error', title, message);
  }
}
