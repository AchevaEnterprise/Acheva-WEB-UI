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
import { filter, take } from 'rxjs';

import { MENU } from '../../../@core/constant/menu';
import { AuthenticationService } from '../../auth/service/auth.service';
import { MessagingService } from '../../messaging/services/messaging.service';
import { OldResultsReviewService } from './old-results-review.service';

const MENU_ROUTE = 'department-office';

/**
 * Old result sheets waiting on the Head: the Department Office menu badge
 * (2026-12-13). Kept current like the DVC Results one: on sign-in and a
 * change of office, on every navigation, and the moment the stream says a
 * sheet moved (`old-results:changed`).
 */
@Injectable({ providedIn: 'root' })
export class DepartmentOfficeBadgeService {
  private readonly api = inject(OldResultsReviewService);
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
      .oldResultsChanged$.pipe(takeUntilDestroyed())
      .subscribe(() => this.refresh());
  }

  readonly label = computed(() => {
    const n = this.count();
    if (n <= 0) return '';
    return n > 99 ? '99+' : String(n);
  });

  refresh(): void {
    if (!this.canSeeMenu()) {
      this.count.set(0);
      return;
    }
    this.api
      .waiting()
      .pipe(take(1))
      .subscribe({
        next: (count) => this.count.set(count),
        error: () => this.count.set(0),
      });
  }

  private canSeeMenu(): boolean {
    const role = this.auth.activeAccount()?.role;
    if (!role) return false;
    const item = MENU.find((m) => m.route === MENU_ROUTE);
    return item?.accessRole.includes(role) ?? false;
  }
}
