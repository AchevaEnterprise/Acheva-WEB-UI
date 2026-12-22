import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map } from 'rxjs';
import { featureOffMessage, isFeatureKey } from '../features/feature-catalogue';
import { FeaturesService } from '../features/features.service';
import { ToastService } from '../utility/toast.service';

/**
 * Closes a page whose feature the university has switched off (white-label
 * §7) and says so, for pages `menuAccessGuard` does not cover. The page
 * names its feature once, in its route's `data.feature`, which the error
 * interceptor also reads to leave a page whose feature goes off while it
 * is open. The API refuses the page's requests anyway; this saves opening
 * a page that can only fail.
 */
export const featureGuard: CanActivateFn = (route) => {
  const feature: unknown = route.data?.['feature'];
  if (!isFeatureKey(feature)) return true;
  const features = inject(FeaturesService);
  const router = inject(Router);
  const toast = inject(ToastService);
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
};
