import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { map, Observable, of, tap } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { IAPIResponse } from '../../../@core/models/api-response.model';
import { IScoringPattern } from '../../../@core/utility/scoring-pattern';
import { ICoordinatedCourses } from '../models/coordinator-settings.model';

/** How long a "nothing to set" answer is trusted before the hold asks again. */
const FRESH_MS = 60_000;

/**
 * A course coordinator's scoring patterns (the user, 2026-12-09). Holds the
 * last answer so the hold (`scoringPatternGuard`) does not ask the API on
 * every page change, and so the Settings page and the hold agree.
 */
@Injectable({ providedIn: 'root' })
export class ScoringPatternService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.BASE_URL}/courses`;

  /** How many of the coordinator's courses still need a pattern (null = not asked yet). */
  readonly required = signal<number | null>(null);

  private answeredFor: string | null = null;
  private answeredAt = 0;

  coordinated(): Observable<ICoordinatedCourses> {
    return this.http
      .get<IAPIResponse<ICoordinatedCourses>>(`${this.url}/coordinated`)
      .pipe(
        map((response) => response.data),
        tap((data) => this.required.set(data.required))
      );
  }

  save(
    courseId: string,
    pattern: IScoringPattern
  ): Observable<ICoordinatedCourses> {
    return this.http
      .patch<
        IAPIResponse<ICoordinatedCourses>
      >(`${this.url}/${encodeURIComponent(courseId)}/scoring-pattern`, pattern)
      .pipe(
        map((response) => response.data),
        tap((data) => this.required.set(data.required))
      );
  }

  /**
   * How many patterns this coordinator still owes, asked again when the
   * account changes or the last answer is a minute old — a Head may have
   * given them another course since.
   */
  requiredFor(accountId: string): Observable<number> {
    const known = this.required();
    if (
      known !== null &&
      this.answeredFor === accountId &&
      Date.now() - this.answeredAt < FRESH_MS
    ) {
      return of(known);
    }
    return this.coordinated().pipe(
      map((data) => {
        this.answeredFor = accountId;
        this.answeredAt = Date.now();
        return data.required;
      })
    );
  }
}
