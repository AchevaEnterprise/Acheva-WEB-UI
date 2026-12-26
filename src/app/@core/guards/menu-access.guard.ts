import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { MENU } from '../constant/menu';
import { featureOffMessage } from '../features/feature-catalogue';
import { FeaturesService } from '../features/features.service';
import { ToastService } from '../utility/toast.service';
import { AuthenticationService } from '../../@features/auth/service/auth.service';

/**
 * Keeps a section's URL as closed as its sidebar entry.
 *
 * The menu hid HOD settings, Students, Registration, Transfers and Dues from
 * the roles that do not hold them, but the routes were open: a lecturer
 * typing `/user-settings/hod/lecturer-management` got the Head's staff list
 * with live Assign / Hand over / deactivate controls that then failed on
 * click. The answer comes from `MENU.accessRole`, so the guard and the
 * sidebar cannot disagree about who may enter.
 *
 * A page with no menu entry opens to nobody through this guard, so one that
 * is added and forgotten stays closed (2026-12-26).
 *
 * A page whose feature the university has switched off (`MENU.feature`,
 * white-label §7) is closed the same way, once the API has said what is on.
 */
export const menuAccessGuard: CanActivateFn = (route) => {
  const authService = inject(AuthenticationService);
  const router = inject(Router);
  const toast = inject(ToastService);

  const entry = MENU.find((item) => item.route === route.routeConfig?.path);
  // On a fresh load (deep link, refresh) this runs before LayoutComponent
  // has restored the account from storage — restore it here, idempotently.
  if (!authService.activeAccount()) authService.loadInitialSession();
  const role = authService.activeAccount()?.role;

  if (entry && role && entry.accessRole.includes(role)) {
    const feature = entry.feature;
    if (!feature) return true;
    const features = inject(FeaturesService);
    return features.ready().pipe(
      map(() => {
        if (features.allows(feature)) return true;
        toast.showNotification(
          'warning',
          'Not available',
          featureOffMessage(feature)
        );
        return router.createUrlTree(['/dashboard']);
      })
    );
  }
  toast.showNotification(
    'warning',
    'Not available',
    `${entry?.label ?? 'That page'} is not part of your role, so we took you to your dashboard.`
  );
  return router.createUrlTree(['/dashboard']);
};
