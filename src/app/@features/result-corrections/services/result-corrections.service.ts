import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { IAPIResponse } from '../../../@core/models/api-response.model';
import {
  CorrectionBox,
  ICorrectableResult,
  ICorrectionDetail,
  ICorrectionRow,
  ICreateCorrection,
  IPage,
  IResultStudents,
  IUpdateCorrection,
} from '../models/result-correction.model';

/**
 * Result Correction's own API (backend `result-corrections`, 2026-12-09).
 * Nothing here touches Result Management's routes: the two stay separate.
 */
@Injectable({ providedIn: 'root' })
export class ResultCorrectionsService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.BASE_URL}/result-corrections`;

  /** Published results the caller uploaded or coordinated. */
  correctableResults(
    search = '',
    page = 1,
    limit = 20
  ): Observable<IPage<ICorrectableResult>> {
    let params = new HttpParams().set('page', page).set('limit', limit);
    if (search.trim()) params = params.set('search', search.trim());
    return this.http
      .get<
        IAPIResponse<IPage<ICorrectableResult>>
      >(`${this.url}/results`, { params })
      .pipe(map((resp) => resp.data));
  }

  resultStudents(resultId: string, search = ''): Observable<IResultStudents> {
    let params = new HttpParams();
    if (search.trim()) params = params.set('search', search.trim());
    return this.http
      .get<
        IAPIResponse<IResultStudents>
      >(`${this.url}/results/${resultId}/students`, { params })
      .pipe(map((resp) => resp.data));
  }

  list(
    box: CorrectionBox,
    search = '',
    page = 1,
    limit = 50
  ): Observable<IPage<ICorrectionRow>> {
    let params = new HttpParams()
      .set('box', box)
      .set('page', page)
      .set('limit', limit);
    if (search.trim()) params = params.set('search', search.trim());
    return this.http
      .get<IAPIResponse<IPage<ICorrectionRow>>>(this.url, { params })
      .pipe(map((resp) => resp.data));
  }

  /** The menu badge. Quiet: a badge never toasts. */
  waiting(): Observable<number> {
    return this.http
      .get<IAPIResponse<{ count: number }>>(`${this.url}/waiting`, {
        headers: new HttpHeaders({ 'X-Silent-Error': '1' }),
      })
      .pipe(map((resp) => resp.data?.count ?? 0));
  }

  detail(id: string): Observable<ICorrectionDetail> {
    return this.http
      .get<IAPIResponse<ICorrectionDetail>>(`${this.url}/${id}`)
      .pipe(map((resp) => resp.data));
  }

  create(body: ICreateCorrection): Observable<ICorrectionDetail> {
    return this.http
      .post<IAPIResponse<ICorrectionDetail>>(this.url, body)
      .pipe(map((resp) => resp.data));
  }

  update(id: string, body: IUpdateCorrection): Observable<ICorrectionDetail> {
    return this.http
      .patch<IAPIResponse<ICorrectionDetail>>(`${this.url}/${id}`, body)
      .pipe(map((resp) => resp.data));
  }

  send(id: string): Observable<ICorrectionDetail> {
    return this.http
      .patch<IAPIResponse<ICorrectionDetail>>(`${this.url}/${id}/send`, {})
      .pipe(map((resp) => resp.data));
  }

  cancel(id: string): Observable<ICorrectionDetail> {
    return this.http
      .patch<IAPIResponse<ICorrectionDetail>>(`${this.url}/${id}/cancel`, {})
      .pipe(map((resp) => resp.data));
  }

  returnOne(id: string, reason: string): Observable<ICorrectionDetail> {
    return this.http
      .patch<
        IAPIResponse<ICorrectionDetail>
      >(`${this.url}/${id}/return`, { reason })
      .pipe(map((resp) => resp.data));
  }

  approve(ids: readonly string[]): Observable<number> {
    return this.http
      .post<IAPIResponse<{ moved: number }>>(`${this.url}/approve`, { ids })
      .pipe(map((resp) => resp.data?.moved ?? 0));
  }

  publish(ids: readonly string[]): Observable<number> {
    return this.http
      .post<IAPIResponse<{ published: number }>>(`${this.url}/publish`, { ids })
      .pipe(map((resp) => resp.data?.published ?? 0));
  }

  addScript(id: string, file: File): Observable<ICorrectionDetail> {
    const form = new FormData();
    form.append('file', file, file.name);
    return this.http
      .post<IAPIResponse<ICorrectionDetail>>(`${this.url}/${id}/scripts`, form)
      .pipe(map((resp) => resp.data));
  }

  removeScript(id: string, scriptId: string): Observable<ICorrectionDetail> {
    return this.http
      .delete<
        IAPIResponse<ICorrectionDetail>
      >(`${this.url}/${id}/scripts/${scriptId}`)
      .pipe(map((resp) => resp.data));
  }

  /** The file itself, through the API — only the offices that hold it can open it. */
  script(id: string, scriptId: string): Observable<Blob> {
    return this.http.get(`${this.url}/${id}/scripts/${scriptId}`, {
      responseType: 'blob',
    });
  }
}
