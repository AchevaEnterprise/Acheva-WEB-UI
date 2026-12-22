import {
  computed,
  effect,
  inject,
  Injectable,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, of, switchMap, take } from 'rxjs';
import { MENU } from '../../../@core/constant/menu';
import { FeaturesService } from '../../../@core/features/features.service';
import { AuthenticationService } from '../../auth/service/auth.service';
import { MessagingService } from '../../messaging/services/messaging.service';
import { DvcResultsService } from './dvc-results.service';

const DVC_MENU_ROUTE = 'dvc-results';

/**
 * How many DVC sheets wait on the signed-in office — the DVC Results menu
 * badge (the user, 2026-12-08: "anytime a result is coming to an office …
 * add an indicator so that the involved staff will know to open it
 * immediately"). A sheet returned to a Course Advisor, one sent to the HOD
 * or approved on to the Dean.
 *
 * It keeps itself current — on sign-in and a change of office, on every
 * navigation, and the moment the server's stream says a sheet moved
 * (`dvc:changed`) — so the sidebar, the phone's tabs and More only read it.
 * The sidebar is not on screen on a phone; nothing may depend on it.
 */
@Injectable({ providedIn: 'root' })
export class DvcResultsBadgeService {
  private readonly api = inject(DvcResultsService);
  private readonly auth = inject(AuthenticationService);
  private readonly features = inject(FeaturesService);

  readonly count = signal(0);

  constructor() {
    effect(() => {
      // The feature too: a university that switches it off clears the count.
      void [
        this.auth.activeAccount()?.role,
        this.auth.activeAccount()?.id,
        this.featureOn(),
      ];
      untracked(() => this.refresh());
    });
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe(() => this.refresh());
    inject(MessagingService)
      .dvcChanged$.pipe(takeUntilDestroyed())
      .subscribe(() => this.refresh());
  }

  readonly label = computed(() => {
    const n = this.count();
    if (n <= 0) return '';
    return n > 99 ? '99+' : String(n);
  });

  refresh(): void {
    // The university's features first: until they are known every menu
    // item reads as on, and the first read would be refused for a feature
    // that is off.
    this.features
      .ready()
      .pipe(
        take(1),
        switchMap(() => (this.canSeeMenu() ? this.api.waiting() : of(0))),
        take(1)
      )
      .subscribe({
        next: (count) => this.count.set(count),
        error: () => this.count.set(0),
      });
  }

  /** Whether the university has the menu item's feature on (white-label §7). */
  private featureOn(): boolean {
    return this.features.allows(
      MENU.find((m) => m.route === DVC_MENU_ROUTE)?.feature
    );
  }

  private canSeeMenu(): boolean {
    const role = this.auth.activeAccount()?.role;
    if (!role || !this.featureOn()) return false;
    const item = MENU.find((m) => m.route === DVC_MENU_ROUTE);
    return item?.accessRole.includes(role) ?? false;
  }
}
