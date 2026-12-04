import { Injectable, signal } from '@angular/core';

/**
 * Below this width the staff portal is a phone app: bottom tabs, a compact
 * top bar, no sidebar (2026-11-30). Staff pages are dense, so tablets in
 * portrait get the app shell too; from 1000 px the desktop layout is
 * unchanged — it is what every existing harness was written against.
 */
export const COMPACT_QUERY = '(max-width: 999px)';

@Injectable({ providedIn: 'root' })
export class ViewportService {
  private readonly query = window.matchMedia(COMPACT_QUERY);
  readonly isMobile = signal(this.query.matches);

  /**
   * A page that needs the whole screen on a phone — an open conversation,
   * with its own header and composer — hides the top bar and the tab bar.
   */
  readonly hideChrome = signal(false);

  constructor() {
    this.query.addEventListener('change', (event) =>
      this.isMobile.set(event.matches)
    );
  }
}
