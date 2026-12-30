import {
  Component,
  DestroyRef,
  computed,
  inject,
  Injector,
  effect,
  OnInit,
  signal,
} from '@angular/core';
import {
  ActivatedRoute,
  NavigationEnd,
  Router,
  RouterOutlet,
} from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, switchMap } from 'rxjs';
import { DEFAULT_INTERRUPTSOURCES, Idle } from '@ng-idle/core';
import { Keepalive } from '@ng-idle/keepalive';
import { Store } from '@ngrx/store';
import { AppState } from '../@core/store/app.state';
import { loadProfileLinkedAccounts } from '../@core/store/profile/profile.action';
import { linkedAccountsSelector } from '../@core/store/profile/profile.selector';
import { AuthenticationService } from '../@features/auth/service/auth.service';
import { MessagingService } from '../@features/messaging/services/messaging.service';
import { ToastService } from '../@core/utility/toast.service';
import { SideBarComponent } from './side-bar/side-bar.component';
import { ToolBarComponent } from './tool-bar/tool-bar.component';
import { BottomNavComponent } from './bottom-nav/bottom-nav.component';
import { ViewportService } from '../@core/utility/viewport.service';
import { FeaturesService } from '../@core/features/features.service';
import { keepFresh } from '../@core/live-data';
import {
  clearNotification,
  loadNotification,
} from '../@core/store/notification/notification.action';
import { DepartmentOfficeBadgeService } from '../@features/department-office/services/department-office-badge.service';
import { DvcResultsBadgeService } from '../@features/dvc-results/services/dvc-results-badge.service';
import { EarlierResultsBadgeService } from '../@features/earlier-results/services/earlier-results-badge.service';
import { ModerationInboxBadgeService } from '../@features/moderation/services/moderation-inbox-badge.service';
import { ResultCorrectionsBadgeService } from '../@features/result-corrections/services/result-corrections-badge.service';

@Component({
  selector: 'app-layout',
  imports: [
    RouterOutlet,
    SideBarComponent,
    ToolBarComponent,
    BottomNavComponent,
  ],
  templateUrl: './layout.component.html',
  styleUrl: './layout.component.scss',
})
export class LayoutComponent implements OnInit {
  private readonly store = inject(Store<AppState>);
  private readonly authService = inject(AuthenticationService);
  private readonly idle = inject(Idle);
  private readonly keepalive = inject(Keepalive);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly messaging = inject(MessagingService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly features = inject(FeaturesService);
  private readonly injector = inject(Injector);
  /** The counts on the menu and the tabs. */
  private readonly badges = [
    inject(ModerationInboxBadgeService),
    inject(DvcResultsBadgeService),
    inject(ResultCorrectionsBadgeService),
    inject(DepartmentOfficeBadgeService),
    inject(EarlierResultsBadgeService),
  ];

  /**
   * Whether the routed page owns the whole viewport.
   *
   * Declared by the route as `data.fullBleed` rather than matched on the URL,
   * so adding a second such page is one line in the route table and nothing
   * here. The chat is the first: it scrolls two panes internally, and framing
   * it in the shell's padding produced an outer scrollbar around a page that
   * was already scrolling.
   */
  readonly fullBleed = signal<boolean>(false);

  /** Phone / tablet portrait: tabs and a compact bar instead of the sidebar. */
  private readonly viewport = inject(ViewportService);
  readonly isMobile = this.viewport.isMobile;
  readonly hideChrome = this.viewport.hideChrome;

  expanded = signal<boolean>(true);
  screenWidth = signal<number>(window.innerWidth);

  idleState = 'Not started.';
  timedOut = false;
  lastPing: Date | null = null;
  countDown: number | null = null;

  constructor() {
    this.setupIdleTimeout();
    // The bell and the counts, which stand on every page.
    keepFresh(() => {
      this.store.dispatch(loadNotification());
      for (const badge of this.badges) badge.refresh();
    });
    this.destroyRef.onDestroy(() => this.store.dispatch(clearNotification()));
  }

  ngOnInit(): void {
    this.authService.loadInitialSession();
    this.loadLinkedAccounts();
    this.trackFullBleedRoutes();

    // The chat listens for the whole session, not only while its page is open:
    // the sidebar badge has to move on the dashboard, and a message that
    // arrives while you are elsewhere must already be in hand when you
    // navigate over. Torn down with the shell, which is what sign-out destroys.
    this.messaging.start();
    this.destroyRef.onDestroy(() => this.messaging.stop());
    // this.store.dispatch(loadProfile());

    this.followOfficeChanges();
    this.followFeatures();
  }

  /**
   * What the university has switched on (white-label §7), for the menu, the
   * tabs and the page guards: asked when the shell starts and afresh when
   * the signed-in account changes (a linked account may be elsewhere), then
   * again on a page change once the answer is a minute old. A refusal from
   * the API asks at once (the error interceptor).
   */
  private followFeatures(): void {
    let accountId: string | undefined;
    effect(
      () => {
        const id = this.authService.activeAccount()?.id;
        if (id === accountId) return;
        // A linked account took over: the bell showed the last one's.
        if (accountId && id) {
          this.store.dispatch(clearNotification());
          this.store.dispatch(loadNotification());
        }
        accountId = id;
        this.features.forget();
        if (id) this.features.refresh().subscribe();
      },
      { injector: this.injector }
    );
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => this.features.refreshIfStale());
  }

  /**
   * Keep the signed-in account in step with the office the server says this
   * person holds.
   *
   * Once on load — so a reload heals a snapshot that went stale while the
   * tab was closed — and again whenever the stream says a Head changed it.
   * A handover then shows up in a tab that is already open: the incoming
   * advisor gains Course Advisor and their cohort, the outgoing one loses
   * both, and neither has to sign out.
   */
  private followOfficeChanges(): void {
    this.authService
      .refreshAccount()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ error: () => undefined });

    this.messaging.accountChanged$
      .pipe(
        switchMap(() => {
          const before = this.authService.activeAccount();
          return this.authService.refreshAccount().pipe(
            filter(() => {
              const after = this.authService.activeAccount();
              return (
                before?.role !== after?.role ||
                before?.assignedLevel !== after?.assignedLevel
              );
            })
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          const account = this.authService.activeAccount();
          const level = account?.assignedLevel;
          const advising = !!level && level !== 'NONE';
          this.toast.showNotification(
            advising ? 'success' : 'warning',
            'Your role was updated',
            advising
              ? `Your Head of Department made you Course Advisor for ${level} level.`
              : 'Your Head of Department changed your role. You are no longer a Course Advisor.'
          );
          // The page on screen may belong to an office this person no longer
          // holds; the dashboard is right for every office.
          void this.router.navigate(['/dashboard']);
        },
        error: () => undefined,
      });
  }

  /** Re-read the flag on every navigation, and once for the route we landed on. */
  private trackFullBleedRoutes(): void {
    this.fullBleed.set(this.routeWantsFullBleed());
    this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(() => this.fullBleed.set(this.routeWantsFullBleed()));
  }

  /**
   * Walk to the deepest activated route. The flag can be declared at any level
   * — a lazily loaded child sets it as readily as a top-level page — so the
   * whole branch is checked rather than only the leaf.
   */
  private routeWantsFullBleed(): boolean {
    let node: ActivatedRoute | null = this.route;
    while (node) {
      // `snapshot` is not populated on a child route until the navigation
      // that activates it has finished, and this runs once before that.
      if (node.snapshot?.data?.['fullBleed'] === true) return true;
      node = node.firstChild;
    }
    return false;
  }

  loadLinkedAccounts() {
    this.store.dispatch(loadProfileLinkedAccounts());

    this.store.select(linkedAccountsSelector).subscribe({
      next: (accounts) => this.authService.accounts.set(accounts),
    });
  }

  onToggleSideNav(data: { expanded: boolean }) {
    this.expanded.set(data.expanded);
  }

  getBodyClass = computed(() => {
    let styleClass = '';
    const expanded = this.expanded();
    const screenWidth = this.screenWidth();

    if (expanded && screenWidth > 768)
      styleClass = 'w-[calc(100%_-_16.5625rem)] ml-[16.5625rem]';
    else if (expanded && screenWidth <= 768)
      styleClass = 'w-[calc(100%_-_5rem)] ml-[5rem]';

    return styleClass;
  });

  setupIdleTimeout() {
    // set idle time: 30 minutes = 1800 seconds
    this.idle.setIdle(1800);

    // set timeout period: 30 seconds after idle
    this.idle.setTimeout(10);

    // set what interrupts the idle state (e.g., clicks, scrolls, touches)
    this.idle.setInterrupts(DEFAULT_INTERRUPTSOURCES);

    // when user becomes idle
    this.idle.onIdleStart.subscribe(() => {
      this.idleState = 'You’ve been idle.';
      console.warn(this.idleState);
    });

    // when timeout countdown starts
    this.idle.onTimeoutWarning.subscribe((countdown) => {
      this.idleState = `You will be logged out in ${countdown} seconds!`;
      this.countDown = countdown;
      this.confirmLogout();
    });

    // when timed out
    this.idle.onTimeout.subscribe(() => {
      this.idleState = 'Timed out!';
      this.timedOut = true;
      console.warn('Logging out due to inactivity...');
      this.authService.logOut();
    });

    // reset if user comes back before timeout
    this.idle.onIdleEnd.subscribe(() => {
      this.idleState = 'No longer idle.';
      console.warn(this.idleState);
    });

    // keepalive ping every 5 minutes
    this.keepalive.interval(300);
    this.keepalive.onPing.subscribe(() => (this.lastPing = new Date()));

    this.reset();
  }

  confirmLogout() {
    const answer = confirm(
      `You'll be logged out in ${this.countDown} seconds due to inactivity.`
    );

    if (answer) this.authService.logOut();
    else this.reset();
  }

  reset() {
    this.idle.watch();
    this.idleState = 'Started.';
    this.timedOut = false;
  }
}
