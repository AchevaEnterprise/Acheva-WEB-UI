import { Component, input, inject } from '@angular/core';
import { SvgComponent } from '../../../../@shared/components/svg/svg.component';
import { BrandService } from '../../../../@core/brand/brand.service';
import { BrandLogoComponent } from '../../../../@shared/components/brand-logo/brand-logo.component';

@Component({
  selector: 'app-auth-banner',
  imports: [BrandLogoComponent, SvgComponent],
  templateUrl: './auth-banner.component.html',
  styleUrl: './auth-banner.component.scss',
})
export class AuthBannerComponent {
  protected readonly brand = inject(BrandService);
  title = input<string>('');
  description = input<string>('');
}
