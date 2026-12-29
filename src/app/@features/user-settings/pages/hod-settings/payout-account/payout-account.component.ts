import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { HttpErrorResponse, HttpStatusCode } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import {
  Observable,
  Subject,
  catchError,
  concat,
  distinctUntilChanged,
  map,
  merge,
  of,
  startWith,
  switchMap,
  timer,
} from 'rxjs';
import { keepFresh } from '../../../../../@core/live-data';

import { BackButtonComponent } from '../../../../../@shared/components/back-button/back-button.component';
import { ButtonComponent } from '../../../../../@shared/components/forms/button/button.component';
import { CardComponent } from '../../../../../@shared/components/card/card.component';
import { SkeletonComponent } from '../../../../../@shared/components/skeleton/skeleton.component';
import { ToastService } from '../../../../../@core/utility/toast.service';
import {
  IBank,
  IPayoutAccount,
  ISavePayoutAccount,
} from '../../../models/payout-account.model';
import { PayoutAccountService } from '../../../service/payout-account.service';

/** NUBAN — every Nigerian bank account number is exactly ten digits. */
const NUBAN_LENGTH = 10;

/** Long enough to skip a lookup per keystroke when a number is pasted over. */
const LOOKUP_DELAY_MS = 250;

/** The name on the account, as far as the bank has told us. */
type NameLookup =
  | { readonly state: 'idle' }
  | { readonly state: 'checking' }
  | { readonly state: 'found'; readonly key: string; readonly name: string }
  | { readonly state: 'not-found'; readonly bank: string }
  | { readonly state: 'failed'; readonly reason: string };

const LOOKUP_FAILED = 'Couldn’t reach the bank to confirm the name.';

const detailsKey = (details: ISavePayoutAccount): string =>
  `${details.bankCode}|${details.accountNumber}`;

/**
 * The department's payout account: where its share of every payment lands.
 *
 * ## Why this page exists before any student can pay
 *
 * A collection is split between Acheva and the department at the moment it is
 * initialised, and the department's half needs somewhere to go. Until these
 * details are registered AND acknowledged by the payment provider, the server
 * refuses to collect dues at all — collecting into limbo and sorting it out
 * later is not a thing you can do with other people's money.
 *
 * ## "Saved" is not "working"
 *
 * Saving the details creates a subaccount with the provider. If that call
 * fails — bad credentials, provider down, a number the bank rejects — the
 * details are still kept, but the account is **unverified** and students
 * still cannot pay. The page says so plainly rather than showing a green
 * state that would leave a Head believing collection is live.
 *
 * ## Nobody types the name (2026-12-03)
 *
 * Choosing the bank and typing the ten digits asks the bank (through
 * Paystack) whose account it is, and the name appears under the number —
 * how every Nigerian banking app confirms a transfer. A typed name was never
 * checked, and the server now refuses a number the bank cannot find, so
 * Save waits for the bank's answer.
 */
@Component({
  selector: 'app-payout-account',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    BackButtonComponent,
    ButtonComponent,
    CardComponent,
    SkeletonComponent,
  ],
  templateUrl: './payout-account.component.html',
  styleUrl: './payout-account.component.scss',
})
export class PayoutAccountComponent implements OnInit {
  private readonly api = inject(PayoutAccountService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly account = signal<IPayoutAccount | null>(null);
  readonly banks = signal<IBank[]>([]);

  readonly form: FormGroup = this.fb.group({
    bankCode: ['', [Validators.required]],
    accountNumber: ['', [Validators.required, Validators.pattern(/^\d{10}$/)]],
  });

  readonly lookup = signal<NameLookup>({ state: 'idle' });
  private readonly retry$ = new Subject<void>();
  /** Names the bank has already given on this page: typing one back is free. */
  private readonly known = new Map<string, string>();

  readonly resolvedName = computed(() => {
    const lookup = this.lookup();
    return lookup.state === 'found' ? lookup.name : null;
  });

  /** The details on screen are the confirmed account already on file. */
  readonly isUnchanged = computed(() => {
    const lookup = this.lookup();
    const account = this.account();
    return (
      lookup.state === 'found' &&
      account?.verified === true &&
      lookup.key === detailsKey(account)
    );
  });

  readonly canSave = computed(
    () => this.resolvedName() !== null && !this.isUnchanged() && !this.saving()
  );

  readonly isVerified = computed(() => this.account()?.verified === true);
  readonly isUnverified = computed(
    () => this.account() !== null && !this.account()?.verified
  );

  readonly bankName = computed(() => this.nameOfBank(this.account()?.bankCode));

  /** Why the bank could not be asked — null otherwise. */
  readonly failedBecause = computed(() => {
    const lookup = this.lookup();
    return lookup.state === 'failed' ? lookup.reason : null;
  });

  /** "No account with this number at First Bank" — null otherwise. */
  readonly notFoundAt = computed(() => {
    const lookup = this.lookup();
    return lookup.state === 'not-found' ? lookup.bank : null;
  });

  constructor() {
    keepFresh(() => {
      if (!this.saving()) this.load(true);
    });
  }

  ngOnInit(): void {
    this.api
      .banks()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => this.banks.set([...(resp.data ?? [])]),
        error: () =>
          this.toast.showNotification(
            'error',
            'Could not load banks',
            'Please refresh and try again.'
          ),
      });

    this.watchForName();
    this.load();
  }

  /**
   * Ask the bank for the name whenever the bank or a full ten-digit number
   * changes. `switchMap` drops an answer for details no longer on screen, so
   * a slow reply can never put one person's name under another's number.
   */
  private watchForName(): void {
    const details$ = this.form.valueChanges.pipe(
      startWith(null),
      map(() => this.details()),
      distinctUntilChanged((a, b) => a?.key === b?.key)
    );
    const retried$ = this.retry$.pipe(map(() => this.details()));

    merge(details$, retried$)
      .pipe(
        switchMap((details) => {
          if (!details) return of<NameLookup>({ state: 'idle' });

          // A confirmed account on file needs no second call to the bank.
          const account = this.account();
          const known =
            account?.verified && detailsKey(account) === details.key
              ? account.accountName
              : this.known.get(details.key);
          if (known) {
            return of<NameLookup>({
              state: 'found',
              key: details.key,
              name: known,
            });
          }
          return concat(
            of<NameLookup>({ state: 'checking' }),
            timer(LOOKUP_DELAY_MS).pipe(switchMap(() => this.ask(details)))
          );
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe((lookup) => this.lookup.set(lookup));
  }

  private ask(
    details: ISavePayoutAccount & { readonly key: string }
  ): Observable<NameLookup> {
    return this.api
      .resolve({
        bankCode: details.bankCode,
        accountNumber: details.accountNumber,
      })
      .pipe(
        map((resp): NameLookup => {
          this.known.set(details.key, resp.data.accountName);
          return {
            state: 'found',
            key: details.key,
            name: resp.data.accountName,
          };
        }),
        // 400 is the bank's answer — no such account. Anything else is us
        // failing to ask, which "Try again" can fix; the server says why.
        catchError((err: HttpErrorResponse) =>
          of<NameLookup>(
            err.status === HttpStatusCode.BadRequest
              ? {
                  state: 'not-found',
                  bank: this.nameOfBank(details.bankCode) ?? 'that bank',
                }
              : { state: 'failed', reason: this.failureReason(err) }
          )
        )
      );
  }

  /** The server's own words for a 503 (e.g. Paystack's test-mode limit). */
  private failureReason(err: HttpErrorResponse): string {
    const body: unknown = err.error;
    const message =
      body && typeof body === 'object' && 'message' in body
        ? body.message
        : null;
    return err.status === HttpStatusCode.ServiceUnavailable &&
      typeof message === 'string'
      ? message
      : LOOKUP_FAILED;
  }

  /** The bank and a complete number, or null while either is missing. */
  private details(): (ISavePayoutAccount & { readonly key: string }) | null {
    const bankCode = String(this.form.get('bankCode')?.value ?? '');
    const accountNumber = String(
      this.form.get('accountNumber')?.value ?? ''
    ).trim();
    if (!bankCode || !/^\d{10}$/.test(accountNumber)) return null;
    return {
      bankCode,
      accountNumber,
      key: detailsKey({ bankCode, accountNumber }),
    };
  }

  retryLookup(): void {
    this.retry$.next();
  }

  private nameOfBank(code: string | undefined): string | undefined {
    return (
      this.banks().find((bank) => bank.bankCode === code)?.bankName ?? code
    );
  }

  /** Quiet: the boxes are left alone once the Head has typed in them. */
  private load(quiet = false): void {
    this.api
      .myDepartment()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          const existing = resp.data ?? null;
          this.account.set(existing);
          if (existing && !(quiet && this.form.dirty)) {
            this.form.patchValue({
              bankCode: existing.bankCode,
              accountNumber: existing.accountNumber,
            });
            this.form.markAsPristine();
          }
          this.loading.set(false);
        },
        error: () => {
          if (quiet) return;
          this.loading.set(false);
          this.toast.showNotification(
            'error',
            'Could not load the payout account',
            'Please try again.'
          );
        },
      });
  }

  save(): void {
    const details = this.details();
    if (!details || !this.canSave()) return;
    this.saving.set(true);

    const payload: ISavePayoutAccount = {
      bankCode: details.bankCode,
      accountNumber: details.accountNumber,
    };

    const existing = this.account();
    const request = existing
      ? this.api.update(existing.id, payload)
      : this.api.create(payload);

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.saving.set(false);
        // Reload rather than trust the write: `verified` depends on whether
        // the provider accepted the subaccount, which only the server knows.
        this.load();
        this.toast.showNotification(
          'success',
          'Payout account saved',
          'Checking it with the payment provider…'
        );
      },
      error: (err) => {
        this.saving.set(false);
        this.toast.showNotification(
          'error',
          'Could not save',
          err?.error?.message ?? 'Please check the details and try again.'
        );
      },
    });
  }

  /** `1982878989` → `198 287 8989`, which is how people read one back. */
  grouped(accountNumber: string): string {
    return accountNumber.replace(/(\d{3})(\d{3})(\d{4})/, '$1 $2 $3');
  }

  readonly numberLength = NUBAN_LENGTH;
  trackByCode = (_: number, bank: IBank) => bank.bankCode;
}
