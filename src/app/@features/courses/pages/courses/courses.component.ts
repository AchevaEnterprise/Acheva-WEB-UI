import { AsyncPipe, NgIf } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDivider } from '@angular/material/divider';
import { ActivatedRoute, Router } from '@angular/router';
import {
  BehaviorSubject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  EMPTY,
  finalize,
  map,
  Observable,
  of,
  startWith,
  Subject,
  switchMap,
  tap,
} from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import { ToastService } from '../../../../@core/utility/toast.service';
import { CardComponent } from '../../../../@shared/components/card/card.component';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SearchInputComponent } from '../../../../@shared/components/forms/search-input/search-input.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { SvgComponent } from '../../../../@shared/components/svg/svg.component';
import { RoleEnum } from '../../../auth/model/auth.model';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { CourseCardComponent } from '../../components/course-card/course-card.component';
import { ICourse, ICourseTemplate } from '../../models/course.model';
import { CoursesService } from '../../services/courses.service';

/** How many templates the collapsed "Suggested Template" preview shows. */
const SUGGESTED_TEMPLATE_LIMIT = 6;

@Component({
  selector: 'app-courses',
  imports: [
    SvgComponent,
    SearchInputComponent,
    CardComponent,
    EmptyStateComponent,
    MatDivider,
    CourseCardComponent,
    SkeletonTableComponent,
    AsyncPipe,
    NgIf,
  ],
  templateUrl: './courses.component.html',
  styleUrl: './courses.component.scss',
})
export class CoursesComponent {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly authService = inject(AuthenticationService);
  private readonly courseService = inject(CoursesService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  courseTemplates = signal<Partial<ICourseTemplate>[]>([]);
  RoleEnum = RoleEnum;
  activeAccount = this.authService.activeAccount;

  /**
   * A lecturer creates results for their own department's courses only,
   * whichever department the students are in (2026-12-26). A Course Advisor
   * imports their class's past results, which can be for any department's
   * course.
   */
  private readonly anyDepartment =
    this.activeAccount()?.role === RoleEnum.COURSE_ADVISOR;

  // Search functionality
  searchQuery = signal<string>('');
  private searchSubject = new BehaviorSubject<string>('');
  isSearching = signal(false);
  searchResults = signal<ICourse[]>([]);
  showSearchResults = signal(false);

  // View all functionality
  showAllCourses = signal(false);
  isLoadingAllCourses = signal(false);
  allCourses = signal<ICourse[]>([]);

  private readonly refresh$ = new Subject<void>();

  isloadingRecentCourses = signal(true);
  recentCourses$: Observable<ICourse[]> = this.refresh$.pipe(
    startWith(undefined),
    switchMap(() =>
      this.courseService.getRecentCourses().pipe(
        map((resp) =>
          resp.data?.filter((course) => this.mayCreateFor(course)).slice(0, 4)
        ),
        catchError(() => EMPTY),
        tap({ complete: () => this.isloadingRecentCourses.set(false) })
      )
    )
  );

  isloadingCourses = signal(true);
  courses$: Observable<ICourse[]> = this.refresh$.pipe(
    startWith(undefined),
    switchMap(() =>
      this.courseService.getCourses({ limit: SUGGESTED_TEMPLATE_LIMIT }).pipe(
        map((resp) => resp.data['courses']),
        catchError(() => EMPTY),
        tap({ complete: () => this.isloadingCourses.set(false) })
      )
    )
  );

  // Search stream
  searchResults$ = this.searchSubject.pipe(
    debounceTime(800),
    distinctUntilChanged(),
    switchMap((query) => {
      if (!query.trim()) {
        this.showSearchResults.set(false);
        this.isSearching.set(false);
        return of([]);
      }

      this.isSearching.set(true);
      this.showSearchResults.set(true);

      // One request, code or title. Without a scope it covers the lecturer's
      // own department.
      return this.courseService
        .getCourses({
          search: query.trim(),
          ...(this.anyDepartment ? { scope: 'school' as const } : {}),
        })
        .pipe(
          map((resp) => resp.data['courses'] ?? []),
          finalize(() => this.isSearching.set(false))
        );
    })
  );

  constructor() {
    // Subscribe to search results
    this.searchResults$.subscribe((results) => {
      this.searchResults.set(results);
    });
    keepFresh(() => {
      this.refresh$.next();
      this.refreshAllCourses();
    });
  }

  private refreshAllCourses(): void {
    if (this.allCourses().length === 0) return;
    if (!this.showAllCourses()) {
      // Folded away: asked for again when it is next opened.
      this.allCourses.set([]);
      return;
    }
    this.courseService
      .getAllCourses()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (courses) => this.allCourses.set(courses),
        error: () => undefined,
      });
  }

  /** A course used before may belong to another department. */
  private mayCreateFor(course: ICourse): boolean {
    return (
      this.anyDepartment ||
      course.department?._id === this.activeAccount()?.department?._id
    );
  }

  createNewResult() {
    this.router.navigate(['details'], {
      relativeTo: this.route,
      queryParams: { new: true },
    });
  }

  createResult(course: Partial<ICourse>) {
    this.router.navigate(['details'], {
      relativeTo: this.route,
      queryParams: { courseId: course._id },
    });
  }

  onSearch(query: string) {
    this.searchQuery.set(query || '');
    this.searchSubject.next(query || '');

    // If query is empty, hide search results
    if (!query || !query.trim()) {
      this.showSearchResults.set(false);
    }
  }

  clearSearch() {
    this.searchQuery.set('');
    this.searchSubject.next('');
    this.showSearchResults.set(false);
  }

  viewAllCourses() {
    // "View less" — collapse back to the suggested preview.
    if (this.showAllCourses()) {
      this.showAllCourses.set(false);
      return;
    }

    this.showAllCourses.set(true);

    // Already loaded once — reuse the cached catalogue instead of refetching.
    if (this.allCourses().length > 0) {
      return;
    }

    this.isLoadingAllCourses.set(true);

    this.courseService
      .getAllCourses()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.isLoadingAllCourses.set(false))
      )
      .subscribe({
        next: (courses) => this.allCourses.set(courses),
        error: (err: HttpErrorResponse) =>
          this.toast.showNotification(
            'error',
            'Could not load courses',
            err.error?.message ?? 'Failed to load all courses'
          ),
      });
  }

  hideAllCourses() {
    this.showAllCourses.set(false);
  }
}
