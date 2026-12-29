import {
  IDepartment,
  IFaculty,
  ISchool,
  LevelsEnum,
  SemesterEnum,
} from '../../../@core/models/school.model';

export interface ICourse {
  _id?: string;
  session?: string;
  semester: string;
  courseTitle: string;
  courseCode: string;
  faculty: IFaculty;
  department: IDepartment;
  school: ISchool;
  level: string;
  courseCordinator?: string;
  courseLoad: number;
  /**
   * How the course is assessed. Absent on courses created before the field
   * existed, which the backend treats as THEORY.
   */
  assessmentShape?: 'THEORY' | 'PRACTICAL_ONLY';
  /** Test / Lab / Exam out of 100, set by the coordinator (2026-12-09). */
  scoringPattern?: { test: number; lab: number; exam: number } | null;
  lecturer: string;
  /** How many results the course has (the Head's list). */
  resultCount?: number;
  /** How many times it was edited. */
  edits?: number;
  assignedTo?: {
    _id: string;
    firstname: string;
    lastname: string;
    email: string;
    department: string;
    role: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface ICreateCourse {
  semester: string;
  courseTitle: string;
  courseLoad: number;
  courseCode: string;
  faculty: string;
  department: string;
  level: string;
  assessmentShape?: 'THEORY' | 'PRACTICAL_ONLY';
}

export interface ICourseQuery {
  courseCode: string;
  courseTitle: string;
  /** The code (spacing-insensitive) or the title — one box, either field. */
  search?: string;
  /**
   * `school`: every course in the university, not only the department's. For
   * a Course Advisor importing their class's past results; everyone else
   * creates results for their own department's courses, the default.
   */
  scope?: 'department' | 'school';
  level: LevelsEnum;
  semester: SemesterEnum | string;
  page?: number;
  limit?: number;
}

export interface ICourseTemplate {
  id: string;
  course_title: string;
  course_code: string;
  course_cordinator: string;
  course_unit: number;
  semester: string;
  session: string;
  level: string;
  faculty: IFaculty;
  department: IDepartment;
  date_created: Date;
}

/** What one planned curriculum row would do to its semester's minimum. */
export interface ICurriculumEntryCheck {
  readonly requiredMinimum: number;
  readonly currentMinimum: number;
  readonly raiseNeeded: boolean;
  readonly code: 'MINIMUM_BELOW_REQUIRED' | 'REQUIRED_ABOVE_CAP' | null;
  readonly message: string | null;
}

/**
 * An option of a department, such as Mining Geology in Geology. Acheva sets
 * them; a student is in one, or in none.
 */
export interface IDepartmentOption {
  readonly _id: string;
  readonly name: string;
}

/** One curriculum row that holds the course (`GET /courses/:id/edit-info`). */
export interface ICourseCurriculumPlace {
  readonly departmentId: string;
  readonly departmentName: string;
  readonly level: string;
  readonly semester: string;
  readonly courseType: string;
  /** The course's own department's row, listed first. */
  readonly own: boolean;
}

/** One saved edit, newest first, its changes already in words. */
export interface ICourseEditLine {
  readonly at: string;
  readonly byName: string;
  /** "code MTH 101 → MTH 103", "units 3 → 4"… */
  readonly changes: readonly string[];
  readonly resultsKept: number;
  readonly curriculumRows: number;
  readonly minimumsRaised: readonly string[];
}

/** The option of a course on its own department's curriculum. */
export interface ICourseOptions {
  /** None selected is every student. */
  readonly selected: readonly ICourseOption[];
  /** The options still offered, and any the course already names. */
  readonly choices: readonly ICourseOption[];
}

export interface ICourseOption {
  readonly id: string;
  readonly name: string;
}

/** What the edit and delete dialogs need, from the API. */
export interface ICourseEditInfo {
  readonly course: {
    readonly id: string;
    readonly courseCode: string;
    readonly courseTitle: string;
    readonly courseLoad: number;
    readonly level: string;
    readonly semester: string;
    readonly assessmentShape: 'THEORY' | 'PRACTICAL_ONLY';
    readonly department: { readonly id: string; readonly name: string | null };
  };
  /** Results of the course, in any status: they keep it as it was. */
  readonly resultCount: number;
  readonly registrations: number;
  /** Old result sheets and archive grades that name it. */
  readonly archive: number;
  /** Why the course type can no longer change, or null. */
  readonly assessmentLocked: string | null;
  readonly curricula: readonly ICourseCurriculumPlace[];
  /** Null where the department has no options, or no row for the course. */
  readonly options?: ICourseOptions | null;
  readonly deletable: boolean;
  readonly deleteRefusal: string | null;
  readonly history: readonly ICourseEditLine[];
}

/** A course edit. Only what changed need be sent. */
export interface ICourseEdit {
  readonly courseCode?: string;
  readonly courseTitle?: string;
  readonly courseLoad?: number;
  readonly assessmentShape?: 'THEORY' | 'PRACTICAL_ONLY';
  /** The options the course is for; an empty list is every student. */
  readonly options?: readonly string[];
  /** Sent again after the Head agreed to raise a semester's minimum. */
  readonly raiseMinimums?: boolean;
}

/** What a saved edit answers: the course as it now stands, and what it did. */
export interface ICourseEditAnswer extends ICourseEditInfo {
  readonly changed: boolean;
  /** Results that kept the course as it was before this edit. */
  readonly resultsKept: number;
  /** "Mathematics 100 Level, first semester: 22 → 23". */
  readonly minimumsRaised: readonly string[];
}

/** A refusal from the edit or delete routes (the API keeps `code`). */
export interface ICourseEditRefusal {
  readonly code?: string;
  readonly message?: string;
  readonly requiredMinimum?: number;
  readonly currentMinimum?: number;
}
