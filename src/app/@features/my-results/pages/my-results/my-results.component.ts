import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import { ToastService } from '../../../../@core/utility/toast.service';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SearchInputComponent } from '../../../../@shared/components/forms/search-input/search-input.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import {
  ISegmentSwitcher,
  SegmentSwitcherComponent,
} from '../../../../@shared/components/segment-switcher/segment-switcher.component';
import { SvgComponent } from '../../../../@shared/components/svg/svg.component';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { RoleEnum } from '../../../auth/model/auth.model';
import { IResult } from '../../../result-management/models/results.model';
import { ResultsService } from '../../../result-management/services/results.service';
import { DeleteConfirmationDialogComponent } from '../../components/app-delete-confirmation-dialog/app-delete-confirmation-dialog.component';
import { MyResultGridCardComponent } from '../../components/my-result-grid-card/my-result-grid-card.component';
import { MyResultListCardComponent } from '../../components/my-result-list-card/my-result-list-card.component';

@Component({
  selector: 'app-my-results',
  imports: [
    SvgComponent,
    ButtonComponent,
    SearchInputComponent,
    MatFormFieldModule,
    MatSelectModule,
    MyResultGridCardComponent,
    MyResultListCardComponent,
    SkeletonTableComponent,
    EmptyStateComponent,
    RouterLink,
    SegmentSwitcherComponent,
  ],
  templateUrl: './my-results.component.html',
  styleUrl: './my-results.component.scss',
})
export class MyResultsComponent implements OnInit {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly resultService = inject(ResultsService);
  private readonly authService = inject(AuthenticationService);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);

  isloadingResults = signal(false);
  results = signal<IResult[]>([]);
  searchTerm = signal<string>('');
  semesterFilter = signal<string>('');

  /**
   * Search and semester, applied.
   *
   * `searchTerm` was set by `onSearch` and read by NOTHING — the box took
   * text, the handler ran, and the list never moved. The semester dropdown
   * beside it was bound to nothing at all and offered one option, "All
   * Semester", so it could not narrow anything either.
   */
  readonly filteredResults = computed(() => {
    const term = this.searchTerm().trim().toLowerCase();
    const semester = this.semesterFilter();

    return this.results().filter((result) => {
      if (semester && result.semester !== semester) return false;
      if (!term) return true;
      const code = result.course?.courseCode?.toLowerCase() ?? '';
      const title = result.course?.courseTitle?.toLowerCase() ?? '';
      return (
        code.includes(term) ||
        title.includes(term) ||
        (result.session ?? '').toLowerCase().includes(term)
      );
    });
  });

  /** Only the semesters actually present, so no option leads to an empty list. */
  readonly semesterOptions = computed(() => {
    const present = [
      ...new Set(
        this.results()
          .map((r) => r.semester)
          .filter(Boolean)
      ),
    ];
    return [
      { label: 'All semesters', value: '' },
      ...present.map((s) => ({ label: s, value: s })),
    ];
  });

  onSemesterFilter(value: string): void {
    this.semesterFilter.set(value);
  }

  view = signal<'list' | 'grid'>('list');
  viewLabel = signal<string>('Grid View');
  viewIcon = signal<string>('icons/general/grid-icon.svg');

  segments = signal<ISegmentSwitcher[]>([
    {
      label: 'Drafts',
      value: 'DRAFT',
      accessRole: [RoleEnum.LECTURER, RoleEnum.COURSE_COORDINATOR],
    },
    {
      label: 'Pending',
      value: 'PENDING',
      accessRole: [
        RoleEnum.HOD,
        RoleEnum.COURSE_COORDINATOR,
        RoleEnum.LECTURER,
      ],
    },
    {
      label: 'Unverified',
      value: 'UNVERIFIED',
      accessRole: [
        RoleEnum.DEAN,
        RoleEnum.HOD,
        RoleEnum.COURSE_COORDINATOR,
        RoleEnum.LECTURER,
      ],
    },
    // Course Advisor only enters the workflow at COMPLETE.
    {
      label: 'Verified',
      value: 'VERIFIED',
      accessRole: [
        RoleEnum.DEAN,
        RoleEnum.HOD,
        RoleEnum.COURSE_COORDINATOR,
        RoleEnum.LECTURER,
      ],
    },
    {
      label: 'Approved',
      value: 'APPROVED',
      accessRole: [
        RoleEnum.DEAN,
        RoleEnum.HOD,
        RoleEnum.COURSE_COORDINATOR,
        RoleEnum.LECTURER,
      ],
    },
    {
      label: 'Complete',
      value: 'COMPLETE',
      accessRole: [
        RoleEnum.DEAN,
        RoleEnum.HOD,
        RoleEnum.COURSE_ADVISOR,
        RoleEnum.COURSE_COORDINATOR,
        RoleEnum.LECTURER,
      ],
    },
    {
      label: 'Published',
      value: 'PUBLISHED',
      accessRole: [
        RoleEnum.DEAN,
        RoleEnum.HOD,
        RoleEnum.COURSE_ADVISOR,
        RoleEnum.COURSE_COORDINATOR,
        RoleEnum.LECTURER,
      ],
    },
    {
      label: 'Imported',
      value: 'IMPORTED',
      accessRole: [RoleEnum.DEAN, RoleEnum.HOD, RoleEnum.COURSE_ADVISOR],
    },
  ]);
  activeSegment = signal<ISegmentSwitcher>(this.resolveInitialSegment());

  /**
   * Landing tab per role. CA lands on COMPLETE (the only pre-publish state
   * they can see after the HOD → CA handoff).
   */
  private resolveInitialSegment(): ISegmentSwitcher {
    const role = this.authService.activeAccount()?.role;
    const segments = this.segments();
    if (role === RoleEnum.COURSE_ADVISOR) {
      return (
        segments.find(
          (s) => s.value === 'COMPLETE' && s.accessRole?.includes(role)
        ) ??
        segments.find((s) => s.accessRole?.includes(role)) ??
        segments[0]
      );
    }
    return segments[0];
  }

  private request?: Subscription;

  constructor() {
    keepFresh(() => this.getResults(true));
  }

  ngOnInit(): void {
    this.getResults();
  }

  getResults(quiet = false) {
    const loud = !quiet || this.isloadingResults();
    this.request?.unsubscribe();
    if (loud) this.isloadingResults.set(true);
    this.request = this.resultService
      .getResults({
        status: this.activeSegment().value,
      })
      .pipe(finalize(() => this.isloadingResults.set(false)))
      .subscribe({
        next: (resp) => {
          if (resp.status) {
            const { result } = resp.data;
            this.results.set(result);
          }
        },
      });
  }

  toggleView() {
    this.view.set(this.view() === 'list' ? 'grid' : 'list');

    if (this.view() === 'list') {
      this.viewLabel.set('Grid View');
      this.viewIcon.set('icons/general/grid-icon.svg');
    } else {
      this.viewLabel.set('List View');
      this.viewIcon.set('icons/general/list-icon.svg');
    }
  }

  switchSegment(switchValue: ISegmentSwitcher['value']) {
    this.activeSegment.update(
      () =>
        this.segments().find(
          (segment: ISegmentSwitcher) => segment.value === switchValue
        )!
    );

    this.getResults();
  }

  deleteDraft(resultId: string) {
    const dialogData = {
      title: 'Delete Draft Result',
      message: `Are you sure you want to delete the draft? This action cannot be undone and will permanently remove all saved progress.`,
      confirmText: 'Delete Draft',
      cancelText: 'Cancel',
      isDangerous: true,
    };

    const dialogRef = this.dialog.open(DeleteConfirmationDialogComponent, {
      width: '500px',
      disableClose: true,
      data: dialogData,
    });

    dialogRef.afterClosed().subscribe((confirmed: boolean) => {
      if (confirmed) {
        this.toast.showNotification(
          'success',
          'Draft Deleted',
          'Draft result has been deleted successfully'
        );
      }
    });
  }

  onSearch(searchTerm: string) {
    this.searchTerm.set(searchTerm);
  }

  viewResult(result: IResult) {
    const { _id, status } = result;

    if (status === 'DRAFT') {
      this.router.navigate(['/my-result/upload-result'], {
        queryParams: { resultId: _id },
        relativeTo: this.route,
      });
    } else {
      this.router.navigate(['/result-management/edit-results'], {
        queryParams: { resultId: _id, status },
      });
    }
  }
}
