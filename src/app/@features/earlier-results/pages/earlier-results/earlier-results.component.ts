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
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import { RoleEnum } from '../../../auth/model/auth.model';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { MessagingService } from '../../../messaging/services/messaging.service';
import {
  EarlierUploadDialogComponent,
  IEarlierUploadData,
} from '../../components/upload-dialog.component';
import { messageOf } from '../../earlier-results-format';
import {
  EarlierReviewBox,
  EarlierSemester,
  IClassLevel,
  IEarlierContext,
  IEarlierReviewList,
  IEarlierSheet,
  IEarlierSheetSummary,
  SEMESTERS,
  semesterLabel,
  STATUS_LABELS,
} from '../../models/earlier-results.model';
import { EarlierResultsBadgeService } from '../../services/earlier-results-badge.service';
import { EarlierResultsService } from '../../services/earlier-results.service';

interface ISemesterSlot {
  semester: EarlierSemester;
  sheets: IEarlierSheetSummary[];
}

interface ILevelSlot extends IClassLevel {
  semesters: ISemesterSlot[];
}

/**
 * Earlier results (the user, 2026-12-26). A Course Advisor brings in their
 * class's results from before Acheva, level by level from 100 Level up to
 * the level the class is on now, as sheets the Head approves. The Head sees
 * the sheets their advisors sent, in three boxes.
 */
@Component({
  selector: 'app-earlier-results',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, ButtonComponent, SkeletonTableComponent],
  templateUrl: './earlier-results.component.html',
  styleUrl: './earlier-results.component.scss',
})
export class EarlierResultsComponent implements OnInit {
  private readonly api = inject(EarlierResultsService);
  private readonly badge = inject(EarlierResultsBadgeService);
  private readonly messaging = inject(MessagingService);
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly auth = inject(AuthenticationService);

  readonly isHead = computed(
    () => this.auth.activeAccount()?.role === RoleEnum.HOD
  );

  readonly statusLabels = STATUS_LABELS;
  readonly semesterLabel = semesterLabel;

  // The advisor's class.
  readonly context = signal<IEarlierContext | null>(null);
  readonly problem = signal<string | null>(null);

  readonly levels = computed<ILevelSlot[]>(() => {
    const context = this.context();
    if (!context) return [];
    return context.class.levels.map((level) => ({
      ...level,
      semesters: SEMESTERS.map((semester) => ({
        semester,
        sheets: context.sheets.filter(
          (sheet) => sheet.level === level.level && sheet.semester === semester
        ),
      })),
    }));
  });

  // The Head's boxes.
  readonly boxes: { box: EarlierReviewBox; label: string }[] = [
    { box: 'waiting', label: 'Waiting on you' },
    { box: 'returned', label: 'Returned' },
    { box: 'approved', label: 'Approved' },
  ];
  readonly box = signal<EarlierReviewBox>('waiting');
  readonly review = signal<IEarlierReviewList | null>(null);

  private request?: Subscription;

  constructor() {
    keepFresh(() => this.load(true));
  }

  ngOnInit(): void {
    this.load();
    this.messaging.earlierResultsChanged$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load(true));
  }

  openBox(box: EarlierReviewBox): void {
    if (box === this.box()) return;
    this.box.set(box);
    this.review.set(null);
    this.load();
  }

  open(sheet: { _id: string }): void {
    void this.router.navigate(['/earlier-results/sheets', sheet._id]);
  }

  upload(level?: number, semester?: EarlierSemester): void {
    const context = this.context();
    if (!context) return;
    const data: IEarlierUploadData = {
      intake: context.class.intake,
      levels: context.class.levels,
      level,
      semester,
    };
    this.dialog
      .open<
        EarlierUploadDialogComponent,
        IEarlierUploadData,
        IEarlierSheet | null
      >(EarlierUploadDialogComponent, {
        data,
        width: '560px',
        maxWidth: '94vw',
        autoFocus: false,
      })
      .afterClosed()
      .subscribe((sheet) => {
        if (sheet) this.open(sheet);
      });
  }

  plural(count: number, word: string): string {
    return `${count} ${word}${count === 1 ? '' : 's'}`;
  }

  private load(quiet = false): void {
    this.request?.unsubscribe();
    // What is already on screen stays there when a refresh fails.
    const refused = (err: HttpErrorResponse, fallback: string) => {
      if (quiet && (this.review() || this.context())) return;
      this.problem.set(messageOf(err, fallback));
    };
    if (this.isHead()) {
      this.request = this.api
        .reviewList(this.box())
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (list) => {
            this.problem.set(null);
            this.review.set(list);
            this.badge.refresh();
          },
          error: (err: HttpErrorResponse) =>
            refused(err, 'Earlier results could not be loaded.'),
        });
      return;
    }
    this.request = this.api
      .context()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (context) => {
          this.problem.set(null);
          this.context.set(context);
        },
        error: (err: HttpErrorResponse) =>
          refused(err, 'Your class could not be loaded.'),
      });
  }
}
