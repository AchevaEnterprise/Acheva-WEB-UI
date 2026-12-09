import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { IAPIResponse } from '../../../@core/models/api-response.model';
import {
  IAdvisorOverview,
  ISheetDetail,
  ISheetIssue,
  ISheetPreview,
  ISheetRequest,
  ISheetSummary,
  IStaffSheetList,
} from '../models/dvc-result.model';

/**
 * The staff side of the DVC chain (backend `result-submissions`, the user,
 * 2026-12-08): the Course Advisor generates and sends; the HOD approves to
 * the Dean or returns; the Dean approves to the DVC or returns. Approve and
 * return are one route each — the server acts as the caller's office.
 */
@Injectable({ providedIn: 'root' })
export class DvcResultsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.BASE_URL}/result-submissions`;

  overview(session?: string, semester?: string): Observable<IAdvisorOverview> {
    let params = new HttpParams();
    if (session) params = params.set('session', session);
    if (semester) params = params.set('semester', semester);
    return this.http
      .get<IAPIResponse<IAdvisorOverview>>(`${this.url}/overview`, { params })
      .pipe(map((resp) => resp.data));
  }

  /** "Generate" — nothing is saved. */
  preview(request: ISheetRequest): Observable<ISheetPreview> {
    return this.http
      .post<IAPIResponse<ISheetPreview>>(`${this.url}/preview`, request)
      .pipe(map((resp) => resp.data));
  }

  /** A serial for a download of the generated sheet: built again on the server, a draft. */
  issuePreview(request: ISheetRequest): Observable<ISheetIssue> {
    return this.http
      .post<IAPIResponse<ISheetIssue>>(`${this.url}/preview/issue`, request)
      .pipe(map((resp) => resp.data));
  }

  /** A serial for a download, and the sheet as this desk reads it, to print. */
  issue(id: string): Observable<ISheetIssue> {
    return this.http
      .post<IAPIResponse<ISheetIssue>>(`${this.url}/${id}/issue`, {})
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

  /** How many sheets wait on the signed-in office. Quiet: the badge never toasts. */
  waiting(): Observable<number> {
    return this.http
      .get<IAPIResponse<{ count: number }>>(`${this.url}/waiting`, {
        headers: new HttpHeaders({ 'X-Silent-Error': '1' }),
      })
      .pipe(map((resp) => resp.data?.count ?? 0));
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

  /** The HOD's approval goes to the Dean; the Dean's to the DVC. */
  approve(ids: string[]): Observable<ISheetSummary[]> {
    return this.http
      .post<
        IAPIResponse<{ approved?: ISheetSummary[]; sent?: ISheetSummary[] }>
      >(`${this.url}/approve`, { ids })
      .pipe(map((resp) => resp.data.approved ?? resp.data.sent ?? []));
  }

  /** One step back: the HOD's to the Course Advisor, the Dean's to the HOD. */
  returnSheet(id: string, reason: string): Observable<ISheetDetail> {
    return this.http
      .patch<IAPIResponse<ISheetDetail>>(`${this.url}/${id}/return`, { reason })
      .pipe(map((resp) => resp.data));
  }
}
