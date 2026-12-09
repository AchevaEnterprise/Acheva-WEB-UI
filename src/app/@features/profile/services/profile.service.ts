import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { IAPIResponse } from '../../../@core/models/api-response.model';
import { IProfileName } from '../../auth/model/auth.model';
import { IStaffProfile } from '../models/profile.model';

@Injectable({ providedIn: 'root' })
export class ProfileService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.BASE_URL}/lecturers/me/profile`;

  getProfile(): Observable<IAPIResponse<IStaffProfile>> {
    return this.http.get<IAPIResponse<IStaffProfile>>(this.url);
  }

  /** Correct one's titles and name — answers with the updated profile. */
  updateName(name: IProfileName): Observable<IAPIResponse<IStaffProfile>> {
    return this.http.patch<IAPIResponse<IStaffProfile>>(this.url, name, {
      headers: { 'X-Silent-Error': 'true' },
    });
  }
}
