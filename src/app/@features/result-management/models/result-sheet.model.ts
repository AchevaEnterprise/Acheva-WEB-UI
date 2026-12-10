/**
 * The printable/exportable result sheet, as returned by
 * `GET /results/:id/sheet`. Mirrors `IResultSheet` in the API.
 *
 * Layout-agnostic on purpose: it carries the FACTS of the sheet, not their
 * arrangement. The PDF and the spreadsheet both render this one object, which
 * is what keeps the two exports identical.
 */
export interface IResultSheet {
  readonly course: {
    readonly code: string;
    readonly title: string;
    readonly unitLoad: number | null;
    readonly assessmentShape: 'THEORY' | 'PRACTICAL_ONLY';
  };
  readonly institution: string;
  readonly studentSchool: IResultSheetOrgUnit;
  readonly offeringSchool: IResultSheetOrgUnit;
  readonly department: IResultSheetOrgUnit;
  /** The department that owns the course; differs from `department` on an external cohort. */
  readonly courseDepartment?: IResultSheetOrgUnit;
  readonly session: string;
  readonly semester: string;
  /** What FUTO prints — HARMATTAN or RAIN. */
  readonly semesterLabel: string;
  readonly level: string;
  readonly status: string;
  readonly publishedAt: string | null;
  readonly lecturer: IResultSheetPerson | null;
  readonly courseCoordinator: IResultSheetPerson | null;
  readonly entries: readonly IResultSheetEntry[];
  readonly summary: IResultSheetSummary;
  readonly approvals: readonly IResultSheetApproval[];
  readonly gradingScale: ReadonlyArray<{
    readonly grade: string;
    readonly min: number;
    readonly max: number;
  }>;
  readonly generatedAt: string;
  /** True when the viewer sees only their own students. */
  readonly partial: boolean;
  readonly categories: readonly string[];
}

export interface IResultSheetOrgUnit {
  readonly id?: string;
  readonly name: string;
  readonly code: string;
}

export interface IResultSheetPerson {
  readonly name: string;
  readonly role: string | null;
}

export interface IResultSheetEntry {
  readonly serial: number;
  readonly registrationNumber: string;
  readonly fullName: string;
  readonly programme: string;
  readonly test: number | null;
  readonly lab: number | null;
  readonly exam: number | null;
  readonly total: number | null;
  readonly grade: string | null;
  readonly status: 'PASS' | 'FAIL' | null;
  readonly units: number | null;
  readonly category: string;
  readonly moderated: boolean;
  readonly voided: boolean;
  readonly awaitingRegistrationDecision: boolean;
  /** Parts recorded as missing — printed as a footnote (2026-12-09). */
  readonly missingMarks?: readonly string[];
  /** Corrected through Result Correction after it was published (2026-12-09). */
  readonly corrected?: boolean;
}

export interface IResultSheetSummary {
  readonly total: number;
  readonly totalPass: number;
  readonly totalFail: number;
  readonly averageTotal: number;
  readonly percentagePass: number;
  readonly percentageFail: number;
  readonly distribution: Readonly<Record<string, number>>;
}

export interface IResultSheetApproval {
  readonly action: string;
  readonly name: string;
  readonly role: string;
  readonly date: string;
  readonly comment: string | null;
  /** The department a HOD approved for (their own); null for other offices. */
  readonly unit?: IResultSheetOrgUnit | null;
}

export type ExportFormat = 'PDF' | 'EXCEL';

/**
 * The serial minted when a document is actually taken away, and the address
 * printed under its QR code. Only a downloaded document gets one — previewing
 * mints nothing, so every serial in existence belongs to a copy someone holds.
 */
export interface IIssuedDocument {
  readonly serial: string;
  readonly kind: string;
  readonly issuedAt: string;
  readonly verifyUrl: string;
  readonly contentHash: string;
  /** The sheet the serial vouches for, as the server recorded it. */
  readonly sheet: IResultSheet;
}
