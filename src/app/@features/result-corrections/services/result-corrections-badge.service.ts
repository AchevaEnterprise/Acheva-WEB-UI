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
import { ResultCorrectionsService } from './result-corrections.service';

const MENU_ROUTE = 'result-corrections';

/**
 * How many result corrections wait on the signed-in member of staff — the
 * Result Correction menu badge. Kept current like the DVC Results badge: on
 * sign-in and a change of office, on every navigation, and the moment the
 * server's stream says a correction moved (`corrections:changed`).
 */
@Injectable({ providedIn: 'root' })
export class ResultCorrectionsBadgeService {
  private readonly api = inject(ResultCorrectionsService);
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
      .correctionsChanged$.pipe(takeUntilDestroyed())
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
      MENU.find((m) => m.route === MENU_ROUTE)?.feature
    );
  }

  private canSeeMenu(): boolean {
    const role = this.auth.activeAccount()?.role;
    if (!role || !this.featureOn()) return false;
    const item = MENU.find((m) => m.route === MENU_ROUTE);
    return item?.accessRole.includes(role) ?? false;
  }
}
