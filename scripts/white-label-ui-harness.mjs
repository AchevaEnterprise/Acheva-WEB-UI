/**
 * A partner's brand on the staff, student and management apps, as people
 * meet it (white-label §3; the user, 2026-12-21: "level 1 white labeling,
 * so they can add their logos, color themes"; 2026-12-22: "start
 * themeing").
 *
 * It stages a university of its own on the TEST database and lends it to a
 * partner made for the run, Redline: red (#C62828), a logo, an icon, terms
 * and privacy pages, and "Powered by Acheva" switched on. Then:
 *
 *   1. Acheva's own addresses (localhost) are Acheva's, as before: the
 *      title, the blue, the logo, no footer, and no brand request;
 *   2. the partner's address (`<slug>.localhost`) shows nothing of
 *      Acheva's while its brand is on the way: a neutral title, a grey ring;
 *   3. once the brand arrives, on every sign-in page and on the Head's, the
 *      student's and the DVC's pages, desktop and phone: the partner's name
 *      in the tab, its icon as the favicon, its manifest (192 and 512 px
 *      icons, its own start URL), its colours on every Material token and
 *      on Tailwind's blues, its logo, the footer with its links, Acheva
 *      named only in "Powered by Acheva", no Acheva logo fetched, and not
 *      one pixel in Acheva's blues;
 *   4. with "Powered by Acheva" off, Acheva is named nowhere;
 *   5. a returning visitor gets the remembered brand at once (its icon on
 *      the loading screen), then a colour the partner changed meanwhile.
 *
 * Pictures drawn in Acheva's blues count too: the sign-in illustration
 * (`images/auth/create-banner.png`) and the pictures inside an SVG (the
 * clock's bells) carry the partner's tint (`rasterTint`), and Acheva's
 * addresses show them as drawn.
 *
 *   WL_API=http://localhost:3100 WL_API_LOG=<that server's log> \
 *     npm run test:white-label-ui
 *
 * Needs the staff (:4200), student (:4201) and management (:4400) dev
 * servers; their :3000 calls go to the test API, which writes the
 * partner's invite to its log (EMAIL_DELIVERY=log). It refuses :3000 and a
 * database without e2e or test in its name, and removes everything it
 * made, the partner's stored images included. Screenshots of a failing
 * page go to screenshots/white-label/.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const backend = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url));
const mongoose = backend('mongoose');
const bcrypt = backend('bcryptjs');
const sharp = backend('sharp');

const API = (process.env.WL_API ?? 'http://localhost:3100').replace(/\/+$/, '');
const LOG = process.env.WL_API_LOG;
const DB = process.env.WL_DB ?? 'AchevaDB_e2e';
const ADMIN = process.env.WL_ADMIN ?? 'members@acheva.app';
const PASSWORD = process.env.WL_PASSWORD ?? 'Password8@';
const OWNER_PASSWORD = 'Brand-Console-7q!';
const SHOTS = new URL('../screenshots/white-label/', import.meta.url).pathname;
const STORAGE = new URL('../../acheva-nestjs/.storage-local/', import.meta.url).pathname;
const STAMP = Date.now().toString(36);
const SLUG = `wl-${STAMP}`;
const HOST = `${SLUG}.localhost`;
const DOMAIN = 'e2e.acheva.test';
const DESKTOP = { width: 1440, height: 950 };
const PHONE = { width: 390, height: 844 };
const RED = '#C62828';
const PINK = '#EF9A9A';
const PURPLE = '#6A1B9A';
const TERMS = 'https://example.com/terms';
const PRIVACY = 'https://example.com/privacy';
/** Acheva's own logo files (public/icons/logos/ in all three apps). */
const ACHEVA_LOGO = /\/icons\/logos\/(acheva-brand-logo|acheva-letter|company-name-logo)\.svg/;
/** The sign-in illustration: a picture drawn in Acheva's blues. */
const BANNER = 'img[src*="create-banner"]';

const APPS = {
  staff: {
    url: (process.env.WL_STAFF ?? 'http://localhost:4200').replace(/\/+$/, ''),
    login: '/auth/login',
    title: 'Staff Portal',
    manifestApp: 'staff',
    homeTitle: (short) => `${short} Staff`,
    keys: { token: 'token', refresh: 'refresh_token', account: 'active_account' },
    pages: { desktop: ['/dashboard', '/result-management', '/profile'], phone: ['/dashboard'] },
    phoneShell: 'app-bottom-nav',
  },
  student: {
    url: (process.env.WL_STUDENT ?? 'http://localhost:4201').replace(/\/+$/, ''),
    login: '/auth/login',
    title: 'Student Portal',
    manifestApp: 'student',
    homeTitle: (short) => short,
    keys: { token: 'token', refresh: 'refresh_token', account: 'active_account' },
    pages: { desktop: ['/dashboard', '/results'], phone: ['/dashboard'] },
    phoneShell: 'app-bottom-nav',
  },
  mgmt: {
    url: (process.env.WL_MGMT ?? 'http://localhost:4400').replace(/\/+$/, ''),
    login: '/login',
    title: 'Management',
    manifestApp: 'management',
    homeTitle: () => 'Management',
    keys: { token: 'acheva-mgmt-token', refresh: 'acheva-mgmt-refresh', account: 'acheva-mgmt-account' },
    pages: { desktop: ['/dashboard', '/results'], phone: ['/dashboard'] },
    phoneShell: 'nav.tabs',
  },
};
/** The same app on the partner's address. */
const partnerUrl = (app) => APPS[app].url.replace('//localhost', `//${HOST}`);

if (/:3000\b/.test(API)) {
  console.error('Refusing to run against :3000 — start a test API (AchevaDB_e2e) and set WL_API.');
  process.exit(2);
}
if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}
if (!LOG) {
  console.error('Set WL_API_LOG to the log of the server at WL_API (EMAIL_DELIVERY=log): the partner invite is read from it.');
  process.exit(2);
}
// Only a failing page leaves a screenshot, so a passing run leaves none.
rmSync(SHOTS, { recursive: true, force: true });
const saveShot = (name, png) => {
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}${name}.png`, png);
};

const env = readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url), 'utf8');
const uri = env
  .match(/^DATABASE_URI=(.*)$/m)[1]
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);

let passes = 0;
let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    passes += 1;
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
  return ok;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Ask until `fn` answers something truthy, or the time is up; the last answer either way. */
async function soon(fn, timeout = 20_000, every = 250) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch {
      // Not there yet.
    }
    await sleep(every);
  }
  return last;
}

const octet = () => 1 + Math.floor(Math.random() * 250);
const address = () => `10.${octet()}.${octet()}.${octet()}`;
async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': address(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  const message = Array.isArray(json.message) ? json.message.join(' ') : String(json.message ?? '');
  return { status: res.status, data: json.data, message };
}
const deviceKey = () => randomBytes(32).toString('base64url');
async function signIn(path, email, password = PASSWORD) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const r = await call('POST', path, { body: { email, password, deviceKey: deviceKey() } });
    if (r.status === 429) {
      console.log(`  (sign-in rate limit — waiting a minute before ${path})`);
      await sleep(61_000);
      continue;
    }
    if (!r.data?.accessToken) throw new Error(`sign-in ${path} → ${r.status} ${r.message}`);
    return r.data;
  }
  throw new Error(`sign-in ${path} kept hitting the rate limit`);
}

const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The invite link the API wrote to its log for `email`, after `offset` (characters). */
async function inviteLinkFor(email, offset) {
  const pattern = new RegExp(`partner invite for ${escapeRe(email)}: (\\S+)`, 'gi');
  for (let i = 0; i < 80; i += 1) {
    const found = [...plain(readFileSync(LOG, 'utf8').slice(offset)).matchAll(pattern)];
    if (found.length) return found.at(-1)[1];
    await sleep(250);
  }
  throw new Error(`no partner invite for ${email} in ${LOG}`);
}
async function upload(token, asset, bytes) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'image/png' }), `${asset}.png`);
  const res = await fetch(`${API}/partners/me/branding/${asset}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'X-Forwarded-For': address() },
    body: form,
  });
  const json = await res.json().catch(() => ({}));
  if (res.status >= 300) throw new Error(`upload ${asset} → ${res.status} ${json.message}`);
}

/**
 * Pixels in Acheva's blues and their tints: the brightest channel is blue,
 * the hue 200–222° (#2793FF and #77BBFF are 210°, Tailwind's blue-500 and
 * -600 217° and 221°), and the colour neither grey nor dark: the slate
 * and navy inks and the greys stay out. Tuned on screenshots of every page:
 * thousands on Acheva's, none on a partner's.
 */
async function achevaBlue(png) {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  let count = 0;
  let box = null;
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const max = Math.max(r, g, b);
    const spread = max - Math.min(r, g, b);
    if (max !== b || spread === 0) continue;
    const saturation = spread / max;
    if (!((saturation >= 0.3 && max >= 0.75) || (saturation >= 0.1 && max >= 0.95))) continue;
    const hue = 60 * ((r - g) / spread + 4);
    if (hue < 200 || hue > 222) continue;
    count += 1;
    const x = (i / info.channels) % info.width;
    const y = Math.floor(i / info.channels / info.width);
    box = box
      ? { x0: Math.min(box.x0, x), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x), y1: Math.max(box.y1, y) }
      : { x0: x, y0: y, x1: x, y1: y };
  }
  return { count, where: box ? `x ${box.x0}–${box.x1}, y ${box.y0}–${box.y1}` : '' };
}
const hueOf = (hex) => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
  if (!m) return null;
  const [r, g, b] = m.slice(1).map((part) => parseInt(part, 16) / 255);
  const max = Math.max(r, g, b);
  const spread = max - Math.min(r, g, b);
  if (!spread) return 0;
  const hue = max === r ? ((g - b) / spread) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  return (hue * 60 + 360) % 360;
};

/** What the loading screen showed as `brand-boot.js` filled it in (before the app starts). */
function watchSplash() {
  window.__splash = null;
  const observer = new MutationObserver(() => {
    const child = document.getElementById('boot-splash')?.firstElementChild;
    if (!child || window.__splash) return;
    window.__splash = {
      img: child.tagName === 'IMG' ? child.getAttribute('src') : null,
      ring: child.classList.contains('boot-ring'),
    };
    observer.disconnect();
  });
  observer.observe(document, { childList: true, subtree: true });
  document.addEventListener('DOMContentLoaded', () => observer.disconnect());
}

/** A session put into this origin's storage before the app reads it. */
const seedFor = (app, session) => {
  const { accessToken, refreshToken, ...account } = session;
  return {
    script: ([k, t, r, a]) => {
      try {
        localStorage.setItem(k.token, t);
        localStorage.setItem(k.refresh, r);
        localStorage.setItem(k.account, a);
      } catch {
        // A frame with no storage of its own; the app's frame has it.
      }
    },
    args: [APPS[app].keys, accessToken, refreshToken ?? accessToken, JSON.stringify({ ...account, detailsRequired: false })],
  };
};

let browser;
const pageErrors = [];
/** `options.hold`: hold each brand answer back this many ms (it can change while the context lives). */
async function newContext({ viewport = DESKTOP, seed = null, options = {} } = {}) {
  const phone = viewport.width < 768;
  const ctx = await browser.newContext({
    viewport,
    reducedMotion: 'reduce',
    ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : {}),
  });
  // Routing also turns the HTTP cache off, so every request below is a real one.
  await ctx.route(/^http:\/\/localhost:3000\//, async (route) => {
    const url = route.request().url().replace('http://localhost:3000', API);
    if (options.hold && /\/branding\?/.test(url)) await sleep(options.hold);
    await route.continue({ url }).catch(() => undefined);
  });
  if (seed) await ctx.addInitScript(seed.script, seed.args);
  await ctx.addInitScript(watchSplash);
  return ctx;
}
/** A page with a log of the logo and brand requests it makes. */
async function openPage(ctx, label) {
  const page = await ctx.newPage();
  const log = { achevaLogos: [], brandAssets: [], brandAsks: 0 };
  page.on('request', (req) => {
    const url = req.url();
    if (ACHEVA_LOGO.test(url)) log.achevaLogos.push(url.replace(/^https?:\/\/[^/]+/, ''));
    if (/\/branding\/assets\//.test(url)) log.brandAssets.push(url.replace(/^https?:\/\/[^/]+/, ''));
    if (/\/branding\?/.test(url)) log.brandAsks += 1;
  });
  page.on('pageerror', (error) => pageErrors.push(`${label}: ${String(error).slice(0, 200)}`));
  return { page, log };
}
const pathOf = (page, base) => page.url().replace(base, '').split('?')[0];

/** Fonts, skeletons and images done, then a moment for the last paint. */
async function settle(page) {
  await page.evaluate(() => document.fonts?.ready).catch(() => undefined);
  await soon(
    async () =>
      (await page.locator('app-skeleton, app-skeleton-table, mat-spinner, mat-progress-spinner, .skeleton').count()) === 0,
    15_000,
    300,
  );
  await page
    .waitForFunction(() => [...document.images].every((img) => img.complete), null, { timeout: 10_000 })
    .catch(() => undefined);
  await sleep(1000);
}
const titled = (page, title, timeout = 20_000) =>
  page.waitForFunction((t) => document.title === t, title, { timeout }).then(() => true, () => false);

/** The tab, the brand on `<html>`, the logos and the footer, as the page has them now. */
const headOf = (page) =>
  page.evaluate(() => {
    const root = document.documentElement;
    const css = getComputedStyle(root);
    const attr = (selector, name) => document.querySelector(selector)?.getAttribute(name) ?? null;
    const visible = (el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    const inline = Array.from({ length: root.style.length }, (_, i) => root.style[i]);
    const footer = document.querySelector('.brand-footer');
    return {
      title: document.title,
      icon: attr('link[rel~="icon"]', 'href'),
      touchIcon: attr('link[rel="apple-touch-icon"]', 'href'),
      manifest: document.querySelector('link[rel="manifest"]')?.href ?? null,
      homeTitle: attr('meta[name="apple-mobile-web-app-title"]', 'content'),
      primary: css.getPropertyValue('--brand-primary').trim(),
      blue600: css.getPropertyValue('--color-blue-600').trim(),
      material: Object.fromEntries(
        inline.filter((name) => name.startsWith('--mat-sys-')).map((name) => [name, root.style.getPropertyValue(name).trim()]),
      ),
      brandLogos: [...document.querySelectorAll('app-brand-logo img')]
        .filter(visible)
        .map((img) => ({ src: img.getAttribute('src') ?? '', loaded: img.complete && img.naturalWidth > 0 })),
      brandLogoHosts: document.querySelectorAll('app-brand-logo').length,
      footer: footer
        ? {
            visible: visible(footer),
            text: footer.textContent.replace(/\s+/g, ' ').trim(),
            links: [...footer.querySelectorAll('a')].map((a) => ({
              text: a.textContent.trim(),
              href: a.getAttribute('href'),
              rel: a.getAttribute('rel') ?? '',
            })),
          }
        : null,
      splash: window.__splash ?? null,
    };
  });

/**
 * Every place the page names Acheva, but "Powered by Acheva" (text, and
 * what a screen reader or a tooltip reads). The run's own email addresses
 * (`…@e2e.acheva.test`, on the profile page) are not a mention.
 */
const achevaNamed = (page) =>
  page.evaluate((domain) => {
    const found = [];
    const ours = new RegExp(`[\\w.+-]+@${domain.replace(/\./g, '\\.')}`, 'gi');
    const visible = (el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    for (const line of document.body.innerText.split('\n')) {
      if (/acheva/i.test(line.replace(ours, '').replace(/powered by acheva/gi, ''))) found.push(line.trim().slice(0, 120));
    }
    for (const el of document.querySelectorAll('[alt], [title], [aria-label], [placeholder]')) {
      if (!visible(el)) continue;
      for (const name of ['alt', 'title', 'aria-label', 'placeholder']) {
        const value = el.getAttribute(name);
        if (value && /acheva/i.test(value)) found.push(`${name}="${value.slice(0, 80)}"`);
      }
    }
    if (/acheva/i.test(document.title)) found.push(`the tab "${document.title}"`);
    return found;
  }, DOMAIN);
const poweredByShown = (page) =>
  page.evaluate(() => /powered by/i.test(document.body.innerText));

/** The page's pixels in Acheva's blues; `keep()` saves the screenshot (a failing page). */
async function bluePixels(page, name) {
  const png = await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' });
  const result = await achevaBlue(png);
  return { ...result, keep: () => saveShot(name, png) };
}
/**
 * The pictures on the page: the illustration's CSS filter, and how many
 * pictures inside SVGs there are and how many are drawn through a filter
 * (inlined SVGs in the staff app, `<img>` SVGs in the others).
 */
const picturesOf = (page) =>
  page.evaluate((bannerSelector) => {
    const banner = document.querySelector(bannerSelector);
    const out = { banner: banner ? getComputedStyle(banner).filter : null, inSvg: 0, tinted: 0 };
    for (const image of document.querySelectorAll('svg image')) {
      out.inSvg += 1;
      const ref = /^url\(#([^)]+)\)$/.exec(image.getAttribute('filter') ?? '')?.[1];
      if (ref && document.getElementById(ref)?.tagName.toLowerCase() === 'filter') out.tinted += 1;
    }
    for (const img of document.querySelectorAll('img[src^="data:image/svg+xml"]')) {
      const markup = decodeURIComponent((img.getAttribute('src') ?? '').replace(/^data:image\/svg\+xml(;[\w=-]+)*,/, ''));
      out.inSvg += (markup.match(/<image\b/g) ?? []).length;
      if (/<filter id="brand-raster"/.test(markup)) out.tinted += (markup.match(/<image filter="url\(#brand-raster\)"/g) ?? []).length;
    }
    return out;
  }, BANNER);
const shotOnFail = async (ok, page, name) => {
  if (!ok) saveShot(name, await page.screenshot({ fullPage: true }).catch(() => Buffer.alloc(0)));
  return ok;
};

await mongoose.connect(uri, { serverSelectionTimeoutMS: 30_000 });
const db = mongoose.connection.db;
const { ObjectId } = mongoose.Types;
const staged = { school: null, faculty: null, department: null, lecturers: [], students: [], management: [], partner: null };

try {
  // ── A university of the run's own, lent to a partner of the run's own ─────
  const acheva = await db.collection('partners').findOne({ isDefault: true });
  if (!acheva) throw new Error("Acheva's own partner is missing: start the API once so its migration runs.");
  const now = new Date();
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const tag = STAMP.toUpperCase();
  staged.school = new ObjectId();
  await db.collection('schools').insertOne({
    _id: staged.school, name: `Brand Test University ${STAMP}`, acronym: `WL${tag.slice(-4)}`, address: 'Nowhere',
    isActive: true, partner: acheva._id, createdAt: now, updatedAt: now,
  });
  staged.faculty = new ObjectId();
  await db.collection('faculties').insertOne({
    _id: staged.faculty, name: `Faculty of Colour ${tag}`, code: `F${tag}`.slice(0, 8), school: staged.school,
    isActive: true, createdAt: now, updatedAt: now,
  });
  staged.department = new ObjectId();
  await db.collection('departments').insertOne({
    _id: staged.department, name: `Department of Colour ${tag}`, code: `D${tag}`.slice(0, 8), faculty: staged.faculty,
    levelCount: 4, isActive: true, options: [], createdAt: now, updatedAt: now,
  });
  const hodEmail = `wl.hod.${STAMP}@${DOMAIN}`;
  const hodId = new ObjectId();
  await db.collection('lecturers').insertOne({
    // A title too: a Head without one is held at sign-in (2026-12-08).
    _id: hodId, titles: ['Dr.'], firstname: 'Ngozi', lastname: 'Colour', email: hodEmail, password: passwordHash,
    faculty: staged.faculty, department: staged.department, school: staged.school, emailVerified: true, isActive: true,
    role: 'HOD', otherRoles: [], accountType: 'LECTURER', assignedLevel: 'NONE', assignedLevelAdmissionYear: null,
    accessLevel: 'HOD', extraYearIntakes: [], setFollowedSession: null, refreshTokens: [], createdAt: now, updatedAt: now,
  });
  staged.lecturers.push(hodId);
  const studentEmail = `wl.student.${STAMP}@${DOMAIN}`;
  const studentId = new ObjectId();
  await db.collection('students').insertOne({
    _id: studentId, fullName: 'Ada Colour', registrationNumber: `WL${tag}`, email: studentEmail, password: passwordHash,
    admissionYear: '2025', level: '100', department: staged.department, faculty: staged.faculty, school: staged.school,
    emailVerified: true, isActive: true, accountType: 'STUDENT', academicStanding: 'IN_PROGRAMME', extraYear: 0,
    transferredFrom: [], sex: 'FEMALE', dateOfBirth: new Date('2006-02-03'), nationality: 'Nigerian', stateOfOrigin: 'Imo',
    modeOfEntry: 'UTME', programmeOption: null, programmeOptionId: null, paymentHolds: [], refreshTokens: [],
    createdAt: now, updatedAt: now,
  });
  staged.students.push(studentId);
  await db.collection('schoolsettings').insertOne({
    school: staged.school, activeSession: '2025/2026', activeSemester: '1ST SEMESTER', registrationGraceDays: 14,
    registrationDeadline: null, registrationGate: 'AUTO', createdAt: now, updatedAt: now,
  });

  const admin = (await signIn('/auth/admins/login', ADMIN)).accessToken;
  let prefix;
  do {
    prefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
  } while (prefix === 'ACV' || (await db.collection('partners').findOne({ serialPrefix: prefix })));
  const ownerEmail = `wl.owner.${STAMP}@${DOMAIN}`;
  const logOffset = readFileSync(LOG, 'utf8').length;
  const created = await call('POST', '/partners/admin', {
    token: admin,
    body: {
      name: `Redline Education ${STAMP}`, brandName: 'Redline', slug: SLUG, serialPrefix: prefix,
      teamEmailDomains: [DOMAIN], ownerEmail, achevaNote: 'white-label-ui harness',
    },
  });
  if (created.status >= 300) throw new Error(`create partner → ${created.status} ${created.message}`);
  staged.partner = new ObjectId(created.data.id);

  // The owner joins from the emailed invite and puts the brand on.
  const fragment = new URLSearchParams(new URL(await inviteLinkFor(ownerEmail, logOffset)).hash.slice(1));
  const registered = await call('POST', '/auth/partners/register', {
    body: {
      token: fragment.get('token'), email: fragment.get('email'), firstname: 'Rita', lastname: 'Redline',
      password: OWNER_PASSWORD, confirmPassword: OWNER_PASSWORD, deviceKey: deviceKey(),
    },
  });
  if (registered.status >= 300) throw new Error(`owner register → ${registered.status} ${registered.message}`);
  const ownerToken = async () => (await signIn('/auth/partners/login', ownerEmail, OWNER_PASSWORD)).accessToken;
  /** The partner's colours, through its console as its team sets them. */
  const setColours = async (primary, secondary) => {
    const owner = await ownerToken();
    const current = await call('GET', '/partners/me/branding', { token: owner });
    const patched = await call('PATCH', '/partners/me/branding', {
      token: owner,
      body: {
        name: 'Redline', shortName: 'Redline', primary, secondary, termsUrl: TERMS, privacyUrl: PRIVACY,
        version: current.data?.version ?? current.data?.branding?.version ?? 1,
      },
    });
    if (patched.status >= 300) throw new Error(`branding → ${patched.status} ${patched.message}`);
    return owner;
  };
  const owner = await setColours(RED, PINK);
  const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="300">
    <rect x="0" y="40" width="220" height="220" rx="48" fill="${RED}"/>
    <path d="M70 90h70a40 40 0 0 1 0 80h-70z M70 170l80 60" stroke="#fff" stroke-width="22" fill="none" stroke-linecap="round"/>
    <text x="260" y="200" font-family="Helvetica, Arial, sans-serif" font-size="150" fill="#7F1D1D">Redline</text>
  </svg>`;
  const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">
    <rect width="512" height="512" rx="110" fill="${RED}"/>
    <path d="M160 130h130a80 80 0 0 1 0 160h-130z M160 290l150 110" stroke="#fff" stroke-width="44" fill="none" stroke-linecap="round"/>
  </svg>`;
  await upload(owner, 'logo', await sharp(Buffer.from(logoSvg)).png().toBuffer());
  await upload(owner, 'icon', await sharp(Buffer.from(iconSvg)).png().toBuffer());
  const setPoweredBy = async (on) => {
    const r = await call('PATCH', `/partners/admin/${staged.partner}`, { token: admin, body: { showPoweredBy: on } });
    if (r.status >= 300) throw new Error(`showPoweredBy → ${r.status} ${r.message}`);
  };
  await setPoweredBy(true);
  const lent = await call('POST', `/partners/admin/${staged.partner}/universities`, { token: admin, body: { schoolId: String(staged.school) } });
  if (lent.status >= 300) throw new Error(`lend the university → ${lent.status} ${lent.message}`);

  // The university's DVC, appointed by Acheva and joined from the invite.
  const dvcEmail = `wl.dvc.${STAMP}@${DOMAIN}`;
  const invite = await call('POST', '/management/admin/invites', { token: admin, body: { school: String(staged.school), office: 'DVC', email: dvcEmail } });
  if (invite.status >= 300) throw new Error(`invite the DVC → ${invite.status} ${invite.message}`);
  const dvcJoined = await call('POST', '/auth/management/register', {
    body: {
      token: new URL(invite.data.inviteLink).searchParams.get('token'), email: dvcEmail, titles: ['Prof.'],
      firstname: 'Chidi', lastname: 'Colour', password: PASSWORD, confirmPassword: PASSWORD, deviceKey: deviceKey(),
    },
  });
  if (dvcJoined.status >= 300) throw new Error(`DVC register → ${dvcJoined.status} ${dvcJoined.message}`);
  const dvcUser = await db.collection('managementusers').findOne({ email: dvcEmail });
  if (dvcUser) staged.management.push(dvcUser._id);
  const sessions = {
    staff: await signIn('/auth/lecturers/signin', hodEmail),
    student: await signIn('/auth/students/signin', studentEmail),
    mgmt: dvcJoined.data?.accessToken ? dvcJoined.data : await signIn('/auth/management/login', dvcEmail),
  };

  const publicBrand = async () => (await call('GET', `/branding?host=${encodeURIComponent(HOST)}`)).data;
  const brand = await publicBrand();
  check(
    "the API answers the partner's address with its brand",
    brand && !brand.default && brand.name === 'Redline' && brand.colors?.['--brand-primary'] === RED && Boolean(brand.logo && brand.icon),
    JSON.stringify({ name: brand?.name, primary: brand?.colors?.['--brand-primary'], logo: brand?.logo, icon: brand?.icon }),
  );
  const materialFromApi = brand?.material ?? {};
  check('…with its Material colour tokens', Object.keys(materialFromApi).length >= 30, `${Object.keys(materialFromApi).length} tokens`);
  const assetPath = `/branding/assets/${SLUG}/`;

  browser = await chromium.launch();

  // ── 1. Acheva's own addresses: Acheva's, as before ────────────────────────
  const acheva600 = {};
  for (const [app, def] of Object.entries(APPS)) {
    const ctx = await newContext();
    const { page, log } = await openPage(ctx, `${app} on Acheva's address`);
    await page.goto(`${def.url}${def.login}`, { waitUntil: 'domcontentloaded' });
    await titled(page, `Acheva ${def.title}`);
    await settle(page);
    const head = await headOf(page);
    acheva600[app] = head.blue600;
    const label = `${app}, Acheva's address, sign-in`;
    check(`${label}: the tab reads "Acheva ${def.title}"`, head.title === `Acheva ${def.title}`, head.title);
    check(`${label}: Acheva's blue`, head.primary.toUpperCase() === '#2793FF', head.primary);
    check(
      `${label}: Acheva's logo, nothing of a partner's`,
      log.achevaLogos.length > 0 && head.brandLogoHosts === 0 && log.brandAssets.length === 0,
      `${log.achevaLogos.length} Acheva logo requests, ${head.brandLogoHosts} partner logos, ${log.brandAssets.join(', ')}`,
    );
    check(`${label}: no footer`, head.footer === null, head.footer?.text);
    check(`${label}: no brand request`, log.brandAsks === 0, `${log.brandAsks} requests`);
    check(
      `${label}: the app's own favicon and manifest`,
      !/branding/.test(head.icon ?? '') && /manifest\.webmanifest$/.test(head.manifest ?? ''),
      `${head.icon} · ${head.manifest}`,
    );
    check(
      `${label}: the loading screen showed ${app === 'mgmt' ? 'nothing, as it always has' : "Acheva's mark"}`,
      app === 'mgmt' ? head.splash === null : /acheva-letter/.test(head.splash?.img ?? ''),
      JSON.stringify(head.splash),
    );
    const pictures = await picturesOf(page);
    check(
      `${label}: the pictures as drawn (no filter on the illustration or inside an SVG)`,
      pictures.banner === 'none' && pictures.tinted === 0,
      JSON.stringify(pictures),
    );
    const blue = await bluePixels(page, `acheva-${app}-sign-in`);
    check(`${label}: the pixel count sees Acheva's blues (${blue.count})`, blue.count > 1000, blue.where);
    await ctx.close();

    const inCtx = await newContext({ seed: seedFor(app, sessions[app]) });
    const signedIn = await openPage(inCtx, `${app} signed in on Acheva's address`);
    await signedIn.page.goto(`${def.url}/dashboard`, { waitUntil: 'domcontentloaded' });
    await titled(signedIn.page, `Acheva ${def.title}`);
    await settle(signedIn.page);
    const inHead = await headOf(signedIn.page);
    const inLabel = `${app}, Acheva's address, /dashboard`;
    check(
      `${inLabel}: Acheva's tab, blue and logo`,
      pathOf(signedIn.page, def.url) === '/dashboard' && inHead.title === `Acheva ${def.title}` &&
        inHead.primary.toUpperCase() === '#2793FF' && inHead.brandLogoHosts === 0 && signedIn.log.brandAssets.length === 0,
      `${pathOf(signedIn.page, def.url)} · ${inHead.title} · ${inHead.primary} · ${inHead.brandLogoHosts} partner logos`,
    );
    const inBlue = await bluePixels(signedIn.page, `acheva-${app}-dashboard`);
    check(`${inLabel}: the pixel count sees Acheva's blues (${inBlue.count})`, inBlue.count > 1000, inBlue.where);
    await inCtx.close();
  }

  // ── 2–3. The partner's address, signed out: the sign-in pages ─────────────
  for (const [app, def] of Object.entries(APPS)) {
    for (const [kind, viewport] of [['desktop', DESKTOP], ['phone', PHONE]]) {
      const label = `${app}, ${kind}, partner's sign-in`;
      // A first visit, the brand held back 1.5 s so the wait can be seen.
      const options = { hold: 1500 };
      const ctx = await newContext({ viewport, options });
      const { page, log } = await openPage(ctx, label);
      await page.goto(`${partnerUrl(app)}${def.login}`, { waitUntil: 'domcontentloaded' });
      await sleep(400);
      const early = await page.evaluate(() => ({
        title: document.title,
        splash: window.__splash ?? null,
        waiting: Boolean(document.getElementById('boot-splash')),
      }));
      check(
        `${label}: while the brand is on the way, a neutral tab ("${def.title}") and a grey ring`,
        early.waiting && early.title === def.title && early.splash?.ring === true && !early.splash?.img,
        JSON.stringify(early),
      );
      const waitingBlue = await achevaBlue(await page.screenshot({ animations: 'disabled' }));
      check(`${label}: …and no pixel in Acheva's blues while it waits`, waitingBlue.count === 0, `${waitingBlue.count} at ${waitingBlue.where}`);

      const arrived = await titled(page, `Redline ${def.title}`);
      await settle(page);
      const head = await headOf(page);
      check(`${label}: the tab reads "Redline ${def.title}"`, arrived && head.title === `Redline ${def.title}`, head.title);
      check(
        `${label}: the partner's icon as the favicon and the home-screen icon`,
        (head.icon ?? '').includes(`${assetPath}icon`) && head.touchIcon === head.icon,
        `${head.icon} · ${head.touchIcon}`,
      );
      check(`${label}: the home-screen title "${def.homeTitle('Redline')}"`, head.homeTitle === def.homeTitle('Redline'), head.homeTitle);
      check(
        `${label}: the manifest is the API's, for this address and app`,
        (head.manifest ?? '').includes('/branding/manifest?') &&
          (head.manifest ?? '').includes(`host=${encodeURIComponent(new URL(partnerUrl(app)).host)}`) &&
          (head.manifest ?? '').includes(`app=${def.manifestApp}`),
        head.manifest,
      );
      check(`${label}: the partner's colour on --brand-primary`, head.primary.toUpperCase() === RED, head.primary);
      const wrongTokens = Object.entries(materialFromApi).filter(
        ([name, value]) => (head.material[name] ?? '').toUpperCase() !== String(value).toUpperCase(),
      );
      check(
        `${label}: every Material colour token is the partner's (${Object.keys(materialFromApi).length})`,
        wrongTokens.length === 0,
        wrongTokens.slice(0, 3).map(([name, value]) => `${name} ${head.material[name] ?? 'unset'} ≠ ${value}`).join(', '),
      );
      const hue600 = hueOf(head.blue600);
      check(
        `${label}: Tailwind's blues follow the partner (blue-600 ${head.blue600})`,
        head.blue600 !== acheva600[app] && hue600 !== null && (hue600 < 180 || hue600 > 260),
        `${head.blue600} (Acheva's ${acheva600[app]})`,
      );
      check(
        `${label}: the partner's logo shows`,
        head.brandLogos.length > 0 && head.brandLogos.every((logo) => logo.loaded && logo.src.includes(assetPath)),
        JSON.stringify(head.brandLogos),
      );
      const links = head.footer?.links ?? [];
      check(
        `${label}: the footer links its terms and privacy pages, and says "Powered by Acheva"`,
        head.footer?.visible === true &&
          links.some((a) => a.text === 'Terms' && a.href === TERMS && /noopener/.test(a.rel)) &&
          links.some((a) => a.text === 'Privacy' && a.href === PRIVACY && /noopener/.test(a.rel)) &&
          /Powered by Acheva/.test(head.footer?.text ?? ''),
        JSON.stringify(head.footer),
      );
      const named = await achevaNamed(page);
      check(`${label}: Acheva named only in "Powered by Acheva"`, named.length === 0, named.join(' | '));
      check(`${label}: no Acheva logo fetched`, log.achevaLogos.length === 0, log.achevaLogos.join(', '));

      if (kind === 'desktop') {
        const pictures = await picturesOf(page);
        check(
          `${label}: the illustration and the pictures inside its SVGs carry the partner's tint`,
          pictures.banner === 'hue-rotate(150deg) saturate(0.66)' && pictures.inSvg > 0 && pictures.tinted === pictures.inSvg,
          JSON.stringify(pictures),
        );
      }
      const blue = await bluePixels(page, `partner-${app}-${kind}-sign-in`);
      if (!check(`${label}: no pixel in Acheva's blues`, blue.count === 0, `${blue.count} at ${blue.where}`)) blue.keep();

      // The manifest as a browser installing the app reads it (once per app).
      if (kind === 'desktop') {
        const manifest = await page.evaluate(async (href) => {
          const res = await fetch(href, { mode: 'cors', credentials: 'omit' });
          return { status: res.status, type: res.headers.get('content-type'), json: await res.json().catch(() => null) };
        }, head.manifest);
        const origin = partnerUrl(app);
        const m = manifest.json ?? {};
        check(
          `${app}: the page reads its manifest (the partner's names, its own start address)`,
          manifest.status === 200 && /manifest\+json/.test(manifest.type ?? '') && /Redline/.test(m.name ?? '') &&
            m.start_url === `${origin}/dashboard` && m.scope === `${origin}/`,
          JSON.stringify({ status: manifest.status, type: manifest.type, name: m.name, start: m.start_url, scope: m.scope }),
        );
        const sizes = [];
        for (const icon of m.icons ?? []) {
          const res = await fetch(new URL(icon.src, API));
          const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata().catch(() => ({}));
          sizes.push(`${icon.sizes}=${meta.width}x${meta.height} ${res.headers.get('content-type')}`);
        }
        check(
          `${app}: …its icons are the partner's, drawn at 192 and 512 px`,
          sizes.length === 2 && sizes.includes('192x192=192x192 image/png') && sizes.includes('512x512=512x512 image/png') &&
            (m.icons ?? []).every((icon) => icon.src.startsWith(assetPath)),
          sizes.join(', '),
        );
      }
      await ctx.close();
    }
  }

  // ── 3. The partner's address, signed in ───────────────────────────────────
  for (const [app, def] of Object.entries(APPS)) {
    for (const [kind, viewport] of [['desktop', DESKTOP], ['phone', PHONE]]) {
      const ctx = await newContext({ viewport, seed: seedFor(app, sessions[app]) });
      const { page, log } = await openPage(ctx, `${app}, ${kind}, signed in on the partner's address`);
      for (const path of def.pages[kind]) {
        const label = `${app}, ${kind}, partner's ${path}`;
        log.achevaLogos.length = 0;
        await page.goto(`${partnerUrl(app)}${path}`, { waitUntil: 'domcontentloaded' });
        const arrived = await titled(page, `Redline ${def.title}`);
        // The shell draws once the route's guards have answered.
        await page
          .locator(kind === 'desktop' ? 'app-brand-logo img' : def.phoneShell)
          .first()
          .waitFor({ state: 'visible', timeout: 20_000 })
          .catch(() => undefined);
        await settle(page);
        const head = await headOf(page);
        check(
          `${label}: the page opens in the partner's name and colour`,
          pathOf(page, partnerUrl(app)) === path && arrived && head.primary.toUpperCase() === RED,
          `${pathOf(page, partnerUrl(app))} · ${head.title} · ${head.primary}`,
        );
        if (kind === 'desktop') {
          check(
            `${label}: the partner's mark in the menu`,
            head.brandLogos.length > 0 && head.brandLogos.every((logo) => logo.loaded && logo.src.includes(assetPath)),
            JSON.stringify(head.brandLogos),
          );
        }
        const named = await achevaNamed(page);
        check(`${label}: Acheva named nowhere`, named.length === 0, named.join(' | '));
        check(`${label}: no Acheva logo fetched`, log.achevaLogos.length === 0, log.achevaLogos.join(', '));
        const blue = await bluePixels(page, `partner-${app}-${kind}${path.replace(/\//g, '-')}`);
        if (!check(`${label}: no pixel in Acheva's blues`, blue.count === 0, `${blue.count} at ${blue.where}`)) blue.keep();
      }
      await ctx.close();
    }
  }

  // ── 4. "Powered by Acheva" off: Acheva is named nowhere ───────────────────
  await setPoweredBy(false);
  check('Powered by off: the API stops saying it', (await publicBrand())?.showPoweredBy === false);
  for (const [app, def] of Object.entries(APPS)) {
    const label = `${app}, Powered by off, partner's sign-in`;
    const ctx = await newContext();
    const { page } = await openPage(ctx, label);
    await page.goto(`${partnerUrl(app)}${def.login}`, { waitUntil: 'domcontentloaded' });
    await titled(page, `Redline ${def.title}`);
    await settle(page);
    const head = await headOf(page);
    const links = (head.footer?.links ?? []).map((a) => a.text).join(' ');
    check(
      `${label}: the footer keeps Terms and Privacy, and drops "Powered by"`,
      links === 'Terms Privacy' && !(await poweredByShown(page)),
      head.footer?.text,
    );
    const named = await achevaNamed(page);
    const anywhere = await page.evaluate(() => /acheva/i.test(document.body.innerText));
    await shotOnFail(
      check(`${label}: Acheva named nowhere`, named.length === 0 && !anywhere, named.join(' | ')),
      page,
      `powered-off-${app}`,
    );
    await ctx.close();
  }
  await setPoweredBy(true);

  // ── 5. A returning visitor, after the partner changed its colour ──────────
  {
    const label = 'staff, returning visitor';
    const options = { hold: 0 };
    const ctx = await newContext({ options });
    const first = await openPage(ctx, `${label} (first visit)`);
    await first.page.goto(`${partnerUrl('staff')}/auth/login`, { waitUntil: 'domcontentloaded' });
    await titled(first.page, 'Redline Staff Portal');
    await settle(first.page);
    const remembered = await first.page.evaluate((host) => JSON.parse(localStorage.getItem(`acheva-brand:${host}`) ?? 'null'), HOST);
    check(
      `${label}: the first visit remembers the brand and its icon for the loading screen`,
      remembered?.brand?.colors?.['--brand-primary'] === RED && (remembered?.splash ?? '').includes(`${assetPath}icon`),
      JSON.stringify({ primary: remembered?.brand?.colors?.['--brand-primary'], splash: remembered?.splash }),
    );
    await first.page.close();

    await setColours(PURPLE, PINK);
    check('the API answers the new colour at once', (await publicBrand())?.colors?.['--brand-primary'] === PURPLE);
    options.hold = 3000;
    const again = await openPage(ctx, `${label} (second visit)`);
    await again.page.goto(`${partnerUrl('staff')}/auth/login`, { waitUntil: 'domcontentloaded' });
    const painted = await titled(again.page, 'Redline Staff Portal', 2500);
    const atOnce = await headOf(again.page);
    check(
      `${label}: the remembered brand is on screen before the API answers, its icon on the loading screen`,
      painted && atOnce.primary.toUpperCase() === RED && (atOnce.splash?.img ?? '').includes(`${assetPath}icon`),
      JSON.stringify({ title: atOnce.title, primary: atOnce.primary, splash: atOnce.splash }),
    );
    const updated = await soon(
      async () => (await again.page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand-primary').trim().toUpperCase())) === PURPLE,
      15_000,
    );
    const rememberedNow = await again.page.evaluate((host) => JSON.parse(localStorage.getItem(`acheva-brand:${host}`) ?? 'null'), HOST);
    check(
      `${label}: …then the new colour, remembered for the next visit`,
      Boolean(updated) && rememberedNow?.brand?.colors?.['--brand-primary'] === PURPLE,
      `on screen ${updated ? PURPLE : 'not yet'} · remembered ${rememberedNow?.brand?.colors?.['--brand-primary']}`,
    );
    await ctx.close();
  }

  check('no page error in any app', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} catch (error) {
  failures += 1;
  console.log(`FAIL  the run stopped: ${error?.stack ?? error}`);
} finally {
  await browser?.close().catch(() => undefined);
  const people = [...staged.lecturers, ...staged.students, ...staged.management];
  if (staged.partner) {
    const partner = await db.collection('partners').findOne({ _id: staged.partner });
    for (const field of ['logo', 'logoOnDark', 'icon']) {
      const key = partner?.branding?.[field]?.key;
      if (key && !key.includes('..')) rmSync(`${STORAGE}${key}`, { force: true });
    }
    rmSync(`${STORAGE}partner-brands/${staged.partner}`, { recursive: true, force: true });
    const users = await db.collection('partnerusers').find({ partner: staged.partner }).project({ _id: 1 }).toArray();
    const userIds = users.map((u) => u._id);
    await db.collection('accountdevices').deleteMany({ account: { $in: userIds } });
    await db.collection('signinchallenges').deleteMany({ account: { $in: userIds } });
    await db.collection('partnerusers').deleteMany({ partner: staged.partner });
    await db.collection('partnerinvites').deleteMany({ partner: staged.partner });
    await db.collection('partnerauditevents').deleteMany({ partner: staged.partner });
    await db.collection('partners').deleteMany({ _id: staged.partner, isDefault: { $ne: true } });
  }
  if (staged.school) {
    await db.collection('managementinvites').deleteMany({ school: staged.school });
    await db.collection('managementusers').deleteMany({ school: staged.school });
    await db.collection('schoolsettings').deleteMany({ school: staged.school });
  }
  if (people.length) {
    await db.collection('accountdevices').deleteMany({ account: { $in: people } });
    await db.collection('signinchallenges').deleteMany({ account: { $in: people } });
    await db.collection('notifications').deleteMany({ recipient: { $in: people } });
  }
  await db.collection('lecturers').deleteMany({ _id: { $in: staged.lecturers } });
  await db.collection('students').deleteMany({ _id: { $in: staged.students } });
  if (staged.department) await db.collection('departments').deleteOne({ _id: staged.department });
  if (staged.faculty) await db.collection('faculties').deleteOne({ _id: staged.faculty });
  if (staged.school) await db.collection('schools').deleteOne({ _id: staged.school });
  const left =
    (staged.school ? await db.collection('schools').countDocuments({ _id: staged.school }) : 0) +
    (staged.partner ? await db.collection('partners').countDocuments({ _id: staged.partner }) : 0) +
    (staged.partner ? await db.collection('partnerusers').countDocuments({ partner: staged.partner }) : 0) +
    (staged.school ? await db.collection('managementusers').countDocuments({ school: staged.school }) : 0);
  check('cleaned up: the university, its people, the partner, its team and its images', left === 0);
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
