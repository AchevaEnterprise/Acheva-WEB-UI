import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import {
  IScoringPattern,
  SCORE_PARTS,
  ScorePart,
  describePattern,
  partLabel,
  scoringPatternProblem,
} from '../../../../@core/utility/scoring-pattern';
import { ToastService } from '../../../../@core/utility/toast.service';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { ICoordinatedCourse } from '../../models/coordinator-settings.model';
import { ScoringPatternService } from '../../services/scoring-pattern.service';

/** What the coordinator has typed for one course, before it is saved. */
type Draft = Record<ScorePart, number | null>;

/**
 * Settings — a course coordinator's scoring patterns (the user, 2026-12-09):
 * "Lab 30, exam 50, test 20" for each course they coordinate, adding up to
 * 100. Only the coordinator office sees it (MENU), and while a course has no
 * pattern every other coordinator page leads here (`scoringPatternGuard`).
 */
@Component({
  selector: 'app-coordinator-settings',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EmptyStateComponent, SkeletonTableComponent],
  templateUrl: './coordinator-settings.component.html',
  styleUrl: './coordinator-settings.component.scss',
})
export class CoordinatorSettingsComponent implements OnInit {
  private readonly patterns = inject(ScoringPatternService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly parts = SCORE_PARTS;
  readonly label = partLabel;
  readonly describe = describePattern;

  readonly loading = signal(true);
  readonly courses = signal<readonly ICoordinatedCourse[]>([]);
  readonly drafts = signal<Readonly<Record<string, Draft>>>({});
  readonly saving = signal<string | null>(null);
  /** True when the page opened with courses to set: it then offers a way on once done. */
  readonly wasHeld = signal(false);

  readonly required = computed(
    () => this.courses().filter((course) => !course.scoringPattern).length
  );

  constructor() {
    keepFresh(() => this.refresh());
  }

  /** The courses again; a pattern being typed stays as typed. */
  private refresh(): void {
    if (this.loading() || this.saving()) return;
    this.patterns
      .coordinated()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          if (!this.saving()) this.apply(data.courses);
        },
        error: () => undefined,
      });
  }

  ngOnInit(): void {
    this.patterns
      .coordinated()
      .pipe(
        finalize(() => this.loading.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (data) => {
          this.wasHeld.set(data.required > 0);
          this.apply(data.courses);
        },
        error: (error: HttpErrorResponse) =>
          this.toast.showNotification(
            'error',
            'Could not load your courses',
            error.error?.message ?? 'Try again in a moment.'
          ),
      });
  }

  draftOf(course: ICoordinatedCourse): Draft {
    return this.drafts()[course._id] ?? { test: null, lab: null, exam: null };
  }

  onInput(course: ICoordinatedCourse, part: ScorePart, event: Event): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    const value = raw === '' ? null : Number(raw);
    this.drafts.update((drafts) => ({
      ...drafts,
      [course._id]: { ...this.draftOf(course), [part]: value },
    }));
  }

  totalOf(course: ICoordinatedCourse): number {
    const draft = this.draftOf(course);
    return SCORE_PARTS.reduce(
      (sum, part) =>
        sum + (Number.isFinite(draft[part]) ? (draft[part] as number) : 0),
      0
    );
  }

  /** Why the typed pattern cannot be saved, or null. */
  problemOf(course: ICoordinatedCourse): string | null {
    return scoringPatternProblem(this.draftOf(course), course.fixedPattern);
  }

  /** Something typed that differs from what is saved. */
  changed(course: ICoordinatedCourse): boolean {
    const draft = this.draftOf(course);
    const saved = course.scoringPattern;
    if (!saved) return true;
    return SCORE_PARTS.some((part) => draft[part] !== saved[part]);
  }

  canSave(course: ICoordinatedCourse): boolean {
    return (
      !course.fixedPattern &&
      !course.locked &&
      this.saving() === null &&
      this.changed(course) &&
      this.problemOf(course) === null
    );
  }

  save(course: ICoordinatedCourse): void {
    if (!this.canSave(course)) return;
    const draft = this.draftOf(course) as IScoringPattern;
    this.saving.set(course._id);
    this.patterns
      .save(course._id, { test: draft.test, lab: draft.lab, exam: draft.exam })
      .pipe(
        finalize(() => this.saving.set(null)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (data) => {
          this.apply(data.courses);
          this.toast.showNotification(
            'success',
            'Scoring weight saved',
            `${course.courseCode}: ${describePattern(draft)}.`
          );
        },
        error: (error: HttpErrorResponse) =>
          this.toast.showNotification(
            'error',
            'Not saved',
            error.error?.message ?? 'Try again in a moment.'
          ),
      });
  }

  carryOn(): void {
    void this.router.navigate(['/dashboard']);
  }

  levelOf(course: ICoordinatedCourse): string {
    return /^\d+$/.test(course.level) ? `${course.level} Level` : course.level;
  }

  semesterOf(course: ICoordinatedCourse): string | null {
    if (!course.semester) return null;
    return /^1/.test(course.semester) ? 'First semester' : 'Second semester';
  }

  /** "09/12/2026" — day first, never the runtime's locale. */
  setOn(course: ICoordinatedCourse): string | null {
    if (!course.scoringPatternSetAt) return null;
    const date = new Date(course.scoringPatternSetAt);
    if (Number.isNaN(date.getTime())) return null;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
  }

  /**
   * The courses in the server's order (level, then code), and a draft for
   * each. Numbers typed and not saved yet are kept.
   */
  private apply(courses: readonly ICoordinatedCourse[]): void {
    const before = new Map(
      this.courses().map((course) => [course._id, course])
    );
    const typed = this.drafts();
    this.drafts.set(
      Object.fromEntries(
        courses.map((course) => {
          const old = before.get(course._id);
          const draft = typed[course._id];
          const untouched =
            !old ||
            !draft ||
            SCORE_PARTS.every((part) => draft[part] === savedDraft(old)[part]);
          return [course._id, untouched ? savedDraft(course) : draft];
        })
      )
    );
    this.courses.set(courses);
  }
}

/** What the boxes hold before anything is typed. */
function savedDraft(course: ICoordinatedCourse): Draft {
  if (course.scoringPattern) return { ...course.scoringPattern };
  return course.fixedPattern
    ? { test: 0, lab: 100, exam: 0 }
    : { test: null, lab: null, exam: null };
}
