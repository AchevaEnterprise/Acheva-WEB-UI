import { brandNow } from './brand-now';
import { mixHex, rasterTint } from './brand-rules';

/**
 * Acheva's blues as drawn in the apps' SVG icons, and what each becomes on
 * a partner's address (white-label §3): the same mix of the partner's
 * colours that the colour is of Acheva's. Worked out once from every SVG in
 * the three apps (the theming codemod's fit); a hand-kept copy in the
 * staff, student and management apps.
 *
 * Only a partner's address re-colours anything: on Acheva's, every icon is
 * drawn exactly as its file says.
 */
type Mix = readonly [
  base: 'primary' | 'secondary',
  weight: number,
  other: '#FFFFFF' | '#000000' | null,
];

const MIXES: Readonly<Record<string, Mix>> = {
  '#0D3155': ['primary', 0.335, '#000000'],
  '#0D5ADA': ['primary', 0.765, '#000000'],
  '#134980': ['primary', 0.5, '#000000'],
  '#207AD4': ['primary', 0.83, '#000000'],
  '#2793FF': ['primary', 1, null],
  '#4982EB': ['primary', 0.94, '#FFFFFF'],
  '#749DED': ['secondary', 0.89, '#000000'],
  '#77BBFF': ['secondary', 1, null],
  '#8FAFFF': ['primary', 0.59, '#FFFFFF'],
  '#93C9FF': ['primary', 0.5, '#FFFFFF'],
  '#B7DBFF': ['primary', 0.335, '#FFFFFF'],
  '#D4E9FF': ['primary', 0.2, '#FFFFFF'],
  '#D6E7FA': ['primary', 0.175, '#FFFFFF'],
  '#EDF6FF': ['primary', 0.085, '#FFFFFF'],
  '#F0F8FF': ['secondary', 0.11, '#FFFFFF'],
};

const cssOf = ([base, weight, other]: Mix): string =>
  other === null
    ? `var(--brand-${base})`
    : `color-mix(in srgb, var(--brand-${base}) ${Number((weight * 100).toFixed(1))}%, ${other === '#FFFFFF' ? '#fff' : '#000'})`;

/** Each blue as CSS, for an SVG drawn inline: it reads the page's variables. */
export const SVG_BRAND_COLOURS: Readonly<Record<string, string>> =
  Object.fromEntries(
    Object.entries(MIXES).map(([hex, mix]) => [hex, cssOf(mix)])
  );

const PAINT = ['fill', 'stroke', 'stop-color', 'flood-color', 'lighting-color'];
const HEX = /#[0-9a-fA-F]{6}\b/g;

const recolour = (css: string): string =>
  css.replace(HEX, (hex) => SVG_BRAND_COLOURS[hex.toUpperCase()] ?? hex);

const SVG_NS = 'http://www.w3.org/2000/svg';
const RASTER_FILTER_ID = 'brand-raster';
/** One filter per inlined SVG, so two on a page never share an id. */
let inlineFilters = 0;

/**
 * The SVG filter that tints the pictures inside an SVG (`<image>`, drawn
 * in Acheva's blues: the clock's bells) to `primary`, as `rasterTint`
 * says. In sRGB, like CSS's `hue-rotate()`; an SVG filter rather than CSS
 * because every browser applies one to an `<image>`.
 */
function rasterFilterMarkup(id: string, primary: string): string {
  const tint = rasterTint(primary);
  if (!tint) return '';
  return (
    `<filter id="${id}" color-interpolation-filters="sRGB">` +
    `<feColorMatrix type="hueRotate" values="${tint.hue}"/>` +
    `<feColorMatrix type="saturate" values="${tint.saturation}"/></filter>`
  );
}

/** Give an inlined SVG's pictures the brand's tint (its own colours are `brandSvg`'s). */
function tintInlinePictures(root: Element): void {
  const pictures = Array.from(root.querySelectorAll('image')).filter(
    (picture) => !picture.hasAttribute('filter')
  );
  const brand = brandNow();
  const tint = brand.default
    ? null
    : rasterTint(brand.colors['--brand-primary']);
  if (!pictures.length || !tint) return;
  const owner = root.ownerDocument;
  inlineFilters += 1;
  const id = `${RASTER_FILTER_ID}-${inlineFilters}`;
  const filter = owner.createElementNS(SVG_NS, 'filter');
  filter.setAttribute('id', id);
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  for (const [type, values] of [
    ['hueRotate', tint.hue],
    ['saturate', tint.saturation],
  ] as const) {
    const matrix = owner.createElementNS(SVG_NS, 'feColorMatrix');
    matrix.setAttribute('type', type);
    matrix.setAttribute('values', String(values));
    filter.appendChild(matrix);
  }
  root.insertBefore(filter, root.firstChild);
  for (const picture of pictures) picture.setAttribute('filter', `url(#${id})`);
}

/**
 * Re-colour an inlined SVG, in place, so its Acheva blues follow the brand's
 * variables, and tint the pictures inside it. The tint is the brand's when
 * the SVG is drawn: a colour changed later reaches it at the next draw.
 */
export function brandSvg(root: Element): void {
  tintInlinePictures(root);
  for (const element of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const attribute of PAINT) {
      const value = element.getAttribute(attribute)?.trim().toUpperCase();
      const css = value ? SVG_BRAND_COLOURS[value] : undefined;
      if (!css) continue;
      (element as SVGElement).style.setProperty(attribute, css);
      element.removeAttribute(attribute);
    }
    const style = element.getAttribute('style');
    const restyled = style ? recolour(style) : style;
    if (style && restyled !== style)
      element.setAttribute('style', restyled as string);
    if (element.tagName.toLowerCase() === 'style' && element.textContent) {
      element.textContent = recolour(element.textContent);
    }
  }
}

/**
 * An SVG's markup with Acheva's blues turned into the brand's colours as
 * plain values, for an SVG drawn by `<img>`: that is a document of its own
 * and cannot read the page's variables. The pictures inside it are tinted
 * through a filter of its own (`rasterTint`).
 */
export function brandSvgMarkup(
  markup: string,
  primary: string,
  secondary: string
): string {
  const recoloured = markup.replace(HEX, (hex) => {
    const mix = MIXES[hex.toUpperCase()];
    if (!mix) return hex;
    const [base, weight, other] = mix;
    const colour = base === 'primary' ? primary : secondary;
    return other === null ? colour : mixHex(colour, other, weight);
  });
  const filter = /<image\b/i.test(recoloured)
    ? rasterFilterMarkup(RASTER_FILTER_ID, primary)
    : '';
  if (!filter) return recoloured;
  return recoloured
    .replace(/<svg\b[^>]*>/i, (open) => `${open}${filter}`)
    .replace(
      /<image\b(?![^>]*\sfilter=)/gi,
      `<image filter="url(#${RASTER_FILTER_ID})"`
    );
}

const svgDataUrl = (markup: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;

const drawn = new Map<string, Promise<string>>();

/**
 * What an `<img>` of an SVG file shows: the file itself on Acheva's
 * addresses (and anything that is not an SVG), the file in the brand's
 * colours on a partner's. Each file is read once per brand; one that cannot
 * be read is shown as it is.
 */
export function brandedSvgSrc(src: string): Promise<string> {
  const brand = brandNow();
  if (brand.default || !/\.svg(?:[?#]|$)/i.test(src))
    return Promise.resolve(src);
  const primary = brand.colors['--brand-primary'];
  const secondary = brand.colors['--brand-secondary'];
  const key = `${primary}${secondary} ${src}`;
  let found = drawn.get(key);
  if (!found) {
    found = fetch(src)
      .then((response) =>
        response.ok
          ? response.text()
          : Promise.reject(new Error(String(response.status)))
      )
      .then((markup) => svgDataUrl(brandSvgMarkup(markup, primary, secondary)))
      .catch(() => src);
    drawn.set(key, found);
  }
  return found;
}

/** An SVG held as a data URL, in the brand's colours on a partner's address. */
export function brandedSvgDataUrl(dataUrl: string): string {
  const brand = brandNow();
  const match =
    /^data:image\/svg\+xml(;base64)?(?:;charset=[\w-]+)?,(.*)$/s.exec(dataUrl);
  if (brand.default || !match) return dataUrl;
  try {
    const markup = match[1] ? atob(match[2]) : decodeURIComponent(match[2]);
    return svgDataUrl(
      brandSvgMarkup(
        markup,
        brand.colors['--brand-primary'],
        brand.colors['--brand-secondary']
      )
    );
  } catch {
    return dataUrl;
  }
}
