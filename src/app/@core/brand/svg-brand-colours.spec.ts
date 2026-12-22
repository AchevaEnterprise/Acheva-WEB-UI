import { brandSvg, brandSvgMarkup, SVG_BRAND_COLOURS } from './svg-brand-colours';
import {
  ACHEVA_BRAND,
  IPublicBrand,
  mixHex,
  paletteVariables,
  PALETTE_VARIABLE_NAMES,
  rasterFilter,
  rasterTint,
} from './brand-rules';
import { setBrandNow } from './brand-now';

const REDLINE: IPublicBrand = {
  ...ACHEVA_BRAND,
  default: false,
  name: 'Redline',
  shortName: 'Redline',
  colors: { ...ACHEVA_BRAND.colors, '--brand-primary': '#C62828', '--brand-secondary': '#EF9A9A' },
};

/** An SVG with one picture in it, drawn inline as the app draws its icons. */
function inlineSvg(): SVGSVGElement {
  const host = document.createElement('div');
  host.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:,"/><path fill="#2793FF"/></svg>';
  const svg = host.querySelector('svg');
  if (!svg) throw new Error('no svg');
  return svg;
}

describe('svg-brand-colours', () => {
  it('writes each blue as the CSS the inline icons have always used', () => {
    expect(SVG_BRAND_COLOURS).toEqual({
      '#0D3155': 'color-mix(in srgb, var(--brand-primary) 33.5%, #000)',
      '#0D5ADA': 'color-mix(in srgb, var(--brand-primary) 76.5%, #000)',
      '#134980': 'color-mix(in srgb, var(--brand-primary) 50%, #000)',
      '#207AD4': 'color-mix(in srgb, var(--brand-primary) 83%, #000)',
      '#2793FF': 'var(--brand-primary)',
      '#4982EB': 'color-mix(in srgb, var(--brand-primary) 94%, #fff)',
      '#749DED': 'color-mix(in srgb, var(--brand-secondary) 89%, #000)',
      '#77BBFF': 'var(--brand-secondary)',
      '#8FAFFF': 'color-mix(in srgb, var(--brand-primary) 59%, #fff)',
      '#93C9FF': 'color-mix(in srgb, var(--brand-primary) 50%, #fff)',
      '#B7DBFF': 'color-mix(in srgb, var(--brand-primary) 33.5%, #fff)',
      '#D4E9FF': 'color-mix(in srgb, var(--brand-primary) 20%, #fff)',
      '#D6E7FA': 'color-mix(in srgb, var(--brand-primary) 17.5%, #fff)',
      '#EDF6FF': 'color-mix(in srgb, var(--brand-primary) 8.5%, #fff)',
      '#F0F8FF': 'color-mix(in srgb, var(--brand-secondary) 11%, #fff)',
    });
  });

  it("turns an <img> SVG's blues into the brand's colours, whatever their case", () => {
    const markup = '<path fill="#2793ff" stroke="#77BBFF"/><stop stop-color="#D4E9FF"/><g style="fill:#207AD4"/>';
    expect(brandSvgMarkup(markup, '#C0392B', '#E67E22')).toBe(
      `<path fill="#C0392B" stroke="#E67E22"/><stop stop-color="${mixHex('#C0392B', '#FFFFFF', 0.2)}"/>` +
        `<g style="fill:${mixHex('#C0392B', '#000000', 0.83)}"/>`,
    );
  });

  it('leaves every other colour alone, and gives Acheva its own light blue back', () => {
    expect(brandSvgMarkup('<rect fill="#123456" stroke="#FFFFFF"/>', '#C0392B', '#E67E22')).toBe(
      '<rect fill="#123456" stroke="#FFFFFF"/>',
    );
    expect(brandSvgMarkup('<rect fill="#D4E9FF"/>', '#2793FF', '#77BBFF')).toBe('<rect fill="#D4E9FF"/>');
  });

  describe("pictures drawn in Acheva's blues", () => {
    afterEach(() => setBrandNow(ACHEVA_BRAND));

    it("turn from Acheva's hue to the partner's, at the partner's saturation", () => {
      expect(rasterTint('#C62828')).toEqual({ hue: 150, saturation: 0.66 });
      expect(rasterTint('#1B5E20')).toEqual({ hue: -86, saturation: 0.55 });
      expect(rasterTint('#E91E63')).toEqual({ hue: 130, saturation: 0.82 });
      // Acheva's own blue changes nothing; a grey takes every colour out.
      expect(rasterTint('#2793FF')).toEqual({ hue: 0, saturation: 1 });
      expect(rasterTint('#555555')?.saturation).toBe(0);
      expect(rasterTint('red')).toBeNull();
    });

    it("are a CSS filter beside Tailwind's blues on a partner's address", () => {
      expect(rasterFilter('#C62828')).toBe('hue-rotate(150deg) saturate(0.66)');
      expect(rasterFilter('#12345')).toBeNull();
      expect(PALETTE_VARIABLE_NAMES).toContain('--brand-raster-filter');
      expect(paletteVariables('#C62828')['--brand-raster-filter']).toBe('hue-rotate(150deg) saturate(0.66)');
    });

    it("are drawn through a filter of the <img> SVG's own, unless they have one", () => {
      const markup =
        '<svg width="63"><defs><image id="a" href="data:image/png;base64,AAAA"/>' +
        '<image id="b" filter="url(#mine)"/></defs><path fill="#2793FF"/></svg>';
      expect(brandSvgMarkup(markup, '#C62828', '#EF9A9A')).toBe(
        '<svg width="63"><filter id="brand-raster" color-interpolation-filters="sRGB">' +
          '<feColorMatrix type="hueRotate" values="150"/><feColorMatrix type="saturate" values="0.66"/></filter>' +
          '<defs><image filter="url(#brand-raster)" id="a" href="data:image/png;base64,AAAA"/>' +
          '<image id="b" filter="url(#mine)"/></defs><path fill="#C62828"/></svg>',
      );
      // No picture, no filter.
      expect(brandSvgMarkup('<svg><path fill="#123456"/></svg>', '#C62828', '#EF9A9A')).toBe(
        '<svg><path fill="#123456"/></svg>',
      );
    });

    it("in an inlined SVG get a filter of their own on a partner's address, one per SVG", () => {
      setBrandNow(REDLINE);
      const one = inlineSvg();
      const two = inlineSvg();
      brandSvg(one);
      brandSvg(two);
      const ids = [one, two].map((svg) => svg.querySelector('filter')?.id ?? '');
      expect(ids[0]).toMatch(/^brand-raster-\d+$/);
      expect(ids[1]).not.toBe(ids[0]);
      expect(one.querySelector('image')?.getAttribute('filter')).toBe(`url(#${ids[0]})`);
      expect(
        Array.from(one.querySelectorAll('feColorMatrix')).map((m) => [m.getAttribute('type'), m.getAttribute('values')]),
      ).toEqual([
        ['hueRotate', '150'],
        ['saturate', '0.66'],
      ]);
      // The SVG's own blue still follows the variable.
      expect(one.querySelector('path')?.getAttribute('style')).toContain('var(--brand-primary)');
    });

    it("in an inlined SVG are left as drawn on Acheva's addresses", () => {
      const svg = inlineSvg();
      brandSvg(svg);
      expect(svg.querySelector('filter')).toBeNull();
      expect(svg.querySelector('image')?.hasAttribute('filter')).toBeFalse();
    });
  });
});
