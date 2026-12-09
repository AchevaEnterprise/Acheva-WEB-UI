import {
  IDepartment,
  IFaculty,
  ISchool,
} from '../../../@core/models/school.model';

export interface ILogIn {
  email: string;
  password: string;
}

export enum RoleEnum {
  ALL = '',
  DEAN = 'DEAN',
  HOD = 'HOD',
  COURSE_ADVISOR = 'COURSE_ADVISOR',
  COURSE_COORDINATOR = 'COURSE_COORDINATOR',
  LECTURER = 'LECTURER',
}

export interface ISignUp {
  firstname: string | null;
  middlename?: string;
  lastname: string | null;
  email: string;
  password: string;
  confirmPassword: string;
  faculty: string;
  department: string;
  school: string;
  titles?: string[];
  role: RoleEnum;
}

export interface IAuthProfile {
  id: string;
  firstname: string;
  middlename?: string;
  lastname: string;
  email: string;
  school: ISchool;
  faculty: IFaculty;
  department: IDepartment;
  role: RoleEnum;
  otherRoles: RoleEnum[];
  accountType: 'LECTURER';
  emailVerified: boolean;
  accessToken: string;
  refreshToken: string;
  assignedLevel?: string | null;
  assignedLevelAdmissionYear?: string | null;
}

export interface IAccount
  extends Omit<IAuthProfile, 'accessToken' | 'refreshToken'> {
  middlename: string;
  titles: string[];
  accessLevel: string;
  assignedLevel: string | null;
  assignedLevelAdmissionYear: string | null;
  masterUserId: string;
}

export interface IResetPassword {
  token: string;
  password: string;
  confirmPassword: string;
}

export interface IAccessRefreshToken {
  accessToken: string;
  refreshToken: string;
}

/** Ids only — enough to disable an option, not to name who holds the post. */
export interface IOccupiedLeadershipRoles {
  readonly departmentsWithHod: string[];
  readonly facultiesWithDean: string[];
}

/**
 * A sign-in the server held before issuing a session (2026-12-08): a Head or
 * Dean must give their titles and name — and a NEW holder of the office a new
 * password — before they are signed in. `completionToken` is good only for
 * `POST /auth/lecturers/complete-profile`, for 30 minutes.
 */
export interface IHeldSignIn {
  readonly profileUpdateRequired: true;
  readonly reason: 'NEW_HOLDER' | 'MISSING_DETAILS';
  readonly completionToken: string;
  readonly account: {
    readonly email: string;
    readonly office: string | null;
    readonly role?: RoleEnum;
    readonly department?: {
      readonly name: string;
      readonly code: string;
    } | null;
    readonly faculty?: { readonly name: string; readonly code: string } | null;
    readonly school: { readonly name: string; readonly acronym: string } | null;
    readonly titles: string[];
    readonly firstname: string | null;
    readonly middlename: string | null;
    readonly lastname: string | null;
  };
  /** "Prof. Ada Obi" — who held the office before; null when unnamed. */
  readonly previousHolder: string | null;
}

/** What sign-in (and switching account) answers: a session, or a hold. */
export type ISignInOutcome = IAuthProfile | IHeldSignIn;

export function isHeldSignIn(data: unknown): data is IHeldSignIn {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { profileUpdateRequired?: unknown }).profileUpdateRequired === true
  );
}

/** A name as it is signed: titles, first name, middle name, surname. */
export interface IProfileName {
  titles: string[];
  firstname: string;
  middlename?: string | null;
  lastname: string;
}

export interface ICompleteProfile extends IProfileName {
  completionToken: string;
  password?: string;
  confirmPassword?: string;
}

export interface IChangePassword {
  currentPassword: string;
  password: string;
  confirmPassword: string;
  refreshToken?: string;
}
