import { FormGroup } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { Observable } from 'rxjs';

import {
  cleanMissingMarks,
  MARK_COMPONENTS,
  MARK_FIELD,
  MarkComponent,
  missingMarksLabel,
} from '../../../@core/utility/missing-marks';
import {
  EntryNotesComponent,
  IEntryNotesData,
} from '../../../@shared/components/entry-notes/entry-notes.component';
import {
  IMarkMissingData,
  MarkMissingComponent,
} from '../../../@shared/components/mark-missing/mark-missing.component';
import { ResultEntryStore } from '../sync/result-entry-store.service';

/**
 * Missing marks on a score-table row (2026-12-09) — ONE copy for the
 * regular, reference and unregistered tables. A row carries `missingMarks`
 * (the parts) and `entryId` (the saved entry, for "About this score").
 */

type ScoreColumn = 'test' | 'lab' | 'exam';

interface IRowValues {
  readonly registrationNumber?: string | null;
  readonly fullName?: string | null;
  readonly test?: number | null;
  readonly lab?: number | null;
  readonly exam?: number | null;
  readonly total?: number | null;
  readonly grade?: string | null;
  readonly missingMarks?: string[] | null;
  readonly entryId?: string | null;
}

/** The row's raw values, typed. `getRawValue()` is `any` on an untyped FormGroup. */
function valuesOf(row: FormGroup): IRowValues {
  return row.getRawValue() as IRowValues;
}

/** The parts marked missing on this row. */
export function rowMarks(row: FormGroup): MarkComponent[] {
  return cleanMissingMarks(valuesOf(row).missingMarks);
}

/** Is this score box a part marked missing? */
export function isPartMissing(row: FormGroup, column: ScoreColumn): boolean {
  return rowMarks(row).includes(column.toUpperCase() as MarkComponent);
}

/** "Missing exam script — open for details": the tag's tooltip. */
export function missingTagTitle(row: FormGroup): string {
  return `${missingMarksLabel(rowMarks(row))} — open for details`;
}

/**
 * Put a set of missing parts on a row: each becomes 0 and is locked. A part
 * that WAS missing and is not any more opens again — emptied for its real
 * score when `reopen` (the lecturer unticked it), kept as it is otherwise (a
 * local copy being laid back over the server's).
 */
export function applyMarksToRow(
  row: FormGroup,
  marks: readonly MarkComponent[],
  options: {
    readonly shape: string;
    readonly reopen: boolean;
    /** May this box be typed into once it is no longer missing? */
    readonly mayEnable: (column: ScoreColumn) => boolean;
  }
): void {
  const before = rowMarks(row);
  const next = cleanMissingMarks(marks, options.shape);
  row.get('missingMarks')?.setValue(next, { emitEvent: false });
  for (const part of MARK_COMPONENTS) {
    const column = MARK_FIELD[part];
    const ctrl = row.get(column);
    if (!ctrl) continue;
    if (next.includes(part)) {
      ctrl.setValue(0, { emitEvent: false });
      if (ctrl.enabled) ctrl.disable({ emitEvent: false });
    } else if (before.includes(part)) {
      if (options.reopen) ctrl.setValue(null, { emitEvent: false });
      if (ctrl.disabled && options.mayEnable(column))
        ctrl.enable({ emitEvent: false });
    }
  }
  row.markAsDirty();
}

/** The "Mark missing…" dialog for a row; emits the ticked parts, or nothing on Cancel. */
export function askMissingMarks(
  dialog: MatDialog,
  row: FormGroup,
  shape: string
): Observable<MarkComponent[] | undefined> {
  const raw = valuesOf(row);
  const data: IMarkMissingData = {
    fullName: raw.fullName ?? '',
    registrationNumber: raw.registrationNumber ?? '',
    shape,
    current: cleanMissingMarks(raw.missingMarks, shape),
  };
  return dialog
    .open<
      MarkMissingComponent,
      IMarkMissingData,
      MarkComponent[]
    >(MarkMissingComponent, { width: '28rem', maxWidth: '95vw', data })
    .afterClosed();
}

/**
 * A Missing or Moderated tag was clicked: "About this score". A score still
 * on this device has no "who and when" yet, so the dialog shows what the row
 * knows; a saved one is read from the server.
 */
export async function openEntryNotes(
  dialog: MatDialog,
  store: ResultEntryStore,
  resultId: string,
  row: FormGroup
): Promise<void> {
  const raw = valuesOf(row);
  const local =
    resultId && raw.registrationNumber
      ? await store.get(
          ResultEntryStore.buildKey(resultId, raw.registrationNumber)
        )
      : undefined;
  const unsynced = !!local && local.syncStatus !== 'synced';
  const data: IEntryNotesData = {
    entryId: unsynced ? null : (local?.serverId ?? raw.entryId ?? null),
    local: {
      fullName: raw.fullName ?? '',
      registrationNumber: raw.registrationNumber ?? '',
      missingMarks: raw.missingMarks ?? [],
      scores: {
        test: raw.test ?? null,
        lab: raw.lab ?? null,
        exam: raw.exam ?? null,
        total: raw.total ?? null,
        grade: raw.grade ?? null,
      },
    },
  };
  dialog.open(EntryNotesComponent, { width: '36rem', maxWidth: '95vw', data });
}

/** A row's saved-entry id: set only when a score came with the row. */
export function entryIdFor(
  student:
    | {
        readonly _id?: string;
        readonly total?: number | null;
      }
    | undefined
): string | null {
  return student && student.total !== null && student.total !== undefined
    ? (student._id ?? null)
    : null;
}
