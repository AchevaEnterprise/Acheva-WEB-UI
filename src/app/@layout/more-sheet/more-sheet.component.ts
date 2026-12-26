import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { MatBottomSheetRef } from '@angular/material/bottom-sheet';
import { Router } from '@angular/router';
import { finalize } from 'rxjs';
import { MENU } from '../../@core/constant/menu';
import { ToastService } from '../../@core/utility/toast.service';
import { UtilityService } from '../../@core/utility/utility.service';
import { RoleEnum } from '../../@features/auth/model/auth.model';
import { AuthenticationService } from '../../@features/auth/service/auth.service';
import { MessagingService } from '../../@features/messaging/services/messaging.service';
import { DvcResultsBadgeService } from '../../@features/dvc-results/services/dvc-results-badge.service';
import { ResultCorrectionsBadgeService } from '../../@features/result-corrections/services/result-corrections-badge.service';
import { DepartmentOfficeBadgeService } from '../../@features/department-office/services/department-office-badge.service';
import { EarlierResultsBadgeService } from '../../@features/earlier-results/services/earlier-results-badge.service';
import { ModerationInboxBadgeService } from '../../@features/moderation/services/moderation-inbox-badge.service';
import { TAB_ROUTES } from '../bottom-nav/bottom-nav.component';
import { displayName } from '../../@core/utility/official-name';
import { FeaturesService } from '../../@core/features/features.service';

const OFFICE_NAMES: Readonly<Record<string, string>> = {
  [RoleEnum.DEAN]: 'Dean',
  [RoleEnum.HOD]: 'Head of Department',
  [RoleEnum.COURSE_ADVISOR]: 'Course Advisor',
  [RoleEnum.COURSE_COORDINATOR]: 'Course Coordinator',
  [RoleEnum.LECTURER]: 'Lecturer',
};

/** The offices one account can work in, switched with `switchRole`. */
const WORK_AS: readonly RoleEnum[] = [
  RoleEnum.COURSE_ADVISOR,
  RoleEnum.COURSE_COORDINATOR,
  RoleEnum.LECTURER,
];

/**
 * The staff portal's "More" sheet on a phone (2026-11-30): who is signed in
 * and as what, every page of their office the tab bar has no room for, the
 * office switches the sidebar and the toolbar offer on a desktop, and
 * signing out.
 */
@Component({
  selector: 'app-more-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="more">
      <span class="more__handle" aria-hidden="true"></span>
      <!-- The name opens My profile (2026-12-08). -->
      <button
        type="button"
        class="more__who"
        aria-label="My profile"
        (click)="go('profile')"
      >
        <span class="more__avatar" aria-hidden="true">{{ initial() }}</span>
        <div class="more__id">
          <p class="acva-para-2 fw-500">{{ name() }}</p>
          <p class="acva-caption more__muted">{{ office() }} · My profile</p>
        </div>
        <svg class="more__chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </button>

      <ul class="more__list">
        @for (item of items(); track item.route) {
          <li>
            <button type="button" class="more__item" (click)="go(item.route)">
              <span
                class="more__icon"
                [style.--icon]="'url(' + item.inactive_icon + ')'"
                aria-hidden="true"
              ></span>
              <span class="more__text acva-para-2">{{ item.label }}</span>
              @if (
                item.route === 'moderation' && moderation.pendingCount() > 0
              ) {
                <span class="more__count acva-caption">{{
                  moderation.pendingLabel()
                }}</span>
              }
              @if (item.route === 'support' && messaging.supportUnread() > 0) {
                <span class="more__count acva-caption">{{
                  messaging.supportLabel()
                }}</span>
              }
              @if (item.route === 'dvc-results' && dvc.count() > 0) {
                <span class="more__count acva-caption">{{ dvc.label() }}</span>
              }
              @if (
                item.route === 'result-corrections' && corrections.count() > 0
              ) {
                <span class="more__count acva-caption">{{
                  corrections.label()
                }}</span>
              }
              @if (
                item.route === 'department-office' && officeSheets.count() > 0
              ) {
                <span class="more__count acva-caption">{{
                  officeSheets.label()
                }}</span>
              }
              @if (
                item.route === 'earlier-results' && earlierSheets.count() > 0
              ) {
                <span class="more__count acva-caption">{{
                  earlierSheets.label()
                }}</span>
              }
              <svg class="more__chevron" viewBox="0 0 24 24" aria-hidden="true">
                <path d="m9 6 6 6-6 6" />
              </svg>
            </button>
          </li>
        }
      </ul>

      @if (workAs().length > 1) {
        <section class="more__section">
          <p class="acva-caption more__muted more__label">Work as</p>
          <div class="more__chips">
            @for (role of workAs(); track role) {
              <button
                type="button"
                class="more__chip acva-para-1"
                [class.more__chip--on]="role === activeRole()"
                [attr.aria-pressed]="role === activeRole()"
                (click)="workAsRole(role)"
              >
                {{ officeName(role) }}
              </button>
            }
          </div>
        </section>
      }

      @if (otherAccounts().length) {
        <section class="more__section">
          <p class="acva-caption more__muted more__label">Switch account</p>
          <div class="more__chips">
            @for (account of otherAccounts(); track account.id) {
              <button
                type="button"
                class="more__chip acva-para-1"
                (click)="switchTo(account.id!)"
              >
                {{ officeName(account.role) }}
              </button>
            }
          </div>
        </section>
      }

      <button
        type="button"
        class="more__signout acva-para-2"
        (click)="signOut()"
      >
        Sign out
      </button>
    </div>
  `,
  styleUrl: './more-sheet.component.scss',
})
export class MoreSheetComponent {
  private readonly ref = inject(MatBottomSheetRef<MoreSheetComponent>);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthenticationService);
  private readonly features = inject(FeaturesService);
  private readonly toast = inject(ToastService);
  private readonly utils = inject(UtilityService);
  readonly messaging = inject(MessagingService);
  readonly moderation = inject(ModerationInboxBadgeService);
  readonly dvc = inject(DvcResultsBadgeService);
  readonly corrections = inject(ResultCorrectionsBadgeService);
  readonly officeSheets = inject(DepartmentOfficeBadgeService);
  readonly earlierSheets = inject(EarlierResultsBadgeService);

  readonly account = this.auth.activeAccount;
  readonly activeRole = computed(
    () => this.account()?.role ?? RoleEnum.LECTURER
  );
  readonly name = computed(() => {
    const account = this.account();
    return (
      displayName({
        titles: account?.titles ?? [],
        firstname: account?.firstname ?? null,
        lastname: account?.lastname ?? null,
      }) ||
      account?.email ||
      ''
    );
  });
  readonly initial = computed(() =>
    (this.account()?.firstname || this.name() || 'A').charAt(0).toUpperCase()
  );
  readonly office = computed(() => {
    const account = this.account();
    const unit =
      account?.role === RoleEnum.DEAN
        ? account?.faculty?.name
        : account?.department?.name;
    return [this.officeName(account?.role), unit].filter(Boolean).join(' · ');
  });

  /** The office's pages the tab bar has no room for, in menu order. */
  readonly items = computed(() => {
    const role = this.activeRole();
    const tabs = TAB_ROUTES[role] ?? [];
    return MENU.filter(
      (menu) =>
        menu.accessRole.includes(role) &&
        !tabs.includes(menu.route) &&
        this.features.allows(menu.feature)
    );
  });

  /** The offices this account holds that it can work in. */
  readonly workAs = computed(() => {
    const account = this.account();
    const held = new Set([account?.role, ...(account?.otherRoles ?? [])]);
    return WORK_AS.filter((role) => held.has(role));
  });

  /** Linked accounts — a Head's or Dean's own lecturer account, say. */
  readonly otherAccounts = computed(() =>
    (this.auth.accounts() ?? []).filter(
      (linked) => linked.id && linked.id !== this.account()?.id
    )
  );

  officeName(role: RoleEnum | string | undefined): string {
    return (role && OFFICE_NAMES[role]) || 'Staff';
  }

  go(route: string): void {
    this.ref.dismiss();
    void this.router.navigate(['/', route]);
  }

  workAsRole(role: RoleEnum): void {
    if (role === this.activeRole()) return;
    this.ref.dismiss();
    this.utils.showLoader();
    this.auth
      .switchRole(role)
      .pipe(finalize(() => this.utils.hideLoader()))
      .subscribe({
        next: (response) => {
          if (!response.status) return;
          this.toast.showNotification(
            'success',
            'Role switched',
            `You are now working as ${this.officeName(role)}`
          );
          void this.router.navigate(['/dashboard']);
        },
      });
  }

  switchTo(accountId: string): void {
    this.ref.dismiss();
    this.utils.showLoader();
    this.auth
      .switchAccount(accountId)
      .pipe(finalize(() => this.utils.hideLoader()))
      .subscribe({
        next: (response) => {
          if (!response.status) return;
          this.toast.showNotification(
            'success',
            'Account switched',
            `You are now signed in as ${this.officeName(response.data.role)}`
          );
          void this.router.navigate(['/dashboard']);
        },
      });
  }

  signOut(): void {
    this.ref.dismiss();
    this.auth.logOut();
  }
}
