import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { setBrandNow } from './brand-now';
import {
  ACHEVA_BRAND,
  BRAND_VARIABLES,
  IPublicBrand,
  PALETTE_VARIABLE_NAMES,
  brandCacheKey,
  isAchevaHost,
  paletteVariables,
  readBrand,
} from './brand-rules';

interface IAppNames {
  /** After the brand's name in the tab: "Acheva Staff Portal". */
  readonly title: string;
  /** Under the icon on a phone's home screen. */
  readonly homeScreenTitle: (shortName: string) => string;
  /** Which app's manifest the API writes on a partner's address. */
  readonly manifestApp: 'staff' | 'student' | 'management';
  readonly favicon: string;
  readonly touchIcon: string;
  readonly manifest: string;
}

/** This app's names and files: the one part of this file that differs between the three apps. */
const APP: IAppNames = {
  title: 'Staff Portal',
  homeScreenTitle: (shortName) => `${shortName} Staff`,
  manifestApp: 'staff',
  favicon: '/favicon.ico',
  touchIcon: 'icons/app/apple-touch-icon.png',
  manifest: 'manifest.webmanifest',
};

/**
 * How long a first visit to a partner's address waits for its brand, with
 * the loading ring on screen. Long enough for a slow phone network; past it
 * the API is as good as unreachable, and the page shows Acheva's brand until
 * the partner's arrives.
 */
const FIRST_VISIT_WAIT_MS = 8000;

/** A brand request that fails is asked again after these pauses (a phone's first request often fails). */
const RETRY_AFTER_MS: readonly number[] = [1000, 2500];

/**
 * The brand this app wears (white-label §3): Acheva's on Acheva's
 * addresses, a partner's on the partner's. Everything brand-coloured reads
 * the CSS variables this sets on `<html>`; names, logos and links read the
 * signals. A hand-kept copy in the staff, student and management apps,
 * apart from `APP`.
 *
 * `load()` is the app initializer. Acheva's addresses need no request. A
 * partner's address paints its brand from the last visit at once and asks
 * the API again in the background; a first visit waits for the API some
 * seconds at most (`index.html` shows no logo and no colour meanwhile).
 */
@Injectable({ providedIn: 'root' })
export class BrandService {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);
  private readonly host = this.document.location?.hostname ?? '';
  /** With the port: the manifest names the exact address the app starts on. */
  private readonly address = this.document.location?.host ?? '';
  private materialSet: string[] = [];
  private lastAnswer: unknown = null;

  readonly brand = signal<IPublicBrand>(ACHEVA_BRAND);
  readonly isDefault = computed(() => this.brand().default);
  readonly name = computed(() => this.brand().name);
  readonly shortName = computed(() => this.brand().shortName);
  readonly logo = computed(() => this.brand().logo);
  readonly logoOnDark = computed(() => this.brand().logoOnDark);
  readonly icon = computed(() => this.brand().icon);
  readonly supportEmail = computed(() => this.brand().supportEmail);
  readonly termsUrl = computed(() => this.brand().termsUrl);
  readonly privacyUrl = computed(() => this.brand().privacyUrl);
  readonly showPoweredBy = computed(() => this.brand().showPoweredBy);
  readonly primary = computed(() => this.brand().colors['--brand-primary']);
  readonly secondary = computed(() => this.brand().colors['--brand-secondary']);
  readonly onPrimary = computed(
    () => this.brand().colors['--brand-on-primary']
  );

  load(): Promise<void> {
    if (isAchevaHost(this.host)) {
      this.use(ACHEVA_BRAND);
      return Promise.resolve();
    }
    // Sign-out clears local storage; put the brand back as the page goes,
    // so the next visit paints it at once.
    this.document.defaultView?.addEventListener('pagehide', () =>
      this.remember()
    );
    const cached = this.cached();
    this.use(cached ?? ACHEVA_BRAND, !cached);
    const answer = this.ask();
    if (cached) return Promise.resolve();
    return Promise.race([
      answer,
      new Promise<void>((done) => setTimeout(done, FIRST_VISIT_WAIT_MS)),
    ]);
  }

  private async ask(): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        const answer = await firstValueFrom(
          this.http.get<{ data?: unknown }>(
            `${environment.BASE_URL}/branding`,
            {
              params: { host: this.host },
              headers: new HttpHeaders({ 'X-Silent-Error': 'true' }),
            }
          )
        );
        const brand = readBrand(answer?.data, environment.BASE_URL);
        if (!brand) return;
        this.lastAnswer = answer.data;
        this.use(brand);
        this.remember();
        return;
      } catch {
        // No answer: keep the brand already on the page, and ask again.
        const pause = RETRY_AFTER_MS[attempt];
        if (pause === undefined) return;
        await new Promise((done) => setTimeout(done, pause));
      }
    }
  }

  private cached(): IPublicBrand | null {
    try {
      const stored = JSON.parse(
        localStorage.getItem(brandCacheKey(this.host)) ?? 'null'
      ) as { brand?: unknown } | null;
      const brand = readBrand(stored?.brand, environment.BASE_URL);
      if (brand) this.lastAnswer = stored?.brand;
      return brand;
    } catch {
      return null;
    }
  }

  private remember(): void {
    if (!this.lastAnswer) return;
    // `splash` is what `public/brand-boot.js` shows while the app loads.
    const splash = this.brand().default ? null : this.brand().icon;
    try {
      localStorage.setItem(
        brandCacheKey(this.host),
        JSON.stringify({ at: Date.now(), brand: this.lastAnswer, splash })
      );
    } catch {
      /* storage refused: the next visit asks again */
    }
  }

  /**
   * Put a brand on the page. `waiting`: a partner's address on its first
   * visit, before the API answers; nothing Acheva's is shown meanwhile.
   */
  private use(brand: IPublicBrand, waiting = false): void {
    this.brand.set(brand);
    setBrandNow(brand);
    const root = this.document.documentElement;
    for (const name of Object.keys(BRAND_VARIABLES)) {
      if (brand.default) root.style.removeProperty(name);
      else root.style.setProperty(name, brand.colors[name]);
    }
    const palette = brand.default
      ? {}
      : paletteVariables(brand.colors['--brand-primary']);
    for (const name of PALETTE_VARIABLE_NAMES) {
      if (palette[name]) root.style.setProperty(name, palette[name]);
      else root.style.removeProperty(name);
    }
    for (const name of this.materialSet) root.style.removeProperty(name);
    this.materialSet = brand.material ? Object.keys(brand.material) : [];
    for (const [name, colour] of Object.entries(brand.material ?? {}))
      root.style.setProperty(name, colour);

    if (waiting) return;
    this.document.title = `${brand.name} ${APP.title}`;
    this.meta(
      'apple-mobile-web-app-title',
      APP.homeScreenTitle(brand.shortName)
    );
    const icon = brand.default
      ? APP.favicon
      : (brand.icon ?? this.letterIcon(brand));
    this.link('icon', icon);
    this.link('apple-touch-icon', brand.default ? APP.touchIcon : icon);
    this.link(
      'manifest',
      brand.default
        ? APP.manifest
        : `${environment.BASE_URL}/branding/manifest?host=${encodeURIComponent(this.address)}&app=${APP.manifestApp}`
    );
  }

  private link(rel: string, href: string): void {
    let element = this.document.head.querySelector<HTMLLinkElement>(
      `link[rel="${rel}"]`
    );
    if (!element) {
      element = this.document.createElement('link');
      element.rel = rel;
      this.document.head.appendChild(element);
    }
    if (element.getAttribute('href') !== href) element.href = href;
  }

  private meta(name: string, content: string): void {
    let element = this.document.head.querySelector<HTMLMetaElement>(
      `meta[name="${name}"]`
    );
    if (!element) {
      element = this.document.createElement('meta');
      element.name = name;
      this.document.head.appendChild(element);
    }
    element.content = content;
  }

  /** A partner with no icon: its first letter on its colour. */
  private letterIcon(brand: IPublicBrand): string {
    const canvas = this.document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const context = canvas.getContext('2d');
    if (!context) return 'data:,';
    context.fillStyle = brand.colors['--brand-primary'];
    context.beginPath();
    context.roundRect(0, 0, 64, 64, 14);
    context.fill();
    context.fillStyle = brand.colors['--brand-on-primary'];
    context.font = '500 38px Rubik, Arial, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(brand.shortName.charAt(0).toUpperCase(), 32, 35);
    return canvas.toDataURL('image/png');
  }
}
