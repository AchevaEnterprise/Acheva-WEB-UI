import { computed, inject, Injectable, signal } from '@angular/core';
import { map, of, switchMap, take } from 'rxjs';
import { MENU } from '../../../@core/constant/menu';
import { FeaturesService } from '../../../@core/features/features.service';
import { AuthenticationService } from '../../auth/service/auth.service';
import { ModerationService } from './moderation.service';

const MODERATION_MENU_ROUTE = 'moderation';

/**
 * Tracks how many moderation requests are waiting on the signed-in lecturer
 * (`pendingForMe` on the API — same filter as the "My turn" tab).
 *
 * Used by the sidebar badge; call {@link refresh} after workflow mutations so
 * the count stays accurate without waiting for navigation.
 */
@Injectable({
  providedIn: 'root',
})
export class ModerationInboxBadgeService {
  private readonly moderationService = inject(ModerationService);
  private readonly auth = inject(AuthenticationService);
  private readonly features = inject(FeaturesService);

  readonly pendingCount = signal(0);

  readonly pendingLabel = computed(() => {
    const n = this.pendingCount();
    if (n <= 0) return '';
    return n > 99 ? '99+' : String(n);
  });

  refresh(): void {
    // The university's features first: until they are known every menu
    // item reads as on, and the first read would be refused when
    // moderation is off.
    this.features
      .ready()
      .pipe(
        take(1),
        switchMap(() =>
          this.canSeeModerationMenu()
            ? this.moderationService
                .list({ pendingForMe: true, page: 1, limit: 1 })
                .pipe(
                  map((resp) =>
                    resp.status && resp.data ? (resp.data.total ?? 0) : 0
                  )
                )
            : of(0)
        ),
        take(1)
      )
      .subscribe({
        next: (count) => this.pendingCount.set(count),
        error: () => this.pendingCount.set(0),
      });
  }

  private canSeeModerationMenu(): boolean {
    const role = this.auth.activeAccount()?.role;
    if (!role) return false;
    const item = MENU.find((m) => m.route === MODERATION_MENU_ROUTE);
    // Switched off at the university (white-label §7): no count to read.
    if (!this.features.allows(item?.feature)) return false;
    return item?.accessRole.includes(role) ?? false;
  }
}
