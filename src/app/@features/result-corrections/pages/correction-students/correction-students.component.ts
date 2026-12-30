import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { keepFresh } from '../../../../@core/live-data';
import { missingMarksLabel } from '../../../../@core/utility/missing-marks';
import {
  EntryNotesComponent,
  IEntryNotesData,
} from '../../../../@shared/components/entry-notes/entry-notes.component';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import {
  ICorrectableStudent,
  IResultStudents,
} from '../../models/result-correction.model';
import { ResultCorrectionsService } from '../../services/result-corrections.service';
import {
  messageOf,
  semesterLabel,
  statusLabel,
  titleCase,
} from '../../utils/correction-format';

/**
 * Step 2 of a correction: one published result's students and their
 * scores. Pick the student — or open the correction already under way for
 * them, or read why their score cannot be corrected now.
 */
@Component({
  selector: 'app-correction-students',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, EmptyStateComponent, SkeletonTableComponent],
  templateUrl: './correction-students.component.html',
  styleUrl: './correction-students.component.scss',
})
export class CorrectionStudentsComponent implements OnInit {
  private readonly api = inject(ResultCorrectionsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);

  readonly data = signal<IResultStudents | null>(null);
  readonly failure = signal<string | null>(null);
  readonly search = signal('');

  /** Filtered here: a class list is small, and typing should not wait on the network. */
  readonly students = computed(() => {
    const all = this.data()?.students ?? [];
    const term = this.search().trim().toLowerCase();
    if (!term) return all;
    return all.filter(
      (student) =>
        student.fullName.toLowerCase().includes(term) ||
        student.registrationNumber.toLowerCase().includes(term)
    );
  });
  readonly practicalOnly = computed(
    () => this.data()?.result.assessmentShape === 'PRACTICAL_ONLY'
  );

  readonly semesterLabel = semesterLabel;
  readonly statusLabel = statusLabel;
  readonly titleCase = titleCase;
  readonly missingMarksLabel = missingMarksLabel;

  constructor() {
    keepFresh(() => this.load());
  }

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    const resultId = this.route.snapshot.paramMap.get('resultId') ?? '';
    this.api
      .resultStudents(resultId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.failure.set(null);
          this.data.set(data);
        },
        error: (err) => {
          // A refresh that fails leaves the class list on screen.
          if (this.data()) return;
          this.failure.set(messageOf(err, 'This result could not be opened.'));
        },
      });
  }

  /** Correct this student's score — or open the correction already open for it. */
  choose(student: ICorrectableStudent): void {
    if (student.openCorrection) {
      void this.router.navigate([
        '/result-corrections',
        student.openCorrection._id,
      ]);
      return;
    }
    if (student.blocked) return;
    void this.router.navigate(['/result-corrections/new'], {
      queryParams: {
        result: this.data()?.result._id,
        entry: student.entryId,
      },
    });
  }

  openNotes(student: ICorrectableStudent, event: Event): void {
    event.stopPropagation();
    const data: IEntryNotesData = { entryId: student.entryId };
    this.dialog.open(EntryNotesComponent, {
      width: '36rem',
      maxWidth: '95vw',
      data,
    });
  }
}
