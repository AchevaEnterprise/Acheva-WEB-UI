import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { Router, RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import { displayName } from '../../../../@core/utility/official-name';
import { ToastService } from '../../../../@core/utility/toast.service';
import { ViewportService } from '../../../../@core/utility/viewport.service';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SkeletonComponent } from '../../../../@shared/components/skeleton/skeleton.component';
import { StatusBadgeComponent } from '../../../../@shared/components/status-badge/status-badge.component';
import { AuthenticationService } from '../../../auth/service/auth.service';
import { IHistoryItem } from '../../../history/models/history.model';
import { HistoryService } from '../../../history/services/history.service';
import { historyBadge } from '../../../history/utils/history-status';
import { ChangePasswordDialogComponent } from '../../components/change-password-dialog.component';
import { DevicesCardComponent } from '../../components/devices-card/devices-card.component';
import { EditNameDialogComponent } from '../../components/edit-name-dialog.component';
import { IStaffProfile } from '../../models/profile.model';
import { ProfileService } from '../../services/profile.service';
import { BrandService } from '../../../../@core/brand/brand.service';

/**
 * My profile (2026-12-08) — opened from the name at the top right (and More
 * on a phone). Who you are and how you sign, the offices you hold, what you
 * teach and advise, what you did last, and — on a Head's or Dean's account —
 * who held the office before you.
 */
@Component({
  selector: 'app-profile',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    RouterLink,
    ButtonComponent,
    SkeletonComponent,
    StatusBadgeComponent,
    DevicesCardComponent,
  ],
  templateUrl: './profile.component.html',
  styleUrl: './profile.component.scss',
})
export class ProfileComponent implements OnInit {
  protected readonly brand = inject(BrandService);
  private readonly profiles = inject(ProfileService);
  private readonly history = inject(HistoryService);
  private readonly auth = inject(AuthenticationService);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);
  private readonly viewport = inject(ViewportService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);

  readonly profile = signal<IStaffProfile | null>(null);
  readonly loading = signal(true);
  /** The linked account being switched to, while the switch is under way. */
  readonly switching = signal<string | null>(null);
  readonly activity = signal<readonly IHistoryItem[] | null>(null);
  private readonly devicesCard = viewChild(DevicesCardComponent);

  readonly name = computed(() => {
    const account = this.profile()?.account;
    return account ? displayName(account) || 'Name not added yet' : '';
  });

  readonly initials = computed(() => {
    const account = this.profile()?.account;
    const letters = [account?.firstname, account?.lastname]
      .map((part) => (part ?? '').trim().charAt(0).toUpperCase())
      .join('');
    return letters || (account?.email ?? 'A').charAt(0).toUpperCase();
  });

  /** "Head of Department · Mathematics" under the name. */
  readonly placement = computed(() => {
    const account = this.profile()?.account;
    if (!account) return '';
    const unit =
      account.office === 'Dean'
        ? account.faculty?.name
        : account.department?.name;
    return [account.roles[0]?.label, unit].filter(Boolean).join(' · ');
  });

  private request?: Subscription;

  constructor() {
    keepFresh(() => {
      this.load(true);
      this.loadActivity();
    });
  }

  ngOnInit(): void {
    this.load();
    this.loadActivity();
  }

  private loadActivity(): void {
    this.history
      .getHistory({ page: 1, limit: 6 })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => this.activity.set(resp?.data?.data ?? []),
        error: () => this.activity.update((rows) => rows ?? []),
      });
  }

  badge(item: IHistoryItem) {
    return historyBadge(item);
  }

  historyLink(item: IHistoryItem): string {
    return item.kind === 'MODERATION' ? `/moderation/${item.id}` : '/history';
  }

  editName(): void {
    const account = this.profile()?.account;
    if (!account) return;
    this.dialog
      .open(EditNameDialogComponent, this.dialogSize(account))
      .afterClosed()
      .subscribe((updated: IStaffProfile | undefined) => {
        if (!updated) return;
        this.profile.set(updated);
        // The name at the top right follows at once.
        const current = this.auth.activeAccount();
        if (current) {
          this.auth.activeAccount.set({
            ...current,
            titles: updated.account.titles,
            firstname: updated.account.firstname ?? '',
            middlename: updated.account.middlename ?? '',
            lastname: updated.account.lastname ?? '',
          });
          localStorage.setItem(
            'active_account',
            JSON.stringify(this.auth.activeAccount())
          );
        }
        this.toast.showNotification(
          'success',
          'Saved',
          'Your name is updated.'
        );
      });
  }

  /**
   * Work in another office this person holds (their Dean and HOD accounts).
   * This replaced the menu on the name at the top right, which now just
   * opens this page (the user, 2026-12-08). An office still waiting for its
   * holder's details goes to the details page instead (the auth service
   * does that).
   */
  switchTo(accountId: string, label: string): void {
    if (this.switching()) return;
    this.switching.set(accountId);
    this.auth
      .switchAccount(accountId)
      .pipe(finalize(() => this.switching.set(null)))
      .subscribe({
        next: (resp) => {
          if (!resp.status) return;
          this.toast.showNotification(
            'success',
            'Account switched',
            `You are now working as ${label}.`
          );
          void this.router.navigate(['/dashboard']);
        },
      });
  }

  changePassword(): void {
    this.dialog
      .open(ChangePasswordDialogComponent, this.dialogSize())
      .afterClosed()
      .subscribe((changed: boolean | undefined) => {
        if (changed) {
          this.toast.showNotification(
            'success',
            'Password changed',
            'Your other devices are signed out, and each needs a code from your email to sign in again.'
          );
          this.devicesCard()?.load();
        }
      });
  }

  private dialogSize<T>(data?: T) {
    const phone = this.viewport.isMobile();
    return {
      data,
      width: phone ? '100vw' : '640px',
      maxWidth: phone ? '100vw' : '95vw',
      panelClass: phone ? ['full-screen-dialog'] : [],
      autoFocus: false,
    };
  }

  private load(quiet = false): void {
    const loud = !quiet || this.loading();
    this.request?.unsubscribe();
    if (loud) this.loading.set(true);
    this.request = this.profiles
      .getProfile()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (resp) => {
          this.profile.set(resp.data);
          this.loading.set(false);
        },
        error: () => this.loading.set(false),
      });
  }
}
