import { Component, inject, OnDestroy, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize, Subscription } from 'rxjs';
import { ToastService } from '../../../../@core/utility/toast.service';
import { ButtonComponent } from '../../../../@shared/components/forms/button/button.component';
import { SvgBackgroudComponent } from '../../component/svg-backgroud/svg-backgroud.component';
import { AuthenticationService } from '../../service/auth.service';
import { BrandService } from '../../../../@core/brand/brand.service';

@Component({
  selector: 'app-verify-email',
  imports: [ButtonComponent, SvgBackgroudComponent],
  templateUrl: './verify-email.component.html',
  styleUrl: './verify-email.component.scss',
})
export class VerifyEmailComponent implements OnDestroy {
  protected readonly brand = inject(BrandService);
  private readonly authService = inject(AuthenticationService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  email = signal(this.route.snapshot.queryParamMap.get('email'));
  accountId = signal(this.route.snapshot.queryParamMap.get('accountId'));

  isLoading = signal(false);
  private readonly sub: Subscription = new Subscription();

  goBack() {
    history.back();
  }

  resendVerificationEmail() {
    this.isLoading.set(true);
    this.sub.add(
      this.authService
        .resendEmailVerification(this.email()!)
        .pipe(finalize(() => this.isLoading.set(false)))
        .subscribe({
          next: (res) => {
            if (res.status) {
              // Arriving from a refused sign-in there is no account id in the
              // URL; the resend reply carries it, and "Continue" needs it.
              const id = (res.data as { user?: { id?: string } } | null)?.user
                ?.id;
              if (id) this.accountId.set(id);
              this.toast.showNotification(
                'success',
                'Verification Email Sent',
                'An email verification has been sent'
              );
            }
          },
        })
    );
  }

  continue() {
    this.router.navigate(['/auth/confirm-email'], {
      queryParams: {
        accountId: this.accountId() as string,
        email: this.email() as string,
      },
    });
  }

  ngOnDestroy(): void {
    this.sub.unsubscribe();
  }
}
