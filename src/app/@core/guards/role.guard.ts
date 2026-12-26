import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { RoleEnum } from '../../@features/auth/model/auth.model';
import { AuthenticationService } from '../../@features/auth/service/auth.service';
import { ToastService } from '../utility/toast.service';

/**
 * Opens a page only to the offices named, going by the office the person is
 * working in now. For a page whose offices are not simply its menu entry's
 * (`menuAccessGuard`): the course page, say, is a lecturer's, and also where
 * a Course Advisor imports a past result.
 */
export const officeGuard =
  (...offices: RoleEnum[]): CanActivateFn =>
  () => {
    const authService = inject(AuthenticationService);
    const router = inject(Router);
    // On a deep link or refresh this runs before LayoutComponent has
    // restored the account from storage.
    if (!authService.activeAccount()) authService.loadInitialSession();
    const role = authService.activeAccount()?.role as RoleEnum | undefined;
    if (role && offices.includes(role)) return true;

    inject(ToastService).showNotification(
      'warning',
      'Not available',
      'That page is not part of your role, so we took you to your dashboard.'
    );
    return router.createUrlTree(['/dashboard']);
  };
