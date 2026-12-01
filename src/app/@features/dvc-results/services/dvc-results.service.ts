import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { IAPIResponse } from '../../../@core/models/api-response.model';
import {
  IDepartmentOverview,
  ISheetDetail,
  ISheetPreview,
  ISheetRequest,
  ISheetSummary,
  IStaffSheetList,
} from '../models/dvc-result.model';

/**
 * The staff side of the DVC chain (backend `result-submissions`): the HOD
 * prepares and sends, the Dean sends on, returns and sends out, Course
 * Advisors read what was sent to them.
 */
@Injectable({ providedIn: 'root' })
export class DvcResultsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.BASE_URL}/result-submissions`;

  overview(
    session?: string,
    semester?: string
  ): Observable<IDepartmentOverview> {
    let params = new HttpParams();
    if (session) params = params.set('session', session);
    if (semester) params = params.set('semester', semester);
    return this.http
      .get<
        IAPIResponse<IDepartmentOverview>
      >(`${this.url}/overview`, { params })
      .pipe(map((resp) => resp.data));
  }

  preview(request: ISheetRequest): Observable<ISheetPreview> {
    return this.http
      .post<IAPIResponse<ISheetPreview>>(`${this.url}/preview`, request)
      .pipe(map((resp) => resp.data));
  }

  send(request: ISheetRequest): Observable<ISheetDetail> {
    return this.http
      .post<IAPIResponse<ISheetDetail>>(this.url, request)
      .pipe(map((resp) => resp.data));
  }

  list(): Observable<IStaffSheetList> {
    return this.http
      .get<IAPIResponse<IStaffSheetList>>(this.url)
      .pipe(map((resp) => resp.data));
  }

  detail(id: string): Observable<ISheetDetail> {
    return this.http
      .get<IAPIResponse<ISheetDetail>>(`${this.url}/${id}`)
      .pipe(map((resp) => resp.data));
  }

  resend(id: string, reason?: string): Observable<ISheetDetail> {
    return this.http
      .patch<
        IAPIResponse<ISheetDetail>
      >(`${this.url}/${id}/resend`, reason ? { reason } : {})
      .pipe(map((resp) => resp.data));
  }

  withdraw(id: string): Observable<ISheetDetail> {
    return this.http
      .patch<IAPIResponse<ISheetDetail>>(`${this.url}/${id}/withdraw`, {})
      .pipe(map((resp) => resp.data));
  }

  returnToHod(id: string, reason: string): Observable<ISheetDetail> {
    return this.http
      .patch<IAPIResponse<ISheetDetail>>(`${this.url}/${id}/return`, { reason })
      .pipe(map((resp) => resp.data));
  }

  sendToDvc(ids: string[]): Observable<ISheetSummary[]> {
    return this.http
      .post<
        IAPIResponse<{ sent: ISheetSummary[] }>
      >(`${this.url}/send-to-dvc`, { ids })
      .pipe(map((resp) => resp.data.sent));
  }

  release(ids: string[]): Observable<ISheetSummary[]> {
    return this.http
      .post<
        IAPIResponse<{ released: ISheetSummary[] }>
      >(`${this.url}/release`, { ids })
      .pipe(map((resp) => resp.data.released));
  }
}
