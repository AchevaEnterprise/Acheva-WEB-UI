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
import { filter, Observable, of, take } from 'rxjs';

import { MENU } from '../../../@core/constant/menu';
import { RoleEnum } from '../../auth/model/auth.model';
import { AuthenticationService } from '../../auth/service/auth.service';
import { MessagingService } from '../../messaging/services/messaging.service';
import { EarlierResultsService } from './earlier-results.service';

export const EARLIER_RESULTS_ROUTE = 'earlier-results';

/**
 * The Earlier Results menu badge (2026-12-26): for the Head, sheets waiting
 * on them; for a Course Advisor, sheets their Head returned. Kept current on
 * a change of office, on every navigation, and the moment the stream says a
 * sheet moved (`earlier-results:changed`).
 */
@Injectable({ providedIn: 'root' })
export class EarlierResultsBadgeService {
  private readonly api = inject(EarlierResultsService);
  private readonly auth = inject(AuthenticationService);

  readonly count = signal(0);

  constructor() {
    effect(() => {
      void [this.auth.activeAccount()?.role, this.auth.activeAccount()?.id];
      untracked(() => this.refresh());
    });
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed()
      )
      .subscribe(() => this.refresh());
    inject(MessagingService)
      .earlierResultsChanged$.pipe(takeUntilDestroyed())
      .subscribe(() => this.refresh());
  }

  readonly label = computed(() => {
    const n = this.count();
    if (n <= 0) return '';
    return n > 99 ? '99+' : String(n);
  });

  /** "waiting on you" for the Head, "returned to you" for an advisor. */
  readonly phrase = computed(() =>
    this.auth.activeAccount()?.role === RoleEnum.HOD
      ? 'waiting on you'
      : 'returned to you'
  );

  refresh(): void {
    this.ask()
      .pipe(take(1))
      .subscribe({
        next: (count) => this.count.set(count),
        error: () => this.count.set(0),
      });
  }

  private ask(): Observable<number> {
    const role = this.auth.activeAccount()?.role;
    const item = MENU.find((m) => m.route === EARLIER_RESULTS_ROUTE);
    if (!role || !item?.accessRole.includes(role)) return of(0);
    return role === RoleEnum.HOD
      ? this.api.headWaiting()
      : this.api.advisorWaiting();
  }
}
