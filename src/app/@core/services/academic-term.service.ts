import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';

import { environment } from '../../../environments/environment';
import { IAPIResponse } from '../models/api-response.model';

/** The session and semester the university is in now. */
export interface IAcademicTerm {
  readonly session: string;
  /** "First semester" — never the raw `1ST SEMESTER`. */
  readonly semester: string;
}

const SEMESTER_LABELS: Readonly<Record<string, string>> = {
  '1ST SEMESTER': 'First semester',
  '2ND SEMESTER': 'Second semester',
  '3RD SEMESTER': 'Third semester',
};

/**
 * Which session and semester it is (the user, 2026-12-04: "everyone's
 * dashboard … should be able to see the current session and the current
 * semester"). Read from `GET /school-settings`, which Acheva's admin sets and
 * the session rollover moves.
 *
 * `undefined` while loading, `null` when the university has no session set
 * yet — that is a state to show, not an error, so the request is silent.
 */
@Injectable({ providedIn: 'root' })
export class AcademicTermService {
  private readonly http = inject(HttpClient);

  readonly term = signal<IAcademicTerm | null | undefined>(undefined);

  /** Re-read on every dashboard visit, so a rollover shows without a reload. */
  load(): void {
    this.http
      .get<
        IAPIResponse<{ activeSession?: string; activeSemester?: string } | null>
      >(`${environment.BASE_URL}/school-settings`, {
        headers: { 'X-Silent-Error': 'true' },
      })
      .subscribe({
        next: (resp) => {
          const settings = resp.data;
          this.term.set(
            settings?.activeSession
              ? {
                  session: settings.activeSession,
                  semester:
                    SEMESTER_LABELS[settings.activeSemester ?? ''] ??
                    settings.activeSemester ??
                    '',
                }
              : null
          );
        },
        // Keep whatever was shown; with nothing yet, say nothing is set.
        error: () => {
          if (this.term() === undefined) this.term.set(null);
        },
      });
  }
}
