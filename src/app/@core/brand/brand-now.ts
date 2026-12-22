import {
  ACHEVA_BRAND,
  ACHEVA_PRIMARY,
  ACHEVA_SECONDARY,
  IPublicBrand,
} from './brand-rules';

/**
 * The brand on the page now, for code that has no injector: PDF and
 * spreadsheet builders, error sentences. `BrandService` keeps it; templates
 * and components read the service's signals instead. Hand-kept copy in the
 * staff, student and management apps.
 */
let now: IPublicBrand = ACHEVA_BRAND;

export const brandNow = (): IPublicBrand => now;

export function setBrandNow(brand: IPublicBrand): void {
  now = brand;
}

/** " · Powered by Acheva", on a partner's documents when Acheva has switched it on (white-label §3). */
export function poweredBy(): string {
  return !now.default && now.showPoweredBy ? ' · Powered by Acheva' : '';
}

/**
 * The brand colour now, as `#RRGGBB` (a partner's, or Acheva's), for what
 * cannot read a CSS variable: charts and PDFs. It reads the same brand as
 * the names on those documents; it read `<html>`'s CSS variables until
 * 2026-12-22, which agree in the app but made a PDF depend on the page.
 */
export function brandHex(which: 'primary' | 'secondary'): string {
  const value = now.colors[`--brand-${which}`] ?? '';
  if (/^#[0-9A-Fa-f]{6}$/.test(value)) return value.toUpperCase();
  return which === 'primary' ? ACHEVA_PRIMARY : ACHEVA_SECONDARY;
}
