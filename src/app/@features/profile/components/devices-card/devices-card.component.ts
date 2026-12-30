import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { Subscription, filter, finalize, switchMap } from 'rxjs';
import { keepFresh } from '../../../../@core/live-data';
import { IAccountDevice } from '../../../../@core/security/device-sign-in';
import { ToastService } from '../../../../@core/utility/toast.service';
import { ConfirmationComponent } from '../../../../@shared/components/confirmation/confirmation.component';
import { SkeletonComponent } from '../../../../@shared/components/skeleton/skeleton.component';
import { DevicesService } from '../../services/devices.service';

/**
 * Devices (2026-12-20): the browsers on this account, the one in use first.
 * Remove signs a browser out at once and forgets it (its next sign-in asks
 * for a code); "Sign out everywhere else" does that to all but this one.
 */
@Component({
  selector: 'app-devices-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, SkeletonComponent],
  templateUrl: './devices-card.component.html',
  styleUrl: './devices-card.component.scss',
})
export class DevicesCardComponent implements OnInit {
  private readonly devicesApi = inject(DevicesService);
  private readonly dialog = inject(MatDialog);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  /** null while loading. */
  readonly devices = signal<readonly IAccountDevice[] | null>(null);
  readonly failed = signal(false);
  /** The device being removed, or 'others'. */
  readonly busy = signal<string | null>(null);
  readonly others = computed(
    () => (this.devices() ?? []).filter((d) => !d.current).length
  );

  private request?: Subscription;

  constructor() {
    keepFresh(() => {
      if (!this.busy()) this.load(true);
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(quiet = false): void {
    if (!quiet) {
      this.failed.set(false);
      this.devices.set(null);
    }
    this.request?.unsubscribe();
    this.request = this.devicesApi
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.failed.set(false);
          this.devices.set(res.data ?? []);
        },
        error: () => {
          // What is already on screen stays there.
          if (this.devices()) return;
          this.devices.set([]);
          this.failed.set(true);
        },
      });
  }

  /** "Remembered" / "Signed in for this visit only" / "Signed out, still remembered". */
  standing(device: IAccountDevice): string {
    if (!device.trusted) return 'Asks for a code every time';
    return device.signedIn ? 'Remembered' : 'Signed out · still remembered';
  }

  remove(device: IAccountDevice): void {
    this.confirm(
      `Remove ${device.label}?`,
      'It is signed out now, and needs a code from your email to sign in again.'
    )
      .pipe(
        switchMap(() => {
          this.busy.set(device.id);
          return this.devicesApi
            .remove(device.id)
            .pipe(finalize(() => this.busy.set(null)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.devices.update((rows) =>
            (rows ?? []).filter((row) => row.id !== device.id)
          );
          this.toast.showNotification(
            'success',
            'Device removed',
            `${device.label} is signed out.`
          );
        },
        error: (err: unknown) => this.refused(err),
      });
  }

  signOutOthers(): void {
    const count = this.others();
    this.confirm(
      'Sign out everywhere else?',
      `${count === 1 ? 'The other browser is' : `The other ${count} browsers are`} signed out now, and each needs a code from your email to sign in again. This one stays signed in.`
    )
      .pipe(
        switchMap(() => {
          this.busy.set('others');
          return this.devicesApi
            .signOutOthers()
            .pipe(finalize(() => this.busy.set(null)));
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.devices.update((rows) =>
            (rows ?? []).filter((row) => row.current)
          );
          this.toast.showNotification(
            'success',
            'Signed out everywhere else',
            'Only this browser is signed in now.'
          );
        },
        error: (err: unknown) => this.refused(err),
      });
  }

  private confirm(message: string, subTitle: string) {
    return this.dialog
      .open(ConfirmationComponent, { data: { message, subTitle } })
      .afterClosed()
      .pipe(filter((yes): yes is true => yes === true));
  }

  private refused(err: unknown): void {
    const raw =
      err instanceof HttpErrorResponse
        ? (err.error as { message?: unknown } | null)?.message
        : null;
    this.toast.showNotification(
      'error',
      'Could not sign that device out',
      typeof raw === 'string' && raw ? raw : 'Please try again.'
    );
    this.load();
  }
}
