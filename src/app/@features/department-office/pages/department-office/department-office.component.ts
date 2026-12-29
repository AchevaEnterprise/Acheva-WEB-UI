import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Clipboard } from '@angular/cdk/clipboard';
import { Subscription, filter, finalize, switchMap } from 'rxjs';

import { keepFresh } from '../../../../@core/live-data';
import { ToastService } from '../../../../@core/utility/toast.service';
import { displayName } from '../../../../@core/utility/official-name';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { ConfirmationComponent } from '../../../../@shared/components/confirmation/confirmation.component';
import { EmptyStateComponent } from '../../../../@shared/components/empty-state/empty-state.component';
import { SkeletonTableComponent } from '../../../../@shared/components/skeleton/skeleton-table.component';
import {
  IDepartmentOffice,
  IOfficeInvite,
  IOfficeMember,
  ISentOfficeInvite,
} from '../../models/department-office.model';
import { DepartmentOfficeService } from '../../services/department-office.service';
import {
  archiveSemesterLabel,
  archiveSheetName,
  ArchiveReviewBox,
  IArchiveReviewList,
  IArchiveSheetSummary,
} from '../../models/archive-sheet.model';
import { OldResultsReviewService } from '../../services/old-results-review.service';
import { MessagingService } from '../../../messaging/services/messaging.service';
import { BrandService } from '../../../../@core/brand/brand.service';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { emailPlaceholder } from '../../../../@core/utility/email-placeholder';

/**
 * Department Office (the user, 2026-12-13): the Head invites the 1–7 people
 * who run the department's admin work. They sign in on the management
 * portal; their first job is bringing in old students' results. Seats count
 * invites not yet accepted, so the page and the API agree on "full".
 */
@Component({
  selector: 'app-department-office',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    ButtonComponent,
    EmptyStateComponent,
    SkeletonTableComponent,
  ],
  templateUrl: './department-office.component.html',
  styleUrl: './department-office.component.scss',
})
export class DepartmentOfficeComponent implements OnInit {
  protected readonly brand = inject(BrandService);
  private readonly service = inject(DepartmentOfficeService);
  private readonly toast = inject(ToastService);
  private readonly dialog = inject(MatDialog);
  private readonly clipboard = inject(Clipboard);
  private readonly destroyRef = inject(DestroyRef);
  private readonly review = inject(OldResultsReviewService);
  private readonly router = inject(Router);
  private readonly messaging = inject(MessagingService);
  private readonly auth = inject(AuthenticationService);

  /** The invite box's example address, on the Head's own email domain. */
  readonly emailExample = computed(() =>
    emailPlaceholder('name', this.auth.activeAccount()?.email)
  );

  readonly loading = signal(true);
  /** Old result sheets the office sent (2026-12-13): which box is open, and its rows. */
  readonly box = signal<ArchiveReviewBox>('waiting');
  readonly sheets = signal<IArchiveReviewList | null>(null);
  readonly boxes: { box: ArchiveReviewBox; label: string }[] = [
    { box: 'waiting', label: 'Waiting on you' },
    { box: 'returned', label: 'Returned' },
    { box: 'approved', label: 'Approved' },
  ];
  readonly sheetName = archiveSheetName;
  readonly semesterLabel = archiveSemesterLabel;
  readonly busy = signal(false);
  readonly office = signal<IDepartmentOffice | null>(null);
  /** The invite just sent: its link is shown once, to pass on by hand. */
  readonly sent = signal<ISentOfficeInvite | null>(null);

  readonly email = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.email],
  });

  readonly seatsLeft = computed(() => {
    const seats = this.office()?.seats;
    return seats ? Math.max(0, seats.max - seats.taken) : 0;
  });

  private officeRequest?: Subscription;
  private sheetsRequest?: Subscription;

  constructor() {
    keepFresh(() => {
      this.load(true);
      this.loadSheets();
    });
  }

  ngOnInit(): void {
    this.load();
    this.loadSheets();
    // A sheet sent, returned or approved elsewhere moves the list at once.
    this.messaging.oldResultsChanged$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadSheets());
  }

  openBox(box: ArchiveReviewBox): void {
    if (this.box() === box) return;
    this.box.set(box);
    this.sheets.set(null);
    this.loadSheets();
  }

  openSheet(sheet: IArchiveSheetSummary): void {
    void this.router.navigate(['/department-office/sheets', sheet._id]);
  }

  private loadSheets(): void {
    this.sheetsRequest?.unsubscribe();
    this.sheetsRequest = this.review
      .list(this.box())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (list) => this.sheets.set(list),
        error: () => {
          // What is already on screen stays there.
          if (this.sheets()) return;
          this.sheets.set({
            sheets: [],
            counts: { waiting: 0, returned: 0, approved: 0 },
          });
        },
      });
  }

  name(member: IOfficeMember): string {
    return displayName(member) || member.email;
  }

  invite(): void {
    this.email.markAsTouched();
    if (this.email.invalid || this.busy()) return;
    this.busy.set(true);
    this.service
      .invite(this.email.value.trim())
      .pipe(
        finalize(() => this.busy.set(false)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (resp) => {
          this.sent.set(resp.data ?? null);
          this.email.reset('');
          this.toast.showNotification(
            'success',
            'Invite sent',
            `We emailed ${resp.data?.email ?? 'them'} a link to join your office.`
          );
          this.load();
        },
        error: (err: HttpErrorResponse) => this.fail('Not sent', err),
      });
  }

  copyLink(): void {
    const link = this.sent()?.inviteLink;
    if (!link) return;
    this.clipboard.copy(link);
    this.toast.showNotification(
      'success',
      'Link copied',
      'Send it to them yourself if the email does not arrive.'
    );
  }

  resend(invite: IOfficeInvite): void {
    this.email.setValue(invite.email);
    this.invite();
  }

  withdraw(invite: IOfficeInvite): void {
    this.confirm(
      `Withdraw the invite to ${invite.email}?`,
      'The link they were sent will stop working, and the seat is freed.'
    )
      .pipe(
        switchMap(() => {
          this.busy.set(true);
          return this.service
            .withdrawInvite(invite._id)
            .pipe(finalize(() => this.busy.set(false)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          if (this.sent()?._id === invite._id) this.sent.set(null);
          this.toast.showNotification(
            'success',
            'Invite withdrawn',
            `${invite.email} can no longer use the link.`
          );
          this.load();
        },
        error: (err: HttpErrorResponse) => this.fail('Not withdrawn', err),
      });
  }

  toggle(member: IOfficeMember): void {
    const on = member.isActive === false;
    const who = this.name(member);
    this.confirm(
      on ? `Switch ${who} back on?` : `Switch ${who} off?`,
      on
        ? 'They can sign in to the management portal again. It takes one of your seats.'
        : 'They are signed out at once and cannot sign in until you switch them back on. Their seat is freed.'
    )
      .pipe(
        switchMap(() => {
          this.busy.set(true);
          return this.service
            .setActive(member._id, on)
            .pipe(finalize(() => this.busy.set(false)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.toast.showNotification(
            'success',
            on ? 'Switched on' : 'Switched off',
            on ? `${who} can sign in again.` : `${who} has been signed out.`
          );
          this.load();
        },
        error: (err: HttpErrorResponse) => this.fail('Not changed', err),
      });
  }

  private load(quiet = false): void {
    const loud = !quiet || this.loading();
    this.officeRequest?.unsubscribe();
    this.officeRequest = this.service
      .office()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          this.office.set(resp.data ?? null);
          this.loading.set(false);
        },
        error: (err: HttpErrorResponse) => {
          this.loading.set(false);
          if (loud) this.fail('Could not load your office', err);
        },
      });
  }

  private confirm(message: string, subTitle: string) {
    return this.dialog
      .open(ConfirmationComponent, { data: { message, subTitle } })
      .afterClosed()
      .pipe(filter((yes): yes is true => yes === true));
  }

  private fail(title: string, err: HttpErrorResponse): void {
    const body: unknown = err.error;
    const message =
      body &&
      typeof body === 'object' &&
      'message' in body &&
      typeof body.message === 'string'
        ? body.message
        : 'Please try again.';
    this.toast.showNotification('error', title, message);
  }
}
