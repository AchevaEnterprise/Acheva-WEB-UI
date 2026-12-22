import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { BrandService } from '../../../@core/brand/brand.service';

/**
 * A partner's mark (white-label §3), where Acheva's own SVG mark is shown
 * on Acheva's addresses. Templates keep Acheva's markup as it was and use
 * this in the partner's branch:
 *
 *   @if (brand.isDefault()) { …Acheva's app-svg… } @else { <app-brand-logo /> }
 *
 * `full` is the wide logo, or the icon and the name when there is no logo;
 * `icon` is the square icon, or the name's first letter on the brand colour.
 * Hand-kept copy in the staff, student and management apps.
 */
@Component({
  selector: 'app-brand-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (variant() === 'full' && brand.logo(); as logo) {
      <img class="brand-logo__wide" [src]="logo" [alt]="brand.name()" />
    } @else {
      @if (brand.icon(); as icon) {
        <img
          class="brand-logo__icon"
          [src]="icon"
          [alt]="variant() === 'icon' ? brand.name() : ''"
        />
      } @else {
        <span
          class="brand-logo__letter"
          [attr.aria-label]="variant() === 'icon' ? brand.name() : null"
          >{{ initial() }}</span
        >
      }
      @if (variant() === 'full') {
        <span class="brand-logo__name">{{ brand.name() }}</span>
      }
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      min-width: 0;
      max-width: 100%;
    }
    .brand-logo__wide {
      display: block;
      max-width: 100%;
      max-height: var(--brand-logo-height, 3rem);
      object-fit: contain;
    }
    .brand-logo__icon,
    .brand-logo__letter {
      flex: none;
      width: var(--brand-logo-size, 3rem);
      height: var(--brand-logo-size, 3rem);
      border-radius: 22%;
    }
    .brand-logo__icon {
      object-fit: contain;
    }
    .brand-logo__letter {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: var(--brand-primary);
      color: var(--brand-on-primary);
      font-size: calc(var(--brand-logo-size, 3rem) * 0.5);
      font-weight: 500;
      line-height: 1;
    }
    .brand-logo__name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 1.1875rem;
      font-weight: 500;
      color: #111827;
    }
  `,
})
export class BrandLogoComponent {
  protected readonly brand = inject(BrandService);
  readonly variant = input<'full' | 'icon'>('full');
  protected readonly initial = computed(() =>
    this.brand.shortName().charAt(0).toUpperCase()
  );
}
