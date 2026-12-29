import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormArray,
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { keepFresh } from '../../../../../@core/live-data';
import { DatePipe } from '@angular/common';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatDatepickerModule } from '@angular/material/datepicker';
import {
  DateAdapter,
  MAT_DATE_LOCALE,
  MatNativeDateModule,
} from '@angular/material/core';

import { DayFirstDateAdapter } from '../../../../../@core/date/day-first-date.adapter';
import { ButtonComponent } from '../../../../../@shared/components/forms/button/button.component';
import { CardComponent } from '../../../../../@shared/components/card/card.component';
import { SkeletonComponent } from '../../../../../@shared/components/skeleton/skeleton.component';
import { StatusBadgeComponent } from '../../../../../@shared/components/status-badge/status-badge.component';
import { BackButtonComponent } from '../../../../../@shared/components/back-button/back-button.component';
import { ToastService } from '../../../../../@core/utility/toast.service';
import { IDuesConfig, IDuesEditability } from '../../../models/dues.model';
import { DuesService } from '../../../service/dues.service';
import { formatNaira, toKobo } from '../../../utils/naira';
import { MoneyInputDirective } from '../../../../../@core/directives/money-input.directive';
import { nairaInputValue } from '../../../../../@core/utility/money-input';
import { BrandService } from '../../../../../@core/brand/brand.service';

/** One to three. Four is not a payment plan. */
const MAX_INSTALMENTS = 3;

/** The smallest share of the total one payment may be — the server's rule too. */
const MIN_PAYMENT_PERCENT = 30;

/** The shortest reason the server accepts for changing a total students have paid towards. */
const MIN_CHANGE_REASON = 5;

/** The form's shape, so `getRawValue()` is narrowed in exactly one place. */
interface IDuesFormValue {
  readonly title: string;
  readonly description: string;
  /** Naira as typed — converted to kobo at the boundary. */
  readonly totalAmount: number;
  readonly instalments: readonly {
    readonly dueDate: Date;
    readonly note: string;
  }[];
}

/**
 * Departmental dues — what this department charges for the session, and how it
 * may be paid.
 *
 * ## This page sets policy; it does not take money
 *
 * A Head decides the total, how many payments a student may split it into
 * (one to three) and when each is due. Collection lives elsewhere and reads
 * this as its source of truth.
 *
 * ## The student chooses each amount (2026-11-09)
 *
 * The Head no longer types instalment amounts. Each time a student pays they
 * choose how much, at least 30% of the total (or whatever is left), and their
 * last allowed payment clears the balance. The page says so, with the floor
 * in naira, so a Head knows what they are offering.
 *
 * ## Changing the total after students have paid (2026-11-11)
 *
 * It used to lock. Now the total stays editable — a mispriced plan must be
 * correctable — but never below what one student has already paid, and only
 * with a reason. Every change is kept in the plan's amount history (shown at
 * the foot of this page) and Acheva is told. The NUMBER of payments is fixed
 * once anyone has paid. The server enforces all of it; this page explains it.
 */
@Component({
  selector: 'app-departmental-dues',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    DatePipe,
    MatFormFieldModule,
    MatInputModule,
    MatDatepickerModule,
    MatNativeDateModule,
    ButtonComponent,
    CardComponent,
    SkeletonComponent,
    StatusBadgeComponent,
    BackButtonComponent,
    MoneyInputDirective,
  ],
  templateUrl: './departmental-dues.component.html',
  styleUrl: './departmental-dues.component.scss',
  providers: [
    /**
     * Dates are DAY-FIRST, because this is a Nigerian product.
     *
     * Material's default locale parses `13/11/2026` as month 13 and marks the
     * field invalid — so a Head typing a due date the way they write every
     * other date gets an error they cannot explain. Worse, `05/06/2026` would
     * parse successfully as the WRONG day. Scoped to this component rather
     * than set globally, since changing every existing datepicker is a wider
     * decision than this page should make on its own.
     *
     * BOTH providers are needed. The locale fixes how a date is DISPLAYED;
     * the adapter fixes how a typed one is READ. With only the locale the
     * native adapter still parses via `Date.parse`, which rejects
     * `15/11/2026` outright — see `DayFirstDateAdapter`.
     */
    { provide: MAT_DATE_LOCALE, useValue: 'en-GB' },
    { provide: DateAdapter, useClass: DayFirstDateAdapter },
  ],
})
export class DepartmentalDuesComponent implements OnInit {
  protected readonly brand = inject(BrandService);
  private readonly dues = inject(DuesService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly session = signal('');
  readonly config = signal<IDuesConfig | null>(null);
  readonly editability = signal<IDuesEditability>({
    amounts: true,
    paymentCount: true,
    afterPayments: false,
    mostPaidKobo: 0,
    reason: null,
  });

  /**
   * The form's state, mirrored into signals.
   *
   * `form.valid` is NOT reactive, so a `computed()` reading it never
   * recomputes when a control changes — the save button stayed disabled with
   * a perfectly valid form until something signal-shaped happened to change.
   * Anything the template depends on has to live in a signal.
   */
  /** The total as typed — "10,000" — read into kobo by `toKobo`. */
  readonly totalNaira = signal('');
  /** Why the total changed — asked for once students have paid. */
  readonly changeReason = signal('');
  /** How many payments are allowed — the rows on screen, as a signal. */
  readonly paymentCount = signal(0);
  private readonly formValid = signal(false);

  readonly form: FormGroup = this.fb.group({
    title: ['', [Validators.required, Validators.maxLength(120)]],
    description: ['', [Validators.maxLength(500)]],
    totalAmount: [
      '' as string,
      // The box holds text with commas ("10,000"); `Validators.min` would
      // read it with parseFloat and stop at the first comma.
      [
        Validators.required,
        (control: AbstractControl): ValidationErrors | null =>
          toKobo(control.value as string | null) > 0 ? null : { min: true },
      ],
    ],
    instalments: this.fb.array([]),
    changeReason: ['', [Validators.maxLength(300)]],
  });

  get instalments(): FormArray {
    return this.form.get('instalments') as FormArray;
  }

  /** Kobo, so the arithmetic is exact — never compute with naira floats. */
  readonly totalKobo = computed(() => toKobo(this.totalNaira()));
  readonly hasTotal = computed(() => this.totalKobo() > 0);
  /** 30% of the total, rounded up — the least a student may pay at once. */
  readonly minimumPaymentKobo = computed(() =>
    Math.ceil((this.totalKobo() * MIN_PAYMENT_PERCENT) / 100)
  );
  readonly minimumPercent = MIN_PAYMENT_PERCENT;

  readonly canEditAmounts = computed(() => this.editability().amounts);
  readonly canChangePaymentCount = computed(
    () => this.canEditAmounts() && this.editability().paymentCount
  );
  readonly afterPayments = computed(() => this.editability().afterPayments);
  readonly mostPaidKobo = computed(() => this.editability().mostPaidKobo);

  /** The saved total differs from what is on screen. */
  readonly totalChanged = computed(() => {
    const saved = this.config()?.totalAmount;
    return saved !== undefined && this.totalKobo() !== saved;
  });
  /** Students have paid and the total moved — the server wants a reason. */
  readonly needsReason = computed(
    () => this.afterPayments() && this.totalChanged()
  );
  readonly reasonMissing = computed(
    () =>
      this.needsReason() &&
      this.changeReason().trim().length < MIN_CHANGE_REASON
  );
  /** Below what one student has already paid — the server refuses it. */
  readonly belowFloor = computed(
    () => this.needsReason() && this.totalKobo() < this.mostPaidKobo()
  );

  /** Newest first, for the history card. */
  readonly history = computed(() =>
    [...(this.config()?.amountHistory ?? [])].reverse()
  );
  readonly isPublished = computed(() => this.config()?.status === 'ACTIVE');
  readonly isClosed = computed(() => this.config()?.status === 'CLOSED');

  readonly canSave = computed(
    () =>
      this.formValid() &&
      this.hasTotal() &&
      !this.saving() &&
      !this.reasonMissing() &&
      !this.belowFloor()
  );

  constructor() {
    keepFresh(() => this.load(true));
  }

  ngOnInit(): void {
    this.load();

    // Keep the signals in step with the form so the running difference and the
    // save button react as the Head types, without the template reading
    // controls directly.
    this.form
      .get('totalAmount')!
      .valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((value) => this.totalNaira.set(String(value ?? '')));

    this.instalments.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.paymentCount.set(this.instalments.length));

    this.form
      .get('changeReason')!
      .valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((value) => this.changeReason.set(String(value ?? '')));

    this.form.statusChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.formValid.set(this.form.valid));
  }

  /**
   * Re-read the form after a change made with `emitEvent: false`.
   *
   * Suppressing events is right when filling the form from the server — it
   * avoids a cascade of no-op recalculations — but it also means
   * `statusChanges` never fires, so the mirrored signals have to be nudged by
   * hand at exactly those points.
   */
  private refreshFormState(): void {
    this.paymentCount.set(this.instalments.length);
    this.formValid.set(this.form.valid);
  }

  /**
   * Quiet: someone else may have published it, or a student paid. The status
   * and what may be edited follow at once; the boxes only when they hold
   * nothing the Head has typed.
   */
  private load(quiet = false): void {
    if (quiet && this.saving()) return;
    this.dues
      .myDepartment()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          if (quiet && this.saving()) return;
          const { session, config, editable } = resp.data;
          const same =
            JSON.stringify([this.config(), this.editability()]) ===
            JSON.stringify([config, editable]);
          this.session.set(session);
          this.config.set(config);
          this.editability.set(editable);
          if (quiet && (same || this.form.dirty)) return;

          this.form.enable({ emitEvent: false });
          if (config) this.fill(config);
          else if (!this.instalments.length) this.addInstalment();
          this.form.markAsPristine();

          this.refreshFormState();

          if (!editable.amounts) {
            this.form.get('totalAmount')?.disable({ emitEvent: false });
            this.instalments.disable({ emitEvent: false });
          }

          this.loading.set(false);
        },
        error: (err) => {
          if (quiet) return;
          this.loading.set(false);
          this.toast.showNotification(
            'error',
            'Could not load dues',
            err?.error?.message ?? 'Please try again.'
          );
        },
      });
  }

  private fill(config: IDuesConfig): void {
    this.form.patchValue(
      {
        title: config.title,
        description: config.description ?? '',
        totalAmount: nairaInputValue(config.totalAmount),
      },
      { emitEvent: false }
    );
    this.totalNaira.set(nairaInputValue(config.totalAmount));

    this.instalments.clear({ emitEvent: false });
    for (const instalment of config.instalments) {
      this.instalments.push(
        this.instalmentGroup(new Date(instalment.dueDate), instalment.note),
        { emitEvent: false }
      );
    }
    this.paymentCount.set(this.instalments.length);
  }

  private instalmentGroup(
    dueDate: Date | null = null,
    note: string | null = null
  ): FormGroup {
    return this.fb.group({
      dueDate: [dueDate, [Validators.required]],
      note: [note ?? '', [Validators.maxLength(120)]],
    });
  }

  addInstalment(): void {
    if (
      this.instalments.length >= MAX_INSTALMENTS ||
      !this.canChangePaymentCount()
    )
      return;
    this.instalments.push(this.instalmentGroup());
    this.form.markAsDirty();
    this.refreshFormState();
  }

  removeInstalment(index: number): void {
    if (this.instalments.length <= 1 || !this.canChangePaymentCount()) return;
    this.instalments.removeAt(index);
    this.form.markAsDirty();
    this.refreshFormState();
  }

  // Reads the signal, not `instalments.length`: a FormArray is not reactive,
  // so a computed over it never noticed a row being added.
  readonly canAddInstalment = computed(
    () => this.paymentCount() < MAX_INSTALMENTS && this.canChangePaymentCount()
  );

  save(): void {
    if (!this.canSave()) return;
    this.saving.set(true);
    // Typing on while it saves marks it as changed again.
    this.form.markAsPristine();

    // `getRawValue()` is `any` by declaration, so the shape is asserted once
    // here rather than letting untyped values spread through the payload.
    const raw = this.form.getRawValue() as IDuesFormValue;

    this.dues
      .save({
        name: raw.title,
        description: raw.description || undefined,
        amount: toKobo(raw.totalAmount),
        amountChangeReason: this.needsReason()
          ? this.changeReason().trim()
          : undefined,
        // No amounts: the student chooses each one, and the server stores an
        // even split as the suggestion it offers them.
        instalments: raw.instalments.map((instalment) => ({
          dueDate: new Date(instalment.dueDate).toISOString(),
          note: instalment.note || undefined,
        })),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          const changedAfterPayments = this.needsReason();
          this.config.set(resp.data);
          this.form.get('changeReason')?.setValue('');
          this.saving.set(false);
          this.toast.showNotification(
            'success',
            'Dues saved',
            changedAfterPayments
              ? `The new total is in the history below, and ${this.brand.name()} has been told.`
              : this.isPublished()
                ? 'Your students will see the updated plan.'
                : 'Saved as a draft. Publish it when you are ready.'
          );
        },
        error: (err) => {
          this.saving.set(false);
          this.form.markAsDirty();
          this.toast.showNotification(
            'error',
            'Could not save',
            err?.error?.message ?? 'Please try again.'
          );
        },
      });
  }

  publish(): void {
    this.changeStatus(
      'ACTIVE',
      'Dues published',
      'Students can now see and pay this.'
    );
  }

  close(): void {
    this.changeStatus(
      'CLOSED',
      'Dues closed',
      'This plan is no longer collecting. The record is kept.'
    );
  }

  reopen(): void {
    this.changeStatus(
      'ACTIVE',
      'Dues reopened',
      'Students can pay this again.'
    );
  }

  private changeStatus(
    status: 'DRAFT' | 'ACTIVE' | 'CLOSED',
    title: string,
    message: string
  ): void {
    this.saving.set(true);
    this.dues
      .changeStatus(status)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          this.config.set(resp.data);
          this.saving.set(false);
          this.toast.showNotification('success', title, message);
        },
        error: (err) => {
          this.saving.set(false);
          this.toast.showNotification(
            'error',
            'Could not update',
            err?.error?.message ?? 'Please try again.'
          );
        },
      });
  }

  /** Display helpers — the template never does arithmetic. */
  money(kobo: number): string {
    return formatNaira(kobo);
  }

  readonly minChangeReason = MIN_CHANGE_REASON;
}
