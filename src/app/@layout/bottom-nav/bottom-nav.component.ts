import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatBottomSheet } from '@angular/material/bottom-sheet';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter } from 'rxjs';
import { MENU } from '../../@core/constant/menu';
import { RoleEnum } from '../../@features/auth/model/auth.model';
import { AuthenticationService } from '../../@features/auth/service/auth.service';
import { MessagingService } from '../../@features/messaging/services/messaging.service';
import { DvcResultsBadgeService } from '../../@features/dvc-results/services/dvc-results-badge.service';
import { ResultCorrectionsBadgeService } from '../../@features/result-corrections/services/result-corrections-badge.service';
import { DepartmentOfficeBadgeService } from '../../@features/department-office/services/department-office-badge.service';
import { EarlierResultsBadgeService } from '../../@features/earlier-results/services/earlier-results-badge.service';
import { ModerationInboxBadgeService } from '../../@features/moderation/services/moderation-inbox-badge.service';
import { MoreSheetComponent } from '../more-sheet/more-sheet.component';
import { FeaturesService } from '../../@core/features/features.service';

interface ITab {
  readonly label: string;
  readonly route: string;
  readonly icon: string;
}

/** Each office's four most-used places; everything else lives under More. */
export const TAB_ROUTES: Readonly<Record<string, readonly string[]>> = {
  [RoleEnum.LECTURER]: ['dashboard', 'my-result', 'courses', 'messages'],
  [RoleEnum.COURSE_COORDINATOR]: [
    'dashboard',
    'result-management',
    'messages',
    'history',
  ],
  [RoleEnum.COURSE_ADVISOR]: [
    'dashboard',
    'result-management',
    'students',
    'messages',
  ],
  [RoleEnum.HOD]: ['dashboard', 'result-management', 'dvc-results', 'messages'],
  [RoleEnum.DEAN]: [
    'dashboard',
    'result-management',
    'dvc-results',
    'messages',
  ],
};

/** Short labels — a tab has room for one or two words. */
const SHORT_LABELS: Readonly<Record<string, string>> = {
  dashboard: 'Home',
  'my-result': 'My results',
  courses: 'Courses',
  'result-management': 'Results',
  'dvc-results': 'Semester',
  students: 'Students',
  messages: 'Messages',
  history: 'History',
};

/**
 * The staff portal's bottom tab bar on a phone (2026-11-30): four tabs for
 * the office in use, and More. Icons are drawn through a CSS mask so one
 * SVG is brand blue when active and grey when not.
 */
@Component({
  selector: 'app-bottom-nav',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <nav class="bnav" aria-label="Main">
      @for (tab of tabs(); track tab.route) {
        <a
          class="bnav__tab"
          [class.bnav__tab--on]="isOn(tab.route)"
          [routerLink]="'/' + tab.route"
          [attr.aria-current]="isOn(tab.route) ? 'page' : null"
        >
          <span class="bnav__pill">
            <span
              class="bnav__icon"
              [style.--icon]="'url(' + tab.icon + ')'"
              aria-hidden="true"
            ></span>
            @if (tab.route === 'messages' && messaging.unreadTotal() > 0) {
              <span class="bnav__badge acva-caption">{{
                messaging.unreadLabel()
              }}</span>
            }
            @if (tab.route === 'dvc-results' && dvc.count() > 0) {
              <span class="bnav__badge acva-caption">{{ dvc.label() }}</span>
            }
            @if (
              tab.route === 'result-corrections' && corrections.count() > 0
            ) {
              <span class="bnav__badge acva-caption">{{
                corrections.label()
              }}</span>
            }
            @if (tab.route === 'department-office' && office.count() > 0) {
              <span class="bnav__badge acva-caption">{{ office.label() }}</span>
            }
            @if (tab.route === 'earlier-results' && earlier.count() > 0) {
              <span class="bnav__badge acva-caption">{{
                earlier.label()
              }}</span>
            }
          </span>
          <span class="bnav__label acva-caption">{{ tab.label }}</span>
        </a>
      }
      <button
        type="button"
        class="bnav__tab"
        [class.bnav__tab--on]="moreOn()"
        aria-haspopup="dialog"
        (click)="openMore()"
      >
        <span class="bnav__pill">
          <svg class="bnav__svg" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
          @if (moreWaiting()) {
            <span
              class="bnav__dot"
              aria-label="Something is waiting under More"
            ></span>
          }
        </span>
        <span class="bnav__label acva-caption">More</span>
      </button>
    </nav>
  `,
  styleUrl: './bottom-nav.component.scss',
})
export class BottomNavComponent {
  private readonly router = inject(Router);
  private readonly sheet = inject(MatBottomSheet);
  private readonly auth = inject(AuthenticationService);
  private readonly features = inject(FeaturesService);
  private readonly moderation = inject(ModerationInboxBadgeService);
  readonly messaging = inject(MessagingService);
  readonly dvc = inject(DvcResultsBadgeService);
  readonly corrections = inject(ResultCorrectionsBadgeService);
  readonly office = inject(DepartmentOfficeBadgeService);
  readonly earlier = inject(EarlierResultsBadgeService);

  private readonly url = signal(this.router.url);

  readonly tabs = computed<ITab[]>(() => {
    const routes =
      TAB_ROUTES[this.auth.activeAccount()?.role ?? RoleEnum.LECTURER] ??
      TAB_ROUTES[RoleEnum.LECTURER];
    // A page whose feature is off leaves its tab (white-label §7).
    return routes.flatMap((route) => {
      const entry = MENU.find((menu) => menu.route === route);
      if (!this.features.allows(entry?.feature)) return [];
      return {
        route,
        label: SHORT_LABELS[route] ?? entry?.label ?? route,
        icon: entry?.inactive_icon ?? 'icons/menu/dashboard-inactive.svg',
      };
    });
  });

  /** More lights up on any page that is not one of the tabs. */
  readonly moreOn = computed(() => {
    const path = this.url().split('?')[0];
    return !this.tabs().some((tab) => this.matches(path, tab.route));
  });

  /**
   * Work waiting under More — a moderation, a support reply, a DVC sheet or
   * a result correction not on a tab.
   */
  readonly moreWaiting = computed(
    () =>
      this.moderation.pendingCount() > 0 ||
      this.messaging.supportUnread() > 0 ||
      (this.dvc.count() > 0 &&
        !this.tabs().some((tab) => tab.route === 'dvc-results')) ||
      (this.corrections.count() > 0 &&
        !this.tabs().some((tab) => tab.route === 'result-corrections')) ||
      (this.office.count() > 0 &&
        !this.tabs().some((tab) => tab.route === 'department-office')) ||
      (this.earlier.count() > 0 &&
        !this.tabs().some((tab) => tab.route === 'earlier-results'))
  );

  constructor() {
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(inject(DestroyRef))
      )
      .subscribe(() => this.url.set(this.router.url));
  }

  isOn(route: string): boolean {
    return this.matches(this.url().split('?')[0], route);
  }

  openMore(): void {
    this.sheet.open(MoreSheetComponent, {
      panelClass: 'more-sheet-panel',
      ariaLabel: 'More',
    });
  }

  private matches(path: string, route: string): boolean {
    return path === `/${route}` || path.startsWith(`/${route}/`);
  }
}
