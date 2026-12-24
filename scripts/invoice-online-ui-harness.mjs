/**
 * Paying one of Acheva's invoices online, in two browsers (white-label §8;
 * the user, 2026-12-23: "continue building the process to pay invoice
 * online"): the partner console's Pay online and its way back from
 * Paystack, and what the admin console shows of it.
 *
 * The owner opens a checkout for part of an invoice and leaves Paystack's
 * page unpaid: the invoice says a payment was started, and Acheva's page
 * says it cannot be voided meanwhile (a void is refused). Paying the same
 * amount goes back to the same checkout; paid, the owner comes back to the
 * invoice and reads it there. The rest is opened, given up on (the page
 * says nothing was taken), and paid after all. A member reads that an
 * owner can pay online, and the API refuses them. Acheva's page lists
 * each payment as Paid online, its bell says so, a payment recorded by
 * hand cannot be Paid online, and cancelling one warns that it must be
 * refunded from Paystack first. On a second invoice, a checkout paid
 * without coming back is found when the owner presses Pay again. Then a
 * phone, the production policy (with IOU_CSP_APP: a whole payment under
 * the CSP and Trusted Types), the house rules and where every request went.
 *
 *   IOU_API=http://localhost:3100 IOU_API_LOG=<that server's log> \
 *   npm run test:invoice-online-ui
 *
 * Needs the admin console (IOU_ADMIN_APP, default :4300), the partner
 * console (IOU_PARTNER_APP, default :4500) and a test API started with
 * DEVICE_CHECK=off, EMAIL_DELIVERY=log and
 * PARTNER_PAYSTACK_API_BASE=http://127.0.0.1:3998: the Paystack stand-in
 * this script runs (IOU_FAKE_PORT). The consoles' :3000 calls are rerouted
 * to the test API. The stand-in answers with
 * https://checkout.paystack.com/<reference> links, and no browser ever
 * reaches that address: every request to it is answered here with a page
 * of our own. Acheva's Paystack TEST key is read from acheva-nestjs/.env,
 * so the stand-in can tell the API's calls apart, and is never printed.
 * IOU_API_LOG (the API's log) adds the email checks. IOU_CSP_APP names the
 * partner console's production build served with its headers (`npm run
 * build`, then `npm run serve:dist -- --port 4501 --api
 * http://localhost:3000` in acheva-partner-WEB-UI).
 *
 * It holds three leases for the run (`partner-invoices`,
 * `payment-reconciler`, `partner-invoice-payments`), so no API on the test
 * database invoices, settles or catches up behind its back, and frees them
 * at the end. Run it alone: never beside the billing or invoice harnesses,
 * which share the port, the leases and Acheva's settings.
 *
 * Refuses :3000 and any database whose name lacks "e2e" or "test". Stages
 * its own admin, partner, team, university, students and counted rows, and
 * removes everything it made. Screenshots are saved only for a failure,
 * unless IOU_SHOTS names a folder for a picture of each page.
 */
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';

const API = (process.env.IOU_API ?? 'http://localhost:3100').replace(/\/+$/, '');
const LOG = process.env.IOU_API_LOG ?? null;
const ADMIN_APP = (process.env.IOU_ADMIN_APP ?? 'http://localhost:4300').replace(/\/+$/, '');
const PARTNER_APP = (process.env.IOU_PARTNER_APP ?? 'http://localhost:4500').replace(/\/+$/, '');
const CSP_APP = process.env.IOU_CSP_APP?.replace(/\/+$/, '') ?? null;
const DB = process.env.IOU_DB ?? 'AchevaDB_e2e';
const OUT = process.env.IOU_OUT ?? 'screenshots/invoice-online';
const SHOTS = process.env.IOU_SHOTS ?? null;
const FAKE_PORT = Number(process.env.IOU_FAKE_PORT ?? 3998);
const DEV_API = 'http://localhost:3000';
const CHECKOUT = 'https://checkout.paystack.com';
const STAMP = Date.now().toString(36);
const TAG = STAMP.slice(-4).toUpperCase();
const DOMAIN = 'e2e.acheva.test';
const SESSION = '2026/2027';
const BRAND = `Paywell ${TAG}`;
const ADMIN_EMAIL = `iou.admin.${STAMP}@${DOMAIN}`;
const ADMIN_PASSWORD = 'Online-Admin-UI-7q!';
const PASSWORD = 'Online-Console-UI-7q!';
const OWNER = `iou.owner.${STAMP}@${DOMAIN}`;
const MEMBER = `iou.member.${STAMP}@${DOMAIN}`;
const OWNER_NAME = 'Ola Paywell';
const LEASE_OWNER = `iou-harness-${STAMP}`;
const LEASES = ['partner-invoices', 'payment-reconciler', 'partner-invoice-payments'];
const LEASE_MS = 40 * 60_000;
const PAYMENT_REF = /^TXN[0-9A-Z]{13}$/;
const DESKTOP = { width: 1440, height: 1000 };
const PHONE = { width: 390, height: 844 };

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}". Use a test database.`);
  process.exit(2);
}
if (API === DEV_API || /127\.0\.0\.1:3000$/.test(API)) {
  console.error('Refusing to run against :3000, the dev API on the dev database. Start a test API (IOU_API).');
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
/** The key the API signs Acheva's Paystack calls with: only to tell its calls apart. Never printed. */
const ACHEVA_KEY = String(env.PAYSTACK_SECRET_KEY ?? env.PAYSTACK_LIVE_SECRET_KEY ?? '')
  .trim()
  .replace(/^["']|["']$/g, '');
if (!ACHEVA_KEY.startsWith('sk_test_')) {
  console.error("acheva-nestjs/.env has no Paystack TEST secret key, which the test API uses for Acheva's own Paystack.");
  process.exit(2);
}
/** A member's token signed here, for an API call the page would never make. */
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

// ── Paystack's pricing, as the API and the console work it (paystack-charge.ts) ──
const PRICING = { perMille: 15, flatKobo: 10_000, flatWaivedBelowKobo: 250_000, capKobo: 200_000 };
const chargeOn = (total) =>
  Math.min(Math.ceil((total * PRICING.perMille) / 1000) + (total < PRICING.flatWaivedBelowKobo ? 0 : PRICING.flatKobo), PRICING.capKobo);
const grossUp = (amount) => {
  let total = amount;
  for (let step = 0; step < 20; step += 1) {
    const next = amount + chargeOn(total);
    if (next === total) break;
    total = next;
  }
  while (total - chargeOn(total) < amount) total += 1;
  return total;
};
const naira = (kobo) => `₦${String(Math.floor(kobo / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(kobo % 100).padStart(2, '0')}`;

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
/** An email check, only when IOU_API_LOG names the server's log. */
async function expectEmail(name, to, subject, offset) {
  if (!LOG) return;
  check(name, await emailed(to, subject, offset), `no "${subject}" to ${to} in the log`);
}

// ── Days and months ─────────────────────────────────────────────────────────
const lagosToday = () => new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
/** 2026-12-25 → 25/12/2026, day first. */
const dmy = (day) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
/** The month `n` months before `day`'s, as 2026-09. */
const monthBefore = (day, n) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 - n, 1)).toISOString().slice(0, 7);
/** "23/12/2026, 23:50", as both consoles write a moment. */
const DAY_TIME = String.raw`\d{2}/\d{2}/\d{4}, \d{2}:\d{2}`;

// ── The stand-in for Paystack ───────────────────────────────────────────────
const fake = {
  transactions: new Map(),
  /** Each call, with whether it carried Acheva's key (never the key itself). */
  requests: [],
};
const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const key = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      body = {};
    }
    fake.requests.push({ method: req.method, path: req.url, achevaKey: key === ACHEVA_KEY, body });
    if (key !== ACHEVA_KEY) return send(res, 401, { status: false, message: 'Invalid key' });
    const url = new URL(req.url, 'http://fake');
    if (req.method === 'POST' && url.pathname === '/transaction/initialize') {
      fake.transactions.set(body.reference, { ...body, status: 'abandoned' });
      return send(res, 200, {
        status: true,
        message: 'Authorization URL created',
        data: { authorization_url: `${CHECKOUT}/${body.reference}`, access_code: 'ac_e2e', reference: body.reference },
      });
    }
    const verifyMatch = url.pathname.match(/^\/transaction\/verify\/([^/]+)$/);
    if (req.method === 'GET' && verifyMatch) {
      const tx = fake.transactions.get(decodeURIComponent(verifyMatch[1]));
      if (!tx) return send(res, 400, { status: false, message: 'Transaction reference not found' });
      return send(res, 200, {
        status: true,
        message: 'Verification successful',
        data: {
          status: tx.status,
          reference: tx.reference,
          amount: Number(tx.amount),
          currency: 'NGN',
          paid_at: tx.paidAt ?? null,
          subaccount: {},
          fees_split: null,
        },
      });
    }
    return send(res, 404, { status: false, message: `No such route on the stand-in: ${req.method} ${url.pathname}` });
  });
});
const initializeCalls = (reference) =>
  fake.requests.filter((r) => r.method === 'POST' && r.path === '/transaction/initialize' && r.body?.reference === reference);
/** The owner pays on Paystack's page. */
const payOnStandIn = (reference) => {
  const tx = fake.transactions.get(reference);
  if (!tx) return false;
  Object.assign(tx, { status: 'success', paidAt: new Date().toISOString() });
  return true;
};

// ── Browsers ────────────────────────────────────────────────────────────────
const pageErrors = [];
const consoleErrors = [];
const requests = [];
const openPages = [];
/** Every request a browser sent to Paystack's checkout, answered here and never sent on. */
const stubbed = [];

async function newContext(browser, { seed = null, viewport = DESKTOP, phone = false } = {}) {
  const ctx = await browser.newContext({
    viewport,
    isMobile: phone,
    hasTouch: phone,
    deviceScaleFactor: phone ? 2 : 1,
    timezoneId: 'Africa/Lagos',
  });
  const ip = address();
  await ctx.route(/^http:\/\/localhost:3000\//, async (route) => {
    const request = route.request();
    // The API builds Paystack's way back from the console's Origin.
    const origin = await request.headerValue('origin');
    return route.continue({
      url: request.url().replace(DEV_API, API),
      headers: { ...request.headers(), ...(origin ? { origin } : {}), 'x-forwarded-for': ip },
    });
  });
  // Paystack's checkout is never reached: a page of our own stands in for it.
  await ctx.route(/^https:\/\/checkout\.paystack\.com\//, (route) => {
    const url = route.request().url();
    stubbed.push(url);
    const reference = new URL(url).pathname.slice(1).replace(/[^0-9A-Z]/g, '');
    return route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html lang="en"><head><title>Paystack stand-in</title></head><body><h1>Paystack stand-in</h1><p id="reference">${reference}</p></body></html>`,
    });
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
 * edge of every box that is not inline. Anything not displayed is left out.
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

/**
 * The house rules on what is visible inside `root`: no text heavier than
 * 500, no green, every text button with an edge (a border, or a solid
 * fill that is not white) and a label of weight 400 at most. Tabs,
 * switches, the phone shells' own controls and icon-only buttons (named
 * by an aria-label) are not text buttons.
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

/** A picture of the page, only when IOU_SHOTS names a folder (to look at the pages by eye). */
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

/**
 * Presses Pay in the open Pay dialog and waits for the browser to land on
 * Paystack's checkout (the page of our own): the reference it opened.
 */
async function payInDialog(page, dialog) {
  const landed = settled(page.waitForURL(/^https:\/\/checkout\.paystack\.com\//, { timeout: 30_000 }));
  await dialog.locator('.pd__go').click();
  await landed;
  await page.locator('#reference').waitFor({ timeout: 10_000 });
  return new URL(page.url()).pathname.slice(1);
}

/** Paystack sends the owner back to the address the checkout was opened with. */
async function backFromPaystack(page, reference) {
  const opened = fake.transactions.get(reference);
  if (!opened?.callback_url) throw new Error(`the stand-in has no way back for ${reference}`);
  await page.goto(`${opened.callback_url}?trxref=${reference}&reference=${reference}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.locator('.in__returned').waitFor({ timeout: 60_000 });
}

/** Opens the Pay dialog on the invoice page the owner is on. */
async function openPay(page, number) {
  await page.locator('.in__pay-online').click();
  return dialogWith(page, `Pay ${number} online`);
}

// ── The run ─────────────────────────────────────────────────────────────────
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(FAKE_PORT, '127.0.0.1', resolve);
  });
} catch {
  console.error(`Port ${FAKE_PORT} is busy: another billing harness is running. Run this one alone.`);
  process.exit(1);
}

await mongoose.connect(uri);
const db = mongoose.connection.db;
const { ObjectId } = mongoose.Types;
const made = { admins: [], partners: [], users: [], schools: [], faculties: [], departments: [], students: [], invoices: [] };
const settingsBefore = await db.collection('platformsettings').findOne({ key: 'GLOBAL' });
const held = [];
let browser;

/** Holds `job`'s lease, waiting a little if an API is running it right now. */
async function holdLease(job) {
  const locks = db.collection('joblocks');
  for (let i = 0; i < 30; i += 1) {
    try {
      await locks.findOneAndUpdate(
        { _id: job, until: { $lte: new Date() } },
        { $set: { owner: LEASE_OWNER, until: new Date(Date.now() + LEASE_MS) } },
        { upsert: true },
      );
      held.push(job);
      return;
    } catch (error) {
      if (error?.code !== 11000) throw error;
      await sleep(4_000);
    }
  }
  throw new Error(`An API is running "${job}" and holds its lease. Try again in a few minutes.`);
}

async function stageAdmin() {
  const now = new Date();
  const _id = new ObjectId();
  await db.collection('admins').insertOne({
    _id, firstname: 'Online', lastname: 'Harness', email: ADMIN_EMAIL, accountType: 'ADMIN',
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

async function stagePartner() {
  const now = new Date();
  const _id = new ObjectId();
  let serialPrefix;
  do {
    serialPrefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
  } while (serialPrefix === 'ACV' || (await db.collection('partners').findOne({ serialPrefix })));
  // The brand as the API writes it when Acheva sets a partner up (the schema requires each field).
  await db.collection('partners').insertOne({
    _id, name: `${BRAND} Holdings Ltd`, slug: `iou-${STAMP}`, serialPrefix, status: 'LIVE', isDefault: false,
    teamEmailDomains: [DOMAIN], domains: [],
    branding: { name: BRAND, shortName: BRAND.slice(0, 24), primary: '#2793FF', secondary: '#77BBFF', logo: null, logoOnDark: null, icon: null, version: 1 },
    showPoweredBy: false, features: { allowed: [], required: [] }, achevaNote: null, createdAt: now, updatedAt: now,
  });
  made.partners.push(_id);
  return { _id, id: String(_id) };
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

async function stageUniversity(partner, firstNames) {
  const now = new Date();
  const schoolId = new ObjectId();
  const facultyId = new ObjectId();
  const departmentId = new ObjectId();
  await db.collection('schools').insertOne({ _id: schoolId, name: `${BRAND} University`, acronym: `IOU${TAG}`, isActive: true, partner: partner._id, createdAt: now, updatedAt: now });
  made.schools.push(schoolId);
  await db.collection('faculties').insertOne({ _id: facultyId, name: `Faculty ${STAMP}`, school: schoolId, createdAt: now, updatedAt: now });
  made.faculties.push(facultyId);
  await db.collection('departments').insertOne({ _id: departmentId, name: `Department ${STAMP}`, faculty: facultyId, levelCount: 4, createdAt: now, updatedAt: now });
  made.departments.push(departmentId);
  const students = {};
  for (const first of firstNames) {
    const _id = new ObjectId();
    await db.collection('students').insertOne({
      _id, firstname: first, lastname: 'Online', fullName: `ONLINE, ${first}`, email: `iou.${first.toLowerCase()}.${STAMP}@${DOMAIN}`,
      registrationNumber: `IOU${STAMP}${first}`.toUpperCase(), school: schoolId, faculty: facultyId, department: departmentId,
      level: '100', admissionYear: 2026, accountType: 'STUDENT', emailVerified: true, isActive: true, academicStanding: 'IN_PROGRAMME',
      refreshTokens: [], createdAt: now, updatedAt: now,
    });
    made.students.push(_id);
    students[first] = { _id };
  }
  return { _id: schoolId, students };
}

/** A student counted on `countedOn`, as the counting sweep writes them (one row per student per session). */
async function stageCounted(partner, school, student, countedOn, achevaChargeKobo) {
  const now = new Date();
  await db.collection('billablestudents').insertOne({
    partner: partner._id, school: school._id, session: SESSION, student: student._id, countedOn,
    achevaChargeKobo, partnerChargeKobo: 30_000, achevaPeriod: null, partnerPeriod: null,
    paidAt: null, transaction: null, achevaPaidKobo: 0, partnerPaidKobo: 0,
    splitProblem: null, invoice: null, billedOwedKobo: 0, invoiceTrail: [], createdAt: now, updatedAt: now,
  });
}

try {
  for (const job of LEASES) await holdLease(job);
  const today = lagosToday();
  const [M1, M2] = [1, 2].map((n) => monthBefore(today, n));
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
  const P = await stagePartner();
  await stageMember(P, OWNER, 'Ola', 'Paywell', true);
  const member = await stageMember(P, MEMBER, 'Tobi', 'Paywell', false);
  const U = await stageUniversity(P, ['Ada', 'Bola', 'Chidi']);
  const { Ada, Bola, Chidi } = U.students;
  // M2: Chidi (₦6,000) → invoice X; M1: Ada (₦1,500) and Bola (₦1,000) → invoice Y, ₦2,500.
  await stageCounted(P, U, Chidi, `${M2}-08`, 600_000);
  await stageCounted(P, U, Ada, `${M1}-10`, 150_000);
  await stageCounted(P, U, Bola, `${M1}-11`, 100_000);
  const issue = async (month) => {
    const run = await call('POST', '/partner-billing/admin/invoices/run', { token: adminToken, body: { month, partnerId: P.id } });
    const issued = run.data?.issued?.[0];
    if (!issued?.id) throw new Error(`Issuing ${month} issued nothing: ${run.status} ${run.message} ${JSON.stringify(run.data?.skipped ?? null)}`);
    made.invoices.push(new ObjectId(issued.id));
    return db.collection('partnerinvoices').findOne({ _id: new ObjectId(issued.id) });
  };
  // Months only move forward: the older one first.
  const X = await issue(M2);
  const Y = await issue(M1);
  const INV_X = X.number;
  const INV_Y = Y.number;
  const X_ID = String(X._id);
  const Y_ID = String(Y._id);
  check('staged: two invoices, ₦6,000 and ₦2,500', X.totalKobo === 600_000 && Y.totalKobo === 250_000, `${X.totalKobo} / ${Y.totalKobo}`);

  browser = await chromium.launch();
  await warmUp(browser);

  // ── Acheva's page, before anyone pays ─────────────────────────────────────
  const adminCtx = await newContext(browser, { seed });
  const ap = await newPage(adminCtx, 'admin', 'admin');
  await open(ap, ADMIN_APP, `/invoices/${Y_ID}`, ap.getByTestId('invoice-number'));
  await expectSoon(
    "Acheva's page says the partner's owners can pay it online",
    textSoon(ap.getByTestId('invoice-online-state'), `${BRAND}'s owners can pay it online, on Acheva's Paystack.`),
  );
  check('…and no checkout is open', (await ap.getByTestId('invoice-live-checkout').count()) === 0);

  // ── The owner: Pay online ─────────────────────────────────────────────────
  const ownerCtx = await newContext(browser);
  const op = await newPage(ownerCtx, 'owner', 'console');
  await signInConsole(op, PARTNER_APP, OWNER);
  await open(op, PARTNER_APP, `/invoices/${Y_ID}`, op.locator('h1.pt-keep', { hasText: INV_Y }));
  await expectSoon('the owner is offered Pay online', textSoon(op.locator('.in__pay-online'), 'Pay online'));
  check('…by card or bank transfer, Paystack’s charge on top', (await text(op.locator('.in__pay-hint'))) === 'By card or bank transfer on Paystack. Paystack’s charge is added on top.');
  check('…with the bank transfer offered as the other way', (await text(op.locator('.in__sub'))) === 'Or pay by bank transfer');
  check('…and "Tell Acheva you paid" stepping back to an outline', /\bpt-btn--outline\b/.test((await op.locator('.in__tell').getAttribute('class')) ?? ''));
  check('…and no payment in progress', (await op.locator('.in__live').count()) === 0 && (await op.locator('.in__returned').count()) === 0);
  await shot(op, 'invoice-to-pay');
  let rules = await houseRules(op, 'main');
  check('the invoice page: house rules (weight, colour, borders)', rules.length === 0, rules.join('; '));

  let dialog = await openPay(op, INV_Y);
  const amount = dialog.locator('.pd__amount');
  const go = dialog.locator('.pd__go');
  const terms = async () => `${await text(dialog.locator('.pd__credit'))} | ${await text(dialog.locator('.pd__fee'))} | ${await text(dialog.locator('.pd__total'))}`;
  const termsFor = (kobo) => `${naira(kobo)} | ${naira(grossUp(kobo) - kobo)} | ${naira(grossUp(kobo))}`;
  await expectSoon('the dialog starts at what is left', valueSoon(amount, '2,500'));
  await expectSoon('…and shows what goes on the invoice, Paystack’s charge and what is paid', soon(terms, termsFor(250_000)));
  check('…the button saying what Paystack will take', (await text(go)) === `Pay ${naira(grossUp(250_000))} on Paystack`, await text(go));
  rules = await houseRules(op, 'mat-dialog-container');
  check('the Pay dialog: house rules', rules.length === 0, rules.join('; '));
  await amount.fill('0');
  await expectSoon('nothing to pay is refused, as typed', textSoon(dialog.locator('.pd__error'), 'Enter the amount to pay, in naira and kobo.'));
  await expectSoon('…and Pay waits', disabledSoon(go, true));
  await amount.fill('50');
  await expectSoon('under ₦100 is refused', textSoon(dialog.locator('.pd__error'), 'Pay at least ₦100.00 online.'));
  await amount.fill('3000');
  await expectSoon('more than is left is refused, naming the invoice', textSoon(dialog.locator('.pd__error'), `That is more than the ₦2,500.00 left on ${INV_Y}.`));
  check('…and no terms are shown for it', (await dialog.locator('.pd__terms').count()) === 0);
  await amount.fill('');
  await expectSoon('an empty box says how much may be paid', textSoon(dialog.locator('.pt-hint').first(), 'Up to ₦2,500.00.'));
  await amount.fill('1000');
  await expectSoon('a part payment: the box adds its comma', valueSoon(amount, '1,000'));
  await expectSoon('…and the terms follow it', soon(terms, termsFor(100_000)));
  await expectSoon('…and Pay is on', disabledSoon(go, false));
  check('…saying what Paystack will take', (await text(go)) === `Pay ${naira(grossUp(100_000))} on Paystack`, await text(go));
  await shot(op, 'pay-dialog');

  const ref1 = await payInDialog(op, dialog);
  check('Pay takes the owner to Paystack’s checkout for a new payment', PAYMENT_REF.test(ref1), op.url());
  if (!fake.transactions.has(ref1)) throw new Error('The API did not ask the stand-in: start the test API with PARTNER_PAYSTACK_API_BASE=http://127.0.0.1:3998.');
  const opened1 = fake.transactions.get(ref1);
  check('…Paystack asked for what the dialog said, on Acheva’s key', Number(opened1.amount) === grossUp(100_000) && initializeCalls(ref1).every((r) => r.achevaKey), String(opened1.amount));
  check('…with the owner’s address for its receipt', opened1.email === OWNER);
  check('…and the way back to this invoice on this console', opened1.callback_url === `${PARTNER_APP}/invoices/${Y_ID}`, opened1.callback_url);
  check('…and the browser never left for the real Paystack', stubbed.some((url) => url.endsWith(`/${ref1}`)));

  // The owner leaves Paystack's page without paying and opens the invoice again.
  await open(op, PARTNER_APP, `/invoices/${Y_ID}`, op.locator('.in__live'));
  await expectSoon(
    'back on the invoice: a payment was started, when and by whom',
    textSoon(op.locator('.in__live'), new RegExp(`^A payment of ₦1,000\\.00 was started online on ${DAY_TIME} by ${OWNER_NAME}\\. If it went through, it shows here within a few minutes\\.$`)),
  );
  check('…nothing is on the invoice yet', (await text(op.locator('.in__balance'))) === '₦2,500.00');

  // ── Acheva's page while the checkout is open ──────────────────────────────
  await open(ap, ADMIN_APP, `/invoices/${Y_ID}`, ap.getByTestId('invoice-live-checkout'));
  await expectSoon(
    "Acheva's page says a checkout is open, and that a void waits for it",
    textSoon(
      ap.getByTestId('invoice-live-checkout'),
      new RegExp(`^${escapeRe(BRAND)} started paying ₦1,000\\.00 online on ${DAY_TIME} \\(${OWNER_NAME}\\)\\. It cannot be voided until that checkout finishes or lapses, 15 minutes after it opened\\.$`),
    ),
  );
  await ap.getByTestId('invoice-void-open').click();
  dialog = await dialogWith(ap, `Void ${INV_Y}?`);
  await ap.getByTestId('invoice-void-reason').fill('Issued while we were testing.');
  await ap.getByTestId('invoice-void-confirm').click();
  await expectSoon(
    '…and voiding it now is refused, saying until when',
    textSoon(
      ap.getByTestId('invoice-void-refused'),
      new RegExp(`^A payment of ₦1,000\\.00 on ${escapeRe(INV_Y)} was started online at \\d{2}:\\d{2}\\. Try again after \\d{2}:\\d{2}, once that checkout has finished or lapsed\\.$`),
    ),
  );
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await noDialog(ap);
  check('…the invoice still stands', (await db.collection('partnerinvoices').findOne({ _id: Y._id }))?.live === true);

  // ── The owner goes back to the same checkout and pays ─────────────────────
  dialog = await openPay(op, INV_Y);
  await expectSoon(
    'the Pay dialog says a checkout is open, and that the same amount goes back to it',
    textSoon(dialog.locator('.pd__live'), new RegExp(`^A checkout for ₦1,000\\.00 was opened on ${DAY_TIME} by ${OWNER_NAME}\\. Paying the same amount takes you back to it\\.$`)),
  );
  await dialog.locator('.pd__amount').fill('1000');
  await expectSoon('…the terms for ₦1,000', soon(terms, termsFor(100_000)));
  const again1 = await payInDialog(op, dialog);
  check('paying the same amount goes back to the same checkout', again1 === ref1, `${again1} vs ${ref1}`);
  check('…and Paystack was not asked to open another', initializeCalls(ref1).length === 1 && fake.requests.filter((r) => r.path === '/transaction/initialize').length === 1);

  let offset = logSize();
  payOnStandIn(ref1);
  await backFromPaystack(op, ref1);
  await expectSoon(
    'back from Paystack, paid: the invoice says the payment is on it',
    textSoon(op.locator('.in__returned'), `Paystack confirmed your payment of ₦1,000.00 (reference ${ref1}). It is on the invoice.`, 20_000),
  );
  check('…as done', /\bin__banner--done\b/.test((await op.locator('.in__returned').getAttribute('class')) ?? ''));
  await expectSoon('…and Paystack’s reference leaves the address', urlSoon(op, new RegExp(`/invoices/${Y_ID}$`)));
  await expectSoon('…₦1,500.00 is left to pay', textSoon(op.locator('.in__balance'), '₦1,500.00'));
  check('…the invoice reads Part paid', (await text(op.locator('.in__actions .pt-chip'))) === 'Part paid');
  const payments = op.locator('section[aria-labelledby="in-payments"] .in__item');
  await expectSoon('…the payment is listed as Paid online', textSoon(payments.first().locator('.in__item-what'), '₦1,000.00 · Paid online'));
  check('…with Paystack’s reference', (await text(payments.first())).includes(`reference ${ref1}`), await text(payments.first()));
  check(
    '…and the trail says so',
    (await text(op.locator('section[aria-labelledby="in-trail"]'))).includes(`Paid ₦1,000.00 online on invoice ${INV_Y} (reference ${ref1}). ₦1,500.00 is left.`),
    await text(op.locator('section[aria-labelledby="in-trail"]')),
  );
  let stored = await db.collection('partnerinvoices').findOne({ _id: Y._id });
  check(
    'stored: ₦1,000 paid online, with the reference',
    stored?.paidKobo === 100_000 && stored?.status === 'PART_PAID' && stored?.payments?.[0]?.method === 'ONLINE' && stored?.payments?.[0]?.reference === ref1,
    JSON.stringify({ paid: stored?.paidKobo, status: stored?.status, method: stored?.payments?.[0]?.method }),
  );
  await expectEmail('the owner is emailed what was received', OWNER, `Payment received on invoice ${INV_Y}: ₦1,000.00`, offset);
  await expectEmail("Acheva's admins are emailed it too", ADMIN_EMAIL, `${BRAND} paid ₦1,000.00 online on ${INV_Y}`, offset);
  await shot(op, 'invoice-paid-part');
  await op.reload({ waitUntil: 'domcontentloaded' });
  await op.locator('h1.pt-keep', { hasText: INV_Y }).waitFor({ timeout: 60_000 });
  await op.locator('.in__balance').waitFor({ timeout: 30_000 });
  check('a reload asks nothing again: no banner, no checkout in progress', (await op.locator('.in__returned').count()) === 0 && (await op.locator('.in__live').count()) === 0);

  // ── A member reads it ─────────────────────────────────────────────────────
  const memberCtx = await newContext(browser);
  const mp = await newPage(memberCtx, 'member', 'console');
  await signInConsole(mp, PARTNER_APP, MEMBER);
  await open(mp, PARTNER_APP, `/invoices/${Y_ID}`, mp.locator('.in__balance'));
  await expectSoon('a member reads that an owner can pay it online', soon(() => texts(mp.locator('.in__gap')), (found) => found.includes('An owner of your organisation can pay this online.')));
  check('…and has no Pay online', (await mp.locator('.in__pay-online').count()) === 0);
  const refused = await call('POST', `/partners/me/invoices/${Y_ID}/pay`, { token: member.token, body: { amountKobo: 10_000 } });
  check('…and the API refuses a member’s checkout', refused.status === 403, `${refused.status} ${refused.message}`);
  await memberCtx.close();

  // ── Acheva's page after the payment ───────────────────────────────────────
  await open(ap, ADMIN_APP, `/invoices/${Y_ID}`, ap.getByTestId('invoice-payment-0'));
  await expectSoon("Acheva's page lists the payment as Paid online", textSoon(ap.getByTestId('invoice-payment-0').locator('.id__item-what'), '₦1,000.00 · Paid online'));
  check('…with no checkout open any more', (await ap.getByTestId('invoice-live-checkout').count()) === 0);
  check(
    '…and the trail says who paid',
    (await text(ap.getByTestId('invoice-trail'))).includes(`Paid ₦1,000.00 online on invoice ${INV_Y} (reference ${ref1}). ₦1,500.00 is left.`),
    await text(ap.getByTestId('invoice-trail')),
  );
  rules = await houseRules(ap, 'main');
  check("Acheva's invoice page: house rules", rules.length === 0, rules.join('; '));
  await ap.getByTestId('invoice-payment-cancel-0').click();
  dialog = await dialogWith(ap, `Cancel this payment on ${INV_Y}?`);
  check(
    'cancelling a payment made online warns it must be refunded from Paystack first',
    (await text(dialog.locator('p').first())).startsWith("This was paid online, and the money is in Acheva's Paystack. Cancel it only once it has been refunded from Paystack's dashboard"),
    await text(dialog.locator('p').first()),
  );
  check('…with an example to match', (await ap.getByTestId('invoice-cancel-payment-reason').getAttribute('placeholder')) === 'For example: refunded from Paystack, paid by the wrong card.');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await noDialog(ap);
  await ap.getByTestId('invoice-record-payment').click();
  dialog = await dialogWith(ap, `Record a payment on ${INV_Y}`);
  await ap.getByTestId('invoice-payment-method').click();
  await ap.getByRole('option').first().waitFor({ timeout: 15_000 });
  const methods = await texts(ap.locator('.cdk-overlay-pane mat-option'));
  check('a payment recorded by hand can be anything but Paid online', methods.includes('Bank transfer') && !methods.some((m) => /online/i.test(m)), methods.join(', '));
  await ap.keyboard.press('Escape');
  await gone(ap.locator('.cdk-overlay-pane mat-option'));
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await noDialog(ap);
  // From the desk, so following the bell is seen to open the invoice.
  await open(ap, ADMIN_APP, '/invoices', ap.getByTestId('invoice-summary'));
  await ap.locator('.bell').click();
  const bellItem = ap.locator('.panel button.item', { hasText: `${BRAND} paid ₦1,000.00 online on ${INV_Y}` });
  check('the bell says the partner paid online', await within(bellItem, 20_000));
  check('…with the reference and what is left', (await text(bellItem.locator('.item__message'))) === `Reference ${ref1}. ₦1,500.00 is left.`, await text(bellItem.locator('.item__message')));
  await bellItem.click();
  await expectSoon('…and opens the invoice', urlSoon(ap, new RegExp(`/invoices/${Y_ID}$`)));

  // ── A phone ───────────────────────────────────────────────────────────────
  const phoneCtx = await newContext(browser, { viewport: PHONE, phone: true });
  const pp = await newPage(phoneCtx, 'owner-phone', 'console');
  await signInConsole(pp, PARTNER_APP, OWNER);
  await open(pp, PARTNER_APP, `/invoices/${Y_ID}`, pp.locator('.in__pay-online'));
  await shot(pp, 'phone-invoice');
  let tiny = await phoneProblems(pp, 'body');
  check('phone: the invoice fits, nothing too small to tap', tiny.length === 0, tiny.join('; '));
  const payHeight = await pp.locator('.in__pay-online').evaluate((el) => el.getBoundingClientRect().height);
  check('phone: Pay online is a 44 px target', payHeight >= 44, String(payHeight));
  rules = await houseRules(pp, 'body');
  check('phone: house rules', rules.length === 0, rules.join('; '));
  await openPay(pp, INV_Y);
  tiny = await phoneProblems(pp, 'mat-dialog-container');
  check('phone: the Pay dialog fits', tiny.length === 0, tiny.join('; '));
  const amountFont = await pp.evaluate(() => getComputedStyle(document.querySelector('.pd__amount')).fontSize);
  check('phone: the amount box is 16 px (iOS does not zoom)', amountFont === '16px', amountFont);
  await shot(pp, 'phone-pay-dialog');
  await pp.locator('mat-dialog-container').getByRole('button', { name: 'Cancel', exact: true }).click();
  await noDialog(pp);
  await phoneCtx.close();

  // ── The rest: given up on, then paid after all ────────────────────────────
  await open(op, PARTNER_APP, `/invoices/${Y_ID}`, op.locator('.in__pay-online'));
  dialog = await openPay(op, INV_Y);
  await expectSoon('the dialog starts at the ₦1,500.00 left', valueSoon(dialog.locator('.pd__amount'), '1,500'));
  const ref2 = await payInDialog(op, dialog);
  check('the rest opens a new checkout', PAYMENT_REF.test(ref2) && ref2 !== ref1, ref2);
  check('…for the rest and Paystack’s charge', Number(fake.transactions.get(ref2)?.amount) === grossUp(150_000));
  await backFromPaystack(op, ref2);
  await expectSoon(
    'back from Paystack unpaid: nothing was taken, and the owner can pay again',
    textSoon(op.locator('.in__returned'), 'The payment of ₦1,500.00 was not completed on Paystack, so nothing was taken. You can pay again.', 20_000),
  );
  check('…not as done', !/\bin__banner--done\b/.test((await op.locator('.in__returned').getAttribute('class')) ?? ''));
  check('…the balance stands', (await text(op.locator('.in__balance'))) === '₦1,500.00');
  check('…and Pay online is still offered', (await op.locator('.in__pay-online').count()) === 1);
  check('…nothing was recorded', (await db.collection('partnerinvoices').findOne({ _id: Y._id }))?.paidKobo === 100_000);

  dialog = await openPay(op, INV_Y);
  await expectSoon('the dialog says that checkout is still open', textSoon(dialog.locator('.pd__live'), new RegExp(`^A checkout for ₦1,500\\.00 was opened on ${DAY_TIME}`)));
  const again2 = await payInDialog(op, dialog);
  check('…and Pay goes back to it', again2 === ref2, `${again2} vs ${ref2}`);
  offset = logSize();
  payOnStandIn(ref2);
  await backFromPaystack(op, ref2);
  await expectSoon('paid after all: the invoice says so', textSoon(op.locator('.in__returned'), `Paystack confirmed your payment of ₦1,500.00 (reference ${ref2}). It is on the invoice.`, 20_000));
  await expectSoon('…it reads Paid', textSoon(op.locator('.in__actions .pt-chip'), 'Paid'));
  check('…nothing is left', (await text(op.locator('.in__balance'))) === '₦0.00');
  check('…and it says thank you', (await text(op.locator('section[aria-labelledby="in-pay"]'))).includes(`Paid in full on ${dmy(today)}. Thank you.`), await text(op.locator('section[aria-labelledby="in-pay"]')));
  check('…with no Pay online and no "Tell Acheva you paid"', (await op.locator('.in__pay-online').count()) === 0 && (await op.locator('.in__tell').count()) === 0);
  await expectSoon('…both payments listed as Paid online', soon(() => texts(payments.locator('.in__item-what')), (found) => JSON.stringify(found) === JSON.stringify(['₦1,000.00 · Paid online', '₦1,500.00 · Paid online'])));
  await expectEmail('the owner is emailed that it is paid', OWNER, `Payment received on invoice ${INV_Y}: ₦1,500.00`, offset);
  stored = await db.collection('partnerinvoices').findOne({ _id: Y._id });
  check('stored: paid in full, by two online payments', stored?.status === 'PAID' && stored?.paidKobo === 250_000 && stored?.payments?.length === 2);
  check(
    'Paystack was asked to open two checkouts in all, never twice for one',
    fake.requests.filter((r) => r.path === '/transaction/initialize').length === 2 && initializeCalls(ref1).length === 1 && initializeCalls(ref2).length === 1,
  );
  await shot(op, 'invoice-paid');

  await open(ap, ADMIN_APP, `/invoices/${Y_ID}`, ap.getByTestId('invoice-payment-1'));
  await expectSoon("Acheva's page: Paid", textSoon(ap.getByTestId('invoice-status'), 'Paid'));
  check(
    '…both payments Paid online',
    (await text(ap.getByTestId('invoice-payment-0').locator('.id__item-what'))) === '₦1,000.00 · Paid online' &&
      (await text(ap.getByTestId('invoice-payment-1').locator('.id__item-what'))) === '₦1,500.00 · Paid online',
  );
  check('…and nothing about paying online any more', (await ap.getByTestId('invoice-online-state').count()) === 0 && (await ap.getByTestId('invoice-live-checkout').count()) === 0);

  // ── Paid on Paystack, but the owner never came back ──────────────────────
  await open(op, PARTNER_APP, `/invoices/${X_ID}`, op.locator('.in__pay-online'));
  dialog = await openPay(op, INV_X);
  await dialog.locator('.pd__amount').fill('1000');
  await expectSoon('a part of the other invoice', soon(terms, termsFor(100_000)));
  const ref3 = await payInDialog(op, dialog);
  payOnStandIn(ref3);
  // The owner closes Paystack's tab after paying and opens the invoice later.
  await open(op, PARTNER_APP, `/invoices/${X_ID}`, op.locator('.in__live'));
  check('the invoice still says a payment was started', (await text(op.locator('.in__live'))).startsWith('A payment of ₦1,000.00 was started online on'));
  dialog = await openPay(op, INV_X);
  await dialog.locator('.pd__amount').fill('1000');
  await expectSoon('…Pay again for the same amount', disabledSoon(dialog.locator('.pd__go'), false));
  const stubbedBefore = stubbed.length;
  await dialog.locator('.pd__go').click();
  await expectSoon(
    'Pay finds it was paid: the dialog closes and the invoice says so',
    textSoon(op.locator('.in__returned'), `Paystack confirmed your payment of ₦1,000.00 (reference ${ref3}). It is on the invoice.`, 20_000),
  );
  check('…without going back to Paystack', stubbed.length === stubbedBefore && new URL(op.url()).origin === new URL(PARTNER_APP).origin);
  check('…and ₦5,000.00 is left', (await text(op.locator('.in__balance'))) === '₦5,000.00');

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
    await signInConsole(cp, CSP_APP, OWNER);
    await open(cp, CSP_APP, `/invoices/${X_ID}`, cp.locator('.in__pay-online'));
    dialog = await openPay(cp, INV_X);
    await expectSoon('under the policy: the dialog starts at the ₦5,000.00 left', valueSoon(dialog.locator('.pd__amount'), '5,000'));
    await expectSoon('…with its terms', soon(terms, termsFor(500_000)));
    // Each page keeps its own list: read it before Pay leaves the page.
    const violationsBefore = await cp.evaluate(() => window.__violations ?? []);
    const ref4 = await payInDialog(cp, dialog);
    check('under the policy: Pay goes to Paystack’s checkout', PAYMENT_REF.test(ref4));
    check('…the way back to the same build', fake.transactions.get(ref4)?.callback_url === `${CSP_APP}/invoices/${X_ID}`, fake.transactions.get(ref4)?.callback_url);
    payOnStandIn(ref4);
    await backFromPaystack(cp, ref4);
    await expectSoon('…and back, the invoice is paid', textSoon(cp.locator('.in__returned'), `Paystack confirmed your payment of ₦5,000.00 (reference ${ref4}). It is on the invoice.`, 20_000));
    await expectSoon('…in full', textSoon(cp.locator('.in__actions .pt-chip'), 'Paid'));
    const violations = [...violationsBefore, ...(await cp.evaluate(() => window.__violations ?? []))];
    check('under the policy: the invoice, the dialog, the checkout and the way back break no rule', violations.length === 0 && cspConsole.length === 0, [...violations, ...cspConsole].slice(0, 3).join(' | '));
    await cspCtx.close();
  }

  // ── Where requests went ───────────────────────────────────────────────────
  // The admin console's index.html loads its typeface from Google Fonts; nothing else may leave either app.
  const FONTS = new Set(['https://fonts.googleapis.com', 'https://fonts.gstatic.com']);
  const consoleOrigins = new Set([new URL(PARTNER_APP).origin, ...(CSP_APP ? [new URL(CSP_APP).origin] : [])]);
  const away = (r) => !/^(data|blob):/.test(r.url) && !r.url.startsWith(`${DEV_API}/`);
  const adminElsewhere = requests.filter((r) => r.app === 'admin' && away(r) && new URL(r.url).origin !== new URL(ADMIN_APP).origin && !FONTS.has(new URL(r.url).origin));
  check('the admin console talks to nothing but itself, the API and its fonts', adminElsewhere.length === 0, [...new Set(adminElsewhere.map((r) => new URL(r.url).origin))].join(', '));
  const toCheckout = requests.filter((r) => r.app === 'console' && new URL(r.url).origin === CHECKOUT);
  const consoleElsewhere = requests.filter((r) => r.app === 'console' && away(r) && !consoleOrigins.has(new URL(r.url).origin) && new URL(r.url).origin !== CHECKOUT);
  check('the partner console talks to nothing but itself, the API and Paystack’s checkout', consoleElsewhere.length === 0, [...new Set(consoleElsewhere.map((r) => new URL(r.url).origin))].join(', '));
  check('…and every visit to the checkout was answered here, never sent on', toCheckout.length > 0 && toCheckout.every((r) => stubbed.includes(r.url)));
  const leaked = requests.filter((r) => r.auth && !r.url.startsWith(`${DEV_API}/`));
  check('a token is only ever sent to the API', leaked.length === 0, leaked.map((r) => r.url).slice(0, 3).join(', '));
  check('every call the API made to Paystack carried Acheva’s key', fake.requests.length > 0 && fake.requests.every((r) => r.achevaKey));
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
  server.close();
  const partnerIds = made.partners;
  const people = [...made.users, ...made.admins];
  await db.collection('transactions').deleteMany({ $or: [{ invoice: { $in: made.invoices } }, { 'metadata.partnerId': { $in: partnerIds.map(String) } }] });
  await db.collection('partnerinvoices').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('billablestudents').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerbillings').deleteMany({ partner: { $in: partnerIds } });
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
  for (const job of held) await db.collection('joblocks').updateOne({ _id: job, owner: LEASE_OWNER }, { $set: { until: new Date() } });
  const left =
    (await db.collection('partners').countDocuments({ _id: { $in: partnerIds } })) +
    (await db.collection('partnerinvoices').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('billablestudents').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('transactions').countDocuments({ invoice: { $in: made.invoices } })) +
    (await db.collection('admins').countDocuments({ _id: { $in: made.admins } })) +
    (await db.collection('schools').countDocuments({ _id: { $in: made.schools } })) +
    (await db.collection('students').countDocuments({ _id: { $in: made.students } }));
  const stillHeld = await db.collection('joblocks').countDocuments({ _id: { $in: LEASES }, owner: LEASE_OWNER, until: { $gt: new Date() } });
  check('cleaned up: the partner, its invoices, payments and counts, the admin, the university; the leases freed', left === 0 && stillHeld === 0);
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
