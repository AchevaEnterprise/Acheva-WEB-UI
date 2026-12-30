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
import { Router } from '@angular/router';
import { debounceTime, forkJoin, Subject, Subscription } from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { ICorrectableResult } from '../../models/result-correction.model';
import { ResultCorrectionsService } from '../../services/result-corrections.service';
import {
  formatDate,
  semesterLabel,
  titleCase,
} from '../../utils/correction-format';

const PAGE_SIZE = 20;

/**
 * Step 1 of a correction: the published results the caller uploaded, or
 * handled as the course coordinator. Nothing else is offered — those are
 * the only results they may correct.
 */
@Component({
  selector: 'app-correction-start',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EmptyStateComponent, SkeletonTableComponent],
  templateUrl: './correction-start.component.html',
  styleUrl: './correction-start.component.scss',
})
export class CorrectionStartComponent implements OnInit {
  private readonly api = inject(ResultCorrectionsService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly searches = new Subject<string>();
  /** The list request in flight, dropped when a newer one goes out. */
  private request?: Subscription;

  readonly search = signal('');
  readonly results = signal<ICorrectableResult[] | null>(null);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly loadingMore = signal(false);
  readonly hasMore = computed(
    () => (this.results()?.length ?? 0) < this.total()
  );

  readonly semesterLabel = semesterLabel;
  readonly titleCase = titleCase;
  readonly formatDate = formatDate;

  constructor() {
    this.searches
      .pipe(debounceTime(300), takeUntilDestroyed())
      .subscribe(() => this.load());
    keepFresh(() => this.refresh());
  }

  ngOnInit(): void {
    this.load();
  }

  onSearch(value: string): void {
    this.search.set(value);
    this.searches.next(value);
  }

  open(result: ICorrectableResult): void {
    void this.router.navigate(['/result-corrections/start', result._id]);
  }

  more(): void {
    if (this.loadingMore() || !this.hasMore()) return;
    this.request?.unsubscribe();
    this.loadingMore.set(true);
    const next = this.page() + 1;
    this.api
      .correctableResults(this.search(), next, PAGE_SIZE)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.loadingMore.set(false);
          this.page.set(next);
          this.total.set(page.total);
          this.results.update((rows) => [...(rows ?? []), ...page.data]);
        },
        error: () => this.loadingMore.set(false),
      });
  }

  private load(): void {
    this.results.set(null);
    this.page.set(1);
    const search = this.search();
    this.request?.unsubscribe();
    this.request = this.api
      .correctableResults(search, 1, PAGE_SIZE)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          if (search !== this.search()) return;
          this.total.set(page.total);
          this.results.set([...page.data]);
        },
        error: () => {
          this.total.set(0);
          this.results.set([]);
        },
      });
  }

  /** The rows on screen again, without the skeleton. */
  private refresh(): void {
    if (this.results() === null) return this.load();
    if (this.loadingMore()) return;
    this.request?.unsubscribe();
    this.request = forkJoin(
      Array.from({ length: this.page() }, (_, index) =>
        this.api.correctableResults(this.search(), index + 1, PAGE_SIZE)
      )
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (pages) => {
          this.total.set(pages[0].total);
          this.results.set(pages.flatMap((page) => [...page.data]));
        },
        error: () => undefined,
      });
  }
}
