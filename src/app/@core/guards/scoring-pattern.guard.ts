import { inject } from '@angular/core';
import { CanActivateChildFn, Router } from '@angular/router';
import { catchError, map, of } from 'rxjs';

import { RoleEnum } from '../../@features/auth/model/auth.model';
import { AuthenticationService } from '../../@features/auth/service/auth.service';
import { ScoringPatternService } from '../../@features/coordinator-settings/services/scoring-pattern.service';

/** Where a coordinator sets their courses' scoring patterns. */
export const COORDINATOR_SETTINGS_ROUTE = 'coordinator-settings';

/**
 * A course coordinator sets each course's scoring pattern before anything
 * else (the user, 2026-12-09: "once he is assigned the CC role, he should be
 * forced to set up the scoring pattern for his course"). While any of their
 * courses has none, every page in their coordinator office leads to
 * Settings. Their other offices (Lecturer, Advisor…) are not held — the
 * pattern is the coordinator's job, and Switch Roles stays in the side bar.
 *
 * If the check itself fails, the page opens: a network blip must not lock
 * someone out of the app. The server still refuses a result for a course
 * without a pattern.
 */
export const scoringPatternGuard: CanActivateChildFn = (_route, state) => {
  const auth = inject(AuthenticationService);
  const router = inject(Router);
  const patterns = inject(ScoringPatternService);

  if (!auth.activeAccount()) auth.loadInitialSession();
  const account = auth.activeAccount();
  if (account?.role !== RoleEnum.COURSE_COORDINATOR || !account.id) {
    return true;
  }
  if (state.url.split('?')[0] === `/${COORDINATOR_SETTINGS_ROUTE}`) return true;

  return patterns.requiredFor(account.id).pipe(
    map((required) =>
      required > 0
        ? router.createUrlTree([`/${COORDINATOR_SETTINGS_ROUTE}`])
        : true
    ),
    catchError(() => of(true))
  );
};
