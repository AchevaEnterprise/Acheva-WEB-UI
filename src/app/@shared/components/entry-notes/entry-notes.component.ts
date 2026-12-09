import { DatePipe, TitleCasePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  MAT_DIALOG_DATA,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { Observable } from 'rxjs';

import {
  IEntryNotes,
  INoteActor,
  INoteScores,
} from '../../../@core/models/entry-notes.model';
import { EntryNotesService } from '../../../@core/services/entry-notes.service';
import {
  missingMarksEffect,
  missingMarksLabel,
} from '../../../@core/utility/missing-marks';
import { ButtonComponent } from '../forms/button/button.component';

/** What the row already knows — shown while loading, or when the score is not saved yet. */
export interface IEntryNotesLocal {
  readonly fullName: string;
  readonly registrationNumber: string;
  readonly missingMarks: readonly string[];
  readonly scores: Partial<INoteScores>;
}

export interface IEntryNotesData {
  /** The saved entry; null when the row has not reached the server yet. */
  readonly entryId: string | null;
  readonly local?: IEntryNotesLocal;
  /** Overrides the staff route — the student portal passes its own. */
  readonly load?: (entryId: string) => Observable<IEntryNotes>;
}

const SCORE_COLUMNS = ['test', 'lab', 'exam', 'total', 'grade'] as const;

/**
 * The window a score's tag opens (the user, 2026-12-09): why a score is
 * Missing, how a Moderated score came to be — the old score, when it was
 * entered, who moderated, approved and published it — and every Corrected
 * one: before and after, why, and who approved and published it.
 */
@Component({
  selector: 'app-entry-notes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, ButtonComponent, DatePipe, TitleCasePipe],
  templateUrl: './entry-notes.component.html',
  styleUrl: './entry-notes.component.scss',
})
export class EntryNotesComponent implements OnInit {
  private readonly dialogRef = inject(MatDialogRef<EntryNotesComponent>);
  private readonly service = inject(EntryNotesService);
  private readonly destroyRef = inject(DestroyRef);
  readonly data = inject<IEntryNotesData>(MAT_DIALOG_DATA);

  readonly notes = signal<IEntryNotes | null>(null);
  readonly loading = signal(!!this.data.entryId);
  readonly failed = signal(false);
  readonly columns = SCORE_COLUMNS;

  /** The local picture, for a row not saved yet. */
  readonly localLabel = missingMarksLabel(this.data.local?.missingMarks);
  readonly localEffect = missingMarksEffect(this.data.local?.missingMarks);

  ngOnInit(): void {
    const id = this.data.entryId;
    if (!id) return;
    const load =
      this.data.load ?? ((entryId: string) => this.service.notes(entryId));
    load(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (notes) => {
          this.notes.set(notes);
          this.loading.set(false);
        },
        error: () => {
          this.failed.set(true);
          this.loading.set(false);
        },
      });
  }

  score(
    scores: Partial<INoteScores> | null | undefined,
    column: (typeof SCORE_COLUMNS)[number]
  ): string {
    const value = scores?.[column];
    return value === null || value === undefined || value === ''
      ? '—'
      : String(value);
  }

  /** "Dr. Ada Obi · HOD MTH" — the office once, never twice. */
  who(actor: INoteActor | null): string {
    if (!actor) return '';
    return actor.office && actor.office !== actor.name
      ? `${actor.name} · ${actor.office}`
      : actor.name;
  }

  scopeLabel(scope: string): string {
    if (scope === 'CROSS_DEPARTMENT') return 'Across departments';
    if (scope === 'INTERNAL') return 'Within the department';
    return '';
  }

  semesterLabel(semester: string): string {
    return semester
      .replace('1ST SEMESTER', 'First semester')
      .replace('2ND SEMESTER', 'Second semester')
      .replace('3RD SEMESTER', 'Third semester');
  }

  close(): void {
    this.dialogRef.close();
  }
}
