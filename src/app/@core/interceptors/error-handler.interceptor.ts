import {
  HttpErrorResponse,
  HttpInterceptorFn,
  HttpStatusCode,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { JwtHelperService } from '@auth0/angular-jwt';
import {
  catchError,
  finalize,
  NEVER,
  Observable,
  shareReplay,
  switchMap,
  throwError,
} from 'rxjs';
import { LiveData } from '../live-data';
import { AuthenticationService } from '../../@features/auth/service/auth.service';
import { openPageFeatures } from '../features/page-feature';
import { FeaturesService } from '../features/features.service';
import { ToastService } from '../utility/toast.service';
import { brandNow } from '../brand/brand-now';

interface Renewal {
  revision: number;
  refreshToken: string;
  result: Observable<string>;
}

let renewal: Renewal | null = null;
const jwt = new JwtHelperService();

/** A token rotated in another tab must still belong to the same session. */
const sameSession = (first: string | null, second: string | null): boolean => {
  if (!first || !second) return false;
  if (first === second) return true;
  try {
    const a = jwt.decodeToken<{ sid?: string }>(first)?.sid;
    const b = jwt.decodeToken<{ sid?: string }>(second)?.sid;
    return !!a && a === b;
  } catch {
    return false;
  }
};

/** Routes that start or renew a session: their 401 is an answer, not a lapse. */
const isAuthStep = (url: string): boolean =>
  /\/auth\/[^?]*(refresh-token|signin|login|device-code\/)/.test(url);
/** One sign-out and one toast, however many requests the page had in flight. */
let lastProfileHold = 0;

/**
 * 401s the server will never renew past (white-label, 2026-12-22): the
 * university was closed, or switched off. Signing in again cannot help, so
 * the session ends once with the server's own sentence.
 */
const FINAL_SESSION_CODES: ReadonlySet<string> = new Set([
  'UNIVERSITY_CLOSED',
  'FEATURE_OFF',
]);
let lastFinalSignOut = 0;
/** One notice for a switched-off feature, however many requests it refused. */
let lastFeatureOff = 0;

export const errorHandlerInterceptor: HttpInterceptorFn = (req, next) => {
  const authService = inject(AuthenticationService);
  const toast = inject(ToastService);
  const router = inject(Router);
  const features = inject(FeaturesService);
  // Requests sent by live refreshes remain quiet on failure.
  const refreshing = inject(LiveData).refreshing;
  const revision = authService.sessionRevision;
  const tokenAtRequest = authService.getToken;

  // Logout is best-effort after local credentials are cleared. Its response
  // must never start a renewal or display an expired-session notice.
  if (/\/auth\/logout(?:[?#]|$)/.test(req.url)) return next(req);

  return next(req).pipe(
    catchError((error: HttpErrorResponse) => {
      // Requests already in flight can finish after logout or an account switch.
      // They must not change the new session or show a sign-out notice.
      if (
        error.status === HttpStatusCode.Unauthorized &&
        (revision !== authService.sessionRevision ||
          !sameSession(tokenAtRequest, authService.getToken))
      )
        return throwError(() => error);

      // A Head or Dean whose title and name are not on record yet, or whose
      // office Acheva has handed to a new holder (2026-12-08). The server will
      // never renew this session, so trying used to cost a round trip on
      // every request and left pages loading forever. Sign out once and
      // say why. Signing in again goes straight to the details page.
      if (
        error.status === HttpStatusCode.Unauthorized &&
        error.error?.code === 'PROFILE_UPDATE_REQUIRED'
      ) {
        const now = Date.now();
        if (now - lastProfileHold > 5000) {
          lastProfileHold = now;
          authService.logOut();
          toast.showNotification(
            'warning',
            'Your details are needed',
            'Sign in again to give your title and name. Results you sign will carry them.'
          );
        }
        return throwError(() => error);
      }

      // A refused renewal or sign-in step is final: never renew to retry it.
      // The renewal used to catch its OWN 401 here, find a renewal "in
      // progress" (itself) and wait on it forever, so a session the server
      // had ended (a removed device, 2026-12-20, or a deactivated account)
      // was never signed out: the page just stopped loading.
      if (error.status === HttpStatusCode.Unauthorized && isAuthStep(req.url)) {
        return throwError(() => error);
      }

      if (
        error.status === HttpStatusCode.Unauthorized &&
        FINAL_SESSION_CODES.has(error.error?.code)
      ) {
        const now = Date.now();
        if (now - lastFinalSignOut > 5000) {
          lastFinalSignOut = now;
          authService.logOut();
          toast.showNotification(
            'warning',
            'Signed out',
            error.error?.message ||
              'Your session has ended. Please sign in again.'
          );
        }
        return throwError(() => error);
      }

      if (error.status === HttpStatusCode.Unauthorized) {
        const currentToken = authService.getToken;
        const retryWith = (token: string) => {
          if (
            revision !== authService.sessionRevision ||
            !authService.getToken
          ) {
            return throwError(() => error);
          }
          const retryReq = req.clone({
            setHeaders: { Authorization: `Bearer ${token}` },
          });
          return next(retryReq).pipe(
            catchError((retryError: HttpErrorResponse) => {
              if (
                retryError.status === HttpStatusCode.Unauthorized &&
                revision === authService.sessionRevision &&
                authService.getToken === token
              ) {
                authService.logOut();
                toast.showNotification(
                  'warning',
                  'Session Expired',
                  'Please sign in again.'
                );
              }
              return throwError(() => retryError);
            })
          );
        };

        // Another request may already have renewed the access token.
        if (currentToken && currentToken !== tokenAtRequest)
          return retryWith(currentToken);

        const refreshToken = authService.getRefreshToken;
        if (!refreshToken) {
          authService.logOut();
          toast.showNotification(
            'warning',
            'Session Expired',
            'Please sign in again.'
          );
          return throwError(() => error);
        }

        if (
          !renewal ||
          renewal.revision !== revision ||
          renewal.refreshToken !== refreshToken
        ) {
          const flight: Renewal = {
            revision,
            refreshToken,
            result: undefined!,
          };
          flight.result = authService.refreshToken(refreshToken).pipe(
            switchMap((res) => {
              if (
                revision !== authService.sessionRevision ||
                !authService.getToken ||
                authService.getRefreshToken !== refreshToken
              )
                return throwError(() => error);
              const { accessToken, refreshToken: newRefreshToken } = res.data;
              authService.setToken(accessToken);
              authService.setRefreshToken(newRefreshToken);
              return [accessToken];
            }),
            catchError((refreshError: HttpErrorResponse) => {
              if (
                revision === authService.sessionRevision &&
                authService.getRefreshToken === refreshToken &&
                authService.getToken &&
                refreshError.status === HttpStatusCode.Unauthorized
              ) {
                authService.logOut();
                toast.showNotification(
                  'warning',
                  'Session Expired',
                  'Please sign in again.'
                );
              }
              return throwError(() => refreshError);
            }),
            finalize(() => {
              if (renewal === flight) renewal = null;
            }),
            shareReplay({ bufferSize: 1, refCount: false })
          );
          renewal = flight;
        }
        return renewal.result.pipe(switchMap(retryWith));
      }

      // Requests tagged with X-Silent-Error skip all toasts — used for
      // background enrichment calls where a failure should be invisible to users.
      const silent = req.headers.has('X-Silent-Error') || refreshing;

      // A feature the university has switched off (white-label §7): the menu
      // learns at once. A page of that feature cannot work, so it is left
      // for the dashboard and the person reads why; an action they took
      // says why too. A refused READ from anywhere else (a badge, a card on
      // the dashboard) stays quiet: nobody asked for it. The session stands.
      //
      // The page being left hears nothing more (NEVER): its own "could not
      // load" toast used to replace the reason (found by
      // test:feature-switches-ui). The reason goes up a task later, so it
      // also outlasts the failure toast of an action on a page that stays.
      if (
        error.status === HttpStatusCode.Forbidden &&
        error.error?.code === 'FEATURE_OFF'
      ) {
        features.refresh().subscribe();
        const onItsPage = openPageFeatures(router).has(error.error?.feature);
        const isRead = req.method === 'GET' || req.method === 'HEAD';
        const now = Date.now();
        if (
          (onItsPage || (!silent && !isRead)) &&
          now - lastFeatureOff > 3000
        ) {
          lastFeatureOff = now;
          const reason: unknown = error.error?.message;
          const message =
            typeof reason === 'string' && reason
              ? reason
              : 'This is not available at your university.';
          setTimeout(() =>
            toast.showNotification('warning', 'Not available', message)
          );
        }
        if (onItsPage) {
          void router.navigate(['/dashboard']);
          return NEVER;
        }
        return throwError(() => error);
      }

      if (silent) return throwError(() => error);

      if (error.status === HttpStatusCode.Forbidden) {
        toast.showNotification(
          'error',
          'Access Denied',
          "You don't have permission to do that. If you think this is a mistake, contact your administrator."
        );
      }

      if (error.status === HttpStatusCode.BadRequest) {
        toast.showNotification(
          'error',
          'Invalid Request',
          error.error?.message ||
            'Some of the information you provided is not valid. Please check and try again.'
        );
      }

      if (error.status === HttpStatusCode.Conflict) {
        toast.showNotification(
          'error',
          'Already Exists',
          error.error?.message ||
            'A record with this information already exists.'
        );
      }

      // A page LOADING something that is not there yet is not an error the
      // user did — the page shows its own empty state (the user, 2026-11-10).
      // Only an action that hits a missing record is worth a toast.
      if (error.status === HttpStatusCode.NotFound && req.method !== 'GET') {
        toast.showNotification(
          'error',
          'Not Found',
          'The information you requested could not be found. It may have been removed or the link may be incorrect.'
        );
      }

      if (error.status === HttpStatusCode.InternalServerError) {
        toast.showNotification(
          'error',
          'Something Went Wrong',
          'An unexpected error occurred on our end. Please try again in a moment. If the problem continues, contact support.'
        );
      }

      // These used to fail in silence: a press of "Send" while offline, or a
      // sign-in after the rate limit, just stopped spinning with no word.
      // Status 0 (no response at all) is toasted for WRITES only — the user
      // pressed something and must know it did not land; a failed read
      // already shows as an empty page, and polls would toast every tick.
      const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
      if (error.status === 0 && isWrite) {
        toast.showNotification(
          'error',
          'Could Not Connect',
          `Your last action didn't reach ${brandNow().name}. Check your internet connection and try again.`
        );
      }

      if (error.status === HttpStatusCode.TooManyRequests) {
        toast.showNotification(
          'error',
          'Too Many Attempts',
          "You've tried that too many times in a short while. Please wait a minute and try again."
        );
      }

      if (
        error.status === HttpStatusCode.BadGateway ||
        error.status === HttpStatusCode.ServiceUnavailable ||
        error.status === HttpStatusCode.GatewayTimeout
      ) {
        toast.showNotification(
          'error',
          'Service Unavailable',
          error.error?.message ||
            `${brandNow().name} is temporarily unavailable. Please try again in a few minutes.`
        );
      }

      return throwError(() => error);
    })
  );
};
