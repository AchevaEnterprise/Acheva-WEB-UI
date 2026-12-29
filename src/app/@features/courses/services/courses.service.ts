import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { EMPTY, Observable, expand, reduce } from 'rxjs';
import { environment } from '../../../../environments/environment';
import {
  IAPIPaginatedResponse,
  IAPIResponse,
} from '../../../@core/models/api-response.model';
import {
  ICourse,
  ICourseEdit,
  ICourseEditAnswer,
  ICourseEditInfo,
  ICourseQuery,
  ICreateCourse,
  ICurriculumEntryCheck,
  IDepartmentOption,
} from '../models/course.model';

/** The interceptor shows no toast for these: the caller says what went wrong. */
const SILENT = { 'X-Silent-Error': 'true' } as const;

@Injectable({
  providedIn: 'root',
})
export class CoursesService {
  private readonly http = inject(HttpClient);
  private readonly coursesUrl = `${environment.BASE_URL}/courses`;
  private readonly curriculumUrl = `${environment.BASE_URL}/curriculum`;

  /**
   * Classify one course in a department's curriculum (COMPULSORY / ELECTIVE /
   * SIWES + optional group). Same endpoint the Admin app uses, so a course
   * created in the staff portal lands in the curriculum too. The staff token
   * carries the school, so no `?schoolId=` is needed.
   */
  upsertCurriculumEntry(body: {
    departmentId: string;
    courseId: string;
    level: string;
    semester: string;
    units?: number;
    type: string;
    electiveGroup?: string;
    groupMinRequired?: number;
    /** The department options that take it; empty for every student. */
    options?: string[];
    /** Set once the Head confirmed raising the semester's minimum. */
    raiseMinimumTo?: number;
  }): Observable<IAPIResponse<{ saved: boolean; blockIssues: unknown[] }>> {
    return this.http.post<
      IAPIResponse<{ saved: boolean; blockIssues: unknown[] }>
    >(`${this.curriculumUrl}/entry`, body);
  }

  /**
   * What a planned curriculum row would do to its semester's minimum,
   * writing nothing (the user, 2026-12-13: the minimum can never be below
   * the compulsory courses and required electives). Asked before the
   * course is created, so a "no" leaves nothing half made.
   */
  checkCurriculumEntry(body: {
    departmentId: string;
    level: string;
    semester: string;
    units: number;
    type: string;
    electiveGroup?: string;
    groupMinRequired?: number;
    options?: string[];
  }): Observable<IAPIResponse<ICurriculumEntryCheck>> {
    return this.http.post<IAPIResponse<ICurriculumEntryCheck>>(
      `${this.curriculumUrl}/entry/check`,
      body
    );
  }

  /** The options of the Head's own department; empty where it has none. */
  getDepartmentOptions(): Observable<IAPIResponse<IDepartmentOption[]>> {
    return this.http.get<IAPIResponse<IDepartmentOption[]>>(
      `${this.curriculumUrl}/options`,
      { headers: SILENT }
    );
  }

  getCourses(
    query?: Partial<ICourseQuery>
  ): Observable<IAPIPaginatedResponse<ICourse[]>> {
    let params = new HttpParams();

    if (query) {
      if (query.courseCode)
        params = params.append('courseCode', query.courseCode);
      if (query.courseTitle)
        params = params.append('courseTitle', query.courseTitle);
      if (query.search?.trim())
        params = params.append('search', query.search.trim());
      if (query.scope) params = params.append('scope', query.scope);
      if (query.level) params = params.append('level', query.level);
      if (query.semester) params = params.append('semester', query.semester);
      if (query.page) params = params.append('page', String(query.page));
      if (query.limit) params = params.append('limit', String(query.limit));
    }

    return this.http.get<IAPIPaginatedResponse<ICourse[]>>(
      `${this.coursesUrl}`,
      {
        params,
      }
    );
  }

  /**
   * Fetches the full course catalogue across every page. The backend caps a
   * single page at 100, so we walk the pages until we've collected `total`
   * rather than silently truncating at the first page.
   */
  getAllCourses(): Observable<ICourse[]> {
    const limit = 100;

    return this.getCourses({ page: 1, limit }).pipe(
      expand((resp) =>
        resp.data.page * resp.data.limit < resp.data.total
          ? this.getCourses({ page: resp.data.page + 1, limit })
          : EMPTY
      ),
      reduce(
        (all, resp) => all.concat(resp.data['courses'] ?? []),
        [] as ICourse[]
      )
    );
  }

  getCourse(courseId: string): Observable<IAPIResponse<ICourse>> {
    return this.http.get<IAPIResponse<ICourse>>(
      `${this.coursesUrl}/${courseId}`
    );
  }

  getRecentCourses(): Observable<IAPIResponse<ICourse[]>> {
    return this.http.get<IAPIResponse<ICourse[]>>(
      `${this.coursesUrl}/recently-used`
    );
  }

  createCourse(course: ICreateCourse): Observable<IAPIResponse<any>> {
    return this.http.post<IAPIResponse<any>>(`${this.coursesUrl}`, course);
  }

  /**
   * What the edit and delete dialogs need: the course, how many results it
   * has (they keep it as it was), where its curriculum rows sit, whether it
   * may be deleted and why not, and its last edits. The Head's own
   * department only; another department's course is 404.
   *
   * The three calls below are silent (`X-Silent-Error`): the dialogs say
   * what went wrong themselves, so the interceptor's toast would repeat
   * it, and call the minimum question an error.
   */
  getCourseEditInfo(
    courseId: string
  ): Observable<IAPIResponse<ICourseEditInfo>> {
    return this.http.get<IAPIResponse<ICourseEditInfo>>(
      `${this.coursesUrl}/${courseId}/edit-info`,
      { headers: SILENT }
    );
  }

  /**
   * Edit a course. The change applies from now on: results already created
   * keep the course as it was (the user, 2026-12-24). Units and a code
   * that moves the course to another level or semester follow onto its
   * curriculum rows; a semester whose minimum must rise is refused with
   * `MINIMUM_BELOW_REQUIRED` until the edit is sent with `raiseMinimums`.
   */
  editCourse(
    courseId: string,
    edit: ICourseEdit
  ): Observable<IAPIResponse<ICourseEditAnswer>> {
    return this.http.patch<IAPIResponse<ICourseEditAnswer>>(
      `${this.coursesUrl}/${courseId}`,
      edit,
      { headers: SILENT }
    );
  }

  /** Delete a course that has no results (`COURSE_IN_USE` otherwise). */
  deleteCourse(
    courseId: string
  ): Observable<IAPIResponse<{ deleted: boolean; courseCode: string }>> {
    return this.http.delete<
      IAPIResponse<{ deleted: boolean; courseCode: string }>
    >(`${this.coursesUrl}/${courseId}`, { headers: SILENT });
  }

  assignCourseToLecturer(
    courseId: string,
    lecturerId: string
  ): Observable<IAPIResponse<any>> {
    return this.http.patch<IAPIResponse<any>>(
      `${this.coursesUrl}/${courseId}/assign`,
      { lecturer: lecturerId, action: 'ASSIGN' }
    );
  }

  unassignCourseFromLecturer(
    courseId: string,
    lecturerId: string
  ): Observable<IAPIResponse<any>> {
    return this.http.patch<IAPIResponse<any>>(
      `${this.coursesUrl}/${courseId}/assign`,
      { lecturer: lecturerId, action: 'UNASSIGN' }
    );
  }
}
