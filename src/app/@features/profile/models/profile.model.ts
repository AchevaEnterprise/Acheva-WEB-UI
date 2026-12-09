/**
 * `GET /lecturers/me/profile` (2026-12-08) — kept in step by hand with
 * `acheva-nestjs/src/lecturers/services/staff-profile.service.ts`.
 */
export interface IProfileRole {
  readonly role: string;
  readonly label: string;
}

export interface IStaffProfileAccount {
  readonly _id: string;
  readonly email: string;
  readonly titles: string[];
  readonly firstname: string | null;
  readonly middlename: string | null;
  readonly lastname: string | null;
  /** "Prof. Engr. Chinedu A. Okafor" — how documents sign; null if unnamed. */
  readonly signature: string | null;
  readonly role: string;
  readonly otherRoles: string[];
  readonly roles: readonly IProfileRole[];
  /** A Head's or Dean's account — it stays with the office. */
  readonly isOffice: boolean;
  readonly office: string | null;
  readonly department: { readonly name: string; readonly code: string } | null;
  readonly faculty: { readonly name: string; readonly code: string } | null;
  readonly school: { readonly name: string; readonly acronym: string } | null;
  readonly joinedAt: string | null;
  readonly holderSince: string | null;
}

export interface IFormerHolder {
  readonly name: string | null;
  readonly from: string | null;
  readonly to: string;
}

export interface ILinkedOffice {
  readonly _id: string;
  readonly email: string;
  readonly label: string;
  readonly unit: string | null;
}

export interface ITaughtCourse {
  readonly courseId: string;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly level: string;
  readonly semester: string;
  readonly sessions: string[];
  readonly results: number;
}

export interface ICoordinatedCourse {
  readonly _id: string;
  readonly courseCode: string;
  readonly courseTitle: string;
  readonly level: string;
  readonly semester: string;
  readonly courseLoad?: number;
}

export interface IAdvising {
  readonly level: string | null;
  readonly admissionYear: string | null;
  readonly students: number;
  readonly extraYearSets: string[];
}

export interface IStaffProfile {
  readonly account: IStaffProfileAccount;
  readonly formerHolders: readonly IFormerHolder[];
  readonly linkedOffices: readonly ILinkedOffice[];
  readonly teaching: readonly ITaughtCourse[];
  readonly coordinating: readonly ICoordinatedCourse[];
  readonly advising: IAdvising | null;
  readonly counts: {
    readonly resultsUploaded: number;
    readonly resultsActedOn: number;
  };
}
