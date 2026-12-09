import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { RoleEnum } from '../auth/model/auth.model';
import { AuthenticationService } from '../auth/service/auth.service';

/**
 * The offices that START a correction (the user, 2026-12-09): "HOD should
 * not be able to start correction, only the lecturer that uploaded it and
 * the Course coordinator". The Head, the Dean and the Course Advisor still
 * act on corrections that reach their desk. The server refuses the rest
 * whatever this says (`ResultCorrectionsService.assertMayStart`).
 */
const STARTING_OFFICES: readonly string[] = [
  RoleEnum.LECTURER,
  RoleEnum.COURSE_COORDINATOR,
];

export const mayStartCorrection = (role: string | null | undefined): boolean =>
  !!role && STARTING_OFFICES.includes(role);

/** The start pages and the new-correction page: back to the list for anyone else. */
export const correctionStartGuard: CanActivateFn = () => {
  const auth = inject(AuthenticationService);
  if (!auth.activeAccount()) auth.loadInitialSession();
  return mayStartCorrection(auth.activeAccount()?.role)
    ? true
    : inject(Router).createUrlTree(['/result-corrections']);
};
