import { DatePipe, TitleCasePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { MatTableModule } from '@angular/material/table';
import { Router } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import { ToastService } from '../../../../@core/utility/toast.service';
import { ConfirmationComponent } from '../../../../@shared/components/confirmation/confirmation.component';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import {
  ICourseRegistration,
  IElectiveReview,
  IRegistrationStudent,
  RegistrationStatus,
} from '../../models/registration.model';
import {
  IExtraYearProposal,
  RegistrationService,
} from '../../services/registration.service';
import { BrandService } from '../../../../@core/brand/brand.service';

const SEMESTERS = ['1ST SEMESTER', '2ND SEMESTER'] as const;

/**
 * Course Advisor cohort registration page: run auto-registration for a
 * (session, semester), see every student's load + status, drill into one
 * student to resolve carry-overs / approve overloads.
 */
@Component({
  selector: 'app-registrations',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TitleCasePipe,
    DatePipe,
    ReactiveFormsModule,
    ButtonComponent,
    SkeletonTableComponent,
    EmptyStateComponent,
    MatTableModule,
  ],
  templateUrl: './registrations.component.html',
  styleUrl: './registrations.component.scss',
})
export class RegistrationsComponent implements OnInit {
  protected readonly brand = inject(BrandService);
  private readonly registrationService = inject(RegistrationService);
  private readonly toast = inject(ToastService);
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);

  readonly semesters = SEMESTERS;
  readonly displayedColumns = ['sn', 'regNo', 'name', 'units', 'status'];

  sessionCtrl = new FormControl<string>('2026/2027', {
    nonNullable: true,
    validators: [Validators.required, Validators.pattern(/^\d{4}\/\d{4}$/)],
  });
  semester = signal<string>(SEMESTERS[0]);

  loading = signal(false);
  registrations = signal<ICourseRegistration[]>([]);
  /** Pending elective outcomes (fail / C-or-lower) awaiting the CA's call. */
  reviews = signal<IElectiveReview[]>([]);
  /** Decisions already made — kept visible so a mis-click can be undone. */
  recentDecisions = signal<IElectiveReview[]>([]);
  deciding = signal(false);

  readonly counts = computed(() => {
    const list = this.registrations();
    return {
      active: list.filter((r) => r.status === RegistrationStatus.ACTIVE).length,
      pending: list.filter(
        (r) => r.status === RegistrationStatus.PENDING_CA_APPROVAL
      ).length,
      attention: list.filter(
        (r) => r.status === RegistrationStatus.NEEDS_ATTENTION
      ).length,
    };
  });

  private request?: Subscription;
  /** The session and semester on screen; the box may hold a new one half typed. */
  private shown?: { session: string; semester: string };

  constructor() {
    keepFresh(() => {
      if (this.shown) this.load(true);
      this.loadReviews();
      this.loadExtraYear();
    });
  }

  ngOnInit(): void {
    // Inherit the admin-controlled active session/semester; fall back to the
    // local defaults when the school has not configured one yet.
    this.registrationService.schoolSettings().subscribe({
      next: (resp) => {
        if (resp.data) {
          this.sessionCtrl.setValue(resp.data.activeSession);
          this.semester.set(resp.data.activeSemester);
        }
        this.load();
      },
      error: () => this.load(),
    });
    this.loadReviews();
    this.loadExtraYear();
  }

  /**
   * Extra-year proposals, grouped back into the single year the student
   * proposed.
   *
   * They arrive one per semester because a registration is keyed that way,
   * but the student made ONE request and the advisor answers it once —
   * two rows to approve separately would invite approving half a year, and
   * the 15-unit minimum is met by neither half alone.
   */
  readonly extraYearProposals = signal<IExtraYearProposal[]>([]);
  readonly decidingExtraYear = signal<string | null>(null);

  readonly extraYears = computed(() => {
    const byStudent = new Map<
      string,
      {
        key: string;
        anyId: string;
        student: IExtraYearProposal['student'];
        session: string;
        semesters: {
          semester: string;
          units: number;
          entries: IExtraYearProposal['entries'];
        }[];
        totalUnits: number;
      }
    >();

    for (const row of this.extraYearProposals()) {
      const key = `${row.student?._id}:${row.session}`;
      const group = byStudent.get(key) ?? {
        key,
        anyId: row._id,
        student: row.student,
        session: row.session,
        semesters: [],
        totalUnits: 0,
      };
      group.semesters.push({
        semester: row.semester,
        units: row.nonSiwesUnits,
        entries: row.entries ?? [],
      });
      group.totalUnits += row.nonSiwesUnits;
      byStudent.set(key, group);
    }

    for (const group of byStudent.values()) {
      group.semesters.sort((a, b) => a.semester.localeCompare(b.semester));
    }
    return [...byStudent.values()];
  });

  loadExtraYear(): void {
    this.registrationService.pendingExtraYear().subscribe({
      next: (resp) => this.extraYearProposals.set(resp.data ?? []),
      error: () => {
        /* non-CA roles simply have no queue */
      },
    });
  }

  decideExtraYear(
    group: { anyId: string; student: { fullName: string } },
    approve: boolean
  ): void {
    if (this.decidingExtraYear()) return;

    // Returning one needs a reason the student can act on; approving does
    // not, because nothing is being asked of them.
    let reason: string | undefined;
    if (!approve) {
      const answer = window.prompt(
        `Why are you returning ${group.student?.fullName}'s extra year? They will see this.`
      );
      if (answer === null) return;
      reason = answer.trim() || undefined;
    }

    this.decidingExtraYear.set(group.anyId);
    this.registrationService
      .decideExtraYear(group.anyId, approve, reason)
      .subscribe({
        next: () => {
          this.decidingExtraYear.set(null);
          this.toast.showNotification(
            'success',
            approve ? 'Extra year approved' : 'Returned to the student',
            approve
              ? `${group.student?.fullName} is registered for both semesters.`
              : `${group.student?.fullName} can revise and resubmit.`
          );
          this.loadExtraYear();
        },
        error: (err) => {
          this.decidingExtraYear.set(null);
          this.toast.showNotification(
            'error',
            'Could not record that decision',
            err?.error?.message ?? 'Please try again.'
          );
        },
      });
  }

  loadReviews(): void {
    this.registrationService.reviews().subscribe({
      next: (resp) => this.reviews.set(resp.data ?? []),
      error: () => {
        /* non-CA roles simply have no queue */
      },
    });
    this.registrationService.recentlyDecidedReviews().subscribe({
      next: (resp) => this.recentDecisions.set(resp.data ?? []),
      error: () => {
        /* non-CA roles simply have no queue */
      },
    });
  }

  reviewStudent(review: IElectiveReview): IRegistrationStudent | null {
    return typeof review.student === 'object' ? review.student : null;
  }

  /**
   * A registration mismatch (the student sat something they were not
   * registered for) is approved or rejected — never keep/unregister. Nothing
   * is applied until the CA decides; the score is held out of GPA meanwhile.
   */
  isMismatch(review: IElectiveReview): boolean {
    return (
      review.kind === 'ELECTIVE_MISMATCH' ||
      review.kind === 'UNREGISTERED_WRITE' ||
      review.kind === 'DROPPED_WRITE' ||
      review.kind === 'NOT_REGISTERED'
    );
  }

  /**
   * The student holds no registration for that semester (registration is
   * compulsory, 2026-12-12): the result is hidden from them until you decide.
   */
  hiddenFromStudent(review: IElectiveReview): boolean {
    return review.kind === 'NOT_REGISTERED';
  }

  /** What the CA is being asked to decide, in their own words. */
  mismatchPrompt(review: IElectiveReview): string {
    switch (review.kind) {
      case 'ELECTIVE_MISMATCH':
        return `Wrote ${review.courseCode}, registered for ${
          review.relatedCourseCode ?? 'another course'
        }`;
      case 'UNREGISTERED_WRITE':
        return `Wrote ${review.courseCode} without registering for it`;
      case 'DROPPED_WRITE':
        return `Wrote ${review.courseCode}, which was dropped from their registration`;
      case 'NOT_REGISTERED':
        return `Wrote ${review.courseCode} with no registration for that semester`;
      default:
        return '';
    }
  }

  mismatchApproveLabel(review: IElectiveReview): string {
    switch (review.kind) {
      case 'ELECTIVE_MISMATCH':
        return 'Approve swap';
      case 'DROPPED_WRITE':
        return 'Reinstate';
      default:
        return 'Register';
    }
  }

  decideMismatch(
    review: IElectiveReview,
    decision: 'APPROVE' | 'REJECT'
  ): void {
    const approving = decision === 'APPROVE';
    const ref = this.dialog.open(ConfirmationComponent, {
      data: {
        message: approving
          ? `${this.mismatchApproveLabel(review)} ${review.courseCode}?`
          : `Reject ${review.courseCode}?`,
        subTitle: approving
          ? this.approveSubtitle(review)
          : 'The course will not be added to their registration and the ' +
            'published score will be voided — it counts for nothing' +
            (this.hiddenFromStudent(review)
              ? ' and the student will not see it.'
              : '.') +
            ' Reversible from Recently decided. Fully audited.',
      },
    });
    ref.afterClosed().subscribe((confirmed: boolean) => {
      if (!confirmed) return;
      this.deciding.set(true);
      this.registrationService
        .decideReview(review._id, decision)
        .pipe(finalize(() => this.deciding.set(false)))
        .subscribe({
          next: () => {
            this.toast.showNotification(
              'success',
              approving ? 'Registration updated' : 'Course rejected',
              approving
                ? this.hiddenFromStudent(review)
                  ? `${review.courseCode} is registered and the student can now see the result.`
                  : `${review.courseCode} is registered and the score now counts.`
                : `${review.courseCode} was rejected and its score voided.`
            );
            this.loadReviews();
            this.load(true);
          },
          error: (err: { error?: { message?: string } }) =>
            this.toast.showNotification(
              'error',
              'Decision failed',
              err?.error?.message ?? 'Could not apply the decision.'
            ),
        });
    });
  }

  private approveSubtitle(review: IElectiveReview): string {
    const tail =
      ' The held score will start counting toward their CGPA. Fully audited.';
    if (review.kind === 'ELECTIVE_MISMATCH') {
      return (
        `${review.relatedCourseCode ?? 'The registered course'} will be ` +
        `dropped and ${review.courseCode} registered in its place.${tail}`
      );
    }
    if (review.kind === 'DROPPED_WRITE') {
      return `${review.courseCode} will be put back on their registration.${tail}`;
    }
    if (review.kind === 'NOT_REGISTERED') {
      return (
        `${review.courseCode} will be registered for them for that semester, ` +
        'and the student will see the result. It will count toward their CGPA. ' +
        `Their other courses are still registered by ${this.brand.name()} once their school ` +
        'fees are paid. Fully audited.'
      );
    }
    return `${review.courseCode} will be added to their registration.${tail}`;
  }

  decidedByName(review: IElectiveReview): string {
    const by = review.decidedBy;
    return by && typeof by === 'object' ? `${by.firstname} ${by.lastname}` : '';
  }

  /**
   * Undo a decision. An UNREGISTER reversal un-voids the published entry, so
   * the grade starts counting toward CGPA again — spelled out in the dialog
   * rather than left as a silent side effect.
   */
  undoDecision(review: IElectiveReview): void {
    const wasUnregistered = review.status === 'UNREGISTERED';
    const ref = this.dialog.open(ConfirmationComponent, {
      data: {
        message: `Undo the decision on ${review.courseCode}?`,
        subTitle: wasUnregistered
          ? 'The course is re-registered and the published score is un-voided ' +
            '— it counts toward CGPA and carry-overs again. Returns to your ' +
            'pending queue. Fully audited.'
          : 'The review returns to your pending queue so you can decide again. ' +
            'Fully audited.',
      },
    });
    ref.afterClosed().subscribe((confirmed: boolean) => {
      if (!confirmed) return;
      this.deciding.set(true);
      this.registrationService
        .revertReview(review._id)
        .pipe(finalize(() => this.deciding.set(false)))
        .subscribe({
          next: () => {
            this.toast.showNotification(
              'success',
              'Decision undone',
              `${review.courseCode} is back in your pending queue.`
            );
            this.loadReviews();
            this.load(true);
          },
          error: (err: { error?: { message?: string } }) =>
            this.toast.showNotification(
              'error',
              'Undo failed',
              err?.error?.message ?? 'Could not undo the decision.'
            ),
        });
    });
  }

  decide(review: IElectiveReview, decision: 'KEEP' | 'UNREGISTER'): void {
    const ref = this.dialog.open(ConfirmationComponent, {
      data: {
        message:
          decision === 'KEEP'
            ? `Keep ${review.courseCode} (${review.grade}) on the record?`
            : `Unregister ${review.courseCode}?`,
        subTitle:
          decision === 'KEEP'
            ? 'The grade stands and counts toward the CGPA.'
            : 'The registration line is dropped and the published score is ' +
              'voided — it stops counting toward CGPA and carry-overs. Fully audited.',
      },
    });
    ref.afterClosed().subscribe((confirmed: boolean) => {
      if (!confirmed) return;
      this.deciding.set(true);
      this.registrationService
        .decideReview(review._id, decision)
        .pipe(finalize(() => this.deciding.set(false)))
        .subscribe({
          next: () => {
            this.toast.showNotification(
              'success',
              decision === 'KEEP' ? 'Grade kept' : 'Course unregistered',
              decision === 'KEEP'
                ? `${review.courseCode} stays on the student's record.`
                : `${review.courseCode} was unregistered and the entry voided.`
            );
            this.loadReviews();
            this.load(true);
          },
          error: (err: { error?: { message?: string } }) =>
            this.toast.showNotification(
              'error',
              'Decision failed',
              err?.error?.message ?? 'Could not apply the decision.'
            ),
        });
    });
  }

  setSemester(semester: string): void {
    if (this.semester() === semester) return;
    this.semester.set(semester);
    this.load();
  }

  load(quiet = false): void {
    if (!quiet && this.sessionCtrl.invalid) return;
    const loud = !quiet || this.loading();
    this.request?.unsubscribe();
    if (loud) this.loading.set(true);
    const shown =
      quiet && this.shown
        ? this.shown
        : { session: this.sessionCtrl.value, semester: this.semester() };
    this.shown = shown;
    this.request = this.registrationService
      .list(shown)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (resp) => this.registrations.set(resp.data ?? []),
        error: () => {
          if (!loud) return;
          this.toast.showNotification(
            'error',
            'Load failed',
            'Could not load registrations.'
          );
        },
      });
  }

  openDetail(registration: ICourseRegistration): void {
    void this.router.navigate(['/registration', registration._id]);
  }

  studentOf(registration: ICourseRegistration): IRegistrationStudent | null {
    return typeof registration.student === 'object'
      ? registration.student
      : null;
  }

  siwesUnits(registration: ICourseRegistration): number {
    return registration.totalUnits - registration.nonSiwesUnits;
  }

  statusLabel(status: RegistrationStatus): string {
    switch (status) {
      case RegistrationStatus.ACTIVE:
        return 'Registered';
      case RegistrationStatus.PENDING_CA_APPROVAL:
        return 'Awaiting your approval';
      case RegistrationStatus.NEEDS_ATTENTION:
        return 'Needs attention';
    }
  }

  trackById(_index: number, registration: ICourseRegistration): string {
    return registration._id;
  }
}
