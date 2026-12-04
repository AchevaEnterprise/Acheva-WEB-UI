/**
 * Mirrors `acheva-nestjs/src/dues/`. Amounts are KOBO everywhere on the wire —
 * see `utils/naira.ts` for the only place that converts.
 */

export type DuesStatus = 'DRAFT' | 'ACTIVE' | 'CLOSED' | 'INACTIVE';

export interface IDuesInstalment {
  readonly position: number;
  /** Kobo. */
  readonly amount: number;
  readonly dueDate: string;
  readonly note: string | null;
}

export interface IDuesConfig {
  readonly id: string;
  readonly session: string;
  readonly title: string;
  readonly description: string | null;
  /** Kobo. Always equals the sum of the instalments. */
  readonly totalAmount: number;
  readonly instalments: readonly IDuesInstalment[];
  readonly status: DuesStatus;
  readonly publishedAt: string | null;
  /**
   * Whether any student has paid against this plan. Set by the collection
   * side; this app only reads it, to explain why the money fields are locked.
   */
  readonly collectionStarted: boolean;
  readonly closedAt: string | null;
  readonly updatedAt: string | null;
  /** When the total was set and every change since, oldest first. */
  readonly amountHistory: readonly IDuesAmountChange[];
}

/** Why the amounts may or may not be edited, decided server-side. */
/** One line of a plan's amount history (2026-11-11). */
export interface IDuesAmountChange {
  /** Kobo — the total from this moment on. */
  readonly amount: number;
  /** Kobo — null on the line that first set it. */
  readonly previousAmount: number | null;
  /** "HOD MTH" or a name; null on a plan made before the history existed. */
  readonly changedByName: string | null;
  readonly changedAt: string;
  readonly reason: string | null;
  readonly afterPayments: boolean;
}

export interface IDuesEditability {
  /** The total and the due dates. */
  readonly amounts: boolean;
  /** Adding or removing a payment — fixed once anyone has paid. */
  readonly paymentCount: boolean;
  /** Students have paid: a new total needs a reason and Acheva is told. */
  readonly afterPayments: boolean;
  /** Kobo — the most one student has paid; the total may not go below it. */
  readonly mostPaidKobo: number;
  readonly reason: string | null;
}

export interface IDuesPage {
  readonly session: string;
  readonly config: IDuesConfig | null;
  readonly editable: IDuesEditability;
}

/**
 * The save payload.
 *
 * Field names follow the merged `Dues` entity on the server — `name` and
 * `amount`, not `title`/`totalAmount`. The READ shape still exposes `title`
 * and `totalAmount` (the service maps them), so only this one direction has
 * to know the difference.
 */
export interface IUpsertDues {
  readonly name: string;
  readonly description?: string;
  /** KOBO. */
  readonly amount: number;
  /** Why the total changed — required once students have paid. */
  readonly amountChangeReason?: string;
  /**
   * When each allowed payment is due — no amounts. The student chooses each
   * one (2026-11-09); the server stores an even split as the suggestion.
   */
  readonly instalments: readonly {
    readonly dueDate: string;
    readonly note?: string;
  }[];
}
