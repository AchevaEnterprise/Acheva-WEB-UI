/**
 * The Head's department office (2026-12-13): the 1–7 people who run the
 * department's admin work from the management portal. Their first job is
 * bringing in the results of students who left before Acheva.
 */

export interface IOfficeMember {
  readonly _id: string;
  readonly titles?: readonly string[];
  readonly firstname?: string;
  readonly middlename?: string;
  readonly lastname?: string;
  readonly email: string;
  readonly isActive?: boolean;
  readonly deactivatedAt?: string | null;
  readonly createdAt?: string;
}

export interface IOfficeInvite {
  readonly _id: string;
  readonly email: string;
  readonly officeTitle?: string;
  readonly expiresAt: string;
  readonly createdAt?: string;
}

export interface IOfficeSeats {
  /** Seven, the most a department office may hold. */
  readonly max: number;
  /** Active members plus invites not yet accepted. */
  readonly taken: number;
  readonly active: number;
}

export interface IDepartmentOffice {
  readonly department: { readonly _id: string; readonly name: string };
  /** "Mathematics Office". */
  readonly officeName: string;
  readonly seats: IOfficeSeats;
  readonly members: readonly IOfficeMember[];
  readonly invites: readonly IOfficeInvite[];
}

export interface ISentOfficeInvite {
  readonly _id: string;
  readonly email: string;
  readonly officeTitle?: string;
  readonly expiresAt: string;
  /** The sign-up link, also emailed. Shown once, so the Head can pass it on. */
  readonly inviteLink: string;
}
