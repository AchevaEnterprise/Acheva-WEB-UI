import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';

import { environment } from '../../../../environments/environment';
import { IAPIResponse } from '../../../@core/models/api-response.model';
import {
  AbsentMark,
  EarlierReviewBox,
  EarlierSemester,
  EarlierSheetKind,
  IEarlierColumn,
  IEarlierContext,
  IEarlierReviewList,
  IEarlierRow,
  IEarlierSheet,
  IGradeReportScan,
} from '../models/earlier-results.model';

export interface IUploadEarlierSheet {
  kind: EarlierSheetKind;
  level: number;
  semester: EarlierSemester;
  /** A grade report's course. */
  courseCode?: string;
  units?: number | null;
  file: File;
}

/** Photos of an Official Grade Report, one per page in order, and which report it is. */
export interface IScanEarlierSheet {
  level: number;
  semester: EarlierSemester;
  courseCode: string;
  units?: number | null;
  photos: File[];
}

export interface IEarlierChanges {
  rows?: IEarlierRow[];
  /** A grade report's units. */
  course?: Pick<IEarlierColumn, 'code' | 'units'>;
  /** A semester result's units, and which courses are left out. */
  columns?: Pick<IEarlierColumn, 'code' | 'units' | 'excluded'>[];
  /** What to record for each student of the class not on the sheet. */
  absent?: { student: string; mark: AbsentMark | null }[];
}

/**
 * Earlier results (the user, 2026-12-24): `/earlier-results` for the
 * Course Advisor, `/earlier-results/review` for the Head. The API checks
 * the office each acts in, and the levels the class may have.
 */
@Injectable({ providedIn: 'root' })
export class EarlierResultsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.BASE_URL}/earlier-results`;
  private readonly review = `${this.base}/review`;

  // ── The Course Advisor ────────────────────────────────────────────────

  context(): Observable<IEarlierContext> {
    return this.http
      .get<IAPIResponse<IEarlierContext>>(`${this.base}/context`)
      .pipe(map((resp) => resp.data));
  }

  /** The advisor's badge: sheets the Head returned. */
  advisorWaiting(): Observable<number> {
    return this.http
      .get<IAPIResponse<{ waiting: number }>>(`${this.base}/waiting`)
      .pipe(map((resp) => resp.data?.waiting ?? 0));
  }

  upload(upload: IUploadEarlierSheet): Observable<IEarlierSheet> {
    const form = new FormData();
    form.append('kind', upload.kind);
    form.append('level', String(upload.level));
    form.append('semester', upload.semester);
    if (upload.courseCode) form.append('courseCode', upload.courseCode);
    if (upload.units) form.append('units', String(upload.units));
    form.append('file', upload.file, upload.file.name);
    return this.http
      .post<IAPIResponse<IEarlierSheet>>(`${this.base}/sheets`, form)
      .pipe(map((resp) => resp.data));
  }

  /** Read the photos of a grade report, one per page. The API stores nothing. */
  scan(scan: IScanEarlierSheet): Observable<IGradeReportScan> {
    const form = new FormData();
    form.append('level', String(scan.level));
    form.append('semester', scan.semester);
    form.append('courseCode', scan.courseCode);
    for (const photo of scan.photos) form.append('file', photo, photo.name);
    return this.http
      .post<IAPIResponse<IGradeReportScan>>(`${this.base}/sheets/scan`, form)
      .pipe(map((resp) => resp.data));
  }

  /** The rows as checked against the paper: a new draft. No photo is sent or kept. */
  createFromPhoto(
    scan: IScanEarlierSheet,
    rows: IEarlierRow[]
  ): Observable<IEarlierSheet> {
    return this.http
      .post<IAPIResponse<IEarlierSheet>>(`${this.base}/sheets/photo`, {
        level: scan.level,
        semester: scan.semester,
        courseCode: scan.courseCode,
        ...(scan.units ? { units: scan.units } : {}),
        rows: rows.map(plainRow),
      })
      .pipe(map((resp) => resp.data));
  }

  sheet(id: string): Observable<IEarlierSheet> {
    return this.http
      .get<IAPIResponse<IEarlierSheet>>(`${this.base}/sheets/${enc(id)}`)
      .pipe(map((resp) => resp.data));
  }

  save(id: string, changes: IEarlierChanges): Observable<IEarlierSheet> {
    return this.http
      .patch<IAPIResponse<IEarlierSheet>>(`${this.base}/sheets/${enc(id)}`, {
        ...(changes.rows ? { rows: changes.rows.map(plainRow) } : {}),
        ...(changes.course
          ? {
              course: {
                code: changes.course.code,
                units: changes.course.units ?? null,
              },
            }
          : {}),
        ...(changes.columns
          ? {
              columns: changes.columns.map((column) => ({
                code: column.code,
                units: column.units ?? null,
                excluded: column.excluded,
              })),
            }
          : {}),
        ...(changes.absent ? { absent: changes.absent } : {}),
      })
      .pipe(map((resp) => resp.data));
  }

  submit(id: string): Observable<IEarlierSheet> {
    return this.http
      .post<
        IAPIResponse<IEarlierSheet>
      >(`${this.base}/sheets/${enc(id)}/submit`, {})
      .pipe(map((resp) => resp.data));
  }

  remove(id: string): Observable<unknown> {
    return this.http.delete(`${this.base}/sheets/${enc(id)}`);
  }

  // ── The Head ──────────────────────────────────────────────────────────

  reviewList(box: EarlierReviewBox): Observable<IEarlierReviewList> {
    return this.http
      .get<IAPIResponse<IEarlierReviewList>>(this.review, { params: { box } })
      .pipe(map((resp) => resp.data));
  }

  /** The Head's badge: sheets waiting on them. */
  headWaiting(): Observable<number> {
    return this.http
      .get<IAPIResponse<{ waiting: number }>>(`${this.review}/waiting`)
      .pipe(map((resp) => resp.data?.waiting ?? 0));
  }

  reviewSheet(id: string): Observable<IEarlierSheet> {
    return this.http
      .get<IAPIResponse<IEarlierSheet>>(`${this.review}/${enc(id)}`)
      .pipe(map((resp) => resp.data));
  }

  approve(id: string): Observable<IEarlierSheet> {
    return this.http
      .post<
        IAPIResponse<IEarlierSheet>
      >(`${this.review}/${enc(id)}/approve`, {})
      .pipe(map((resp) => resp.data));
  }

  /** `reason` goes under its own long key: the input policy reads letters by the key. */
  returnSheet(id: string, reason: string): Observable<IEarlierSheet> {
    return this.http
      .post<
        IAPIResponse<IEarlierSheet>
      >(`${this.review}/${enc(id)}/return`, { reason })
      .pipe(map((resp) => resp.data));
  }

  /** The original file, from either side. */
  file(id: string, index: number, side: 'ADVISOR' | 'HEAD'): Observable<Blob> {
    const url =
      side === 'HEAD'
        ? `${this.review}/${enc(id)}/files/${index}`
        : `${this.base}/sheets/${enc(id)}/files/${index}`;
    return this.http.get(url, { responseType: 'blob' });
  }
}

const enc = encodeURIComponent;

/** Only what the API takes back: the checks are worked out again there. */
function plainRow(row: IEarlierRow): IEarlierRow {
  const out: IEarlierRow = { regNo: row.regNo.trim(), name: row.name.trim() };
  for (const key of ['test', 'lab', 'exam', 'total'] as const) {
    if (row[key] !== undefined) out[key] = row[key] ?? null;
  }
  if (row.grade !== undefined) {
    out.grade = row.grade ? row.grade.trim().toUpperCase() : null;
  }
  if (row.grades) out.grades = row.grades;
  if (row.current !== undefined) out.current = row.current ?? null;
  if (row.cumulative !== undefined) out.cumulative = row.cumulative ?? null;
  if (row.remark !== undefined) out.remark = row.remark || null;
  return out;
}
