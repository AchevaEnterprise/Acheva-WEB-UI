import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { catchError, finalize, map, Observable, of, shareReplay } from 'rxjs';
import { environment } from '../../../environments/environment';
import { FeatureKey, isFeatureKey } from './feature-catalogue';

interface IFeaturesAnswer {
  readonly data?: { readonly features?: readonly string[] };
}

/** How old an answer may be before a page change asks again. */
const STALE_MS = 60_000;

/**
 * What the signed-in person's university has switched on
 * (`GET /features/me`, white-label §7). The menu, the tabs and the page
 * guards read it, so nobody is offered a page the API would refuse.
 *
 * Until the API has answered, everything is offered: the API still refuses
 * an off feature's routes, and a failed answer must not empty the menu.
 */
@Injectable({ providedIn: 'root' })
export class FeaturesService {
  private readonly http = inject(HttpClient);

  private readonly on = signal<ReadonlySet<FeatureKey> | null>(null);
  private inFlight: Observable<void> | null = null;
  private answeredAt = 0;
  /** Moves on every `forget`, so a late answer for the last account is dropped. */
  private generation = 0;

  /** Whether `key` is on. No key (a page of no feature) is always on. */
  allows(key: FeatureKey | null | undefined): boolean {
    if (!key) return true;
    const on = this.on();
    return on === null || on.has(key);
  }

  /** Ask the API again: a sign-in, a refusal, a page change after a minute. */
  refresh(): Observable<void> {
    if (this.inFlight) return this.inFlight;
    const asked = this.generation;
    const request: Observable<void> = this.http
      .get<IFeaturesAnswer>(`${environment.BASE_URL}/features/me`, {
        // A background read: a failure is never worth a toast.
        headers: new HttpHeaders({ 'X-Silent-Error': '1' }),
      })
      .pipe(
        map((resp) => {
          // Asked for an account since signed out or switched: not its answer.
          if (asked !== this.generation) return;
          this.on.set(
            new Set((resp.data?.features ?? []).filter(isFeatureKey))
          );
          this.answeredAt = Date.now();
        }),
        catchError(() => of(undefined)),
        finalize(() => {
          if (this.inFlight === request) this.inFlight = null;
        }),
        shareReplay(1)
      );
    this.inFlight = request;
    return request;
  }

  /** Resolves once there is an answer, asking if there is none (for guards). */
  ready(): Observable<void> {
    return this.on() === null ? this.refresh() : of(undefined);
  }

  /** On a page change: ask again once the answer is a minute old. */
  refreshIfStale(): void {
    if (Date.now() - this.answeredAt > STALE_MS) this.refresh().subscribe();
  }

  /** Signed out, or another account: the last answer was someone else's. */
  forget(): void {
    this.generation += 1;
    this.inFlight = null;
    this.on.set(null);
    this.answeredAt = 0;
  }
}
