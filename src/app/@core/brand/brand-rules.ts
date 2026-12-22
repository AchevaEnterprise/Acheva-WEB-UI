/**
 * The brand of the address this app was opened on (white-label §3). Pure.
 *
 * A hand-kept copy in the staff (`@core/brand`), student and management
 * (`core/brand`) apps: change one, change all three. The API's side is
 * `acheva-nestjs/src/partners/services/partner-branding.service.ts`
 * (`GET /branding?host=`).
 *
 * Everything the API sends is checked here before it touches the page:
 * colours are exact `#RRGGBB` written only into the variables listed
 * below, images are the API's own brand-asset paths, links are https. An
 * answer that fails any check is not used.
 */

export interface IPublicBrand {
  readonly default: boolean;
  readonly name: string;
  readonly shortName: string;
  /** The `--brand-*` CSS variables (`public/styles/_brand.scss`). */
  readonly colors: Readonly<Record<string, string>>;
  /** Angular Material's `--mat-sys-*` colours; null = the compiled theme, Acheva's. */
  readonly material: Readonly<Record<string, string>> | null;
  /** Absolute image URLs on the API; null = the app's own (Acheva's) image. */
  readonly logo: string | null;
  readonly logoOnDark: string | null;
  readonly icon: string | null;
  readonly supportEmail: string | null;
  readonly termsUrl: string | null;
  readonly privacyUrl: string | null;
  readonly websiteUrl: string | null;
  readonly showPoweredBy: boolean;
  readonly version: number;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;
const TRIPLET = /^\d{1,3}, \d{1,3}, \d{1,3}$/;

/** The only `--brand-*` variables a brand may set, and what each must look like. */
export const BRAND_VARIABLES: Readonly<Record<string, RegExp>> = {
  '--brand-primary': HEX,
  '--brand-primary-rgb': TRIPLET,
  '--brand-on-primary': HEX,
  '--brand-secondary': HEX,
  '--brand-secondary-rgb': TRIPLET,
  '--brand-on-secondary': HEX,
};

const MATERIAL_VARIABLE = /^--mat-sys-[a-z0-9-]{2,40}$/;
const MATERIAL_MAX = 80;
const ASSET_PATH =
  /^\/branding\/assets\/[a-z0-9-]{3,30}\/(?:logo|logo-on-dark|icon)\?v=\d{1,9}$/;
const EMAIL = /^[A-Za-z0-9._%+!-]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,63}$/;

export const ACHEVA_PRIMARY = '#2793FF';
export const ACHEVA_SECONDARY = '#77BBFF';

export const ACHEVA_BRAND: IPublicBrand = {
  default: true,
  name: 'Acheva',
  shortName: 'Acheva',
  colors: {
    '--brand-primary': ACHEVA_PRIMARY,
    '--brand-primary-rgb': '39, 147, 255',
    '--brand-on-primary': '#FFFFFF',
    '--brand-secondary': ACHEVA_SECONDARY,
    '--brand-secondary-rgb': '119, 187, 255',
    '--brand-on-secondary': '#111827',
  },
  material: null,
  logo: null,
  logoOnDark: null,
  icon: null,
  supportEmail: null,
  termsUrl: null,
  privacyUrl: null,
  websiteUrl: null,
  showPoweredBy: false,
  version: 0,
};

/** Acheva's own domain and the hosts it deploys on. */
const ACHEVA_DOMAINS = ['acheva.app', 'vercel.app', 'railway.app'];

/**
 * True for Acheva's own addresses, which wear Acheva's brand without
 * asking (the API answers the same for them). Everything else may be a
 * partner's, `<slug>.localhost` included: it stands in for one in
 * development.
 */
export function isAchevaHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]')
    return true;
  return ACHEVA_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  );
}

/** One line of plain text, at most `max` characters; anything else → null. */
function line(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text && text.length <= max && !/[<>{}]/.test(text) ? text : null;
}

function httpsLink(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function asset(value: unknown, apiBase: string): string | null {
  return typeof value === 'string' && ASSET_PATH.test(value)
    ? `${apiBase.replace(/\/+$/, '')}${value}`
    : null;
}

function colours(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object') return null;
  const given = value as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [name, shape] of Object.entries(BRAND_VARIABLES)) {
    const colour = given[name];
    if (typeof colour !== 'string' || !shape.test(colour)) return null;
    out[name] = colour;
  }
  return out;
}

function materialColours(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object') return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.length || entries.length > MATERIAL_MAX) return null;
  const out: Record<string, string> = {};
  for (const [name, colour] of entries) {
    if (
      !MATERIAL_VARIABLE.test(name) ||
      typeof colour !== 'string' ||
      !HEX.test(colour)
    )
      return null;
    out[name] = colour;
  }
  return out;
}

/**
 * The API's brand answer, checked; `apiBase` turns its image paths into
 * URLs. Null when anything is wrong: the app then keeps the brand it has.
 */
export function readBrand(raw: unknown, apiBase: string): IPublicBrand | null {
  if (!raw || typeof raw !== 'object') return null;
  const given = raw as Record<string, unknown>;
  if (typeof given['default'] !== 'boolean') return null;
  if (given['default']) return ACHEVA_BRAND;

  const name = line(given['name'], 80);
  const colors = colours(given['colors']);
  if (!name || !colors) return null;
  const email =
    typeof given['supportEmail'] === 'string' &&
    EMAIL.test(given['supportEmail'])
      ? given['supportEmail']
      : null;
  const version = given['version'];
  return {
    default: false,
    name,
    shortName: line(given['shortName'], 40) ?? name,
    colors,
    material: materialColours(given['material']),
    logo: asset(given['logo'], apiBase),
    logoOnDark: asset(given['logoOnDark'], apiBase),
    icon: asset(given['icon'], apiBase),
    supportEmail: email,
    termsUrl: httpsLink(given['termsUrl']),
    privacyUrl: httpsLink(given['privacyUrl']),
    websiteUrl: httpsLink(given['websiteUrl']),
    showPoweredBy: given['showPoweredBy'] === true,
    version:
      typeof version === 'number' && Number.isInteger(version) && version >= 0
        ? version
        : 0,
  };
}

/** Where the brand of `host` is kept between visits (read by `brand-boot.js` too). */
export const brandCacheKey = (host: string): string =>
  `acheva-brand:${host.trim().toLowerCase()}`;

/** `#RRGGBB` mixed with `other`: `weight` 0.2 is 20% of `hex`. For charts and PDFs. */
export function mixHex(hex: string, other: string, weight: number): string {
  if (!HEX.test(hex) || !HEX.test(other)) return hex;
  const channel = (colour: string, at: number) =>
    parseInt(colour.slice(at, at + 2), 16);
  const mixed = [1, 3, 5].map((at) =>
    Math.round(channel(hex, at) * weight + channel(other, at) * (1 - weight))
      .toString(16)
      .padStart(2, '0')
  );
  return `#${mixed.join('')}`.toUpperCase();
}

/** Tailwind's blue steps as mixes of a partner's main colour: [weight, mixed with]. */
const PALETTE_STEPS: Readonly<
  Record<string, readonly [number, '#FFFFFF' | '#000000']>
> = {
  '50': [0.06, '#FFFFFF'],
  '100': [0.14, '#FFFFFF'],
  '200': [0.26, '#FFFFFF'],
  '300': [0.45, '#FFFFFF'],
  '400': [0.72, '#FFFFFF'],
  '500': [1, '#FFFFFF'],
  '600': [0.86, '#000000'],
  '700': [0.72, '#000000'],
  '800': [0.58, '#000000'],
  '900': [0.46, '#000000'],
  '950': [0.3, '#000000'],
};

/** The variables `paletteVariables` sets: Tailwind's blues, and the pictures' filter. */
export const PALETTE_VARIABLE_NAMES: readonly string[] = [
  ...Object.keys(PALETTE_STEPS).map((step) => `--color-blue-${step}`),
  '--brand-raster-filter',
];

/**
 * Tailwind's own blue (`text-blue-400`…), as tints and shades of a
 * partner's main colour, so the few places that use it follow the brand
 * too; and `--brand-raster-filter`, which turns the pictures drawn in
 * Acheva's blues to that colour (`rasterTint`). Acheva's addresses keep
 * Tailwind's blue and their pictures as drawn.
 */
export function paletteVariables(primary: string): Record<string, string> {
  const filter = rasterFilter(primary);
  return {
    ...Object.fromEntries(
      Object.entries(PALETTE_STEPS).map(([step, [weight, other]]) => [
        `--color-blue-${step}`,
        mixHex(primary, other, weight),
      ])
    ),
    ...(filter ? { '--brand-raster-filter': filter } : {}),
  };
}

/** Acheva's main colour (#2793FF) as a hue in degrees and an HSL saturation: what the pictures are drawn in. */
const ACHEVA_HUE = 210;
const ACHEVA_SATURATION = 1;

/**
 * How a picture drawn in Acheva's blues turns to a partner's colour (the
 * sign-in illustration, and the pictures inside an SVG such as the clock's
 * bells): its hue turned from Acheva's to the partner's, its saturation
 * scaled to the partner's. Whites and greys stay as they are. A picture
 * cannot be re-coloured shade by shade the way an SVG's own colours are;
 * this is the nearest change to the whole picture. The same two numbers
 * drive CSS (`rasterFilter`) and an SVG filter (`feColorMatrix`). Null for
 * a colour that is not `#RRGGBB`.
 */
export function rasterTint(
  primary: string
): { readonly hue: number; readonly saturation: number } | null {
  if (!HEX.test(primary)) return null;
  const [r, g, b] = [1, 3, 5].map(
    (at) => parseInt(primary.slice(at, at + 2), 16) / 255
  );
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const spread = max - min;
  const lightness = (max + min) / 2;
  const saturation =
    spread === 0 ? 0 : spread / (1 - Math.abs(2 * lightness - 1));
  let hue = 0;
  if (spread) {
    if (max === r) hue = ((g - b) / spread) * 60;
    else if (max === g) hue = ((b - r) / spread + 2) * 60;
    else hue = ((r - g) / spread + 4) * 60;
  }
  // The shortest turn, from -180° to 180°.
  const turn = (((Math.round(hue - ACHEVA_HUE) % 360) + 540) % 360) - 180 || 0;
  return {
    hue: turn,
    saturation: Math.round((saturation / ACHEVA_SATURATION) * 100) / 100,
  };
}

/** `rasterTint` as a CSS `filter`: `hue-rotate(150deg) saturate(0.66)` for #C62828. */
export function rasterFilter(primary: string): string | null {
  const tint = rasterTint(primary);
  return tint
    ? `hue-rotate(${tint.hue}deg) saturate(${tint.saturation})`
    : null;
}
