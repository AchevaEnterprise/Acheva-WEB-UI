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
   * `school`: every course in the university, not only the department's. A
   * lecturer may write a result for any of them (the user, 2026-12-04), so
   * searches use it; the department's own list stays the default.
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
