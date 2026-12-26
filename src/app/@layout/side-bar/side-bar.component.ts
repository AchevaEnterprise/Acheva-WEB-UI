import {
  Component,
  computed,
  effect,
  inject,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatMenuModule } from '@angular/material/menu';
import {
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
} from '@angular/router';
import { filter, finalize } from 'rxjs';
import { MENU } from '../../@core/constant/menu';
import { ImageFallbackDirective } from '../../@core/directives/image-fallback.directive';
import { RoleAccessDirective } from '../../@core/directives/role-access.directive';
import { IMenu } from '../../@core/models/menu.model';
import { ToastService } from '../../@core/utility/toast.service';
import { UtilityService } from '../../@core/utility/utility.service';
import { RoleEnum } from '../../@features/auth/model/auth.model';
import { AuthenticationService } from '../../@features/auth/service/auth.service';
import { DvcResultsBadgeService } from '../../@features/dvc-results/services/dvc-results-badge.service';
import { ResultCorrectionsBadgeService } from '../../@features/result-corrections/services/result-corrections-badge.service';
import { DepartmentOfficeBadgeService } from '../../@features/department-office/services/department-office-badge.service';
import { EarlierResultsBadgeService } from '../../@features/earlier-results/services/earlier-results-badge.service';
import { ModerationInboxBadgeService } from '../../@features/moderation/services/moderation-inbox-badge.service';
import { MessagingService } from '../../@features/messaging/services/messaging.service';
import { SvgComponent } from '../../@shared/components/svg/svg.component';
import { FeaturesService } from '../../@core/features/features.service';
import { BrandService } from '../../@core/brand/brand.service';
import { BrandLogoComponent } from '../../@shared/components/brand-logo/brand-logo.component';

@Component({
  selector: 'app-side-bar',
  imports: [
    BrandLogoComponent,
    RouterLink,
    RouterLinkActive,
    SvgComponent,
    ImageFallbackDirective,
    RoleAccessDirective,
    MatMenuModule,
  ],
  templateUrl: './side-bar.component.html',
  styleUrl: './side-bar.component.scss',
})
export class SideBarComponent {
  protected readonly brand = inject(BrandService);
  private readonly authService = inject(AuthenticationService);
  private readonly router = inject(Router);
  private readonly utils = inject(UtilityService);
  private readonly toast = inject(ToastService);
  readonly moderationInbox = inject(ModerationInboxBadgeService);
  /** DVC sheets on this office's desk — keeps itself current (see the service). */
  readonly dvcInbox = inject(DvcResultsBadgeService);
  readonly correctionInbox = inject(ResultCorrectionsBadgeService);
  /** Old result sheets waiting on the Head (2026-12-13). */
  readonly officeInbox = inject(DepartmentOfficeBadgeService);
  readonly earlierInbox = inject(EarlierResultsBadgeService);
  /**
   * The unread count comes straight from the messaging service, which owns the
   * live stream for the whole session — so this badge moves the moment a
   * message lands, wherever in the app you happen to be.
   */
  readonly messaging = inject(MessagingService);

  private readonly features = inject(FeaturesService);
  /** The menu, less any page whose feature the university has off (white-label §7). */
  readonly appMenu = computed<IMenu[]>(() =>
    MENU.filter((menu) => this.features.allows(menu.feature))
  );
  activeAccount = this.authService.activeAccount;
  activeRole = computed(() => this.activeAccount()?.role);

  hasOtherRoles = computed(() => {
    const roles = [
      RoleEnum.COURSE_ADVISOR,
      RoleEnum.COURSE_COORDINATOR,
      RoleEnum.LECTURER,
    ] as const;
    const otherRoles = this.activeAccount()?.otherRoles ?? [];

    return roles?.some((role) => otherRoles.includes(role));
  });

  roles = computed(() => {
    const account = this.activeAccount();
    const currentRole = account?.role;
    const otherRoles = account?.otherRoles ?? [];

    return [
      {
        label: 'Course Advisor',
        role: RoleEnum.COURSE_ADVISOR,
        disabled:
          currentRole !== RoleEnum.COURSE_ADVISOR &&
          !otherRoles.includes(RoleEnum.COURSE_ADVISOR),
      },
      {
        label: 'Course Coordinator',
        role: RoleEnum.COURSE_COORDINATOR,
        disabled:
          currentRole !== RoleEnum.COURSE_COORDINATOR &&
          !otherRoles.includes(RoleEnum.COURSE_COORDINATOR),
      },
      {
        label: 'Lecturer',
        role: RoleEnum.LECTURER,
        disabled:
          currentRole !== RoleEnum.LECTURER &&
          !otherRoles.includes(RoleEnum.LECTURER),
      },
    ];
  });

  RoleEnum = RoleEnum;

  expanded = signal<boolean>(window.innerWidth > 768);
  toggleSideNav = output<{ expanded: boolean }>();

  constructor() {
    effect(() => {
      void [this.activeRole(), this.activeAccount()?.id];
      this.moderationInbox.refresh();
    });

    this.router.events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe(() => this.moderationInbox.refresh());
  }

  isActiveRoute(menu: IMenu): boolean {
    return this.router.url.includes(menu.route);
  }

  toggleSideBar() {
    this.expanded.update((val) => !val);
    this.toggleSideNav.emit({
      expanded: this.expanded(),
    });
  }

  switchToRole(role: RoleEnum) {
    // The menu's own label — never the raw enum token (COURSE_COORDINATOR).
    const label =
      this.roles().find((option) => option.role === role)?.label ?? 'this role';

    if (this.activeRole() === role) {
      this.toast.showNotification(
        'error',
        'Active role',
        `You are already working as ${label}`
      );

      return;
    }

    this.utils.showLoader();

    this.authService
      .switchRole(role)
      .pipe(finalize(() => this.utils.hideLoader()))
      .subscribe({
        next: (response) => {
          if (response.status) {
            this.toast.showNotification(
              'success',
              'Role Switched',
              `You are now working as ${label}`
            );

            this.router.navigate(['/dashboard']);
          }
        },
      });
  }

  logout() {
    this.authService.logOut();
  }
}
