/**
 * Acheva's monthly invoices to partners, in two browsers (white-label §8;
 * the user, 2026-12-23: "i want it monthly"): the admin console's Invoices
 * desk, an invoice's page and the Invoices panel on a partner's Billing
 * page, and the partner console's Invoices list and invoice page.
 *
 * An admin sets how Acheva appears on its invoices (refusals first), issues
 * a month by hand (a repeat is skipped), records a payment and meets each
 * refusal, is refused a void, cancels the payment, voids the invoice and
 * issues the month again from the Billing panel. The partner's owner reads
 * it, says who invoices are made out to (the one already issued keeps what
 * it was issued with), downloads the PDF and the students' CSV, and tells
 * Acheva it paid. Acheva's badge and bell say so; the admin declines, the
 * owner tells again, the admin confirms. An overdue invoice: the banners, a
 * reminder and a second one refused, the tiles and tabs on both sides. A
 * member reads but cannot change or tell. Acheva changes the partner's
 * details. A student who paid since, and VAT, on the next month's invoice,
 * issued to every partner at once. Another partner's invoice is nobody
 * else's. Then phones, the production policy (with PI_CSP_APP), the house
 * rules and where every request went.
 *
 *   PI_API=http://localhost:3100 PI_API_LOG=<that server's log> \
 *   npm run test:partner-invoices-ui
 *
 * Needs the admin console (PI_ADMIN_APP, default :4300), the partner
 * console (PI_PARTNER_APP, default :4500) and a test API started with
 * DEVICE_CHECK=off and EMAIL_DELIVERY=log; the consoles' :3000 calls are
 * rerouted to it. PI_API_LOG (its log) adds the email checks. PI_CSP_APP
 * names the partner console's production build served with its headers
 * (`npm run build`, then `npm run serve:dist -- --port 4501 --api
 * http://localhost:3000` in acheva-partner-WEB-UI).
 *
 * It holds the invoice sweep's lease (`joblocks` "partner-invoices") while
 * it runs, so no API on the test database issues or reminds behind its
 * back, and frees it at the end. Do not run it beside `test:partner-invoices`
 * in acheva-nestjs or the other billing harnesses: they share Acheva's
 * settlement account and its invoice settings.
 *
 * Refuses :3000 and any database whose name lacks "e2e" or "test". Stages
 * its own admin, two partners and their teams, universities, students and
 * counted rows, and removes everything it made. Screenshots are saved only
 * for a failure, unless PI_SHOTS names a folder for a picture of each page.
 */
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';

const API = (process.env.PI_API ?? 'http://localhost:3100').replace(/\/+$/, '');
const LOG = process.env.PI_API_LOG ?? null;
const ADMIN_APP = (process.env.PI_ADMIN_APP ?? 'http://localhost:4300').replace(/\/+$/, '');
const PARTNER_APP = (process.env.PI_PARTNER_APP ?? 'http://localhost:4500').replace(/\/+$/, '');
const CSP_APP = process.env.PI_CSP_APP?.replace(/\/+$/, '') ?? null;
const DB = process.env.PI_DB ?? 'AchevaDB_e2e';
const OUT = process.env.PI_OUT ?? 'screenshots/partner-invoices';
const SHOTS = process.env.PI_SHOTS ?? null;
const DEV_API = 'http://localhost:3000';
const STAMP = Date.now().toString(36);
const TAG = STAMP.slice(-4).toUpperCase();
const DOMAIN = 'e2e.acheva.test';
const SESSION = '2026/2027';
const BRAND_A = `Ledgerline ${TAG}`;
const BRAND_B = `Tallyford ${TAG}`;
const ADMIN_EMAIL = `pi.admin.${STAMP}@${DOMAIN}`;
const ADMIN_PASSWORD = 'Invoices-Admin-UI-7q!';
const PASSWORD = 'Invoices-Console-7q!';
const OWNER_A = `pi.owner.a.${STAMP}@${DOMAIN}`;
const MEMBER_A = `pi.member.a.${STAMP}@${DOMAIN}`;
const OWNER_B = `pi.owner.b.${STAMP}@${DOMAIN}`;
const ACCOUNTS_A = `pi.accounts.${STAMP}@${DOMAIN}`;
const ACHEVA_ACCOUNTS = `invoices@${DOMAIN}`;
const ACHEVA_NAME = 'Acheva UI Test Ltd';
const LEASE_JOB = 'partner-invoices';
const LEASE_OWNER = `ui-harness-${STAMP}`;
const LEASE_MS = 45 * 60_000;
const DESKTOP = { width: 1440, height: 1000 };
const PHONE = { width: 390, height: 844 };

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}". Use a test database.`);
  process.exit(2);
}
if (API === DEV_API || /127\.0\.0\.1:3000$/.test(API)) {
  console.error('Refusing to run against :3000, the dev API on the dev database. Start a test API (PI_API).');
  process.exit(2);
}

const nest = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url));
const mongoose = nest('mongoose');
const bcrypt = nest('bcryptjs');
const jwt = nest('jsonwebtoken');
const env = nest('dotenv').parse(readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url)));
const uri = env.DATABASE_URI.trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);
/** Partners' owners and members act through the API with tokens signed here (no sign-in to wait on). */
const sign = (payload) => jwt.sign(JSON.parse(JSON.stringify(payload)), env.ACCESS_TOKEN_SECRET, { expiresIn: '1h' });

let failures = 0;
let passes = 0;
const check = (name, pass, detail = '') => {
  if (pass) passes += 1;
  else failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${!pass && detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const octet = () => (Math.random() * 250 + 1) | 0;
const address = () => `10.${octet()}.${octet()}.${octet()}`;
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

// ── The server's log (emails are written there) ─────────────────────────────
const plain = (value) => value.replace(/\x1b\[[0-9;]*m/g, '');
const logSize = () => (LOG ? statSync(LOG).size : 0);
/** The log after `offset` BYTES: "₦" is three bytes, so slicing the decoded text by a byte count would skip lines. */
const logSince = (offset) => (LOG ? plain(readFileSync(LOG).subarray(offset).toString('utf8')) : '');
async function emailed(to, subject, offset) {
  const pattern = new RegExp(`to=${escapeRe(to)} subject="${escapeRe(subject)}"`);
  for (let i = 0; i < 40; i += 1) {
    if (pattern.test(logSince(offset))) return true;
    await sleep(250);
  }
  return false;
}
/** An email check, only when PI_API_LOG names the server's log. */
async function expectEmail(name, to, subject, offset) {
  if (!LOG) return;
  check(name, await emailed(to, subject, offset), `no "${subject}" to ${to} in the log`);
}

// ── Days and months, as the pages write them ────────────────────────────────
const lagosToday = () => new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
const addDays = (day, n) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
};
/** 2026-12-25 → 25/12/2026, day first. */
const dmy = (day) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
/** The month `n` months before `day`'s, as 2026-09. */
const monthBefore = (day, n) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 - n, 1)).toISOString().slice(0, 7);
/** 2026-09 → "September 2026". */
const monthName = (month) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
/** The invoice's file name: INV-0012-September-2026.pdf. */
const fileName = (number, month, ext) => `${number}-${monthName(month).replace(' ', '-')}.${ext}`;

// ── Browsers ────────────────────────────────────────────────────────────────
const pageErrors = [];
const consoleErrors = [];
const requests = [];
const openPages = [];

async function newContext(browser, { seed = null, viewport = DESKTOP, phone = false } = {}) {
  const ctx = await browser.newContext({
    viewport,
    isMobile: phone,
    hasTouch: phone,
    deviceScaleFactor: phone ? 2 : 1,
    timezoneId: 'Africa/Lagos',
    acceptDownloads: true,
  });
  const ip = address();
  await ctx.route(/^http:\/\/localhost:3000\//, (route) => {
    const request = route.request();
    return route.continue({ url: request.url().replace(DEV_API, API), headers: { ...request.headers(), 'x-forwarded-for': ip } });
  });
  if (seed) await ctx.addInitScript(seed.script, seed.args);
  return ctx;
}

/** `app` is 'admin' or 'console': where its requests may go is checked per app at the end. */
async function newPage(ctx, label, app) {
  const page = await ctx.newPage();
  openPages.push({ page, label });
  page.on('request', (req) => requests.push({ label, app, url: req.url(), auth: req.headers().authorization ?? null }));
  page.on('pageerror', (err) => pageErrors.push(`${label}: ${err.message.slice(0, 300)}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) consoleErrors.push(`${label}: ${msg.text().slice(0, 300)}`);
  });
  return page;
}

async function open(page, base, path, ready) {
  await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  if (ready) await ready.first().waitFor({ timeout: 60_000 });
  await clearStaleOverlay(page, ready);
}

/**
 * A dev server keeps a build error raised while no browser was connected,
 * and shows it to the NEXT page that connects, even once the code is
 * fixed. Reload once; an overlay that comes back is a real error.
 */
async function clearStaleOverlay(page, ready) {
  const overlay = page.locator('vite-error-overlay');
  if (!(await overlay.count())) return;
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
  if (ready) await ready.first().waitFor({ timeout: 60_000 });
  await sleep(1_500);
  if (await overlay.count()) throw new Error(`${new URL(page.url()).origin} shows a build error: fix it, then run again`);
}

/** Opens each console once, so a buffered dev-server error lands here and not on a page under test. */
async function warmUp(browser) {
  const ctx = await browser.newContext();
  // Never the dev API, even for a sign-in page's first look.
  await ctx.route(/^http:\/\/localhost:3000\//, (route) => route.continue({ url: route.request().url().replace(DEV_API, API) }));
  const page = await ctx.newPage();
  for (const app of [ADMIN_APP, PARTNER_APP]) {
    await page.goto(`${app}/login`, { waitUntil: 'domcontentloaded', timeout: 90_000 }).catch(() => undefined);
    await sleep(2_000);
    await clearStaleOverlay(page);
  }
  await ctx.close();
}

/** A waiter that may never be awaited (a step failed first) must not end Node with an unhandled rejection. */
const settled = (promise) => {
  promise.catch(() => undefined);
  return promise;
};
const within = (locator, ms = 10_000) =>
  locator
    .first()
    .waitFor({ timeout: ms })
    .then(() => true)
    .catch(() => false);
const gone = (locator, ms = 10_000) =>
  locator
    .first()
    .waitFor({ state: 'detached', timeout: ms })
    .then(() => true)
    .catch(() => false);
/**
 * What an element reads, as a person sees it: its text with a space at the
 * edge of every box that is not inline. Angular drops the whitespace
 * between elements, so `textContent` runs a figure into the hint under it
 * ("₦1,000.00to collect"); `innerText` would follow `text-transform`.
 * Anything not displayed is left out.
 */
const text = (locator) =>
  locator
    .first()
    .evaluate(
      (root) => {
        const parts = [];
        const walk = (node) => {
          if (node.nodeType === 3) {
            parts.push(node.textContent);
            return;
          }
          if (node.nodeType !== 1) return;
          const display = getComputedStyle(node).display;
          if (display === 'none') return;
          const edge = display !== 'inline' && display !== 'contents';
          if (edge) parts.push(' ');
          for (const child of node.childNodes) walk(child);
          if (edge) parts.push(' ');
        };
        walk(root);
        return parts.join('').replace(/\s+/g, ' ').trim();
      },
      undefined,
      { timeout: 5_000 },
    )
    .catch(() => '');
const texts = async (locator) => {
  const found = [];
  for (let i = 0, n = await locator.count().catch(() => 0); i < n; i += 1) found.push(await text(locator.nth(i)));
  return found;
};

/**
 * Waits up to `ms` for `read()` to give `want` (a value, a RegExp for text,
 * or a test function). A page updates a frame after the event that changed
 * it, so a read straight after an action can see the page as it was.
 */
async function soon(read, want, ms = 10_000) {
  const ok = (value) => (want instanceof RegExp ? want.test(String(value)) : typeof want === 'function' ? want(value) : value === want);
  const end = Date.now() + ms;
  let value = await read();
  while (!ok(value) && Date.now() < end) {
    await sleep(100);
    value = await read();
  }
  return { ok: ok(value), value: typeof value === 'string' ? value : JSON.stringify(value) };
}
const textSoon = (locator, want, ms) => soon(() => text(locator), want, ms);
const valueSoon = (locator, want, ms) => soon(() => locator.first().inputValue().catch(() => ''), want, ms);
const disabledSoon = (locator, want = true, ms) => soon(() => locator.first().isDisabled().catch(() => !want), want, ms);
const countSoon = (locator, want, ms) => soon(() => locator.count(), want, ms);
const urlSoon = (page, want, ms = 20_000) => soon(() => page.url(), want, ms);
const expectSoon = async (name, reading) => {
  const { ok, value } = await reading;
  check(name, ok, String(value).slice(0, 300));
};
/** Two frames: Angular's zoneless scheduler has run by then. */
const frames = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function toastText(page) {
  const toast = page.locator('mat-snack-bar-container').last();
  await toast.waitFor({ timeout: 15_000 });
  return (await toast.innerText()).replace(/\s+/g, ' ').trim();
}
async function dismissToasts(page) {
  for (const button of await page.locator('mat-snack-bar-container button').all()) await button.click().catch(() => undefined);
  await page.locator('mat-snack-bar-container').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
}
/** The toast `page` shows next starts with `words` (the snack bar adds its OK or Dismiss). */
async function expectToast(name, page, words) {
  const said = await toastText(page).catch(() => '(no toast)');
  check(name, said.startsWith(words), said);
  await dismissToasts(page);
}

/**
 * The open dialog, once its form is bound. Zoneless, a dialog's DOM lands a
 * frame before its bindings, and a static heading shows at once: typing
 * then is overwritten by the form's first values. So wait two frames too.
 */
async function dialogWith(page, heading) {
  const dialog = page.locator('mat-dialog-container').last();
  await dialog.locator('h2', { hasText: heading }).waitFor({ timeout: 20_000 });
  await page
    .waitForFunction(
      () => {
        const containers = document.querySelectorAll('mat-dialog-container');
        const last = containers[containers.length - 1];
        return Boolean(last) && last.classList.contains('mdc-dialog--open') && !last.classList.contains('mdc-dialog--opening');
      },
      null,
      { timeout: 5_000 },
    )
    .catch(() => undefined);
  await frames(page);
  return dialog;
}
const noDialog = (page) => gone(page.locator('mat-dialog-container'), 15_000);

/** Picks `option` in the mat-select `select` (a locator), once its panel opens. */
async function pick(page, select, option) {
  await select.click();
  const choice = page.getByRole('option', { name: option, exact: true });
  await choice.waitFor({ timeout: 15_000 });
  await choice.click();
  await page.locator('.cdk-overlay-pane mat-option').first().waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
}

/** Types a day into a day-first picker's box and leaves it, as a person would. */
async function typeDay(locator, day) {
  await locator.fill(dmy(day));
  await locator.press('Tab');
}

/** Clicks `click` and returns the file the page saved: its name and bytes. */
async function download(page, click) {
  const waiter = settled(page.waitForEvent('download', { timeout: 30_000 }));
  await click();
  const file = await waiter;
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
}

/**
 * The house rules on what is visible inside `root`: no text heavier than
 * 500, no green, every text button with an edge (a border, or a solid
 * fill that is not white) and a label of weight 400 at most. Tabs,
 * switches, the phone shells' own controls, the calendar and icon-only
 * buttons (named by an aria-label) are not text buttons.
 */
async function houseRules(page, root = 'main') {
  return page.evaluate((rootSelector) => {
    const problems = [];
    const green = (value) => {
      const m = value.match(/rgba?\((\d+), (\d+), (\d+)/);
      if (!m) return false;
      const [r, g, b] = m.slice(1).map(Number);
      return g > 120 && g > r + 40 && g > b + 40;
    };
    const notButtons = /tabs__tab|more__row|more__item|mbar__back|mdc-switch|pt-tab\b|adm-tab\b|mat-calendar/;
    for (const scope of document.querySelectorAll(rootSelector)) {
      for (const el of scope.querySelectorAll('*')) {
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden') continue;
        const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (ownText && Number(style.fontWeight) > 500) problems.push(`weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
        if (green(style.color) || green(style.backgroundColor)) problems.push(`green on <${el.tagName.toLowerCase()} class="${el.className}">`);
        const exempt =
          ['switch', 'tab'].includes(el.getAttribute('role') ?? '') || notButtons.test(String(el.className)) || !!el.closest('.mat-calendar');
        const iconOnly = !el.textContent.trim() && !!el.getAttribute('aria-label');
        if (el.tagName === 'BUTTON' && !exempt && !iconOnly && el.textContent.trim()) {
          const fill = style.backgroundColor.match(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?/);
          const filled = !!fill && Number(fill[4] ?? 1) > 0 && !(Number(fill[1]) > 240 && Number(fill[2]) > 240 && Number(fill[3]) > 240);
          const bordered = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none';
          if (!bordered && !filled) problems.push(`button without a border: "${el.textContent.trim().slice(0, 30)}"`);
          if (Number(style.fontWeight) > 400) problems.push(`button label weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
        }
      }
    }
    return [...new Set(problems)].slice(0, 6);
  }, root);
}

/**
 * On a phone: no sideways scrolling, and nothing to tap under 32 px. An
 * input inside a Material form field is left out (the whole field takes
 * the tap), and a checkbox is measured by its label, which is the target.
 */
async function phoneProblems(page, root = 'main') {
  return page.evaluate((rootSelector) => {
    const problems = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`scrolls sideways: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    for (const scope of document.querySelectorAll(rootSelector)) {
      if (scope.scrollWidth > scope.clientWidth + 1 && !['visible', 'hidden', 'clip'].includes(getComputedStyle(scope).overflowX)) {
        problems.push(`${rootSelector} scrolls sideways: ${scope.scrollWidth} > ${scope.clientWidth}`);
      }
      for (const el of scope.querySelectorAll('button, a[href], input:not([type=hidden]), [role=switch]')) {
        if (el.closest('.mat-mdc-slide-toggle')) continue;
        if (el.tagName === 'INPUT' && el.closest('.mat-mdc-form-field')) continue;
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        const target = el.type === 'checkbox' ? el.closest('label')?.getBoundingClientRect() ?? rect : rect;
        if (target.height < 32 || target.width < 32) {
          problems.push(`small target ${Math.round(target.width)}×${Math.round(target.height)}: "${(el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 24)}"`);
        }
      }
    }
    return [...new Set(problems)].slice(0, 6);
  }, root);
}

/** A picture of the page, only when PI_SHOTS names a folder (to look at the pages by eye). */
async function shot(page, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page
    .waitForFunction(
      () =>
        document
          .getAnimations()
          .filter((a) => a.effect?.getTiming().iterations !== Infinity)
          .every((a) => a.playState !== 'running'),
      undefined,
      { timeout: 3_000 },
    )
    .catch(() => undefined);
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

/** Signs a partner's member in on the console, through its own page. */
async function signInConsole(page, base, email) {
  await open(page, base, '/login', page.locator('input[formcontrolname="email"]'));
  await page.locator('input[formcontrolname="email"]').fill(email);
  await page.locator('input[formcontrolname="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: /Sign in/ }).click();
  await page.waitForURL(/\/dashboard$/, { timeout: 60_000 });
}

// ── The run ─────────────────────────────────────────────────────────────────
await mongoose.connect(uri);
const db = mongoose.connection.db;
const { ObjectId } = mongoose.Types;
const made = { admins: [], partners: [], users: [], schools: [], faculties: [], departments: [], students: [] };
const settingsBefore = await db.collection('platformsettings').findOne({ key: 'GLOBAL' });
let browser;
let leaseHeld = false;

/** Holds the invoice sweep's lease, waiting a little if an API is running the sweep right now. */
async function holdLease() {
  const locks = db.collection('joblocks');
  for (let i = 0; i < 30; i += 1) {
    try {
      await locks.findOneAndUpdate(
        { _id: LEASE_JOB, until: { $lte: new Date() } },
        { $set: { owner: LEASE_OWNER, until: new Date(Date.now() + LEASE_MS) } },
        { upsert: true },
      );
      leaseHeld = true;
      return;
    } catch (error) {
      if (error?.code !== 11000) throw error;
      await sleep(4_000);
    }
  }
  throw new Error('An API is running the invoice sweep and holds its lease. Try again in a few minutes.');
}

async function stageAdmin() {
  const now = new Date();
  const _id = new ObjectId();
  await db.collection('admins').insertOne({
    _id, firstname: 'Invoices', lastname: 'Harness', email: ADMIN_EMAIL, accountType: 'ADMIN',
    password: await bcrypt.hash(ADMIN_PASSWORD, 10), emailVerified: true, refreshTokens: [], createdAt: now, updatedAt: now,
  });
  made.admins.push(_id);
  const session = await call('POST', '/auth/admins/login', {
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, deviceKey: randomBytes(32).toString('base64url') },
  });
  if (session.status >= 300 || !session.data?.accessToken) {
    throw new Error(`admin sign-in → ${session.status} ${session.message} (the test API needs DEVICE_CHECK=off)`);
  }
  return { _id, ...session.data };
}

async function stagePartner(key, brand) {
  const now = new Date();
  const _id = new ObjectId();
  let serialPrefix;
  do {
    serialPrefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
  } while (serialPrefix === 'ACV' || (await db.collection('partners').findOne({ serialPrefix })));
  const name = `${brand} Holdings Ltd`;
  // The brand as the API writes it when Acheva sets a partner up (the schema requires each field).
  await db.collection('partners').insertOne({
    _id, name, slug: `pi-${key}-${STAMP}`, serialPrefix, status: 'LIVE', isDefault: false,
    teamEmailDomains: [DOMAIN], domains: [],
    branding: { name: brand, shortName: brand.slice(0, 24), primary: '#2793FF', secondary: '#77BBFF', logo: null, logoOnDark: null, icon: null, version: 1 },
    showPoweredBy: false, features: { allowed: [], required: [] }, achevaNote: null, createdAt: now, updatedAt: now,
  });
  made.partners.push(_id);
  return { _id, id: String(_id), name, brand };
}

async function stageMember(partner, email, firstname, lastname, isOwner) {
  const now = new Date();
  const _id = new ObjectId();
  await db.collection('partnerusers').insertOne({
    _id, partner: partner._id, firstname, lastname, email, password: await bcrypt.hash(PASSWORD, 10),
    accountType: 'PARTNER', isOwner, isActive: true, refreshTokens: [], createdAt: now, updatedAt: now,
  });
  made.users.push(_id);
  return { _id, email, token: sign({ id: _id, email, accountType: 'PARTNER', partner: { _id: partner._id }, isOwner, name: `${firstname} ${lastname}` }) };
}

async function stageUniversity(partner, tag, firstNames) {
  const now = new Date();
  const schoolId = new ObjectId();
  const facultyId = new ObjectId();
  const departmentId = new ObjectId();
  const name = `${partner.brand} University ${tag}`;
  await db.collection('schools').insertOne({ _id: schoolId, name, acronym: `PI${tag}${TAG}`, isActive: true, partner: partner._id, createdAt: now, updatedAt: now });
  made.schools.push(schoolId);
  await db.collection('faculties').insertOne({ _id: facultyId, name: `Faculty ${tag} ${STAMP}`, school: schoolId, createdAt: now, updatedAt: now });
  made.faculties.push(facultyId);
  await db.collection('departments').insertOne({ _id: departmentId, name: `Department ${tag} ${STAMP}`, faculty: facultyId, levelCount: 4, createdAt: now, updatedAt: now });
  made.departments.push(departmentId);
  const students = {};
  for (const first of firstNames) {
    const _id = new ObjectId();
    const registrationNumber = `PI${tag}${STAMP}${first}`.toUpperCase();
    await db.collection('students').insertOne({
      _id, firstname: first, lastname: 'Invoice', fullName: `INVOICE, ${first}`, email: `pi.${first.toLowerCase()}.${tag.toLowerCase()}.${STAMP}@${DOMAIN}`,
      registrationNumber, school: schoolId, faculty: facultyId, department: departmentId, level: '100', admissionYear: 2026,
      accountType: 'STUDENT', emailVerified: true, isActive: true, academicStanding: 'IN_PROGRAMME', refreshTokens: [], createdAt: now, updatedAt: now,
    });
    made.students.push(_id);
    students[first] = { _id, registrationNumber };
  }
  return { _id: schoolId, id: String(schoolId), name, students };
}

/** A student counted on `countedOn`, as the counting sweep writes them (one row per student per session). */
async function stageCounted(partner, school, student, countedOn, achevaChargeKobo, achevaPaidKobo = 0) {
  const now = new Date();
  await db.collection('billablestudents').insertOne({
    partner: partner._id, school: school._id, session: SESSION, student: student._id, countedOn,
    achevaChargeKobo, partnerChargeKobo: 30_000, achevaPeriod: null, partnerPeriod: null,
    paidAt: achevaPaidKobo > 0 ? now : null, transaction: null, achevaPaidKobo, partnerPaidKobo: achevaPaidKobo > 0 ? 30_000 : 0,
    splitProblem: null, invoice: null, billedOwedKobo: 0, invoiceTrail: [], createdAt: now, updatedAt: now,
  });
}

const invoiceNamed = (number) => db.collection('partnerinvoices').findOne({ number });
/** The invoices one Issue now issued, read off its outcome: brand → number. */
async function issuedIn(page) {
  const outcome = page.getByTestId('invoice-issue-outcome');
  await outcome.waitFor({ timeout: 30_000 });
  const found = {};
  for (const row of await outcome.locator('li').all()) {
    const link = row.locator('a');
    if (!(await link.count())) continue;
    const line = await text(row);
    const brand = [BRAND_A, BRAND_B].find((name) => line.includes(`issued to ${name} for`));
    if (brand) found[brand] = { number: await text(link), line };
  }
  return { found, text: await text(outcome) };
}

try {
  await holdLease();
  const today = lagosToday();
  const [M1, M2, M3] = [1, 2, 3].map((n) => monthBefore(today, n));
  const yesterday = addDays(today, -1);
  const admin = await stageAdmin();
  const { accessToken: adminToken, refreshToken: adminRefresh, _id: adminId, ...adminAccount } = admin;
  const seed = {
    script: ([t, r, a]) => {
      try {
        if (!localStorage.getItem('acheva-admin-token')) {
          localStorage.setItem('acheva-admin-token', t);
          if (r) localStorage.setItem('acheva-admin-refresh', r);
          localStorage.setItem('acheva-admin-account', a);
        }
      } catch {
        // A frame with no storage of its own; the app's frame has it.
      }
    },
    args: [adminToken, adminRefresh ?? '', JSON.stringify(adminAccount)],
  };
  await db.collection('platformsettings').updateOne(
    { key: 'GLOBAL' },
    {
      $set: { partnerSettlement: { bankCode: '000014', accountNumber: '0123456789', accountName: 'ACHEVA TEST ACCOUNT', updatedAt: new Date(), updatedBy: adminId } },
      $unset: { partnerInvoicing: '' },
    },
    { upsert: true },
  );
  const A = await stagePartner('a', BRAND_A);
  const B = await stagePartner('b', BRAND_B);
  const ownerA = await stageMember(A, OWNER_A, 'Ola', 'Ledger', true);
  const memberA = await stageMember(A, MEMBER_A, 'Tobi', 'Ledger', false);
  await stageMember(B, OWNER_B, 'Uche', 'Tally', true);
  const U = await stageUniversity(A, 'U', ['Ada', 'Bola', 'Chidi', 'Dayo', 'Efe', 'Femi']);
  const V = await stageUniversity(B, 'V', ['Gozie']);
  const { Ada, Bola, Chidi, Dayo, Efe, Femi } = U.students;
  // Three months of counting at A's university, and one at B's:
  //   M3: Ada, Bola (₦500 each, unpaid) and Chidi (₦500, paid in full by the student) → ₦1,000 owed;
  //   M2: Dayo (₦200); M1: Efe (₦1,000); this month: Femi (on no invoice yet).
  await stageCounted(A, U, Ada, `${M3}-10`, 50_000);
  await stageCounted(A, U, Bola, `${M3}-11`, 50_000);
  await stageCounted(A, U, Chidi, `${M3}-12`, 50_000, 50_000);
  await stageCounted(A, U, Dayo, `${M2}-05`, 20_000);
  await stageCounted(A, U, Efe, `${M1}-20`, 100_000);
  await stageCounted(A, U, Femi, today, 50_000);
  await stageCounted(B, V, V.students.Gozie, `${M1}-03`, 40_000);

  browser = await chromium.launch();
  await warmUp(browser);
  const adminCtx = await newContext(browser, { seed });
  const page = await newPage(adminCtx, 'admin', 'admin');

  // ── The desk, before anything is issued ──────────────────────────────────
  await open(page, ADMIN_APP, `/invoices?partner=${A.id}`, page.getByTestId('invoice-empty'));
  await expectSoon(
    'the desk, filtered to a partner with no invoice, says one is issued as each month ends',
    textSoon(page.getByTestId('invoice-empty'), `${BRAND_A} has no invoices yet. One is issued as each month ends, once students are counted.`),
  );
  await expectSoon('…the filter names the partner by its brand', textSoon(page.getByTestId('invoice-filter-partner'), new RegExp(escapeRe(BRAND_A))));
  await expectSoon(
    'until Acheva says how it appears, the desk says invoices carry only "Acheva", 14 days and no VAT',
    textSoon(page.getByTestId('invoice-setup'), /Invoices carry only the name "Acheva", 14 days to pay and no VAT until you set how Acheva appears on them\./),
  );
  check("…and not that the settlement account is missing (it is set)", !(await text(page.getByTestId('invoice-setup'))).includes('settlement account is not set'));
  check(
    'the tiles: nothing to collect, nothing overdue, no message to answer',
    (await text(page.getByTestId('invoice-summary-outstanding'))) === '₦0.00' &&
      (await text(page.getByTestId('invoice-summary-overdue'))) === '₦0.00' &&
      (await text(page.getByTestId('invoice-summary-notices'))) === '0',
  );
  const settingsCard = page.getByTestId('invoice-settings-card');
  check(
    'the settings card: 14 days, no VAT, paid into the settlement account',
    (await text(page.getByTestId('invoice-settings-due-days'))) === '14' &&
      (await text(page.getByTestId('invoice-settings-vat-text'))) === 'None' &&
      /ACCESS BANK · 0123456789 · ACHEVA TEST ACCOUNT/i.test(await text(settingsCard)),
    await text(settingsCard),
  );
  check('Invoices is in the side menu', (await page.locator('.shell__item', { hasText: 'Invoices' }).count()) === 1);
  await shot(page, 'desk-empty');
  let rules = await houseRules(page);
  check('the desk: house rules (weight, colour, borders)', rules.length === 0, rules.join('; '));

  // ── How Acheva appears on its invoices ────────────────────────────────────
  await page.getByTestId('invoice-settings-open').click();
  let dialog = await dialogWith(page, 'Acheva on its invoices');
  const saveSettings = page.getByTestId('invoice-settings-save');
  const due = page.getByTestId('invoice-settings-due');
  const vat = page.getByTestId('invoice-settings-vat');
  check('the settings open with what is in force: 14 days, no VAT', (await due.inputValue()) === '14' && /^(0(\.0+)?)?$/.test(await vat.inputValue()), `${await due.inputValue()} | ${await vat.inputValue()}`);
  await due.fill('0');
  check('0 days to pay is refused, and Save waits', (await within(dialog.getByText('Give partners at least a day to pay.'))) && (await disabledSoon(saveSettings, true)).ok);
  await due.fill('91');
  check('91 days is refused', (await within(dialog.getByText('90 days at most.'))) && (await disabledSoon(saveSettings, true)).ok);
  await due.fill('10');
  await vat.fill('30');
  check('VAT above 25% is refused', (await within(dialog.getByText('VAT cannot be above 25%.'))) && (await disabledSoon(saveSettings, true)).ok);
  await vat.fill('0');
  const achevaName = page.getByTestId('invoice-settings-name');
  await achevaName.fill(`${ACHEVA_NAME}<`);
  await expectSoon('a "<" typed into the name is dropped as it is typed', valueSoon(achevaName, ACHEVA_NAME));
  await dialog.locator('.idd__line').nth(0).fill('12 Test Road');
  await dialog.locator('.idd__line').nth(1).fill('Owerri, Imo State');
  await dialog.locator('.idd__rc').fill('1234567');
  await dialog.locator('.idd__tin').fill('12345678-0001');
  await dialog.locator('.idd__email').fill('accounts@');
  check('an accounts email that is not one is refused', (await within(dialog.getByText('That does not look like an email address.'))) && (await disabledSoon(saveSettings, true)).ok);
  await dialog.locator('.idd__email').fill(ACHEVA_ACCOUNTS);
  await dialog.locator('.idd__phone').fill('+234 800 000 0000');
  await dialog.locator('.idd__footer').fill('Thank you for your business.');
  check(
    'the dialog names where partners pay',
    /Partners pay into Acheva's settlement account: ACCESS BANK · 0123456789 · ACHEVA TEST ACCOUNT/i.test(await text(dialog)),
  );
  rules = await houseRules(page, 'mat-dialog-container');
  check('the settings dialog: house rules', rules.length === 0, rules.join('; '));
  await expectSoon('…and Save opens once everything fits', disabledSoon(saveSettings, false));
  await saveSettings.click();
  await expectToast('saving says invoices from now on carry them', page, 'Saved. Invoices issued from now on carry these.');
  await noDialog(page);
  const invoicing = (await db.collection('platformsettings').findOne({ key: 'GLOBAL' }))?.partnerInvoicing ?? {};
  check(
    'saved: the name, address, RC, TIN, email, phone, 10 days, no VAT and the foot',
    invoicing.legalName === ACHEVA_NAME &&
      JSON.stringify(invoicing.addressLines) === JSON.stringify(['12 Test Road', 'Owerri, Imo State']) &&
      invoicing.rcNumber === '1234567' && invoicing.tin === '12345678-0001' && invoicing.email === ACHEVA_ACCOUNTS &&
      invoicing.phone === '+234 800 000 0000' && invoicing.dueDays === 10 && invoicing.vatBasisPoints === 0 &&
      invoicing.footerNote === 'Thank you for your business.',
    JSON.stringify({ ...invoicing, updatedAt: undefined, updatedBy: undefined }).slice(0, 300),
  );
  check('…the setup note goes', await gone(page.getByTestId('invoice-setup')));
  await expectSoon('…and the card reads 10 days', textSoon(page.getByTestId('invoice-settings-due-days'), '10'));
  const dueOn = addDays(today, 10);

  // ── Issue a month by hand ─────────────────────────────────────────────────
  let offset = logSize();
  await page.getByTestId('invoice-issue-open').click();
  dialog = await dialogWith(page, 'Issue invoices now');
  check('Issue now starts on the partner the desk is filtered to', (await text(page.getByTestId('invoice-issue-partner'))).includes(BRAND_A), await text(page.getByTestId('invoice-issue-partner')));
  check('…and on last month', (await text(page.getByTestId('invoice-issue-month'))) === monthName(M1), await text(page.getByTestId('invoice-issue-month')));
  await page.getByTestId('invoice-issue-month').click();
  await page.locator('.cdk-overlay-pane mat-option').first().waitFor({ timeout: 10_000 });
  const months = await texts(page.locator('.cdk-overlay-pane mat-option'));
  check('it offers the twelve months that have ended, newest first', months.length === 12 && months[0] === monthName(M1) && months[2] === monthName(M3), months.slice(0, 3).join(', '));
  await page.getByRole('option', { name: monthName(M3), exact: true }).click();
  await page.locator('.cdk-overlay-pane mat-option').first().waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
  await page.getByTestId('invoice-issue-run').click();
  let run = await issuedIn(page);
  const INV_A = run.found[BRAND_A]?.number ?? '';
  check(`one invoice is issued, for ${monthName(M3)}, and named`, /^INV-\d{4,}$/.test(INV_A) && run.found[BRAND_A].line === `${INV_A} issued to ${BRAND_A} for ${monthName(M3)}.`, run.text);
  const invA = await invoiceNamed(INV_A);
  check(
    'the invoice: ₦1,000.00 for 3 students (one paid in full by the student), due in 10 days',
    invA?.month === M3 && invA?.status === 'ISSUED' && invA?.totalKobo === 100_000 && invA?.chargesKobo === 100_000 && invA?.students === 3 && invA?.dueOn === dueOn,
    JSON.stringify({ month: invA?.month, status: invA?.status, total: invA?.totalKobo, charges: invA?.chargesKobo, students: invA?.students, dueOn: invA?.dueOn }),
  );
  check(
    '…from the name Acheva just set, made out to the partner’s business name (no details given yet)',
    invA?.issuer?.legalName === ACHEVA_NAME && invA?.billTo?.legalName === A.name && (invA?.sentTo ?? []).length === 0,
    `${invA?.issuer?.legalName} | ${invA?.billTo?.legalName}`,
  );
  const rowsAfterA = await db.collection('billablestudents').find({ partner: A._id }).toArray();
  const rowOf = (rows, student) => rows.find((row) => String(row.student) === String(student._id));
  check(
    'it takes September’s three students and leaves the later months alone',
    [Ada, Bola, Chidi].every((s) => String(rowOf(rowsAfterA, s)?.invoice) === String(invA?._id)) && [Dayo, Efe, Femi].every((s) => rowOf(rowsAfterA, s)?.invoice === null),
  );
  await expectEmail(
    'the owner is emailed the invoice, with its PDF',
    OWNER_A,
    `Invoice ${INV_A} from Acheva: ₦1,000.00, due ${dmy(dueOn)}`,
    offset,
  );
  if (LOG) {
    const since = logSince(offset);
    check('…named as the file', since.includes(`attachments=${fileName(INV_A, M3, 'pdf')}(`));
    check('…and a member who is not an owner is not emailed', !since.includes(`to=${MEMBER_A} `));
  }
  await page.getByTestId('invoice-issue-close').click();
  await noDialog(page);
  const rowA = page.getByTestId(`invoice-row-${INV_A}`);
  await rowA.waitFor({ timeout: 20_000 });
  check(
    'the desk lists it: the month and its students, Open, ₦1,000.00 to pay',
    (await text(rowA.locator('.adm-cell-sub'))) === `${monthName(M3)} · 3 students` && (await text(rowA.locator('.adm-chip').first())) === 'Open' && (await text(rowA)).includes('₦1,000.00'),
    await text(rowA),
  );
  await expectSoon('…and the tiles: ₦1,000.00 to collect on 1 invoice', textSoon(page.getByTestId('invoice-summary'), /₦1,000\.00 to collect on 1 invoice/));
  await page.getByTestId('invoice-issue-open').click();
  dialog = await dialogWith(page, 'Issue invoices now');
  await pick(page, page.getByTestId('invoice-issue-month'), monthName(M3));
  await page.getByTestId('invoice-issue-run').click();
  run = await issuedIn(page);
  check('issuing the same month again issues nothing, and says why', Object.keys(run.found).length === 0 && run.text.includes(`${BRAND_A}: not issued.`) && run.text.includes(`${INV_A} already covers ${monthName(M3)}.`), run.text);
  await page.getByTestId('invoice-issue-close').click();
  await noDialog(page);

  // ── The invoice's page ────────────────────────────────────────────────────
  await rowA.locator('.iv__number').click();
  await page.waitForURL(new RegExp(`/invoices/${invA._id}$`), { timeout: 20_000 });
  await page.getByTestId('invoice-number').waitFor({ timeout: 30_000 });
  check('the row opens its invoice', (await text(page.getByTestId('invoice-number'))) === INV_A);
  check('…Open, with a link to the partner’s billing', (await text(page.getByTestId('invoice-status'))) === 'Open' && (await page.getByTestId('invoice-partner-link').getAttribute('href'))?.endsWith(`/partners/${A.id}/billing`) && (await text(page.getByTestId('invoice-partner-link'))) === BRAND_A);
  const lineCells = await texts(page.getByTestId('invoice-lines').locator('tbody tr').first().locator('td'));
  check(
    'the line: the university, the session, 3 students, ₦1,500.00 charged, ₦500.00 paid by students, ₦1,000.00',
    lineCells[0] === U.name && lineCells[1] === SESSION && lineCells[2] === '3' && lineCells[3] === '₦1,500.00' && lineCells[4] === '₦500.00' && lineCells[5] === '₦1,000.00',
    lineCells.join(' | '),
  );
  const totalsA = await text(page.getByTestId('invoice-totals'));
  check('the totals: ₦1,000.00 charged, total and to pay, no VAT line', /Charges ₦1,000\.00/.test(totalsA) && /Total ₦1,000\.00/.test(totalsA) && /To pay ₦1,000\.00/.test(totalsA) && !totalsA.includes('VAT'), totalsA);
  check('…and the foot Acheva set', (await text(page.getByTestId('invoice-lines'))).includes('Thank you for your business.'));
  const parties = await text(page.locator('.id__parties'));
  check(
    'From: Acheva’s name, address, "RC 1234567 · TIN 12345678-0001", email and phone',
    parties.includes(`From ${ACHEVA_NAME} 12 Test Road Owerri, Imo State RC 1234567 · TIN 12345678-0001 ${ACHEVA_ACCOUNTS} · +234 800 000 0000`),
    parties.slice(0, 200),
  );
  check('Made out to: the partner’s business name, emailed to its owners', (await text(page.getByTestId('invoice-bill-to'))) === A.name && parties.includes(`Emailed to ${BRAND_A}'s owners.`));
  check('Paid into: the settlement account, with the number as the reference', /Paid into ACCESS BANK 0123456789 ACHEVA TEST ACCOUNT/i.test(parties) && parties.includes(`With ${INV_A} as the reference.`), parties.slice(-160));
  check('the trail says it was issued', (await text(page.getByTestId('invoice-trail'))).includes(`Acheva issued ${BRAND_A} invoice ${INV_A} for ${monthName(M3)}: ₦1,000.00, due ${dmy(dueOn)}.`), await text(page.getByTestId('invoice-trail')));
  await shot(page, 'invoice-open');
  rules = await houseRules(page);
  check('the invoice page: house rules', rules.length === 0, rules.join('; '));
  let file = await download(page, () => page.getByTestId('invoice-pdf').click());
  check('Download PDF saves the invoice as a PDF, named for its number and month', file.name === fileName(INV_A, M3, 'pdf') && file.bytes.subarray(0, 5).toString() === '%PDF-', `${file.name} ${file.bytes.subarray(0, 5).toString()}`);
  file = await download(page, () => page.getByTestId('invoice-csv').click());
  const csvA = file.bytes.toString('utf8');
  check(
    'Students (CSV) lists the three students it bills, and no one else',
    file.name === fileName(INV_A, M3, 'csv') && csvA.includes('Registration number') && [Ada, Bola, Chidi].every((s) => csvA.includes(s.registrationNumber)) && !csvA.includes(Dayo.registrationNumber),
    `${file.name} ${csvA.split('\n')[0]}`,
  );

  // A payment: each refusal, then one that counts.
  await page.getByTestId('invoice-record-payment').click();
  dialog = await dialogWith(page, `Record a payment on ${INV_A}`);
  const amount = page.getByTestId('invoice-payment-amount');
  const day = page.getByTestId('invoice-payment-day');
  const savePayment = page.getByTestId('invoice-payment-save');
  await expectSoon('the amount starts at what is left', valueSoon(amount, /^1,000(\.00)?$/));
  check('…and Save waits for the day it was received', (await disabledSoon(savePayment, true)).ok);
  await amount.fill('1,500');
  check('more than is left is refused', (await within(dialog.getByText(`That is more than the ₦1,000.00 left on ${INV_A}.`))) && (await disabledSoon(savePayment, true)).ok);
  await amount.fill('400');
  await typeDay(day, today);
  await expectSoon('a bank transfer of ₦400.00 received today can be saved', disabledSoon(savePayment, false));
  await pick(page, page.getByTestId('invoice-payment-method'), 'Tax withheld');
  check('tax withheld needs the credit note’s number', (await disabledSoon(savePayment, true)).ok && (await text(dialog)).includes('Credit note number'));
  await pick(page, page.getByTestId('invoice-payment-method'), 'Waived');
  await page.getByTestId('invoice-payment-note').fill('No');
  check('a waiver needs a reason of five characters', (await disabledSoon(savePayment, true)).ok);
  await page.getByTestId('invoice-payment-note').fill('');
  await pick(page, page.getByTestId('invoice-payment-method'), 'Bank transfer');
  await typeDay(day, addDays(today, 2));
  await expectSoon('…a day in the future passes the form', disabledSoon(savePayment, false));
  await savePayment.click();
  await expectSoon('…and the API refuses it, in the dialog', textSoon(page.getByTestId('invoice-payment-refused'), 'The day it was received cannot be in the future.'));
  await typeDay(day, today);
  await page.getByTestId('invoice-payment-reference').fill('BANK-REF-400');
  offset = logSize();
  await expectSoon('…the day put right', disabledSoon(savePayment, false));
  await savePayment.click();
  await expectToast('recording it says the owners were told', page, `Recorded. ${BRAND_A}'s owners have been told.`);
  await noDialog(page);
  await expectSoon('the invoice is Part paid', textSoon(page.getByTestId('invoice-status'), 'Part paid'));
  check('…with ₦600.00 left', (await text(page.getByTestId('invoice-balance'))) === '₦600.00');
  const paymentLine = await text(page.getByTestId('invoice-payment-0'));
  check('…the payment listed with its method and reference', paymentLine.includes('₦400.00 · Bank transfer') && paymentLine.includes(`Received ${dmy(today)} · reference BANK-REF-400`), paymentLine);
  check('…and on the trail', (await text(page.getByTestId('invoice-trail'))).includes(`Acheva recorded ₦400.00 received by bank transfer on ${BRAND_A}'s invoice ${INV_A} (reference BANK-REF-400). ₦600.00 is left.`));
  await expectEmail('the owner is told of the payment', OWNER_A, `Acheva recorded a payment on invoice ${INV_A}`, offset);

  // A void is refused while a payment stands; the payment is cancelled; the invoice voided.
  check('the page says to cancel the payment before voiding', await within(page.getByText('To void it, cancel its payment first.')));
  await page.getByTestId('invoice-void-open').click();
  dialog = await dialogWith(page, `Void ${INV_A}?`);
  await page.getByTestId('invoice-void-reason').fill('Issued for the wrong month in a test.');
  await page.getByTestId('invoice-void-confirm').click();
  await expectSoon('a void with a payment on it is refused, saying what to do', textSoon(page.getByTestId('invoice-void-refused'), `Cancel the payments recorded on ${INV_A} first.`));
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await noDialog(page);
  await page.getByTestId('invoice-payment-cancel-0').click();
  dialog = await dialogWith(page, `Cancel this payment on ${INV_A}?`);
  const cancelReason = page.getByTestId('invoice-cancel-payment-reason');
  await cancelReason.fill('Oops');
  check('cancelling a payment needs a reason of five characters', (await disabledSoon(page.getByTestId('invoice-cancel-payment-confirm'), true)).ok);
  await cancelReason.fill('Recorded twice by mistake.');
  offset = logSize();
  await page.getByTestId('invoice-cancel-payment-confirm').click();
  await expectToast('cancelling says the amount is owed again', page, 'Cancelled. The amount is owed again.');
  await noDialog(page);
  await expectSoon('the invoice is Open again, ₦1,000.00 to pay', textSoon(page.getByTestId('invoice-balance'), '₦1,000.00'));
  check('…the payment marked Cancelled, with the reason', (await text(page.getByTestId('invoice-payment-0'))).includes('Cancelled') && (await text(page.getByTestId('invoice-payment-0'))).includes('Recorded twice by mistake.'));
  check('…and the trail says so', (await text(page.getByTestId('invoice-trail'))).includes(`Acheva cancelled the payment of ₦400.00 recorded on ${BRAND_A}'s invoice ${INV_A}. Reason: Recorded twice by mistake.`));
  await expectEmail('the owner is told the payment was cancelled', OWNER_A, `A payment on invoice ${INV_A} was cancelled`, offset);
  await page.getByTestId('invoice-void-open').click();
  dialog = await dialogWith(page, `Void ${INV_A}?`);
  await page.getByTestId('invoice-void-reason').fill('Issued for the wrong month in a test.');
  offset = logSize();
  await page.getByTestId('invoice-void-confirm').click();
  await expectToast('voiding says the owners were told', page, `Voided. ${BRAND_A}'s owners have been told.`);
  await noDialog(page);
  await expectSoon(
    'the page says it is void: why, and that its students go on the next invoice',
    textSoon(page.getByTestId('invoice-voided'), new RegExp(`^Voided on .+: Issued for the wrong month in a test\\. Nothing on it is owed, and the students it billed go on ${escapeRe(BRAND_A)}'s next invoice\\.$`)),
  );
  check('…Void, with nothing left to do on it', (await text(page.getByTestId('invoice-status'))) === 'Void' && (await page.getByTestId('invoice-record-payment').count()) === 0 && (await page.getByTestId('invoice-void-open').count()) === 0);
  const released = await db.collection('billablestudents').find({ partner: A._id, student: { $in: [Ada._id, Bola._id, Chidi._id] } }).toArray();
  check('its students are free for the next invoice', released.length === 3 && released.every((row) => row.invoice === null), JSON.stringify(released.map((row) => row.invoice)));
  await expectEmail('the owner is told it was voided', OWNER_A, `Invoice ${INV_A} was voided`, offset);

  // ── The partner's Billing page: its invoices, and Issue now ───────────────
  await open(page, ADMIN_APP, `/partners/${A.id}/billing`, page.getByTestId('billing-invoices'));
  await page.getByTestId('billing-invoices-table').waitFor({ timeout: 30_000 });
  check('the Billing page lists the partner’s invoices', (await text(page.getByTestId('billing-invoices-table'))).includes(INV_A) && (await text(page.getByTestId('billing-invoices-table'))).includes('Void'));
  check('…links to all of them, filtered to the partner', (await page.getByTestId('billing-invoices-all').getAttribute('href'))?.endsWith(`/invoices?partner=${A.id}`), await page.getByTestId('billing-invoices-all').getAttribute('href'));
  await expectSoon('…and says who they are made out to: the business name, until the partner says', textSoon(page.getByTestId('billing-bill-to-name'), A.name));
  offset = logSize();
  await page.getByTestId('billing-invoices-issue').click();
  dialog = await dialogWith(page, 'Issue invoices now');
  check('Issue now from the Billing page is for this partner', (await text(page.getByTestId('invoice-issue-partner'))).includes(BRAND_A));
  await pick(page, page.getByTestId('invoice-issue-month'), monthName(M3));
  await page.getByTestId('invoice-issue-run').click();
  run = await issuedIn(page);
  const INV_B = run.found[BRAND_A]?.number ?? '';
  check('a voided month can be issued again by hand', /^INV-\d{4,}$/.test(INV_B) && INV_B !== INV_A, run.text);
  await page.getByTestId('invoice-issue-close').click();
  await noDialog(page);
  const invB = await invoiceNamed(INV_B);
  check('…for the same ₦1,000.00', invB?.month === M3 && invB?.totalKobo === 100_000 && invB?.status === 'ISSUED');
  await expectSoon('…and the panel lists it', textSoon(page.getByTestId('billing-invoices-table'), new RegExp(escapeRe(INV_B))));
  await expectEmail('…and its owner is emailed', OWNER_A, `Invoice ${INV_B} from Acheva: ₦1,000.00, due ${dmy(dueOn)}`, offset);
  rules = await houseRules(page);
  check('the Billing page with its invoices: house rules', rules.length === 0, rules.join('; '));

  // ── The partner's owner ───────────────────────────────────────────────────
  const ownerCtx = await newContext(browser);
  const op = await newPage(ownerCtx, 'owner', 'console');
  await signInConsole(op, PARTNER_APP, OWNER_A);
  await op.locator('.shell__item', { hasText: 'Invoices' }).click();
  await op.waitForURL(/\/invoices$/, { timeout: 20_000 });
  const rowLabel = (number, month) => `tr[aria-label="Open ${number}, ${monthName(month)}"]`;
  await op.locator(rowLabel(INV_B, M3)).waitFor({ timeout: 30_000 });
  let tiles = await texts(op.locator('.iv__total'));
  check(
    'the console’s tiles: ₦1,000.00 to pay on 1 invoice, nothing overdue, the day it is due',
    tiles[0] === '₦1,000.00 to pay, on 1 invoice' && tiles[1] === '₦0.00 overdue, on 0 invoices' && tiles[2] === `${dmy(dueOn)} the next day an invoice is due`,
    tiles.join(' | '),
  );
  check('both invoices are listed: the new one Open, the voided one Void', (await text(op.locator(rowLabel(INV_B, M3)).locator('.pt-chip').first())) === 'Open' && (await text(op.locator(rowLabel(INV_A, M3)).locator('.pt-chip').first())) === 'Void');
  check('To pay counts 1', (await text(op.locator('.pt-tab', { hasText: 'To pay' }).locator('.pt-tab__count'))) === '1');
  await op.locator('.pt-tab', { hasText: 'Void' }).click();
  await expectSoon('the Void tab is in the address', urlSoon(op, /\/invoices\?status=void$/));
  await expectSoon('…and shows only the voided invoice', countSoon(op.locator('tbody tr'), 1));
  check('…which is the voided one', (await op.locator(rowLabel(INV_A, M3)).count()) === 1);
  await op.locator('.pt-tab', { hasText: 'All' }).click();
  await expectSoon('All shows both again', countSoon(op.locator('tbody tr'), 2));
  const card = op.locator('section[aria-labelledby="bc-title"]');
  check('the card says invoices are made out to the business name until the owners say', (await text(card)).includes(`Invoices are made out to ${A.name} and emailed to your owners.`), await text(card));
  await shot(op, 'console-invoices');
  rules = await houseRules(op, 'body');
  check('the console’s Invoices: house rules', rules.length === 0, rules.join('; '));

  // Who invoices are made out to.
  await op.locator('.bc__change', { hasText: 'Add your company’s details' }).click();
  dialog = await dialogWith(op, 'Who invoices are made out to');
  const billName = op.locator('.bt__name');
  check('the name starts as the business name', (await billName.inputValue()) === A.name);
  await billName.fill('Ledgerline Education Ltd');
  await op.locator('.bt__line').nth(0).fill('4 Ledger Close');
  await op.locator('.bt__line').nth(1).fill('Ikeja, Lagos');
  await op.locator('.bt__rc').fill('RC 7654321');
  await op.locator('.bt__tin').fill('87654321-0001');
  const newEmail = op.locator('.bt__new-email');
  await newEmail.fill('accounts-at-ledgerline');
  check('an address that is not one cannot be added', (await disabledSoon(op.locator('.bt__add-btn'), true)).ok);
  await newEmail.press('Enter');
  await expectSoon('…and Enter says why', textSoon(op.locator('.bt__error'), 'That does not look like an email address.'));
  await newEmail.fill(ACCOUNTS_A);
  await expectSoon('a real one can', disabledSoon(op.locator('.bt__add-btn'), false));
  await op.locator('.bt__add-btn').click();
  await expectSoon('…and is listed', textSoon(op.locator('.bt__emails'), new RegExp(escapeRe(ACCOUNTS_A))));
  await newEmail.fill(ACCOUNTS_A);
  await expectSoon('the same one twice is refused', textSoon(op.locator('.bt__error'), 'That address is on the list already.'));
  await newEmail.fill('');
  rules = await houseRules(op, 'mat-dialog-container');
  check('the details dialog: house rules', rules.length === 0, rules.join('; '));
  await dialog.getByRole('button', { name: 'Save details' }).click();
  await expectToast('saving says invoices from now on carry them', op, 'Saved. Invoices from now on carry these details.');
  await noDialog(op);
  await expectSoon('the card shows the company', textSoon(card.locator('.bc__name'), 'Ledgerline Education Ltd'));
  check(
    '…its address, RC number, TIN and who else is emailed',
    (await text(card)).includes('4 Ledger Close, Ikeja, Lagos') && (await text(card)).includes('7654321') && (await text(card)).includes('87654321-0001') && (await text(card)).includes(`Your owners, and ${ACCOUNTS_A}`),
    await text(card),
  );
  check('…and who changed it', /Last changed .+ by Ola Ledger\./.test(await text(card.locator('.bc__when'))), await text(card.locator('.bc__when')));
  const billTo = (await db.collection('partnerbillings').findOne({ partner: A._id }))?.billTo;
  check('saved for the partner', billTo?.legalName === 'Ledgerline Education Ltd' && JSON.stringify(billTo?.invoiceEmails) === JSON.stringify([ACCOUNTS_A]) && billTo?.updatedBy?.kind === 'PARTNER');

  // The invoice, as the partner reads it.
  await op.locator('.iv__number', { hasText: INV_B }).click();
  await op.waitForURL(new RegExp(`/invoices/${invB._id}$`), { timeout: 20_000 });
  await op.locator('h1.pt-keep', { hasText: INV_B }).waitFor({ timeout: 30_000 });
  check('the invoice opens: its number, Open, ₦1,000.00 to pay', (await text(op.locator('.in__actions .pt-chip'))) === 'Open' && (await text(op.locator('.in__balance'))) === '₦1,000.00');
  const payTo = await text(op.locator('section[aria-labelledby="in-pay"]'));
  check(
    'it says how to pay: the bank, account number and name, with the invoice number as the reference',
    /Bank ACCESS BANK/i.test(payTo) && payTo.includes('Account number 0123456789') && payTo.includes('Account name ACHEVA TEST ACCOUNT') && payTo.includes(`Reference ${INV_B}`),
    payTo,
  );
  check('it is made out as it was issued, before the details changed', (await text(op.locator('.in__party-name').nth(1))) === A.name && (await text(op.locator('.in__party-name').nth(0))) === ACHEVA_NAME);
  const consoleCells = await texts(op.locator('section[aria-labelledby="in-lines"] tbody tr').first().locator('td'));
  check('the line reads as on Acheva’s side', consoleCells.join(' | ') === `${U.name} | ${SESSION} | 3 | ₦1,500.00 | ₦500.00 | ₦1,000.00`, consoleCells.join(' | '));
  await shot(op, 'console-invoice');
  rules = await houseRules(op, 'body');
  check('the console’s invoice: house rules', rules.length === 0, rules.join('; '));
  file = await download(op, () => op.locator('.in__pdf').click());
  check('the partner downloads the PDF', file.name === fileName(INV_B, M3, 'pdf') && file.bytes.subarray(0, 5).toString() === '%PDF-', file.name);
  file = await download(op, () => op.locator('.in__csv').click());
  check('…and the students’ CSV', file.name === fileName(INV_B, M3, 'csv') && file.bytes.toString('utf8').includes(Ada.registrationNumber), file.name);

  // "We paid", the first time.
  await op.locator('.in__tell').click();
  dialog = await dialogWith(op, `Tell Acheva you paid ${INV_B}`);
  const sendNotice = dialog.getByRole('button', { name: 'Tell Acheva' });
  await expectSoon('the amount starts at what is left', valueSoon(op.locator('.nd__amount'), /^1,000(\.00)?$/));
  await op.locator('.nd__amount').fill('1,200');
  check('more than is left is refused', (await within(op.getByText(`That is more than the ₦1,000.00 left on ${INV_B}.`))) && (await disabledSoon(sendNotice, true)).ok);
  await op.locator('.nd__amount').fill('1,000');
  await typeDay(op.locator('.nd__day'), yesterday);
  await op.locator('.nd__reference').fill('LL');
  check('a reference needs three characters', (await disabledSoon(sendNotice, true)).ok);
  await op.locator('.nd__reference').fill('LL-REF-1');
  await op.locator('.nd__note').fill('Paid from our main account.');
  rules = await houseRules(op, 'mat-dialog-container');
  check('the "we paid" dialog: house rules', rules.length === 0, rules.join('; '));
  await expectSoon('…then it can be sent', disabledSoon(sendNotice, false));
  offset = logSize();
  await sendNotice.click();
  await expectToast('sending says Acheva confirms once the money is in', op, 'Sent. Acheva confirms it once the money is in its account.');
  await noDialog(op);
  await expectSoon(
    'the invoice says who told Acheva what, and that it waits',
    textSoon(op.locator('.in__banner[role="status"]'), new RegExp(`^Ola Ledger told Acheva on .+ that you paid ₦1,000\\.00 on ${escapeRe(dmy(yesterday))} \\(reference LL-REF-1\\)\\. Acheva confirms it once the money is in its account\\.$`)),
  );
  check('…one message at a time: no Tell button while it waits', (await op.locator('.in__tell').count()) === 0);
  check('…the message is listed', (await text(op.locator('section[aria-labelledby="in-notices"]'))).includes('Reference LL-REF-1'));
  check('…and on the trail', (await text(op.locator('section[aria-labelledby="in-trail"]'))).includes(`Told Acheva that ₦1,000.00 was paid on invoice ${INV_B} on ${dmy(yesterday)} (reference LL-REF-1).`));
  await expectEmail('Acheva’s admins are emailed the message', ADMIN_EMAIL, `${BRAND_A} says it paid ₦1,000.00 on ${INV_B}`, offset);
  await op.locator('.in__back').click();
  await op.locator(rowLabel(INV_B, M3)).waitFor({ timeout: 20_000 });
  check('the list marks it Waiting on Acheva', (await text(op.locator(rowLabel(INV_B, M3)))).includes('Waiting on Acheva'));

  // ── Acheva answers ────────────────────────────────────────────────────────
  await open(page, ADMIN_APP, '/invoices', page.getByTestId('invoice-desk'));
  const menuItem = page.locator('.shell__item', { hasText: 'Invoices' });
  await expectSoon('the Invoices menu item counts the message', soon(() => menuItem.getAttribute('aria-label'), 'Invoices, 1 message to answer', 20_000));
  check('…and shows it', (await text(menuItem.locator('.shell__badge'))) === '1');
  await expectSoon('the tile counts it', textSoon(page.getByTestId('invoice-summary-notices'), '1'));
  await page.getByTestId('invoice-summary').getByRole('button', { name: 'Show' }).click();
  await expectSoon('Show filters to messages to answer', urlSoon(page, /notices=open/));
  await expectSoon('…listing only that invoice', countSoon(page.getByTestId('invoice-table').locator('tbody tr'), 1));
  check('…marked Message to answer', (await page.getByTestId(`invoice-row-${INV_B}`).getByTestId('invoice-row-notice').count()) === 1);
  check('…with the filter ticked', await page.getByTestId('invoice-filter-notices').isChecked());
  await page.getByTestId('invoice-filter-notices').uncheck();
  await expectSoon('unticking shows every invoice again', countSoon(page.getByTestId('invoice-table').locator('tbody tr'), (n) => n >= 2));
  await page.locator('.bell').click();
  const bellItem = page.locator('.panel button.item', { hasText: `${BRAND_A} says it paid ₦1,000.00 on ${INV_B}` });
  await bellItem.waitFor({ timeout: 20_000 });
  check(
    'the bell says it, with the reference and what to do',
    (await text(bellItem.locator('.item__message'))) === `Reference LL-REF-1, paid ${dmy(yesterday)}. Confirm it on the invoice once the money is in the account.`,
    await text(bellItem.locator('.item__message')),
  );
  await bellItem.click();
  await page.waitForURL(new RegExp(`/invoices/${invB._id}$`), { timeout: 20_000 });
  const notice = page.getByTestId('invoice-open-notice');
  await notice.waitFor({ timeout: 30_000 });
  check('the bell opens the invoice, with the message on top', (await text(notice)).startsWith(`Ola Ledger at ${BRAND_A} says they paid ₦1,000.00 on ${dmy(yesterday)}, reference LL-REF-1.`), await text(notice));
  check('…and their note', (await text(notice)).includes('Paid from our main account.'));
  await page.getByTestId('invoice-notice-decline').click();
  dialog = await dialogWith(page, `Decline ${BRAND_A}'s message?`);
  await page.getByTestId('invoice-decline-notice-reason').fill('No transfer with that reference has reached the account.');
  offset = logSize();
  await page.getByTestId('invoice-decline-notice-confirm').click();
  await expectToast('declining says the owners were told', page, `Declined. ${BRAND_A}'s owners have been told.`);
  await noDialog(page);
  check('the message is answered', await gone(page.getByTestId('invoice-open-notice')));
  check('…and listed as declined, with why', (await text(page.getByTestId('invoice-notices'))).includes('Declined: No transfer with that reference has reached the account.'));
  await expectSoon('the menu item has nothing left to count', soon(() => menuItem.getAttribute('aria-label'), null, 15_000));
  await expectEmail('the owner is told it was not confirmed', OWNER_A, `Acheva could not confirm your payment on invoice ${INV_B}`, offset);
  await open(op, PARTNER_APP, `/invoices/${invB._id}`, op.locator('h1.pt-keep'));
  await expectSoon(
    'the owner reads why it was not confirmed',
    textSoon(op.locator('.in__banner'), `Acheva could not confirm the payment of ₦1,000.00 on ${dmy(yesterday)}: No transfer with that reference has reached the account.`),
  );
  check('…and may tell Acheva again', await within(op.locator('.in__tell')));
  await op.locator('.in__tell').click();
  dialog = await dialogWith(op, `Tell Acheva you paid ${INV_B}`);
  await typeDay(op.locator('.nd__day'), today);
  await op.locator('.nd__reference').fill('LL-REF-2');
  await expectSoon('the second message can be sent', disabledSoon(dialog.getByRole('button', { name: 'Tell Acheva' }), false));
  await dialog.getByRole('button', { name: 'Tell Acheva' }).click();
  await expectToast('…and is', op, 'Sent.');
  await noDialog(op);
  await open(page, ADMIN_APP, `/invoices/${invB._id}`, page.getByTestId('invoice-open-notice'));
  await page.getByTestId('invoice-notice-confirm').click();
  dialog = await dialogWith(page, `Confirm ${BRAND_A}'s payment?`);
  check('confirming shows the amount, the day and their reference', /Amount ₦1,000\.00/.test(await text(dialog)) && (await text(dialog)).includes(`Paid on ${dmy(today)}`) && (await text(dialog)).includes('Their reference LL-REF-2'), await text(dialog));
  offset = logSize();
  await page.getByTestId('invoice-confirm-notice-confirm').click();
  await expectToast('confirming records it and tells the owners', page, `Confirmed and recorded. ${BRAND_A}'s owners have been told.`);
  await noDialog(page);
  await expectSoon('the invoice is Paid', textSoon(page.getByTestId('invoice-status'), 'Paid'));
  const confirmed = await text(page.getByTestId('invoice-payment-0'));
  check('…by a bank transfer from their message', confirmed.includes('₦1,000.00 · Bank transfer') && confirmed.includes('From their message') && confirmed.includes('reference LL-REF-2'), confirmed);
  check('…paid in full today', (await text(page.getByTestId('invoice-collect'))).includes(`₦1,000.00, in full on ${dmy(today)}`), await text(page.getByTestId('invoice-collect')));
  check('…and the trail says Acheva confirmed it', (await text(page.getByTestId('invoice-trail'))).includes(`Acheva confirmed ${BRAND_A}'s payment of ₦1,000.00 on invoice ${INV_B}.`));
  await expectEmail('the owner is told it was recorded', OWNER_A, `Acheva recorded a payment on invoice ${INV_B}`, offset);
  await open(op, PARTNER_APP, '/invoices?status=paid', op.locator(rowLabel(INV_B, M3)));
  check('the console’s Paid tab has it', (await text(op.locator(rowLabel(INV_B, M3)).locator('.pt-chip').first())) === 'Paid' && (await op.locator('tbody tr').count()) === 1);
  await op.locator('.iv__number', { hasText: INV_B }).click();
  await expectSoon('…and the invoice says thank you', textSoon(op.locator('section[aria-labelledby="in-pay"]'), new RegExp(`Paid in full on ${escapeRe(dmy(today))}\\. Thank you\\.`)));
  check('…with nothing left to tell', (await op.locator('.in__tell').count()) === 0);

  // ── An overdue invoice ────────────────────────────────────────────────────
  offset = logSize();
  const issuedC = await call('POST', '/partner-billing/admin/invoices/run', { token: adminToken, body: { partnerId: A.id, month: M2 } });
  const INV_C = issuedC.data?.issued?.[0]?.number ?? '';
  check(`${monthName(M2)} is issued: ₦200.00 for one student`, issuedC.status === 201 && /^INV-\d{4,}$/.test(INV_C), `${issuedC.status} ${issuedC.message}`);
  const invC = await invoiceNamed(INV_C);
  check('…made out with the details the owner gave, and emailed to their accounts address too', invC?.billTo?.legalName === 'Ledgerline Education Ltd' && (invC?.sentTo ?? []).includes(ACCOUNTS_A) && invC?.totalKobo === 20_000);
  await expectEmail('…which receives it', ACCOUNTS_A, `Invoice ${INV_C} from Acheva: ₦200.00, due ${dmy(dueOn)}`, offset);
  const pastDue = addDays(today, -3);
  await db.collection('partnerinvoices').updateOne({ _id: invC._id }, { $set: { dueOn: pastDue } });
  await open(page, ADMIN_APP, `/invoices/${invC._id}`, page.getByTestId('invoice-overdue'));
  check(
    'an invoice past its day says it is overdue, and how reminders go',
    (await text(page.getByTestId('invoice-overdue'))) ===
      `Overdue: it was due on ${dmy(pastDue)}, and ₦200.00 is still to pay. Reminders go to ${BRAND_A}'s owners every seven days in working hours, four at most.`,
    await text(page.getByTestId('invoice-overdue')),
  );
  check('…and wears Overdue', (await text(page.getByTestId('invoice-status'))) === 'Overdue');
  await expectSoon('the menu item counts it', soon(() => page.locator('.shell__item', { hasText: 'Invoices' }).getAttribute('aria-label'), 'Invoices, 1 overdue', 20_000));
  offset = logSize();
  await page.getByTestId('invoice-remind').click();
  await expectToast('Send a reminder sends it, with the invoice', page, `Reminder sent to ${BRAND_A}'s owners, with the invoice.`);
  check('…on the trail', (await textSoon(page.getByTestId('invoice-trail'), new RegExp(escapeRe(`Acheva reminded ${BRAND_A} that ${INV_C} is overdue.`)))).ok);
  await expectEmail('…and in the owner’s inbox', OWNER_A, `Invoice ${INV_C} is overdue: ₦200.00`, offset);
  await page.getByTestId('invoice-remind').click();
  await expectToast('a second reminder the same day is refused', page, `A reminder about ${INV_C} went in the last day. Send another tomorrow.`);
  await open(op, PARTNER_APP, '/invoices', op.locator(rowLabel(INV_C, M2)));
  tiles = await texts(op.locator('.iv__total'));
  check('the console’s tiles: ₦200.00 to pay and overdue', tiles[0] === '₦200.00 to pay, on 1 invoice' && tiles[1] === '₦200.00 overdue, on 1 invoice', tiles.join(' | '));
  check(
    '…a banner saying how to pay, and to tell Acheva after',
    (await text(op.locator('.iv__banner'))) ===
      'An invoice is overdue. Pay by bank transfer to the account on the invoice, with its number as the reference, then tell Acheva you paid from the invoice’s page.',
    await text(op.locator('.iv__banner')),
  );
  check('…Overdue counted on its tab, and on the row', (await text(op.locator('.pt-tab', { hasText: 'Overdue' }).locator('.pt-tab__count'))) === '1' && (await text(op.locator(rowLabel(INV_C, M2)).locator('.pt-chip').first())) === 'Overdue');
  await op.locator('.iv__number', { hasText: INV_C }).click();
  await expectSoon('the invoice says it is overdue', textSoon(op.locator('.in__banner--due'), `This invoice is overdue: it was due on ${dmy(pastDue)}, and ₦200.00 is still to pay.`));
  check('…made out to the company, emailed to the owners and the accounts address', (await text(op.locator('.in__party-name').nth(1))) === 'Ledgerline Education Ltd' && (await text(op.locator('.in__parties'))).includes(`Emailed to your owners and ${ACCOUNTS_A}.`));

  // ── A member reads; only an owner changes or tells ────────────────────────
  const memberCtx = await newContext(browser);
  const mp = await newPage(memberCtx, 'member', 'console');
  await signInConsole(mp, PARTNER_APP, MEMBER_A);
  await open(mp, PARTNER_APP, '/invoices', mp.locator(rowLabel(INV_C, M2)));
  check('a member reads the invoices, and the details', (await mp.locator('tbody tr').count()) === 3 && (await text(mp.locator('.bc__name'))) === 'Ledgerline Education Ltd');
  check('…cannot change the details, and is told so', (await mp.locator('.bc__change').count()) === 0 && (await within(mp.getByText('Only an owner can change these.'))));
  check('…and the banner does not tell them to tell Acheva', (await text(mp.locator('.iv__banner'))).endsWith('with its number as the reference.'), await text(mp.locator('.iv__banner')));
  await mp.locator('.iv__number', { hasText: INV_C }).click();
  await mp.locator('h1.pt-keep', { hasText: INV_C }).waitFor({ timeout: 30_000 });
  check('on an invoice a member gets no Tell button, and is told who does it', (await mp.locator('.in__tell').count()) === 0 && (await within(mp.getByText('Once it is paid, an owner of your organisation tells Acheva here.'))));
  const memberTells = await call('POST', `/partners/me/invoices/${invC._id}/notices`, { token: memberA.token, body: { amountKobo: 20_000, paidOn: today, reference: 'MEMBER-1' } });
  check('…and the API refuses a member’s message', memberTells.status === 403, `${memberTells.status} ${memberTells.message}`);
  await memberCtx.close();

  // ── Acheva changes the partner's details ──────────────────────────────────
  await open(page, ADMIN_APP, `/partners/${A.id}/billing`, page.getByTestId('billing-bill-to'));
  await expectSoon('the Billing page shows the details the owner gave', textSoon(page.getByTestId('billing-bill-to-name'), 'Ledgerline Education Ltd'));
  await page.getByTestId('billing-bill-to-change').click();
  dialog = await dialogWith(page, `Who ${BRAND_A}'s invoices are made out to`);
  await expectSoon('…the dialog starts from them', valueSoon(page.getByTestId('bill-to-name'), 'Ledgerline Education Ltd'));
  await page.getByTestId('bill-to-name').fill('Ledgerline Education Limited');
  offset = logSize();
  await page.getByTestId('bill-to-save').click();
  await expectToast('Acheva’s change says the owners were told', page, `Saved. ${BRAND_A}'s owners have been told, and invoices from now on carry these details.`);
  await noDialog(page);
  await expectSoon('…and the panel shows it', textSoon(page.getByTestId('billing-bill-to-name'), 'Ledgerline Education Limited'));
  await expectEmail('the owner is emailed the change', OWNER_A, 'Acheva changed your invoice details', offset);
  await open(op, PARTNER_APP, '/invoices', op.locator('.bc__name'));
  await expectSoon('the console shows it, changed by Acheva', textSoon(op.locator('.bc__when'), /by Acheva\.$/));
  check('…with the new name', (await text(op.locator('.bc__name'))) === 'Ledgerline Education Limited');

  // ── A student who paid since, and VAT, on next month's invoice ────────────
  await db.collection('billablestudents').updateOne({ partner: A._id, student: Ada._id }, { $set: { achevaPaidKobo: 50_000, partnerPaidKobo: 30_000, paidAt: new Date() } });
  await open(page, ADMIN_APP, '/invoices', page.getByTestId('invoice-desk'));
  await page.getByTestId('invoice-settings-open').click();
  dialog = await dialogWith(page, 'Acheva on its invoices');
  await page.getByTestId('invoice-settings-vat').fill('7.5');
  await expectSoon('VAT of 7.5% can be saved', disabledSoon(page.getByTestId('invoice-settings-save'), false));
  await page.getByTestId('invoice-settings-save').click();
  await expectToast('…and is', page, 'Saved.');
  await noDialog(page);
  await expectSoon('the card reads 7.5%', textSoon(page.getByTestId('invoice-settings-vat-text'), '7.5%'));
  offset = logSize();
  await page.getByTestId('invoice-issue-open').click();
  dialog = await dialogWith(page, 'Issue invoices now');
  check('from the whole desk, Issue now starts on every partner', (await text(page.getByTestId('invoice-issue-partner'))) === 'Every partner');
  await page.getByTestId('invoice-issue-run').click();
  run = await issuedIn(page);
  const INV_D = run.found[BRAND_A]?.number ?? '';
  const INV_E = run.found[BRAND_B]?.number ?? '';
  check(`every partner is invoiced for ${monthName(M1)}, in one go`, /^INV-\d{4,}$/.test(INV_D) && /^INV-\d{4,}$/.test(INV_E), run.text);
  await page.getByTestId('invoice-issue-close').click();
  await noDialog(page);
  const invD = await invoiceNamed(INV_D);
  const invE = await invoiceNamed(INV_E);
  check(
    `${INV_D}: Efe's ₦1,000.00, less Ada's ₦500.00 paid since, plus 7.5% VAT: ₦537.50`,
    invD?.chargesKobo === 100_000 && invD?.adjustmentsKobo === -50_000 && invD?.subtotalKobo === 50_000 && invD?.vatKobo === 3_750 && invD?.totalKobo === 53_750 && invD?.students === 1,
    JSON.stringify({ charges: invD?.chargesKobo, adjustments: invD?.adjustmentsKobo, subtotal: invD?.subtotalKobo, vat: invD?.vatKobo, total: invD?.totalKobo, students: invD?.students }),
  );
  check('…and this month’s student waits for next month', (await db.collection('billablestudents').findOne({ partner: A._id, student: Femi._id }))?.invoice === null);
  await expectEmail('…emailed to the owner and the accounts address', ACCOUNTS_A, `Invoice ${INV_D} from Acheva: ₦537.50, due ${dmy(dueOn)}`, offset);
  await page.getByTestId(`invoice-row-${INV_D}`).locator('.iv__number').click();
  await page.waitForURL(new RegExp(`/invoices/${invD?._id}$`), { timeout: 20_000 });
  await page.getByTestId('invoice-totals').waitFor({ timeout: 30_000 });
  const totalsD = await text(page.getByTestId('invoice-totals'));
  check(
    'the totals read: charges, students who paid since, subtotal, VAT (7.5%), total',
    totalsD.includes('Charges ₦1,000.00') && totalsD.includes('Students who paid since −₦500.00') && totalsD.includes('Subtotal ₦500.00') && totalsD.includes('VAT (7.5%) ₦37.50') && totalsD.includes('Total ₦537.50') && totalsD.includes('To pay ₦537.50'),
    totalsD,
  );
  const adjustment = await texts(page.getByTestId('invoice-lines').locator('table').nth(1).locator('tbody tr').first().locator('td'));
  check('the student who paid since is a line of its own', adjustment.join(' | ') === `${U.name} | ${SESSION} | 1 | −₦500.00`, adjustment.join(' | '));
  check('it is made out to the name Acheva set, and emailed to the accounts address', (await text(page.getByTestId('invoice-bill-to'))) === 'Ledgerline Education Limited' && (await text(page.locator('.id__parties'))).includes(`Emailed to ${BRAND_A}'s owners and ${ACCOUNTS_A}.`));
  await open(op, PARTNER_APP, `/invoices/${invD?._id}`, op.locator('section[aria-labelledby="in-lines"]'));
  const consoleTotals = await text(op.locator('.in__totals'));
  check(
    'the partner reads the same totals',
    consoleTotals.includes('Students who paid since −₦500.00') && consoleTotals.includes('VAT (7.5%) ₦37.50') && consoleTotals.includes('Total ₦537.50'),
    consoleTotals,
  );
  check('…and the adjustment under its heading', (await text(op.locator('section[aria-labelledby="in-lines"]'))).includes('Students billed earlier who have paid since'));

  // ── Another partner's invoice is nobody else's ────────────────────────────
  check(`${BRAND_B}'s invoice: ₦400.00 and 7.5% VAT`, invE?.totalKobo === 43_000 && String(invE?.partner) === B.id);
  await open(page, ADMIN_APP, `/invoices?partner=${B.id}`, page.getByTestId(`invoice-row-${INV_E}`));
  check('the desk filtered to the other partner lists only its invoice', (await page.getByTestId('invoice-table').locator('tbody tr').count()) === 1 && (await text(page.getByTestId(`invoice-row-${INV_E}`))).includes('₦430.00'));
  await open(op, PARTNER_APP, `/invoices/${invE?._id}`, op.getByText('No such invoice'));
  check('the owner opening the other partner’s invoice is told there is no such invoice', await within(op.getByText('No such invoice')));
  const theirs = await call('GET', `/partners/me/invoices/${invE?._id}`, { token: ownerA.token });
  const theirsPdf = await call('GET', `/partners/me/invoices/${invE?._id}/pdf`, { token: ownerA.token });
  check('…and the API answers 404, for the invoice and its PDF', theirs.status === 404 && theirsPdf.status === 404, `${theirs.status} ${theirsPdf.status}`);
  const desk = await call('GET', '/partner-billing/admin/invoices', { token: ownerA.token });
  check('a partner’s token reaches no part of Acheva’s desk', desk.status === 403, String(desk.status));
  await open(page, ADMIN_APP, '/invoices/0123456789abcdef01234567', page.getByTestId('invoice-missing'));
  check('Acheva opening an invoice that does not exist is told so', await within(page.getByTestId('invoice-missing')));
  await ownerCtx.close();
  await adminCtx.close();

  // ── Phones ────────────────────────────────────────────────────────────────
  const adminPhoneCtx = await newContext(browser, { seed, viewport: PHONE, phone: true });
  const ap = await newPage(adminPhoneCtx, 'admin-phone', 'admin');
  await open(ap, ADMIN_APP, '/dashboard', ap.locator('.tabs__tab').first());
  await ap.locator('.tabs__tab', { hasText: 'More' }).click();
  const moreInvoices = ap.locator('.more__item', { hasText: 'Invoices' });
  await moreInvoices.waitFor({ timeout: 10_000 });
  // The sheet reads the counts live, so one that lands after it opened shows.
  await expectSoon('phone: More has Invoices, with what waits (the overdue invoice)', textSoon(moreInvoices.locator('.more__badge'), '1', 15_000));
  await moreInvoices.click();
  await ap.getByTestId('invoice-table').waitFor({ timeout: 30_000 });
  await expectSoon('phone: the top bar reads Invoices', textSoon(ap.locator('.mbar__title'), 'Invoices'));
  check('phone: the desk’s table becomes cards', (await ap.evaluate(() => getComputedStyle(document.querySelector('[data-testid="invoice-table"] thead')).display)) === 'none');
  await shot(ap, 'phone-desk');
  let tiny = await phoneProblems(ap);
  check('phone: the desk fits, with nothing too small to tap', tiny.length === 0, tiny.join('; '));
  rules = await houseRules(ap);
  check('phone: the desk’s house rules', rules.length === 0, rules.join('; '));
  await ap.getByTestId(`invoice-row-${INV_D}`).locator('.iv__number').click();
  await ap.getByTestId('invoice-number').waitFor({ timeout: 30_000 });
  await expectSoon('phone: an invoice’s top bar reads Invoice', textSoon(ap.locator('.mbar__title'), 'Invoice'));
  check('phone: its number stays on the page, and the "←" link gives way to the arrow', (await ap.getByTestId('invoice-number').isVisible()) && !(await ap.locator('.adm-back').isVisible()) && (await ap.locator('.mbar__back').isVisible()));
  await shot(ap, 'phone-invoice');
  tiny = await phoneProblems(ap);
  check('phone: the invoice fits', tiny.length === 0, tiny.join('; '));
  await ap.getByTestId('invoice-record-payment').click();
  await dialogWith(ap, `Record a payment on ${INV_D}`);
  tiny = await phoneProblems(ap, 'mat-dialog-container');
  check('phone: the payment dialog fits', tiny.length === 0, tiny.join('; '));
  await ap.locator('mat-dialog-container').getByRole('button', { name: 'Cancel', exact: true }).click();
  await noDialog(ap);
  await ap.locator('.mbar__back').click();
  await expectSoon('phone: the back arrow goes to the desk', urlSoon(ap, /\/invoices$/));
  // The partner's Billing page carries the same invoices, in a panel.
  await open(ap, ADMIN_APP, `/partners/${A.id}/billing`, ap.getByTestId('billing-invoices-table'));
  check('phone: the Billing page’s invoices become cards', (await ap.evaluate(() => getComputedStyle(document.querySelector('[data-testid="billing-invoices-table"] thead')).display)) === 'none');
  tiny = await phoneProblems(ap, '[data-testid="billing-invoices"]');
  check('phone: the Billing page’s invoices fit, with nothing too small to tap', tiny.length === 0, tiny.join('; '));
  await adminPhoneCtx.close();

  const ownerPhoneCtx = await newContext(browser, { viewport: PHONE, phone: true });
  const pp = await newPage(ownerPhoneCtx, 'owner-phone', 'console');
  await signInConsole(pp, PARTNER_APP, OWNER_A);
  await pp.locator('.tabs__tab').first().waitFor({ timeout: 30_000 });
  await pp.locator('.tabs__tab', { hasText: 'More' }).click();
  await pp.getByRole('button', { name: 'Invoices', exact: true }).waitFor({ timeout: 10_000 });
  await pp.getByRole('button', { name: 'Invoices', exact: true }).click();
  await pp.locator(rowLabel(INV_D, M1)).waitFor({ timeout: 30_000 });
  await expectSoon('phone (console): the top bar reads Invoices', textSoon(pp.locator('.mbar__title'), 'Invoices'));
  await shot(pp, 'phone-console-invoices');
  tiny = await phoneProblems(pp, 'body');
  check('phone (console): the list fits', tiny.length === 0, tiny.join('; '));
  rules = await houseRules(pp, 'body');
  check('phone (console): house rules', rules.length === 0, rules.join('; '));
  await pp.locator('.iv__number', { hasText: INV_D }).click();
  await pp.locator('h1.pt-keep', { hasText: INV_D }).waitFor({ timeout: 30_000 });
  await expectSoon('phone (console): an invoice’s top bar reads Invoice', textSoon(pp.locator('.mbar__title'), 'Invoice'));
  check('phone (console): the "←" link gives way to the arrow', !(await pp.locator('.in__back').isVisible()) && (await pp.locator('.mbar__back').isVisible()));
  await shot(pp, 'phone-console-invoice');
  tiny = await phoneProblems(pp, 'body');
  check('phone (console): the invoice fits', tiny.length === 0, tiny.join('; '));
  await pp.locator('.in__tell').click();
  await dialogWith(pp, `Tell Acheva you paid ${INV_D}`);
  tiny = await phoneProblems(pp, 'mat-dialog-container');
  check('phone (console): the "we paid" dialog fits', tiny.length === 0, tiny.join('; '));
  const dayFont = await pp.evaluate(() => getComputedStyle(document.querySelector('.nd__day')).fontSize);
  check('phone (console): the day box is 16 px (iOS does not zoom)', dayFont === '16px', dayFont);
  await pp.locator('mat-dialog-container').getByRole('button', { name: 'Cancel', exact: true }).click();
  await noDialog(pp);
  await pp.locator('.mbar__back').click();
  await expectSoon('phone (console): the back arrow goes to the invoices', urlSoon(pp, /\/invoices$/));
  await ownerPhoneCtx.close();

  // ── Under the production policy (CSP and Trusted Types) ──────────────────
  if (CSP_APP) {
    const head = await fetch(`${CSP_APP}/invoices`);
    check('the served build sends the policy', /require-trusted-types-for 'script'/.test(head.headers.get('content-security-policy') ?? ''));
    const cspCtx = await newContext(browser);
    await cspCtx.addInitScript(() => {
      window.__violations = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const cp = await newPage(cspCtx, 'csp', 'console');
    const cspConsole = [];
    cp.on('console', (msg) => {
      if (/Content Security Policy|Trusted Type|TrustedHTML|TrustedScript/i.test(msg.text())) cspConsole.push(msg.text());
    });
    await signInConsole(cp, CSP_APP, OWNER_A);
    await cp.locator('.shell__item', { hasText: 'Invoices' }).click();
    await cp.locator(rowLabel(INV_D, M1)).waitFor({ timeout: 30_000 });
    await cp.locator('.bc__change').click();
    await dialogWith(cp, 'Who invoices are made out to');
    await cp.locator('mat-dialog-container').getByRole('button', { name: 'Cancel', exact: true }).click();
    await noDialog(cp);
    await cp.locator('.iv__number', { hasText: INV_D }).click();
    await cp.locator('h1.pt-keep', { hasText: INV_D }).waitFor({ timeout: 30_000 });
    await cp.locator('.in__tell').click();
    await dialogWith(cp, `Tell Acheva you paid ${INV_D}`);
    await cp.locator('mat-dialog-container mat-datepicker-toggle button').click();
    await cp.locator('.mat-datepicker-content').waitFor({ timeout: 10_000 });
    await cp.keyboard.press('Escape');
    await gone(cp.locator('.mat-datepicker-content'));
    await cp.locator('mat-dialog-container').getByRole('button', { name: 'Cancel', exact: true }).click();
    await noDialog(cp);
    file = await download(cp, () => cp.locator('.in__pdf').click());
    check('under the policy the PDF still downloads', file.name === fileName(INV_D, M1, 'pdf') && file.bytes.subarray(0, 5).toString() === '%PDF-', file.name);
    const violations = await cp.evaluate(() => window.__violations ?? []);
    check('under the policy: the list, both dialogs, the calendar and the download break no rule', violations.length === 0 && cspConsole.length === 0, [...violations, ...cspConsole].slice(0, 3).join(' | '));
    await cspCtx.close();
  }

  // ── Where requests went ───────────────────────────────────────────────────
  // The admin console's index.html loads its typeface from Google Fonts; nothing else may leave either app.
  const FONTS = new Set(['https://fonts.googleapis.com', 'https://fonts.gstatic.com']);
  const consoleOrigins = new Set([new URL(PARTNER_APP).origin, ...(CSP_APP ? [new URL(CSP_APP).origin] : [])]);
  const away = (r) => !/^(data|blob):/.test(r.url) && !r.url.startsWith(`${DEV_API}/`);
  const adminElsewhere = requests.filter((r) => r.app === 'admin' && away(r) && new URL(r.url).origin !== new URL(ADMIN_APP).origin && !FONTS.has(new URL(r.url).origin));
  check('the admin console talks to nothing but itself, the API and its fonts', adminElsewhere.length === 0, [...new Set(adminElsewhere.map((r) => new URL(r.url).origin))].join(', '));
  const consoleElsewhere = requests.filter((r) => r.app === 'console' && away(r) && !consoleOrigins.has(new URL(r.url).origin));
  check('the partner console talks to nothing but itself and the API', consoleElsewhere.length === 0, [...new Set(consoleElsewhere.map((r) => new URL(r.url).origin))].join(', '));
  const leaked = requests.filter((r) => r.auth && !r.url.startsWith(`${DEV_API}/`));
  check('a token is only ever sent to the API', leaked.length === 0, leaked.map((r) => r.url).slice(0, 3).join(', '));
  check('no page threw', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('nothing was logged as an error', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (error) {
  failures += 1;
  console.log(`FAIL  harness error — ${error.stack ?? error}`);
  if (pageErrors.length) console.log(`      page errors: ${pageErrors.slice(0, 3).join(' | ')}`);
  if (consoleErrors.length) console.log(`      console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
  mkdirSync(OUT, { recursive: true });
  for (const { page, label } of openPages) {
    if (!page.isClosed()) await page.screenshot({ path: `${OUT}/${label}.png`, fullPage: true }).catch(() => undefined);
  }
} finally {
  await browser?.close().catch(() => undefined);
  const partnerIds = made.partners;
  const people = [...made.users, ...made.admins];
  await db.collection('partnerinvoices').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('billablestudents').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerbillings').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('chargechanges').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerpaystacks').deleteMany({ partner: { $in: partnerIds } });
  // Every key each partner connected (white-label §8, 2026-12-24).
  await db.collection('partnerpaystackkeys').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('transactions').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerauditevents').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('notifications').deleteMany({ $or: [{ 'meta.partnerId': { $in: partnerIds.map(String) } }, { recipient: { $in: made.admins } }] });
  await db.collection('accountdevices').deleteMany({ account: { $in: people } });
  await db.collection('signinchallenges').deleteMany({ account: { $in: people } });
  await db.collection('partnerusers').deleteMany({ _id: { $in: made.users } });
  await db.collection('admins').deleteMany({ _id: { $in: made.admins } });
  await db.collection('students').deleteMany({ _id: { $in: made.students } });
  await db.collection('departments').deleteMany({ _id: { $in: made.departments } });
  await db.collection('faculties').deleteMany({ _id: { $in: made.faculties } });
  await db.collection('schools').deleteMany({ _id: { $in: made.schools } });
  await db.collection('partners').deleteMany({ _id: { $in: partnerIds }, isDefault: { $ne: true } });
  const restore = {};
  const unset = {};
  for (const key of ['partnerSettlement', 'partnerInvoicing']) {
    if (settingsBefore?.[key]) restore[key] = settingsBefore[key];
    else unset[key] = '';
  }
  await db.collection('platformsettings').updateOne(
    { key: 'GLOBAL' },
    { ...(Object.keys(restore).length ? { $set: restore } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) },
  );
  if (leaseHeld) await db.collection('joblocks').updateOne({ _id: LEASE_JOB, owner: LEASE_OWNER }, { $set: { until: new Date() } });
  const left =
    (await db.collection('partners').countDocuments({ _id: { $in: partnerIds } })) +
    (await db.collection('partnerinvoices').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('billablestudents').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('admins').countDocuments({ _id: { $in: made.admins } })) +
    (await db.collection('schools').countDocuments({ _id: { $in: made.schools } })) +
    (await db.collection('students').countDocuments({ _id: { $in: made.students } }));
  const lease = await db.collection('joblocks').findOne({ _id: LEASE_JOB });
  check('cleaned up: the partners, their invoices and counts, the admin, the universities; the sweep’s lease freed', left === 0 && (!lease || lease.owner !== LEASE_OWNER || lease.until <= new Date()));
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
