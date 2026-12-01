import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  OnInit,
  signal,
} from '@angular/core';
import { MatBottomSheet } from '@angular/material/bottom-sheet';
import { MatBadgeModule } from '@angular/material/badge';
import { MatDialog } from '@angular/material/dialog';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { ActivatedRoute, NavigationEnd, Router } from '@angular/router';
import { filter, finalize } from 'rxjs';
import { ImageFallbackDirective } from '../../@core/directives/image-fallback.directive';
import { RoleAccessDirective } from '../../@core/directives/role-access.directive';
import { FacultyInitialPipe } from '../../@core/pipes/faculty-initial.pipe';
import { ToastService } from '../../@core/utility/toast.service';
import { UtilityService } from '../../@core/utility/utility.service';
import { RoleEnum } from '../../@features/auth/model/auth.model';
import { AuthenticationService } from '../../@features/auth/service/auth.service';
import { INotification } from '../../@features/notifications/models/notification.model';
import { NotificationsComponent } from '../../@features/notifications/notifications.component';
import { SvgComponent } from '../../@shared/components/svg/svg.component';
import { Store } from '@ngrx/store';
import { AppState } from '../../@core/store/app.state';
import { loadNotification } from '../../@core/store/notification/notification.action';
import { notificationSelector } from '../../@core/store/notification/notification.selector';
import { ViewportService } from '../../@core/utility/viewport.service';
import { MoreSheetComponent } from '../more-sheet/more-sheet.component';

@Component({
  selector: 'app-tool-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SvgComponent,
    ImageFallbackDirective,
    MatBadgeModule,
    MatMenuModule,
    RoleAccessDirective,
    FacultyInitialPipe,
  ],
  templateUrl: './tool-bar.component.html',
  styleUrl: './tool-bar.component.scss',
})
export class ToolBarComponent implements OnInit {
  private readonly authService = inject(AuthenticationService);
  private readonly utilityService = inject(UtilityService);
  private readonly toast = inject(ToastService);
  private readonly dialog = inject(MatDialog);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly store = inject(Store<AppState>);
  private readonly sheet = inject(MatBottomSheet);
  private readonly viewport = inject(ViewportService);

  /** The phone's one-row bar (2026-11-30). */
  readonly compact = input(false);

  activeAccount = this.authService.activeAccount;
  readonly initial = computed(() => {
    const account = this.activeAccount();
    return ((account?.firstname || account?.email || 'A') as string)
      .charAt(0)
      .toUpperCase();
  });

  /** On a page beneath another (a breadcrumb trail), the way back to it. */
  readonly backLink = computed(() => {
    const trail = this.breadcrumbs();
    return (
      [...trail].reverse().find((crumb, index) => index > 0 && crumb.link)
        ?.link ?? null
    );
  });

  /** A page below a tab's own (its URL one level deeper) can always go back. */
  private readonly nested = signal(false);
  readonly canGoBack = computed(
    () => this.backLink() !== null || this.nested()
  );
  activeRole = computed(() => this.activeAccount()?.role);

  roles = computed(() => {
    const account = this.activeAccount();
    const currentRole = account?.role;
    const otherRoles = account?.otherRoles ?? [];

    return [
      {
        label: 'Dean',
        role: RoleEnum.DEAN,
        disabled:
          currentRole !== RoleEnum.DEAN && !otherRoles.includes(RoleEnum.DEAN),
      },
      {
        label: 'HOD',
        role: RoleEnum.HOD,
        disabled:
          currentRole !== RoleEnum.HOD && !otherRoles.includes(RoleEnum.HOD),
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

  pageTitle = signal<string>('');
  breadcrumbs = signal<{ label: string; link?: string }[]>([]);
  badgeCount = signal<string>(this.utilityService.formatCount(0));
  notifications = signal<INotification[]>([]);
  unreadCount = signal<number>(0);

  constructor() {
    // Read once now: the phone's bar is created after the first navigation
    // has finished, so it would otherwise start with no title.
    this.readRouteData();
    this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe({ next: () => this.readRouteData() });
  }

  private readRouteData(): void {
    let currentRoute = this.route;
    while (currentRoute.firstChild) currentRoute = currentRoute.firstChild;

    const data = currentRoute.snapshot.data;
    this.pageTitle.set(data['title'] ?? '');
    this.breadcrumbs.set(data['breadcrumbs'] ?? []);
    this.nested.set(
      this.router.url.split('?')[0].split('/').filter(Boolean).length > 1
    );
  }

  openAccount() {
    this.sheet.open(MoreSheetComponent, {
      panelClass: 'more-sheet-panel',
      ariaLabel: 'Account and more',
    });
  }

  ngOnInit(): void {
    this.loadNotifications();
  }

  beforeOpen(trigger: MatMenuTrigger) {
    const account = this.activeAccount();
    const currentRole = account?.role;
    const otherRoles = account?.otherRoles ?? [];

    const allowed =
      currentRole === RoleEnum.DEAN ||
      currentRole === RoleEnum.HOD ||
      otherRoles.some((r) => r === RoleEnum.HOD || r === RoleEnum.DEAN);

    if (!allowed) return;

    trigger.openMenu();
  }

  switchAccount(role: RoleEnum) {
    if (this.activeRole() === role) {
      this.toast.showNotification(
        'error',
        'Active role',
        `You are already operating as a ${role}`
      );

      return;
    }

    this.utilityService.showLoader();
    this.authService
      .switchAccount(role)
      .pipe(finalize(() => this.utilityService.hideLoader()))
      .subscribe({
        next: (response) => {
          if (response.status) {
            this.toast.showNotification(
              'success',
              'Account Switched Successfully',
              `You are operating as a ${role}`
            );
          }
        },
      });
  }

  openNotification() {
    // A phone gets the whole screen; a desktop a panel on the right.
    const phone = this.viewport.isMobile();
    this.dialog.open(NotificationsComponent, {
      width: phone ? '100vw' : '400px',
      maxWidth: phone ? '100vw' : '95vw',
      height: phone ? '100dvh' : '98%',
      position: phone ? undefined : { right: '10px' },
      panelClass: phone
        ? ['notification-panel', 'full-screen-dialog']
        : 'notification-panel',
    });
  }

  private loadNotifications() {
    this.store.dispatch(loadNotification());
    this.store.select(notificationSelector).subscribe({
      next: (notifications) => {
        this.notifications.set(notifications);

        const unreadNotifications = notifications.filter(
          (n: INotification) => n.status === 'UNREAD'
        ).length;
        this.unreadCount.set(unreadNotifications);
        this.badgeCount.set(
          unreadNotifications > 0 ? unreadNotifications.toString() : ''
        );
      },
      error: () => {
        this.badgeCount.set('');
      },
    });
  }

  navigateTo(link: string) {
    this.router.navigate([link]);
  }

  /**
   * The phone's back arrow: the breadcrumb's parent where the page names one,
   * otherwise the page this tab came from — or, opened straight from a link
   * (an email, a notification), the page one level up.
   */
  goBack(): void {
    const link = this.backLink();
    if (link) {
      this.navigateTo(link);
    } else if (this.router.lastSuccessfulNavigation?.previousNavigation) {
      history.back();
    } else {
      const path = this.router.url.split('?')[0].split('/').filter(Boolean);
      void this.router.navigate(['/', ...path.slice(0, -1)]);
    }
  }
}
