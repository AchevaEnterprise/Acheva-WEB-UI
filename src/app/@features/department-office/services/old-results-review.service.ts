import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { IAPIResponse } from '../../../@core/models/api-response.model';
import {
  ArchiveReviewBox,
  IArchiveReviewList,
  IArchiveSheet,
} from '../models/archive-sheet.model';

/**
 * The Head's side of old results (2026-12-13): the sheets their department
 * office sends, to approve or return. The API checks the sheet is their
 * department's and that they act as Head.
 */
@Injectable({ providedIn: 'root' })
export class OldResultsReviewService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.BASE_URL}/old-results/review`;

  list(box: ArchiveReviewBox): Observable<IArchiveReviewList> {
    return this.http
      .get<IAPIResponse<IArchiveReviewList>>(this.url, { params: { box } })
      .pipe(map((resp) => resp.data));
  }

  /** The menu badge: sheets waiting on this Head. */
  waiting(): Observable<number> {
    return this.http
      .get<IAPIResponse<{ waiting: number }>>(`${this.url}/waiting`)
      .pipe(map((resp) => resp.data?.waiting ?? 0));
  }

  sheet(id: string): Observable<IArchiveSheet> {
    return this.http
      .get<IAPIResponse<IArchiveSheet>>(`${this.url}/${encodeURIComponent(id)}`)
      .pipe(map((resp) => resp.data));
  }

  approve(id: string): Observable<IArchiveSheet> {
    return this.http
      .post<
        IAPIResponse<IArchiveSheet>
      >(`${this.url}/${encodeURIComponent(id)}/approve`, {})
      .pipe(map((resp) => resp.data));
  }

  /** `reason` reaches the API under a letter-length key (input policy). */
  returnSheet(id: string, reason: string): Observable<IArchiveSheet> {
    return this.http
      .post<
        IAPIResponse<IArchiveSheet>
      >(`${this.url}/${encodeURIComponent(id)}/return`, { reason })
      .pipe(map((resp) => resp.data));
  }

  file(id: string, index: number): Observable<Blob> {
    return this.http.get(
      `${this.url}/${encodeURIComponent(id)}/files/${index}`,
      { responseType: 'blob' }
    );
  }
}
