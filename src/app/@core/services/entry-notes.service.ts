import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';

import { environment } from '../../../environments/environment';
import { IAPIResponse } from '../models/api-response.model';
import { IEntryNotes } from '../models/entry-notes.model';

/** What a score's tags mean — read when a Missing or Moderated tag is clicked. */
@Injectable({ providedIn: 'root' })
export class EntryNotesService {
  private readonly http = inject(HttpClient);

  notes(entryId: string): Observable<IEntryNotes> {
    return this.http
      .get<
        IAPIResponse<IEntryNotes>
      >(`${environment.BASE_URL}/results/entries/${entryId}/notes`)
      .pipe(map((response) => response.data));
  }
}
