import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { IAPIResponse } from '../../../@core/models/api-response.model';
import { IAccountDevice } from '../../../@core/security/device-sign-in';

/** The browsers on the signed-in account (2026-12-20) — `GET /devices`. */
@Injectable({ providedIn: 'root' })
export class DevicesService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.BASE_URL}/devices`;

  list(): Observable<IAPIResponse<IAccountDevice[]>> {
    return this.http.get<IAPIResponse<IAccountDevice[]>>(this.url, {
      headers: { 'X-Silent-Error': 'true' },
    });
  }

  /** Signs that browser out at once and forgets it. */
  remove(id: string): Observable<IAPIResponse<{ removed: number }>> {
    return this.http.delete<IAPIResponse<{ removed: number }>>(
      `${this.url}/${id}`,
      {
        headers: { 'X-Silent-Error': 'true' },
      }
    );
  }

  /** Every browser but this one. */
  signOutOthers(): Observable<IAPIResponse<{ removed: number }>> {
    return this.http.post<IAPIResponse<{ removed: number }>>(
      `${this.url}/sign-out-others`,
      {},
      { headers: { 'X-Silent-Error': 'true' } }
    );
  }
}
