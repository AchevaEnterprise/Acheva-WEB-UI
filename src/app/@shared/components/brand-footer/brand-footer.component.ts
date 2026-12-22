import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { BrandService } from '../../../@core/brand/brand.service';

/**
 * The foot of the sign-in pages on a partner's address (white-label §3):
 * its terms and privacy links, and "Powered by Acheva" when Acheva has
 * switched that on. Nothing at all on Acheva's own addresses. Hand-kept
 * copy in the staff, student and management apps.
 *
 * The host is `display: contents`: the sign-in forms are flex columns
 * with a gap, and an empty host was still a flex item there: it took a
 * gap and a share of the free space, and moved Acheva's own forms up.
 */
@Component({
  selector: 'app-brand-footer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (
      !brand.isDefault() &&
      (brand.termsUrl() || brand.privacyUrl() || brand.showPoweredBy())
    ) {
      <p class="brand-footer">
        @if (brand.termsUrl(); as terms) {
          <a [href]="terms" target="_blank" rel="noopener noreferrer">Terms</a>
        }
        @if (brand.privacyUrl(); as privacy) {
          <a [href]="privacy" target="_blank" rel="noopener noreferrer"
            >Privacy</a
          >
        }
        @if (brand.showPoweredBy()) {
          <span>Powered by Acheva</span>
        }
      </p>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
    .brand-footer {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 16px;
      margin: 16px 0 0;
      font-size: 0.75rem;
      color: #6b7280;
    }
    a {
      color: inherit;
      text-decoration: underline;
    }
  `,
})
export class BrandFooterComponent {
  protected readonly brand = inject(BrandService);
}
