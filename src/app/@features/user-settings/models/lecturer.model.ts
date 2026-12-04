import { RoleEnum } from '../../auth/model/auth.model';

/**
 * A level another Course Advisor already holds, and the admission year
 * pinned to it. The Assign Course Advisor dialog disables both — the server
 * refuses a second advisor on a level, and an admission year on two levels.
 */
export interface ITakenAdvisorLevel {
  readonly level: string;
  readonly admissionYear: string | null;
  readonly holder: string;
}

export interface ILecturer {
  _id: string;
  titles: string[];
  firstname: string;
  lastname: string;
  email: string;
  isActive: boolean;
  assignedLevelAdmissionYear: string;
  masterUserId: string | null;
  faculty: string;
  department: string;
  school: string;
  role: RoleEnum;
  accessLevel: string;
  accountType: 'LECTURER';
  assignedLevel: string;
  /** Finished sets whose extra-year students this advisor answers for. */
  extraYearIntakes?: string[];
}
