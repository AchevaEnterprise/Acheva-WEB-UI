import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { IAPIResponse } from '../../../@core/models/api-response.model';
import {
  IDepartmentOffice,
  ISentOfficeInvite,
} from '../models/department-office.model';

/** The Head's own department office. The API checks the office is theirs. */
@Injectable({ providedIn: 'root' })
export class DepartmentOfficeService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.BASE_URL}/department-office`;

  office(): Observable<IAPIResponse<IDepartmentOffice>> {
    return this.http.get<IAPIResponse<IDepartmentOffice>>(this.url);
  }

  invite(email: string): Observable<IAPIResponse<ISentOfficeInvite>> {
    return this.http.post<IAPIResponse<ISentOfficeInvite>>(
      `${this.url}/invites`,
      { email }
    );
  }

  withdrawInvite(id: string): Observable<IAPIResponse<{ revoked: boolean }>> {
    return this.http.delete<IAPIResponse<{ revoked: boolean }>>(
      `${this.url}/invites/${encodeURIComponent(id)}`
    );
  }

  setActive(
    id: string,
    active: boolean
  ): Observable<IAPIResponse<{ id: string; isActive: boolean }>> {
    return this.http.patch<IAPIResponse<{ id: string; isActive: boolean }>>(
      `${this.url}/members/${encodeURIComponent(id)}/active`,
      { active }
    );
  }
}
