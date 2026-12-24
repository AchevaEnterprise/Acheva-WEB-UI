/**
 * Acheva's side of partner billing in a browser (white-label §8, the user's
 * money model, 2026-12-21/22): the admin console's Billing page for one
 * partner, the Billing card on the partner's page, and the settlement card
 * on Partners. An admin sets Acheva's charge per student with the
 * date-range picker, steps in on the partner's own charge, meets a page
 * made stale by the partner's owner, counts the partner's students and
 * reads who paid, follows the payments and downloads them, watches the
 * partner's Paystack (sets Acheva's share up again, stops students'
 * payments, is refused a resume while the split is wrong, resumes), opens
 * the bell's notice, watches dues and school fees on their Paystack (Check
 * now, a subaccount pointed elsewhere stopping them, a refused resume, a
 * resume, a stop by hand), reads each kind of payment, reads the partner's
 * Activity, and sets Acheva's settlement account. A partner that is not
 * live counts nobody. Then phones, the house rules and where every request
 * went.
 *
 *   PBA_API=http://localhost:3100 PBA_API_LOG=<that server's log> \
 *   PBA_ADMIN_APP=http://localhost:4300 npm run test:partner-billing-admin-ui
 *
 * The test API needs PARTNER_PAYSTACK_API_BASE=http://127.0.0.1:<PBA_FAKE_PORT>
 * (default 3998: partners' Paystack calls go to a stand-in this script runs),
 * DEVICE_CHECK=off and EMAIL_DELIVERY=log (the owners' emails are read from
 * its log). The console's :3000 calls are rerouted to it. Do not run it
 * beside `test:partner-billing` or `test:partner-billing-ui`: all three
 * listen on the stand-in's port.
 *
 * Acheva's own Paystack is never called. Its settlement account is written
 * to the test database, and the settlement dialog's two lookups (the name
 * as the number is typed, and the save, which asks the bank again) are
 * played back in the browser: Paystack's test keys look up only three real
 * accounts a day.
 *
 * Refuses :3000 and any database whose name lacks "e2e" or "test". Stages
 * its own admin, partners and universities and removes everything it made.
 * Screenshots are saved only for a failure, unless PBA_SHOTS names a folder
 * for pictures of each page.
 */
import { chromium } from 'playwright';
import { createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, statSync } from 'node:fs';

const API = (process.env.PBA_API ?? 'http://localhost:3100').replace(/\/+$/, '');
const LOG = process.env.PBA_API_LOG;
const APP = (process.env.PBA_ADMIN_APP ?? 'http://localhost:4300').replace(/\/+$/, '');
const DB = process.env.PBA_DB ?? 'AchevaDB_e2e';
const FAKE_PORT = Number(process.env.PBA_FAKE_PORT ?? 3998);
const OUT = process.env.PBA_OUT ?? 'screenshots/partner-billing-admin';
const SHOTS = process.env.PBA_SHOTS ?? null;
const DEV_API = 'http://localhost:3000';
const STAMP = Date.now().toString(36);
const DOMAIN = 'e2e.acheva.test';
const SESSION = '2026/2027';
const BRAND = 'Lumenpay';
const ADMIN_EMAIL = `pba.admin.${STAMP}@${DOMAIN}`;
const ADMIN_PASSWORD = 'Billing-Admin-UI-7q!';
const PARTNER_PASSWORD = 'Billing-Admin-Partner-7q!';
const STOP_REASON = 'Invoice 7 is overdue.';
const PAYOUT_STOP_REASON = 'Their dues subaccount is being reviewed.';
const DESKTOP = { width: 1440, height: 1000 };
const PHONE = { width: 390, height: 844 };

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}". Use a test database.`);
  process.exit(2);
}
if (API === DEV_API || /127\.0\.0\.1:3000$/.test(API)) {
  console.error('Refusing to run against :3000, the dev API on the dev database. Start a test API (PBA_API).');
  process.exit(2);
}
if (!LOG) {
  console.error('Set PBA_API_LOG to the log of the server at PBA_API (EMAIL_DELIVERY=log).');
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
/** Partners' owners and students act through the API with tokens signed here. */
const sign = (payload) => jwt.sign(JSON.parse(JSON.stringify(payload)), env.ACCESS_TOKEN_SECRET, { expiresIn: '1h' });
/** The key the apps seal bodies with (the API's PAYLOAD_ENCRYPTION_KEY, the apps' ACHEVA_PAYLOAD_KEY). */
const PAYLOAD_SECRET = process.env.ACHEVA_PAYLOAD_KEY ?? env.PAYLOAD_ENCRYPTION_KEY ?? null;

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

async function call(method, path, { token, body, raw, origin, headers = {} } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': address(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(origin ? { Origin: origin } : {}),
      ...headers,
    },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const json = await res.json().catch(() => ({}));
  const message = Array.isArray(json.message) ? json.message.join(' ') : String(json.message ?? '');
  return { status: res.status, data: json.data, message };
}

/** A body the console sealed (`{iv, encryptedData}`, AES-256-GCM), opened; a plain one as it is. */
function openSealed(body) {
  if (!body || typeof body !== 'object' || !('iv' in body) || !('encryptedData' in body) || !PAYLOAD_SECRET) return body;
  const key = createHash('sha256').update(PAYLOAD_SECRET, 'utf8').digest();
  const data = Buffer.from(body.encryptedData, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(body.iv, 'base64'));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString('utf8'));
}

// ── The server's log (emails are written there) ─────────────────────────────
const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');
const logSize = () => statSync(LOG).size;
const logSince = (offset) => plain(readFileSync(LOG).subarray(offset).toString('utf8'));
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whether an email to `to` with `subject` was written to the log after `offset` (it is sent a moment after the answer). */
async function emailed(to, subject, offset) {
  const pattern = new RegExp(`to=${escapeRe(to)} subject="${escapeRe(subject)}"`);
  for (let i = 0; i < 40; i += 1) {
    if (pattern.test(logSince(offset))) return true;
    await sleep(250);
  }
  return false;
}

// ── Days, as the console writes them ────────────────────────────────────────
const lagosToday = () => new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
const addDays = (day, n) => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
};
/** 2026-12-25 → 25/12/2026, day first (the console's display). */
const dmy = (day) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
/** The calendar's label for a day cell: "25 December 2026" (en-GB). */
const cellLabel = (day) =>
  new Intl.DateTimeFormat('en-GB', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
const nairaOf = (text) => Number(String(text).replace(/[^\d.]/g, ''));

// ── The stand-in for the partners' Paystack ─────────────────────────────────
const KEY_A = `sk_test_${randomBytes(24).toString('hex')}`;
const fake = { keys: new Set([KEY_A]), books: new Map(), requests: [], updates: [], ignoreUpdates: false };
const booksFor = (key) => {
  if (!fake.books.has(key)) fake.books.set(key, { subaccounts: new Map(), transactions: new Map() });
  return fake.books.get(key);
};
const reply = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};
const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    const key = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
    const body = raw ? JSON.parse(raw) : {};
    fake.requests.push({ method: req.method, path: req.url, key });
    if (!fake.keys.has(key)) return reply(res, 401, { status: false, message: 'Invalid key' });
    const books = booksFor(key);
    const url = new URL(req.url, 'http://fake');
    if (req.method === 'GET' && url.pathname === '/balance') {
      return reply(res, 200, { status: true, message: 'Balances retrieved', data: [{ currency: 'NGN', balance: 0 }] });
    }
    if (req.method === 'POST' && url.pathname === '/subaccount') {
      const code = `ACCT_${randomBytes(6).toString('hex')}`;
      const sub = {
        subaccount_code: code,
        business_name: body.business_name,
        account_number: body.account_number,
        settlement_bank: 'Access Bank',
        bank: body.settlement_bank === '044' ? 1 : 99,
        percentage_charge: body.percentage_charge,
        account_name: 'ACHEVA TEST ACCOUNT',
        active: true,
        id: Math.floor(Math.random() * 1e6),
      };
      books.subaccounts.set(code, sub);
      return reply(res, 201, { status: true, message: 'Subaccount created', data: sub });
    }
    const subMatch = url.pathname.match(/^\/subaccount\/([^/]+)$/);
    if (req.method === 'GET' && subMatch) {
      const sub = books.subaccounts.get(decodeURIComponent(subMatch[1]));
      return sub ? reply(res, 200, { status: true, message: 'Subaccount retrieved', data: sub }) : reply(res, 404, { status: false, message: 'Subaccount not found' });
    }
    // Acheva resuming dues and school fees puts each subaccount back. With
    // `ignoreUpdates` the answer is a success that changes nothing, as from a
    // partner whose Paystack keeps the subaccount pointed elsewhere.
    if (req.method === 'PUT' && subMatch) {
      const sub = books.subaccounts.get(decodeURIComponent(subMatch[1]));
      if (!sub) return reply(res, 404, { status: false, message: 'Subaccount not found' });
      fake.updates.push({ code: sub.subaccount_code, body });
      if (!fake.ignoreUpdates) {
        if (body.business_name !== undefined) sub.business_name = body.business_name;
        if (body.account_number !== undefined) sub.account_number = body.account_number;
        if (body.settlement_bank !== undefined) sub.bank = body.settlement_bank === '044' ? 1 : 99;
        if (body.percentage_charge !== undefined) sub.percentage_charge = Number(body.percentage_charge);
        if (body.active !== undefined) sub.active = body.active !== false;
        if (body.description !== undefined) sub.description = body.description;
      }
      return reply(res, 200, { status: true, message: 'Subaccount updated', data: sub });
    }
    if (req.method === 'POST' && url.pathname === '/transaction/initialize') {
      books.transactions.set(body.reference, { ...body, status: 'abandoned' });
      return reply(res, 200, {
        status: true,
        message: 'Authorization URL created',
        data: { authorization_url: `https://checkout.paystack.test/${body.reference}`, access_code: 'ac_e2e', reference: body.reference },
      });
    }
    const verifyMatch = url.pathname.match(/^\/transaction\/verify\/([^/]+)$/);
    if (req.method === 'GET' && verifyMatch) {
      const tx = books.transactions.get(decodeURIComponent(verifyMatch[1]));
      if (!tx) return reply(res, 400, { status: false, message: 'Transaction reference not found' });
      const amount = Number(tx.amount);
      const sub = tx.subaccount ? books.subaccounts.get(tx.subaccount) : null;
      const subShare = sub ? amount - Number(tx.transaction_charge) : 0;
      return reply(res, 200, {
        status: true,
        message: 'Verification successful',
        data: {
          status: tx.status,
          reference: tx.reference,
          amount,
          currency: 'NGN',
          subaccount: sub ? { ...sub, bank_id: sub.bank } : {},
          fees_split: sub ? { paystack: 100, integration: amount - subShare - 100, subaccount: subShare, params: { bearer: tx.bearer } } : null,
        },
      });
    }
    return reply(res, 404, { status: false, message: `No such route on the stand-in: ${req.method} ${url.pathname}` });
  });
});
const pay = (reference) => {
  const tx = booksFor(KEY_A).transactions.get(reference);
  if (tx) tx.status = 'success';
  return Boolean(tx);
};
const hmac = (key, body) => createHmac('sha512', key).update(body).digest('hex');

// ── Browsers ────────────────────────────────────────────────────────────────
const pageErrors = [];
const consoleErrors = [];
const requests = [];
const openPages = [];

async function newContext(browser, seed, { viewport = DESKTOP, phone = false } = {}) {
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
  await ctx.addInitScript(seed.script, seed.args);
  return ctx;
}

async function newPage(ctx, label) {
  const page = await ctx.newPage();
  openPages.push({ page, label });
  page.on('request', (req) => requests.push({ label, method: req.method(), url: req.url(), auth: req.headers().authorization ?? null }));
  page.on('pageerror', (err) => pageErrors.push(`${label}: ${err.message.slice(0, 300)}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) consoleErrors.push(`${label}: ${msg.text().slice(0, 300)}`);
  });
  return page;
}

async function open(page, path, ready) {
  await page.goto(`${APP}${path}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  if (ready) await ready.first().waitFor({ timeout: 60_000 });
}

/**
 * A waiter that may never be awaited: when a step fails first, the waiter
 * rejects once the browser closes in `finally`, and an unhandled rejection
 * would end Node mid-clean-up. Awaiting it still throws as usual.
 */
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
const text = async (locator) => ((await locator.first().textContent({ timeout: 5_000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();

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
/** `check` for a reading from `soon`. */
const expectSoon = async (name, reading) => {
  const { ok, value } = await reading;
  check(name, ok, value.slice(0, 300));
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

/**
 * The open dialog, once its form is bound. Zoneless, a dialog's DOM lands a
 * frame before its bindings, and a static heading shows at once: typing
 * then is overwritten by the form's first values. So wait two frames too.
 */
async function dialogWith(page, heading) {
  const dialog = page.locator('mat-dialog-container').last();
  await dialog.locator('h2', { hasText: heading }).waitFor({ timeout: 20_000 });
  // Material fades and grows a dialog in for 150 ms. Until it drops `mdc-dialog--opening`
  // a picture shows it half see-through, and measured boxes are scaled down.
  await page
    .waitForFunction(
      () => {
        const containers = document.querySelectorAll('mat-dialog-container');
        const open = containers[containers.length - 1];
        return Boolean(open) && open.classList.contains('mdc-dialog--open') && !open.classList.contains('mdc-dialog--opening');
      },
      null,
      { timeout: 5_000 },
    )
    .catch(() => undefined);
  await frames(page);
  return dialog;
}

/** Picks `option` in the mat-select `select` (a locator), once its panel opens. */
async function pick(page, select, option) {
  await select.click();
  const choice = page.getByRole('option', { name: option, exact: true });
  await choice.waitFor({ timeout: 15_000 });
  await choice.click();
  await page.locator('.cdk-overlay-pane mat-option').first().waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
}

/** Clicks the day in an open calendar, moving on a month or two if it is not shown. */
async function pickDay(page, day) {
  const cell = page.locator(`.mat-calendar-body-cell[aria-label="${cellLabel(day)}"]`);
  for (let i = 0; i < 3 && !(await cell.count()); i += 1) await page.locator('.mat-calendar-next-button').click();
  await cell.click();
}

/**
 * The house rules on what is visible inside `root`: no text heavier than
 * 500, no green, every text button with an edge (a border, or a solid
 * fill that is not white) and a label of weight 400 at most. Tabs and
 * switches are not text buttons (the user's rule, 2026-12-09).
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
    for (const scope of document.querySelectorAll(rootSelector)) {
      for (const el of scope.querySelectorAll('*')) {
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden') continue;
        const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (ownText && Number(style.fontWeight) > 500) problems.push(`weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
        if (green(style.color) || green(style.backgroundColor)) problems.push(`green on <${el.tagName.toLowerCase()} class="${el.className}">`);
        const tabOrSwitch = ['switch', 'tab'].includes(el.getAttribute('role') ?? '') || el.classList.contains('adm-tab') || !!el.closest('.mat-calendar');
        if (el.tagName === 'BUTTON' && !tabOrSwitch && el.textContent.trim()) {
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

/** On a phone: no sideways scrolling, and nothing to tap under 32 px. */
async function phoneProblems(page, root = 'main') {
  return page.evaluate((rootSelector) => {
    const problems = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`scrolls sideways: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    for (const scope of document.querySelectorAll(rootSelector)) {
      if (scope.scrollWidth > scope.clientWidth + 1 && getComputedStyle(scope).overflowX !== 'visible') {
        problems.push(`${rootSelector} scrolls sideways: ${scope.scrollWidth} > ${scope.clientWidth}`);
      }
      for (const el of scope.querySelectorAll('button, a[href], input:not([type=hidden]), [role=switch]')) {
        if (el.tagName === 'INPUT' && el.closest('.mat-mdc-form-field')) continue;
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        // A checkbox is tapped through its label, which is the target.
        const target = el.type === 'checkbox' ? el.closest('label')?.getBoundingClientRect() ?? rect : rect;
        if (target.height < 32 || target.width < 32) {
          problems.push(`small target ${Math.round(target.width)}×${Math.round(target.height)}: "${(el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 24)}"`);
        }
      }
    }
    return [...new Set(problems)].slice(0, 6);
  }, root);
}

/**
 * A picture of the whole page, only when PBA_SHOTS names a folder. The
 * console scrolls inside `main`, so the window is made as tall as the
 * content first, then put back.
 */
async function shot(page, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const size = page.viewportSize();
  const tall = await page.evaluate(() => {
    const main = document.querySelector('main.shell__content, main.m-shell__content');
    if (!main || document.querySelector('mat-dialog-container')) return window.innerHeight;
    const box = main.getBoundingClientRect();
    return Math.ceil(Math.max(document.documentElement.scrollHeight, box.top + main.scrollHeight + Math.max(0, window.innerHeight - box.bottom)));
  });
  const grow = size && tall > size.height;
  if (grow) {
    await page.setViewportSize({ width: size.width, height: Math.min(tall, 8_000) });
    await frames(page);
  }
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  if (grow) await page.setViewportSize(size);
}

// ── The run ─────────────────────────────────────────────────────────────────
await mongoose.connect(uri);
const db = mongoose.connection.db;
const { ObjectId } = mongoose.Types;
const made = { admins: [], partners: [], users: [], schools: [], faculties: [], departments: [], students: [], settings: [], accounts: [] };
const settingsBefore = await db.collection('platformsettings').findOne({ key: 'GLOBAL' });
let browser;
let serverUp = false;

async function stageAdmin() {
  const now = new Date();
  const _id = new ObjectId();
  await db.collection('admins').insertOne({
    _id, firstname: 'Billing', lastname: 'Harness', email: ADMIN_EMAIL, accountType: 'ADMIN',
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

async function stagePartner(label, status) {
  const now = new Date();
  const id = new ObjectId();
  let serialPrefix;
  do {
    serialPrefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
  } while (serialPrefix === 'ACV' || (await db.collection('partners').findOne({ serialPrefix })));
  const name = `Billing Admin ${label} ${STAMP}`;
  const brandName = label === 'Live' ? BRAND : `${BRAND} Setup`;
  // The brand as the API writes it when Acheva sets a partner up (the schema requires each field).
  await db.collection('partners').insertOne({
    _id: id, name, slug: `pba-${label.toLowerCase()}-${STAMP}`, serialPrefix, status, isDefault: false,
    teamEmailDomains: [DOMAIN], domains: [],
    branding: { name: brandName, shortName: brandName.slice(0, 24), primary: '#2793FF', secondary: '#77BBFF', logo: null, logoOnDark: null, icon: null, version: 1 },
    showPoweredBy: false, features: { allowed: [], required: [] }, achevaNote: null, createdAt: now, updatedAt: now,
  });
  made.partners.push(id);
  const ownerId = new ObjectId();
  const email = `pba.${label.toLowerCase()}.owner.${STAMP}@${DOMAIN}`;
  await db.collection('partnerusers').insertOne({
    _id: ownerId, partner: id, firstname: 'Ola', lastname: 'Billing', email, password: await bcrypt.hash(PARTNER_PASSWORD, 10),
    accountType: 'PARTNER', isOwner: true, isActive: true, refreshTokens: [], createdAt: now, updatedAt: now,
  });
  made.users.push(ownerId);
  const ownerToken = sign({ id: ownerId, email, accountType: 'PARTNER', partner: { _id: id }, isOwner: true, name: 'Ola Billing' });
  return { id: String(id), _id: id, name, owner: email, ownerToken };
}

async function stageUniversity(partnerId, tag, students) {
  const now = new Date();
  const schoolId = new ObjectId();
  const facultyId = new ObjectId();
  const departmentId = new ObjectId();
  const name = `Billing Admin University ${tag} ${STAMP}`;
  await db.collection('schools').insertOne({ _id: schoolId, name, acronym: `PBA${tag}${STAMP.slice(-3).toUpperCase()}`, isActive: true, partner: partnerId, createdAt: now, updatedAt: now });
  made.schools.push(schoolId);
  await db.collection('faculties').insertOne({ _id: facultyId, name: `Faculty ${tag} ${STAMP}`, school: schoolId, createdAt: now, updatedAt: now });
  made.faculties.push(facultyId);
  await db.collection('departments').insertOne({ _id: departmentId, name: `Department ${tag} ${STAMP}`, faculty: facultyId, levelCount: 4, createdAt: now, updatedAt: now });
  made.departments.push(departmentId);
  const settingsId = new ObjectId();
  await db.collection('schoolsettings').insertOne({
    _id: settingsId, school: schoolId, activeSession: SESSION, activeSemester: '1ST SEMESTER', registrationGraceDays: 60, registrationGate: 'AUTO',
    createdAt: now, updatedAt: now,
  });
  made.settings.push(settingsId);
  const out = {};
  const add = async (first, extra = {}) => {
    const studentId = new ObjectId();
    const email = `pba.${first.toLowerCase()}.${tag.toLowerCase()}.${STAMP}@${DOMAIN}`;
    await db.collection('students').insertOne({
      _id: studentId, firstname: first, lastname: 'Billing', fullName: `BILLING, ${first}`, email,
      registrationNumber: `PBA${tag}${STAMP}${first}`.toUpperCase(), school: schoolId, faculty: facultyId, department: departmentId,
      level: '100', admissionYear: 2026, accountType: 'STUDENT', emailVerified: true, isActive: true, academicStanding: 'IN_PROGRAMME',
      refreshTokens: [], createdAt: new Date(), updatedAt: new Date(), ...extra,
    });
    made.students.push(studentId);
    out[first] = { id: String(studentId), _id: studentId, token: sign({ id: studentId, email, accountType: 'STUDENT' }) };
    return out[first];
  };
  for (const [first, extra] of Object.entries(students)) await add(first, extra);
  return { schoolId, id: String(schoolId), name, facultyId, departmentId, departmentName: `Department ${tag} ${STAMP}`, students: out, add };
}

/** A student opens their service charge and goes to Paystack; returns the reference. */
async function checkout(student) {
  const mine = await call('GET', '/service-charge/me', { token: student.token });
  const line = mine.data?.lines?.[0];
  const started = await call('POST', '/service-charge/me/checkout', { token: student.token, body: { lineId: line?.id }, origin: 'http://localhost:4201' });
  if (started.status !== 201 || !started.data?.reference) throw new Error(`checkout → ${started.status} ${started.message}`);
  return started.data.reference;
}

try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(FAKE_PORT, '127.0.0.1', resolve);
  });
  serverUp = true;
  const today = lagosToday();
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
    { $set: { partnerSettlement: { bankCode: '000014', accountNumber: '0123456789', accountName: 'ACHEVA TEST ACCOUNT', updatedAt: new Date(), updatedBy: adminId } } },
    { upsert: true },
  );
  const A = await stagePartner('Live', 'LIVE');
  const B = await stagePartner('Setup', 'SETUP');
  const U = await stageUniversity(A._id, 'U', { Ada: {}, Bola: {}, Chidi: {}, Dayo: { isActive: false, deactivatedAt: new Date() } });
  const V = await stageUniversity(B._id, 'V', { Femi: {} });
  const { Ada, Bola } = U.students;

  // The partner's owner connects its Paystack (the console's job; its harness drives that page).
  const connected = await call('PUT', '/partners/me/billing/paystack', { token: A.ownerToken, body: { secretKey: KEY_A } });
  if (connected.status !== 200) {
    throw new Error(`Paystack connect → ${connected.status} ${connected.message} (is the API at ${API} started with PARTNER_PAYSTACK_API_BASE=http://127.0.0.1:${FAKE_PORT}?)`);
  }
  check("the owner's Paystack connects, and Acheva's subaccount is made on it", booksFor(KEY_A).subaccounts.size === 1);
  const acheva = await db.collection('partners').findOne({ isDefault: true });
  if (!acheva) throw new Error("Acheva's own partner is missing: start the API once so its migration runs.");

  browser = await chromium.launch();
  const ctx = await newContext(browser, seed);
  const page = await newPage(ctx, 'admin');

  // ── Partners: Acheva's settlement account ─────────────────────────────────
  await open(page, '/partners', page.getByTestId('settlement-card'));
  await expectSoon(
    "Partners shows Acheva's settlement account: its name, number and bank",
    textSoon(page.getByTestId('settlement-account'), /ACHEVA TEST ACCOUNT.*0123456789.*ACCESS BANK/i),
  );
  check('…with Change account and Count every partner now', (await page.getByTestId('settlement-change').innerText()).trim() === 'Change account' && (await page.getByTestId('settlement-count-all').isEnabled()));
  let rules = await houseRules(page);
  check('Partners: house rules (weight, colour, borders)', rules.length === 0, rules.join('; '));

  // ── The partner's page: its Billing card ──────────────────────────────────
  await open(page, `/partners/${A.id}`, page.getByTestId('partner-billing-card'));
  const summary = page.getByTestId('partner-billing-card');
  await expectSoon("the partner's page has a Billing card: no charge yet", textSoon(page.getByTestId('partner-billing-acheva'), 'None today'));
  await expectSoon('…and their Paystack taking payments', textSoon(page.getByTestId('partner-billing-paystack'), 'Taking payments'));
  check('…and nothing owed', /Owed to Acheva\s*₦0\.00/.test(await text(summary)), await text(summary));
  await page.getByTestId('partner-billing-open').click();
  await page.waitForURL(new RegExp(`/partners/${A.id}/billing$`), { timeout: 20_000 });
  await page.getByTestId('billing-partner-name').waitFor({ timeout: 30_000 });
  check('Open billing opens the partner’s Billing page, named', (await text(page.getByTestId('billing-partner-name'))) === A.name);
  const backLink = page.locator('.adm-back a');
  check('the page leads back to the partner, by name', (await backLink.getAttribute('href'))?.endsWith(`/partners/${A.id}`) && (await text(backLink)).includes(A.name), `${await backLink.getAttribute('href')} ${await text(backLink)}`);

  // ── The Billing page before any charge ────────────────────────────────────
  await expectSoon('before Acheva’s charge, nobody is counted today', textSoon(page.getByTestId('billing-student-pays'), /Nobody is counted today\./));
  const achevaCard = page.getByTestId('billing-charge-acheva');
  const partnerCard = page.getByTestId('billing-charge-partner');
  check('Acheva’s charge: none set, so nobody is counted, with Add a period', /No charge set yet, so nobody is counted\./.test(await text(achevaCard)) && (await page.getByTestId('billing-charge-acheva-add').isEnabled()));
  check('the partner’s charge is headed with its brand: none set by its owners', (await text(partnerCard)).startsWith(`${BRAND}'s charge per student`) && /Their owners have not set a charge yet, so a student counted pays only Acheva's charge\./.test(await text(partnerCard)), (await text(partnerCard)).slice(0, 120));
  check('…and with no period, no "Days with no charge" box repeats it', (await page.getByTestId('billing-charge-acheva-gaps').count()) === 0 && (await page.getByTestId('billing-charge-partner-gaps').count()) === 0);
  await expectSoon('their Paystack is taking payments', textSoon(page.getByTestId('billing-paystack-state'), 'Taking payments'));
  const paystackPanel = page.getByTestId('billing-paystack');
  const panelText = await text(paystackPanel);
  const keyShown = await text(paystackPanel.locator('.bps__mono').first());
  const modeShown = await text(paystackPanel.locator('.bps__mode'));
  check('the secret key shows only its last four characters, marked Test', keyShown === `sk_test_…${KEY_A.slice(-4)}` && modeShown === 'Test', `${keyShown} | ${modeShown}`);
  check("Acheva's share is said to be set up", /Acheva's subaccount is set up on their Paystack\./.test(await text(page.getByTestId('billing-paystack-share'))));
  check('the split is checked when a student first pays', (await text(page.getByTestId('billing-paystack-guard'))) === 'Checked when a student first pays.');
  check('the webhook address names the partner', panelText.includes(`/transactions/webhook/paystack/${A.id}`));
  check('the key is nowhere on the page', !(await page.content()).includes(KEY_A));
  check('nobody counted yet, and Count now is offered (the partner is live)', (await within(page.getByTestId('billing-counts-empty'))) && (await page.getByTestId('billing-count-now').isEnabled()) && (await page.getByTestId('billing-counts-not-live').count()) === 0);
  await expectSoon('no payments yet, and nothing to download', textSoon(page.getByTestId('billing-payments-empty'), /^No payments yet\./));
  check('…Download CSV waits for a payment', await page.getByTestId('billing-payments-csv').isDisabled());
  check('no changes yet', /No changes yet\./.test(await text(page.getByTestId('billing-history'))));
  rules = await houseRules(page);
  check('Billing: house rules', rules.length === 0, rules.join('; '));
  await shot(page, 'billing-empty');

  // ── Acheva's charge, with the date-range picker ───────────────────────────
  await page.getByTestId('billing-charge-acheva-add').click();
  let dialog = await dialogWith(page, 'Add a period');
  const which = dialog.getByTestId('billing-period-which');
  check('the dialog says whose charge it is', (await text(which)) === `Acheva's charge per student for ${BRAND}`, await text(which));
  check('…and is not marked as stepping in', (await dialog.getByTestId('billing-period-step-in').count()) === 0);
  const amount = dialog.getByTestId('billing-period-amount');
  const start = dialog.locator('.bpd__start');
  const end = dialog.locator('.bpd__end');
  const noEnd = dialog.getByTestId('billing-period-no-end');
  const reason = dialog.getByTestId('billing-period-reason');
  const save = dialog.getByTestId('billing-period-save');
  const preview = dialog.getByTestId('billing-period-preview');
  const refused = dialog.getByTestId('billing-period-refused');
  check('Add period waits until the period is complete', await save.isDisabled());
  const widths = await page.evaluate(() => ({
    surface: Math.round(document.querySelector('.mat-mdc-dialog-surface')?.getBoundingClientRect().width ?? 0),
    form: Math.round(document.querySelector('form.bpd')?.getBoundingClientRect().width ?? 0),
  }));
  check('the form fills the dialog (520 px, no empty band)', widths.form > 0 && Math.abs(widths.surface - widths.form) <= 1 && widths.surface <= 521, JSON.stringify(widths));
  await amount.pressSequentially('500');
  await expectSoon('the amount is read back in words', textSoon(dialog.locator('label:has([data-testid="billing-period-amount"]) .bpd__hint'), 'Five hundred naira'));
  await dialog.locator('mat-datepicker-toggle button').click();
  await page.locator('.mat-datepicker-content').waitFor({ timeout: 10_000 });
  const yesterday = page.locator(`.mat-calendar-body-cell[aria-label="${cellLabel(addDays(today, -1))}"]`);
  check('the calendar offers no day before today', !(await yesterday.count()) || /mat-calendar-body-disabled/.test((await yesterday.getAttribute('class')) ?? ''));
  const first = addDays(today, 2);
  const last = addDays(today, 5);
  await pickDay(page, first);
  // Zoneless, the calendar marks the day a frame after the click.
  const chosen = page.locator('.mat-calendar-body-selected').first();
  await chosen.waitFor({ timeout: 5_000 }).catch(() => undefined);
  const selected = await chosen.evaluate((cell) => getComputedStyle(cell).backgroundColor).catch(() => null);
  check('the chosen day is marked in brand blue', selected === 'rgb(39, 147, 255)', String(selected));
  await shot(page, 'calendar');
  await pickDay(page, last);
  await gone(page.locator('.mat-datepicker-content'));
  check('the picked range is written day first', (await start.inputValue()) === dmy(first) && (await end.inputValue()) === dmy(last), `${await start.inputValue()} – ${await end.inputValue()}`);
  await expectSoon(
    'the check names the days left with no charge, before anything is saved',
    soon(
      () => preview.locator('li').allInnerTexts(),
      (rows) => rows.includes(`No charge from ${dmy(today)} to ${dmy(addDays(today, 1))}.`) && rows.includes(`No charge from ${dmy(addDays(last, 1))} on.`),
    ),
  );
  check("…saying nobody new is counted on those days", /nobody new is counted on these days/.test(await text(preview)));
  await start.fill(dmy(today));
  await noEnd.check();
  check('ticking "No last day" clears the last day', (await end.inputValue()) === '');
  await expectSoon('a period from today with no end leaves no day uncharged', textSoon(preview, 'After this, a charge applies every day from today on.'));
  check('the checks wrote nothing', !((await db.collection('partnerbillings').findOne({ partner: A._id }))?.achevaCharge?.length));
  await reason.fill('no');
  check('a reason under five characters keeps Save off', await save.isDisabled());
  await reason.fill(`As agreed with ${BRAND} for the 2026/2027 session.`);
  await expectSoon('a complete period with a reason can be saved', disabledSoon(save, false));
  let offset = logSize();
  await save.click();
  check('saving says the owners have been told', (await toastText(page)) === `Saved. ${BRAND}'s owners have been told. OK`, await toastText(page));
  await dismissToasts(page);
  await gone(page.locator('form.bpd'));
  await expectSoon("Acheva's card shows today's charge, with no last day", textSoon(page.getByTestId('billing-charge-acheva-today'), '₦500.00'));
  check('…listed as applying now, with Set last day', /Applies now/.test(await text(page.getByTestId('billing-charge-acheva-period'))) && (await achevaCard.getByRole('button', { name: 'Set last day' }).count()) === 1);
  let billing = await db.collection('partnerbillings').findOne({ partner: A._id });
  const savedPeriod = billing?.achevaCharge?.[0];
  check('the API stored the day as typed and the amount in kobo', billing?.achevaCharge?.length === 1 && savedPeriod.startsOn === today && savedPeriod.endsOn === null && savedPeriod.amountKobo === 50000, JSON.stringify(savedPeriod));
  check("the owner is emailed Acheva's change", await emailed(A.owner, 'Acheva changed its charge per student', offset));
  await expectSoon('what a student pays: Acheva’s charge, and Paystack’s added for them', textSoon(page.getByTestId('billing-student-pays'), /Acheva's charge\s*₦500\.00/));
  let total = nairaOf(await text(page.getByTestId('billing-student-total')));
  check('…in all a little over ₦500.00', total > 500 && total < 520, String(total));
  const historyCard = page.getByTestId('billing-history');
  await expectSoon('the change is listed, by Acheva, with its reason', textSoon(historyCard, /Added a period · Acheva's charge.*By Acheva · Reason: As agreed with Lumenpay for the 2026\/2027 session\./));

  // ── Stepping in on the partner's own charge ───────────────────────────────
  await page.getByTestId('billing-charge-partner-add').click();
  dialog = await dialogWith(page, 'Add a period');
  check('the dialog names the partner’s charge', (await text(dialog.getByTestId('billing-period-which'))) === `${BRAND}'s charge per student`);
  check('…and says Acheva is stepping in, the owners emailed and on their Activity', /You are stepping in on Lumenpay's own charge\. Their owners are emailed the change and its reason, and it shows on their Activity page\./.test(await text(dialog.getByTestId('billing-period-step-in'))));
  await dialog.getByTestId('billing-period-amount').pressSequentially('1500');
  await expectSoon('the amount gains its comma as it is typed', valueSoon(dialog.getByTestId('billing-period-amount'), '1,500'));
  await dialog.locator('.bpd__start').fill(dmy(today));
  await dialog.getByTestId('billing-period-no-end').check();
  await dialog.getByTestId('billing-period-reason').fill('At their request, by email on 22/12/2026.');
  await expectSoon('the step-in can be saved', disabledSoon(dialog.getByTestId('billing-period-save'), false));
  offset = logSize();
  await dialog.getByTestId('billing-period-save').click();
  await toastText(page);
  await dismissToasts(page);
  await gone(page.locator('form.bpd'));
  await expectSoon("the partner's card shows the charge Acheva set for them", textSoon(page.getByTestId('billing-charge-partner-today'), '₦1,500.00'));
  check('the owner is emailed that Acheva changed their charge', await emailed(A.owner, 'Acheva changed your charge per student', offset));
  billing = await db.collection('partnerbillings').findOne({ partner: A._id });
  check('the API stored it on the partner’s side', billing?.partnerCharge?.length === 1 && billing.partnerCharge[0].amountKobo === 150000, JSON.stringify(billing?.partnerCharge));
  await expectSoon('a student counted today pays both charges and Paystack’s on top', textSoon(page.getByTestId('billing-student-pays'), /Lumenpay's charge\s*₦1,500\.00.*Acheva's charge\s*₦500\.00/));
  total = nairaOf(await text(page.getByTestId('billing-student-total')));
  check('…in all over ₦2,000.00', total > 2000 && total < 2100, String(total));

  // ── A stale page: the owner changes their charge while the dialog is open ──
  await partnerCard.getByRole('button', { name: 'Set last day' }).click();
  dialog = await dialogWith(page, 'Set the last day');
  billing = await db.collection('partnerbillings').findOne({ partner: A._id });
  const ownerEnd = addDays(today, 20);
  const ended = await call('POST', '/partners/me/billing/charges', {
    token: A.ownerToken,
    body: { kind: 'CHANGE', id: String(billing.partnerCharge[0].id ?? billing.partnerCharge[0]._id), endsOn: ownerEnd, reason: 'Our price changes next term.', version: billing.version },
  });
  if (ended.status !== 201) throw new Error(`owner's change → ${ended.status} ${ended.message}`);
  const comingStart = addDays(ownerEnd, 1);
  const added = await call('POST', '/partners/me/billing/charges', {
    token: A.ownerToken,
    body: { kind: 'ADD', amountKobo: 180000, startsOn: comingStart, endsOn: null, reason: 'Next term’s price.', version: ended.data?.version },
  });
  if (added.status !== 201) throw new Error(`owner's period → ${added.status} ${added.message}`);
  await dialog.locator('.bpd__end').fill(dmy(addDays(today, 25)));
  await dialog.getByTestId('billing-period-reason').fill('Agreed with them by phone.');
  await expectSoon('a page made before another change is told to reload', textSoon(dialog.getByTestId('billing-period-refused'), /changed since you opened the page/));
  check('…and cannot be saved', await dialog.getByTestId('billing-period-save').isDisabled());
  await dialog.getByRole('button', { name: 'Reload the charges' }).click();
  await gone(page.locator('form.bpd'));
  await expectSoon('Reload shows the owner’s last day', textSoon(page.getByTestId('billing-charge-partner-period').first(), new RegExp(`From ${escapeRe(dmy(today))} to ${escapeRe(dmy(ownerEnd))}`)));
  const coming = page.getByTestId('billing-charge-partner-period').nth(1);
  check('…and their coming period, with Change and Remove', /₦1,800\.00 a student/.test(await text(coming)) && /Coming/.test(await text(coming)) && (await coming.getByRole('button', { name: 'Change' }).count()) === 1 && (await coming.getByRole('button', { name: 'Remove' }).count()) === 1, await text(coming));
  check('the owner’s changes are listed under their name', /By Ola Billing at Lumenpay · Reason: Next term’s price\./.test(await text(historyCard)));

  // Changing, then removing, the coming period (stepping in).
  await coming.getByRole('button', { name: 'Change' }).click();
  dialog = await dialogWith(page, 'Change a period');
  check('Change opens with the period’s amount', (await dialog.getByTestId('billing-period-amount').inputValue()) === '1,800');
  await dialog.getByTestId('billing-period-amount').fill('');
  await dialog.getByTestId('billing-period-amount').pressSequentially('1900');
  await dialog.getByTestId('billing-period-reason').fill('Agreed a little more with them.');
  await expectSoon('the change can be saved', disabledSoon(dialog.getByTestId('billing-period-save'), false));
  await dialog.getByTestId('billing-period-save').click();
  await toastText(page);
  await dismissToasts(page);
  await gone(page.locator('form.bpd'));
  await expectSoon('the coming period takes its new amount', textSoon(page.getByTestId('billing-charge-partner-period').nth(1), /₦1,900\.00 a student/));
  await page.getByTestId('billing-charge-partner-period').nth(1).getByRole('button', { name: 'Remove' }).click();
  dialog = await dialogWith(page, 'Remove a period');
  const removeButton = dialog.getByTestId('billing-period-save');
  check('Remove is marked as a danger', /adm-btn--danger/.test((await removeButton.getAttribute('class')) ?? ''));
  await dialog.getByTestId('billing-period-reason').fill('Not agreed after all.');
  await expectSoon('the removal can be saved', disabledSoon(removeButton, false));
  await removeButton.click();
  await toastText(page);
  await dismissToasts(page);
  await gone(page.locator('form.bpd'));
  await expectSoon('the period is gone', countSoon(page.getByTestId('billing-charge-partner-period'), 1));
  await expectSoon('the card names the days left with no charge', textSoon(page.getByTestId('billing-charge-partner-gaps'), new RegExp(`No charge from ${escapeRe(dmy(comingStart))} on\\..*only Acheva's charge`)));

  // Acheva ends its own period.
  await achevaCard.getByRole('button', { name: 'Set last day' }).click();
  dialog = await dialogWith(page, 'Set the last day');
  const achevaEnd = addDays(today, 30);
  await dialog.locator('.bpd__end').fill(dmy(achevaEnd));
  await expectSoon(
    'ending it says the days after go uncharged',
    soon(() => dialog.getByTestId('billing-period-preview').locator('li').allInnerTexts(), (rows) => rows.includes(`No charge from ${dmy(addDays(achevaEnd, 1))} on.`)),
  );
  await dialog.getByTestId('billing-period-reason').fill('The agreement runs to the end of January.');
  await expectSoon('the last day can be saved', disabledSoon(dialog.getByTestId('billing-period-save'), false));
  await dialog.getByTestId('billing-period-save').click();
  await toastText(page);
  await dismissToasts(page);
  await gone(page.locator('form.bpd'));
  await expectSoon("Acheva's card says until the last day", textSoon(achevaCard.locator('.bcc__today'), new RegExp(`until ${escapeRe(dmy(achevaEnd))}`)));
  check('…and names the days after it, when nobody new is counted', /Nobody new is counted on these days\./.test(await text(page.getByTestId('billing-charge-acheva-gaps'))));

  // ── Counting ──────────────────────────────────────────────────────────────
  await page.getByTestId('billing-count-now').click();
  check('Count now counts the active students, not the switched-off one', (await toastText(page)) === '3 more students counted. OK', await toastText(page));
  await dismissToasts(page);
  const totals = page.getByTestId('billing-counts-totals');
  await totals.waitFor({ timeout: 15_000 });
  const figures = async () => (await totals.locator('.bcp__figure').allInnerTexts()).map((t) => t.trim());
  let shown = await figures();
  check('the totals: 3 counted, none paid, ₦1,500.00 of Acheva’s charge, all of it owed', shown.join(' | ') === '3 | 0 | ₦1,500.00 | ₦0.00 | ₦1,500.00', shown.join(' | '));
  const uniRow = page.getByTestId(`billing-counts-row-${U.id}`);
  check('the university has its row, for the session', (await text(uniRow)).includes(U.name) && (await text(uniRow)).includes(SESSION));
  await uniRow.click();
  const drill = page.getByTestId('billing-counts-students');
  const drillRows = drill.locator('tbody tr');
  await expectSoon('opening the row lists the counted students', countSoon(drillRows, 3));
  const drillText = await text(drill);
  check('…by name and number, each charged ₦2,000.00 with Acheva’s ₦500.00, not paid', /BILLING, Ada/.test(drillText) && !/Dayo/.test(drillText) && /₦2,000\.00/.test(drillText) && /₦500\.00/.test(drillText) && /Not paid/.test(drillText), drillText.slice(0, 300));
  await page.getByTestId('billing-count-now').click();
  check('counting again finds nobody new', (await toastText(page)) === 'Everyone is already counted. OK', await toastText(page));
  await dismissToasts(page);
  await expectSoon('…and the count finishes', textSoon(page.getByTestId('billing-count-now'), 'Count now'));
  await expectSoon('the open university stays open through a count, its list read again', countSoon(drillRows, 3));
  await drill.getByTestId('billing-counts-paid-yes').click();
  await expectSoon('nobody under Paid yet', textSoon(drill, /No students here\./));
  await drill.getByTestId('billing-counts-paid-no').click();
  await expectSoon('all three under Not paid', countSoon(drillRows, 3));

  // ── Two students check out; one pays ──────────────────────────────────────
  const adaRef = await checkout(Ada);
  const bolaRef = await checkout(Bola);
  pay(adaRef);
  const hookBody = JSON.stringify({ event: 'charge.success', data: { reference: adaRef, status: 'success', amount: 1 } });
  await call('POST', `/transactions/webhook/paystack/${A.id}`, { raw: hookBody, headers: { 'x-paystack-signature': hmac(KEY_A, hookBody) } });
  const settledTx = await soon(() => db.collection('transactions').findOne({ ref: adaRef }), (tx) => tx?.status === 'COMPLETED', 20_000);
  check('Ada’s payment settles through the partner’s webhook', settledTx.ok, settledTx.value.slice(0, 200));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await totals.waitFor({ timeout: 30_000 });
  shown = await figures();
  check('the totals follow: 1 paid, ₦500.00 reached Acheva, ₦1,000.00 still owed', shown.join(' | ') === '3 | 1 | ₦1,500.00 | ₦500.00 | ₦1,000.00', shown.join(' | '));
  await expectSoon('the split was checked on the first payment', textSoon(page.getByTestId('billing-paystack-guard'), /^Settling to Acheva's account, checked /));

  // ── Payments ──────────────────────────────────────────────────────────────
  const paymentRows = page.getByTestId('billing-payments-table').locator('tbody tr');
  await expectSoon('Payments lists both checkouts', countSoon(paymentRows, 2, 20_000));
  const payTotals = (await page.getByTestId('billing-payments-totals').locator('.bpp__figure').allInnerTexts()).map((t) => t.trim());
  check('the totals: 1 payment, ₦500.00 split to Acheva, ₦1,500.00 to the partner', payTotals[0] === '1' && payTotals[1] === '₦500.00' && payTotals[2] === '₦1,500.00' && nairaOf(payTotals[3]) > 0, payTotals.join(' | '));
  const adaRow = paymentRows.filter({ hasText: adaRef });
  const bolaRow = paymentRows.filter({ hasText: bolaRef });
  check('Ada’s payment is listed as paid, with the charge, Acheva’s share and its reference', /BILLING, Ada/.test(await text(adaRow)) && /Paid/.test(await text(adaRow.locator('.adm-chip'))) && /₦2,000\.00/.test(await text(adaRow)) && /₦500\.00/.test(await text(adaRow)), await text(adaRow));
  check('Bola’s open checkout is listed as waiting', /Waiting/.test(await text(bolaRow.locator('.adm-chip'))));
  await shot(page, 'billing');
  rules = await houseRules(page);
  check('Billing with charges, counts and payments: house rules', rules.length === 0, rules.join('; '));
  await pick(page, page.getByTestId('billing-payments-status'), 'Paid');
  await expectSoon('the status filter keeps the paid one', countSoon(paymentRows, 1));
  const clear = page.locator('[data-testid="billing-payments"] .bpp__clear');
  check('a filter offers Clear', (await clear.count()) === 1);
  await clear.click();
  await expectSoon('Clear brings both back', countSoon(paymentRows, 2));
  await page.locator('.bpp__from').fill('01/01/2026');
  await page.locator('.bpp__to').fill('02/01/2026');
  await expectSoon('dates with no payments say so', textSoon(page.getByTestId('billing-payments-empty'), 'No payments match. Try other dates or filters.'));
  await clear.click();
  await expectSoon('…and Clear undoes the dates', countSoon(paymentRows, 2));
  await pick(page, page.getByTestId('billing-payments-school'), U.name);
  await expectSoon('the university filter keeps its payments', countSoon(paymentRows, 2));
  await clear.click();
  await pick(page, page.getByTestId('billing-payments-session'), SESSION);
  await expectSoon('the session filter keeps its payments', countSoon(paymentRows, 2));
  await clear.click();
  await expectSoon('…and Clear again', countSoon(paymentRows, 2));
  const [download] = await Promise.all([settled(page.waitForEvent('download', { timeout: 30_000 })), page.getByTestId('billing-payments-csv').click()]);
  const csv = readFileSync(await download.path(), 'utf8');
  check('Download CSV saves a .csv file', /^[\w.-]+\.csv$/.test(download.suggestedFilename()), download.suggestedFilename());
  check('…listing both payments with their references', csv.includes(adaRef) && csv.includes(bolaRef) && csv.split(/\r?\n/).filter(Boolean).length >= 3, csv.slice(0, 200));

  // ── Their Paystack: set up again, stop, a refused resume, resume ──────────
  await page.getByTestId('billing-paystack-repair').click();
  check("Acheva's share is set up again", (await toastText(page)) === "Acheva's share is set up on their Paystack. OK", await toastText(page));
  await dismissToasts(page);
  await page.getByTestId('billing-paystack-stop').click();
  dialog = await dialogWith(page, "Stop students' payments?");
  const stopConfirm = dialog.getByTestId('stop-checkouts-confirm');
  check('Stop waits for a reason', await stopConfirm.isDisabled());
  await dialog.getByTestId('stop-checkouts-reason').fill('no');
  check('…of five characters or more', await stopConfirm.isDisabled());
  await dialog.getByTestId('stop-checkouts-reason').fill(STOP_REASON);
  await expectSoon('a reason lets it stop', disabledSoon(stopConfirm, false));
  offset = logSize();
  await stopConfirm.click();
  check('stopping says the owners were told why', (await toastText(page)) === 'Stopped. Their owners have been told why. OK', await toastText(page));
  await dismissToasts(page);
  await expectSoon('the panel says payments are paused', textSoon(page.getByTestId('billing-paystack-state'), 'Payments paused'));
  check('…and why, as the admin wrote it', (await text(page.getByTestId('billing-paystack-stopped'))).endsWith(`Why: Acheva stopped them: ${STOP_REASON}`), await text(page.getByTestId('billing-paystack-stopped')));
  check('…with Resume in place of Stop', (await page.getByTestId('billing-paystack-resume').count()) === 1 && (await page.getByTestId('billing-paystack-stop').count()) === 0);
  const stoppedRow = await db.collection('partnerpaystacks').findOne({ partner: A._id });
  check('the API stored the stop with its reason', stoppedRow?.stopped?.reason === `Acheva stopped them: ${STOP_REASON}`, JSON.stringify(stoppedRow?.stopped));
  check('the owner is emailed', await emailed(A.owner, 'Students cannot pay the charge per student', offset));
  const paused = await call('GET', '/service-charge/me', { token: U.students.Chidi.token });
  check('a student can no longer pay', paused.data?.payable === false, JSON.stringify(paused.data ?? {}).slice(0, 200));
  const stopEvent = await db.collection('partnerauditevents').findOne({ partner: A._id, action: 'CHECKOUTS_STOPPED' });
  check(
    'the trail names the admin and reads as one sentence',
    String(stopEvent?.actor?.id) === String(adminId) && stopEvent?.summary === `Acheva stopped students' payments of ${BRAND}'s charge per student: ${STOP_REASON}`,
    JSON.stringify({ actor: stopEvent?.actor, summary: stopEvent?.summary }),
  );

  // The partner's page says so, and the bell's notice opens the billing.
  await open(page, `/partners/${A.id}`, page.getByTestId('partner-billing-card'));
  await expectSoon("the partner's Billing card says payments are stopped", textSoon(page.getByTestId('partner-billing-paystack'), 'Payments stopped'));
  await page.locator('button.bell').click();
  const notice = page.locator('.panel .item', { hasText: `Payments stopped at ${BRAND}` }).first();
  check("the bell has the stop, for every admin", await within(notice, 15_000));
  check('…in one sentence', /Acheva stopped students' payments of Lumenpay's charge per student: Invoice 7 is overdue\./.test(await text(notice)), await text(notice));
  await notice.click();
  await page.waitForURL(new RegExp(`/partners/${A.id}/billing$`), { timeout: 20_000 }).catch(() => undefined);
  check("the bell's notice opens the partner's billing", new RegExp(`/partners/${A.id}/billing$`).test(page.url()), page.url());
  await page.getByTestId('billing-paystack-resume').waitFor({ timeout: 30_000 });

  // A resume is refused while Acheva's share settles elsewhere.
  const achevaSub = [...booksFor(KEY_A).subaccounts.values()].at(-1);
  achevaSub.account_number = '9999999999';
  await page.getByTestId('billing-paystack-resume').click();
  await expectSoon('Resume is refused while the split goes elsewhere, saying why', textSoon(page.getByTestId('billing-paystack-problem'), /^Not resumed: /));
  check('…and payments stay paused', (await text(page.getByTestId('billing-paystack-state'))) === 'Payments paused' && Boolean((await db.collection('partnerpaystacks').findOne({ partner: A._id }))?.stopped));
  achevaSub.account_number = '0123456789';
  offset = logSize();
  await page.getByTestId('billing-paystack-resume').click();
  check('once the split is right, Resume works', (await toastText(page)) === 'Students can pay again. OK', await toastText(page));
  await dismissToasts(page);
  await expectSoon('the panel says payments are taken again', textSoon(page.getByTestId('billing-paystack-state'), 'Taking payments'));
  check('…the stop banner and the problem are gone', (await page.getByTestId('billing-paystack-stopped').count()) === 0 && (await page.getByTestId('billing-paystack-problem').count()) === 0);
  check('the owner is emailed that students can pay again', await emailed(A.owner, 'Students can pay the charge per student again', offset));

  // ── Dues and school fees on their Paystack ────────────────────────────────
  // The university's school-fees account and a department's dues account,
  // with the subaccount Acheva made for the dues on their Paystack, and two
  // dues paid there. Staged: `test:partner-payouts` in acheva-nestjs makes
  // them through real checkouts. (Number, bank) is unique, so the numbers
  // are drawn fresh.
  const freeNumber = async () => {
    for (;;) {
      const number = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
      if (!(await db.collection('accounts').findOne({ accountNumber: number, bankCode: '000014' }))) return number;
    }
  };
  const duesNumber = await freeNumber();
  let feesNumber = await freeNumber();
  while (feesNumber === duesNumber) feesNumber = await freeNumber();
  const stagedAt = new Date(Date.now() - 60_000);
  const duesAccountId = new ObjectId();
  const feesAccountId = new ObjectId();
  await db.collection('accounts').insertMany([
    {
      _id: duesAccountId, purpose: 'DEPARTMENT_DUES', department: U.departmentId, faculty: U.facultyId, accountName: 'BILLING DEPARTMENT DUES',
      accountNumber: duesNumber, bankCode: '000014', currency: 'NGN', createdBy: adminId, createdAt: stagedAt, updatedAt: stagedAt,
    },
    {
      _id: feesAccountId, purpose: 'SCHOOL_FEES', department: null, school: U.schoolId, accountName: 'BILLING UNIVERSITY FEES',
      accountNumber: feesNumber, bankCode: '000014', currency: 'NGN', createdBy: adminId, createdAt: stagedAt, updatedAt: stagedAt,
    },
  ]);
  made.accounts.push(duesAccountId, feesAccountId);
  const duesCode = `ACCT_${randomBytes(6).toString('hex')}`;
  const duesSub = {
    subaccount_code: duesCode, business_name: `${U.departmentName} dues, ${U.name}`, account_number: duesNumber, settlement_bank: 'Access Bank',
    bank: 1, percentage_charge: 0, account_name: 'BILLING DEPARTMENT DUES', active: true, id: Math.floor(Math.random() * 1e6),
  };
  booksFor(KEY_A).subaccounts.set(duesCode, duesSub);
  // Since 2026-12-24 every payment on a partner's Paystack names the key it
  // was opened with, so the staged dues name the key in use, as the API would.
  const connection = await db.collection('partnerpaystacks').findOne({ partner: A._id });
  const connectedAt = connection?.connectedAt ?? null;
  await db.collection('partnerpayouts').insertOne({
    partner: A._id, account: duesAccountId, purpose: 'DEPARTMENT_DUES', school: U.schoolId, department: U.departmentId, bankCode: '000014',
    accountNumber: duesNumber, subaccountCode: duesCode, bankId: 1, accountName: 'BILLING DEPARTMENT DUES', madeUnder: connectedAt,
    madeAt: stagedAt, claimedAt: null, checkedAt: stagedAt, problem: null, failedAt: null, lastError: null, createdAt: stagedAt, updatedAt: stagedAt,
  });
  // ₦5,000.00 each, with Paystack's charge on top; Bola paid with a card Paystack charged more for.
  const bolaNote = 'The payout account received ₦4,990.00 of ₦5,000.00: Paystack charged more than its local pricing.';
  const duesPaid = (student, ref, note) => ({
    ref, type: 'DUES', amount: 500_000, charge: 0, currency: 'NGN', payer: student._id, due: null, session: SESSION, department: U.departmentId,
    partner: A._id, school: U.schoolId, paystackKey: connection?.key ?? null, status: 'COMPLETED', retryCount: 0,
    metadata: {
      processingFeeKobo: 17_767, totalChargedKobo: 517_767,
      payoutCheck: { checkedAt: stagedAt, problem: note, stop: false, receivedKobo: note ? 499_000 : 500_000 },
    },
    createdAt: stagedAt, updatedAt: stagedAt,
  });
  const adaDuesRef = `TXNPBADUES${STAMP}A`.toUpperCase();
  const bolaDuesRef = `TXNPBADUES${STAMP}B`.toUpperCase();
  await db.collection('transactions').insertMany([duesPaid(Ada, adaDuesRef, null), duesPaid(Bola, bolaDuesRef, bolaNote)]);

  await page.reload({ waitUntil: 'domcontentloaded' });
  const payouts = page.getByTestId('billing-payouts');
  await payouts.waitFor({ timeout: 30_000 });
  const payoutLines = payouts.getByTestId('billing-payout-line');
  await expectSoon('Dues and school fees lists both payout accounts', countSoon(payoutLines, 2, 20_000));
  check(
    '…on their Paystack, the partner being live and connected',
    (await text(page.getByTestId('billing-payouts-routing'))) === 'On their Paystack' &&
      (await page.getByTestId('billing-payouts-reason').count()) === 0 &&
      (await page.getByTestId('billing-payouts-stopped').count()) === 0,
    await text(page.getByTestId('billing-payouts-routing')),
  );
  check(
    '…under the university, school fees first',
    (await text(payouts.locator('.bpo__school'))) === U.name && /^School fees/.test(await text(payoutLines.nth(0))) && (await text(payoutLines.nth(1))).startsWith(`Dues to ${U.departmentName}`),
    `${await text(payoutLines.nth(0))} | ${await text(payoutLines.nth(1))}`,
  );
  const feesLine = payouts.locator(`[data-payout="${feesAccountId}"]`);
  const duesLine = payouts.locator(`[data-payout="${duesAccountId}"]`);
  check(
    'the school-fees account has no subaccount yet: one is made at its first payment',
    (await text(feesLine.getByTestId('billing-payout-state'))) === 'Set up at its first payment' && !/Subaccount/.test(await text(feesLine)),
    await text(feesLine),
  );
  check(
    'the dues account is set up, naming its subaccount and when it was checked',
    (await text(duesLine.getByTestId('billing-payout-state'))) === 'Set up' && (await text(duesLine)).includes(`Subaccount ${duesCode}, made `) && /Checked /.test(await text(duesLine)),
    await text(duesLine),
  );
  check(
    '…and its bank account by name, bank and last four digits, never the whole number',
    (await text(duesLine)).includes(`BILLING DEPARTMENT DUES · ACCESS BANK · …${duesNumber.slice(-4)}`) &&
      !(await text(payouts)).includes(duesNumber) &&
      !(await text(payouts)).includes(feesNumber),
    await text(duesLine),
  );
  check(
    'Check now and Stop on their Paystack are offered, not Resume',
    (await page.getByTestId('billing-payouts-check').isEnabled()) &&
      (await page.getByTestId('billing-payouts-stop').count()) === 1 &&
      (await page.getByTestId('billing-payouts-resume').count()) === 0,
  );
  rules = await houseRules(page, '[data-testid="billing-payouts"]');
  check('Dues and school fees: house rules', rules.length === 0, rules.join('; '));

  // Check now: the subaccount settles where it should.
  let standInCalls = fake.requests.length;
  await page.getByTestId('billing-payouts-check').click();
  check('Check now finds the subaccount settling where it should', (await toastText(page)) === 'Checked: the subaccount settles where it should. OK', await toastText(page));
  await dismissToasts(page);
  check(
    '…having asked their Paystack about it, with their key',
    fake.requests.slice(standInCalls).some((r) => r.method === 'GET' && r.path === `/subaccount/${duesCode}` && r.key === KEY_A),
  );
  const checkedRow = await db.collection('partnerpayouts').findOne({ account: duesAccountId });
  check('…and the check is recorded', checkedRow?.checkedAt > stagedAt && checkedRow?.problem === null, JSON.stringify({ checkedAt: checkedRow?.checkedAt, problem: checkedRow?.problem }));

  // Someone points the subaccount at another bank account on their Paystack.
  duesSub.account_number = '9000000001';
  const repointed = `The subaccount for dues to ${U.departmentName} on the partner's Paystack now settles to another bank account.`;
  offset = logSize();
  await page.getByTestId('billing-payouts-check').click();
  await expectSoon(
    'Check now catches a subaccount pointed at another bank account',
    textSoon(page.getByTestId('billing-payouts-problem'), "A subaccount no longer checks out, so dues and school fees go through Acheva's Paystack until you resume them."),
  );
  await expectSoon("…and dues and school fees go through Acheva's Paystack at once", textSoon(page.getByTestId('billing-payouts-routing'), "Through Acheva's Paystack"));
  check(
    '…the banner saying since when, and why in the check’s words',
    /^Through Acheva's Paystack since .+\. Why: /.test(await text(page.getByTestId('billing-payouts-stopped'))) && (await text(page.getByTestId('billing-payouts-stopped'))).endsWith(`Why: ${repointed}`),
    await text(page.getByTestId('billing-payouts-stopped')),
  );
  check(
    '…the line marked, with what is wrong',
    (await text(duesLine.getByTestId('billing-payout-state'))) === 'Needs attention' && (await text(duesLine.getByTestId('billing-payout-problem'))) === repointed,
    await text(duesLine),
  );
  check('…with Resume in place of Stop', (await page.getByTestId('billing-payouts-resume').count()) === 1 && (await page.getByTestId('billing-payouts-stop').count()) === 0);
  const stoppedByCheck = await db.collection('partnerpaystacks').findOne({ partner: A._id });
  check('the API stored the stop with the check’s reason', stoppedByCheck?.payoutsStopped?.reason === repointed, JSON.stringify(stoppedByCheck?.payoutsStopped));
  check('…and the charge per student is not stopped by it', !stoppedByCheck?.stopped && (await call('GET', '/service-charge/me', { token: U.students.Chidi.token })).data?.payable === true);
  check('the owner is emailed', await emailed(A.owner, 'Dues and school fees no longer go through your Paystack', offset));
  const payoutNotice = await db.collection('notifications').findOne({ recipient: { $in: [adminId, String(adminId)] }, title: `Dues stopped on ${BRAND}'s Paystack` });
  check('…and every admin has a notice that opens the partner’s billing', payoutNotice?.meta?.type === 'partner-billing' && payoutNotice?.meta?.partnerId === A.id, JSON.stringify(payoutNotice?.meta ?? null));

  // Resume puts the subaccount back first: refused while their Paystack keeps it elsewhere.
  fake.ignoreUpdates = true;
  let updatesBefore = fake.updates.length;
  await page.getByTestId('billing-payouts-resume').click();
  await expectSoon("Resume is refused while their Paystack keeps the subaccount elsewhere, saying why", textSoon(page.getByTestId('billing-payouts-problem'), `Not resumed: ${repointed}`));
  check('…having asked their Paystack to put it back', fake.updates.length > updatesBefore);
  check(
    "…and payments stay on Acheva's Paystack",
    (await text(page.getByTestId('billing-payouts-routing'))) === "Through Acheva's Paystack" && Boolean((await db.collection('partnerpaystacks').findOne({ partner: A._id }))?.payoutsStopped),
  );
  fake.ignoreUpdates = false;
  updatesBefore = fake.updates.length;
  offset = logSize();
  await page.getByTestId('billing-payouts-resume').click();
  check('once their Paystack takes it back, Resume works', (await toastText(page)) === `Dues and school fees go through ${BRAND}'s Paystack again. Their owners have been told. OK`, await toastText(page));
  await dismissToasts(page);
  const putBack = fake.updates.slice(updatesBefore).find((update) => update.code === duesCode);
  check(
    '…the subaccount put back to the department’s account, keeping nothing for the partner',
    putBack?.body?.account_number === duesNumber && putBack?.body?.settlement_bank === '044' && Number(putBack?.body?.percentage_charge) === 0 && putBack?.body?.active === true && duesSub.account_number === duesNumber,
    JSON.stringify(putBack?.body ?? null),
  );
  await expectSoon('the panel says on their Paystack again', textSoon(page.getByTestId('billing-payouts-routing'), 'On their Paystack'));
  check(
    '…the banner and the problem gone, the line set up',
    (await page.getByTestId('billing-payouts-stopped').count()) === 0 && (await page.getByTestId('billing-payouts-problem').count()) === 0 && (await text(duesLine.getByTestId('billing-payout-state'))) === 'Set up',
  );
  check('the owner is emailed that they are back on their Paystack', await emailed(A.owner, 'Dues and school fees go through your Paystack again', offset));

  // Acheva stops them by hand, with a reason, and resumes them.
  await page.getByTestId('billing-payouts-stop').click();
  dialog = await dialogWith(page, 'Stop dues and school fees on their Paystack?');
  check(
    "Stop asks first, saying students still pay, through Acheva's Paystack",
    (await text(dialog)).includes(`students at ${BRAND}'s universities pay departmental dues and school fees through Acheva's Paystack`),
    (await text(dialog)).slice(0, 300),
  );
  const payoutStopConfirm = dialog.getByTestId('stop-checkouts-confirm');
  check(
    '…with its own example reason and button, and waits for a reason',
    (await dialog.getByTestId('stop-checkouts-reason').getAttribute('placeholder')) === 'For example: a subaccount on their Paystack settles to another bank account.' &&
      (await text(payoutStopConfirm)) === 'Stop on their Paystack' &&
      (await payoutStopConfirm.isDisabled()),
    `${await dialog.getByTestId('stop-checkouts-reason').getAttribute('placeholder')} | ${await text(payoutStopConfirm)}`,
  );
  await dialog.getByTestId('stop-checkouts-reason').fill(PAYOUT_STOP_REASON);
  await expectSoon('a reason lets it stop', disabledSoon(payoutStopConfirm, false));
  offset = logSize();
  await payoutStopConfirm.click();
  check('stopping says the owners were told why', (await toastText(page)) === "Stopped: dues and school fees go through Acheva's Paystack. Their owners have been told why. OK", await toastText(page));
  await dismissToasts(page);
  await expectSoon("the banner gives the admin's reason", textSoon(page.getByTestId('billing-payouts-stopped'), new RegExp(`Why: Acheva stopped them: ${escapeRe(PAYOUT_STOP_REASON)}$`)));
  check('the owner is emailed why', await emailed(A.owner, 'Dues and school fees no longer go through your Paystack', offset));
  const handStop = await db.collection('partnerauditevents').findOne({ partner: A._id, action: 'PAYOUTS_STOPPED', summary: `Acheva stopped dues and school fees on ${BRAND}'s Paystack: ${PAYOUT_STOP_REASON}` });
  check('the trail names the admin', String(handStop?.actor?.id) === String(adminId), JSON.stringify(handStop?.actor ?? null));
  await page.getByTestId('billing-payouts-resume').click();
  check('…and Resume brings them back', (await toastText(page)) === `Dues and school fees go through ${BRAND}'s Paystack again. Their owners have been told. OK`, await toastText(page));
  await dismissToasts(page);
  await expectSoon('…on their Paystack once more', textSoon(page.getByTestId('billing-payouts-routing'), 'On their Paystack'));

  // Each kind of payment on their Paystack.
  const paymentsTable = page.getByTestId('billing-payments-table');
  await page.getByTestId('billing-payments-kind-DUES').click();
  await expectSoon('Departmental dues lists the dues paid on their Paystack', textSoon(paymentsTable, new RegExp(`${escapeRe(adaDuesRef)}.*${escapeRe(bolaDuesRef)}|${escapeRe(bolaDuesRef)}.*${escapeRe(adaDuesRef)}`), 20_000));
  check('…two of them, and no service charge', (await paymentRows.count()) === 2 && !(await text(paymentsTable)).includes(adaRef));
  check(
    '…its tab chosen, saying each went whole to its department',
    (await page.getByTestId('billing-payments-kind-DUES').getAttribute('aria-selected')) === 'true' &&
      (await text(page.getByTestId('billing-payments-intro'))).startsWith(`Departmental dues ${BRAND}'s students paid on their Paystack, each whole to its department's account.`),
    await text(page.getByTestId('billing-payments-intro')),
  );
  const duesTotals = (await page.getByTestId('billing-payments-totals').locator('.bpp__figure').allInnerTexts()).map((t) => t.trim());
  check('the totals: 2 payments, ₦10,000.00 to the departments, ₦355.34 of Paystack’s charge paid by the students', duesTotals.join(' | ') === '2 | ₦10,000.00 | ₦355.34', duesTotals.join(' | '));
  const duesHeads = (await paymentsTable.locator('thead th').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
  check(
    '…by department, what it was toward and what reached the department: no share for anyone',
    duesHeads.join(' | ') === "Student | Date | University | Department | Paid toward | Paid to the department | Paystack's charge | Status | Paystack reference",
    duesHeads.join(' | '),
  );
  const adaDues = paymentRows.filter({ hasText: adaDuesRef });
  const bolaDues = paymentRows.filter({ hasText: bolaDuesRef });
  check(
    'Ada’s dues: ₦5,000.00 to the department, paid',
    /BILLING, Ada/.test(await text(adaDues)) && (await text(adaDues)).includes(U.departmentName) && /₦5,000\.00/.test(await text(adaDues)) && /Paid/.test(await text(adaDues.locator('.adm-chip'))),
    await text(adaDues),
  );
  check('…and Bola’s says what the check of the split found', (await text(bolaDues.locator('.bpp__note'))) === bolaNote, await text(bolaDues));
  rules = await houseRules(page, '[data-testid="billing-payments"]');
  check('Departmental dues: house rules', rules.length === 0, rules.join('; '));
  const [duesDownload] = await Promise.all([settled(page.waitForEvent('download', { timeout: 30_000 })), page.getByTestId('billing-payments-csv').click()]);
  const duesCsv = readFileSync(await duesDownload.path(), 'utf8');
  const duesCsvHead = duesCsv.split(/\r?\n/)[0] ?? '';
  check('the dues CSV is named for dues', /^dues-payments-\d{4}-\d{2}-\d{2}\.csv$/.test(duesDownload.suggestedFilename()), duesDownload.suggestedFilename());
  check(
    '…and says what reached each department, for both payments only',
    /Department/.test(duesCsvHead) && /Paid to the department \(NGN\)/.test(duesCsvHead) && duesCsv.includes(adaDuesRef) && duesCsv.includes(bolaDuesRef) && !duesCsv.includes(adaRef),
    duesCsv.slice(0, 200),
  );
  await page.getByTestId('billing-payments-kind-SCHOOL_FEES').click();
  await expectSoon('School fees says none were paid on their Paystack yet', textSoon(page.getByTestId('billing-payments-empty'), /^No payments yet\. When students pay school fees on their Paystack/));
  check('…with nothing to download', await page.getByTestId('billing-payments-csv').isDisabled());
  await page.getByTestId('billing-payments-kind-SERVICE_CHARGE').click();
  await expectSoon('Service charge lists the two checkouts again', textSoon(paymentsTable, new RegExp(escapeRe(adaRef)), 20_000));
  check('…and not the dues', (await paymentRows.count()) === 2 && !(await text(paymentsTable)).includes(adaDuesRef));

  // ── The partner's Activity: billing in the third person ───────────────────
  await open(page, `/partners/${A.id}`, page.getByTestId('activity-list'));
  const activity = page.getByTestId('activity-list');
  await expectSoon('the Activity lists the charges set', countSoon(activity.getByTestId('activity-CHARGE_SET'), (n) => n >= 6));
  const chargeLines = (await activity.getByTestId('activity-CHARGE_SET').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  check('Acheva’s own charge reads in the third person', chargeLines.some((line) => line.includes(`Acheva added a period to its charge per student for ${BRAND}:`)), chargeLines.join(' | ').slice(0, 400));
  check('…and so does stepping in on theirs', chargeLines.some((line) => line.includes(`Acheva added a period to ${BRAND}'s charge per student:`)));
  check('the owner’s own change is under their name', chargeLines.some((line) => /^Ola Billing/.test(line)));
  const stopLine = await text(activity.getByTestId('activity-CHECKOUTS_STOPPED'));
  const resumeLine = await text(activity.getByTestId('activity-CHECKOUTS_RESUMED'));
  check('the stop and the resume are on it', stopLine.includes(`Acheva stopped students' payments of ${BRAND}'s charge per student: ${STOP_REASON}`) && resumeLine.includes(`Acheva resumed students' payments of ${BRAND}'s charge per student.`), `${stopLine} | ${resumeLine}`);
  check('…and the Paystack being connected', (await activity.getByTestId('activity-PAYSTACK_CONNECTED').count()) === 1 && (await activity.getByTestId('activity-ACHEVA_SUBACCOUNT_SET').count()) >= 1);
  await expectSoon('dues and school fees stopped twice and resumed twice are on it', countSoon(activity.getByTestId('activity-PAYOUTS_RESUMED'), 2));
  const payoutStops = (await activity.getByTestId('activity-PAYOUTS_STOPPED').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  const payoutResumes = (await activity.getByTestId('activity-PAYOUTS_RESUMED').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  check(
    '…the check’s stop in its words, and Acheva’s with the admin’s reason',
    payoutStops.length === 2 &&
      payoutStops.some((line) => line.includes(`Dues and school fees on ${BRAND}'s Paystack stopped: ${repointed}`)) &&
      payoutStops.some((line) => line.includes(`Acheva stopped dues and school fees on ${BRAND}'s Paystack: ${PAYOUT_STOP_REASON}`)),
    payoutStops.join(' | ').slice(0, 400),
  );
  check('…and each resume', payoutResumes.every((line) => line.includes(`Acheva resumed dues and school fees on ${BRAND}'s Paystack.`)), payoutResumes.join(' | '));
  const billingLines = [...chargeLines, stopLine, resumeLine, ...payoutStops, ...payoutResumes];
  check('no billing line says "you"', billingLines.every((line) => !/\byou(r)?\b/i.test(line)), billingLines.find((line) => /\byou(r)?\b/i.test(line)) ?? '');
  await expectSoon("the Billing card sums it up: both charges, taking payments, ₦1,000.00 owed", textSoon(page.getByTestId('partner-billing-card'), /Acheva's charge\s*₦500\.00 a student.*Their charge\s*₦1,500\.00 a student.*Paystack\s*Taking payments.*Owed to Acheva\s*₦1,000\.00/));

  // ── Their key replaced: the record stays (2026-12-24) ─────────────────────
  // The user: "changing paystack should not give a clean record, we should
  // have our own record to reconcile with." The owner replaces key A with
  // key B, on another Paystack account (the stand-in keeps books per key).
  // Bola's checkout, opened on key A and unpaid, is paid after the change:
  // it is still confirmed, through the kept key, and recorded under key 1.
  const KEY_B = `sk_test_${randomBytes(24).toString('hex')}`;
  fake.keys.add(KEY_B);
  const hintOf = (key) => `sk_test_…${key.slice(-4)}`;
  /** Integer kobo as the console writes it: 517767 → "₦5,177.67". */
  const naira = (kobo) => `₦${String(Math.floor(kobo / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(kobo % 100).padStart(2, '0')}`;
  /** What went through a key: the total charged on each payment it completed. */
  const paidThrough = async (keyId) =>
    (await db.collection('transactions').find({ partner: A._id, paystackKey: keyId, status: 'COMPLETED' }).toArray()).reduce(
      (sum, tx) => sum + (tx.metadata?.totalChargedKobo ?? tx.amount),
      0,
    );
  const replaced = await call('PUT', '/partners/me/billing/paystack', { token: A.ownerToken, body: { secretKey: KEY_B } });
  check(
    'the owner replaces their key with one on another Paystack account',
    replaced.status === 200 && replaced.data?.keys?.[0]?.seq === 2 && replaced.data?.keys?.[0]?.sameAccountAsBefore === false,
    `${replaced.status} ${replaced.message}`,
  );
  const [key1, key2] = await db.collection('partnerpaystackkeys').find({ partner: A._id }).sort({ seq: 1 }).toArray();
  const keptUntil = dmy(new Date(key1.retiredAt.getTime() + 30 * 86_400_000 + 3_600_000).toISOString().slice(0, 10));
  await expectSoon(
    'every admin is told, on the bell',
    soon(
      () => db.collection('notifications').countDocuments({ 'meta.type': 'partner-billing', 'meta.partnerId': A.id, title: `${BRAND} replaced its Paystack key` }),
      (n) => n >= 1,
    ),
  );
  const askedBefore = fake.requests.length;
  pay(bolaRef);
  const lateHook = JSON.stringify({ event: 'charge.success', data: { reference: bolaRef, status: 'success', amount: 1 } });
  await call('POST', `/transactions/webhook/paystack/${A.id}`, { raw: lateHook, headers: { 'x-paystack-signature': hmac(KEY_A, lateHook) } });
  // The webhook, or the reconciler within a minute: either asks the payment's own key.
  await soon(async () => (await db.collection('transactions').findOne({ ref: bolaRef }))?.status, 'COMPLETED', 75_000);
  const lateTx = await db.collection('transactions').findOne({ ref: bolaRef });
  check(
    'Bola’s checkout from before the change, paid after it, is confirmed and recorded under key 1',
    lateTx?.status === 'COMPLETED' && String(lateTx?.paystackKey) === String(key1._id),
    `${lateTx?.status} ${lateTx?.paystackKey}`,
  );
  check(
    '…having been asked of key 1’s Paystack account, the old one',
    fake.requests.slice(askedBefore).some((r) => r.key === KEY_A && r.method === 'GET' && r.path === `/transaction/verify/${bolaRef}`),
  );
  await expectSoon(
    '…so her charge reads paid',
    soon(async () => Boolean((await db.collection('billablestudents').findOne({ student: Bola._id, partner: A._id }))?.paidAt), true, 20_000),
  );
  const chidiRef = await checkout(U.students.Chidi);
  check(
    'a checkout opened after the change goes on key 2, the new account',
    String((await db.collection('transactions').findOne({ ref: chidiRef }))?.paystackKey) === String(key2._id) && booksFor(KEY_B).transactions.has(chidiRef),
  );

  await open(page, `/partners/${A.id}/billing`, page.getByTestId('billing-paystack-keys'));
  const keyList = page.getByTestId('billing-paystack-keys');
  const keyLine = (seq) => keyList.locator(`li[data-key-seq="${seq}"]`);
  await expectSoon('Acheva’s page lists both keys on record', countSoon(keyList.locator('li'), 2, 20_000));
  check(
    '…key 2 first, in use, on a different Paystack account from key 1',
    (await keyList.locator('li').first().getAttribute('data-key-seq')) === '2' &&
      (await text(keyLine(2).locator('.bpk__mono'))) === hintOf(KEY_B) &&
      (await text(keyLine(2).getByTestId('billing-paystack-key-state'))) === 'In use' &&
      (await text(keyLine(2).getByTestId('billing-paystack-key-account'))) === 'On a different Paystack account from key 1.',
    await text(keyLine(2)),
  );
  check(
    `…then key 1, kept until ${keptUntil}, replaced by the owner, with Acheva’s subaccount on its account`,
    (await text(keyLine(1).locator('.bpk__mono'))) === hintOf(KEY_A) &&
      (await text(keyLine(1).getByTestId('billing-paystack-key-state'))) === `Kept until ${keptUntil}` &&
      /Replaced \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2} by Ola Billing\./.test(await text(keyLine(1))) &&
      Boolean(key1.achevaSubaccountCode) &&
      key1.achevaSubaccountCode !== duesCode &&
      booksFor(KEY_A).subaccounts.has(key1.achevaSubaccountCode) &&
      (await text(keyLine(1))).includes(`Acheva's subaccount on that account: ${key1.achevaSubaccountCode}`),
    await text(keyLine(1)),
  );
  const tookAfter = `4 paid, ${naira(await paidThrough(key1._id))}`;
  await expectSoon(
    '…what each took: key 1 four payments, Bola’s among them',
    textSoon(keyLine(1).getByTestId('billing-paystack-key-payments'), tookAfter, 20_000),
  );
  check('…and key 2 Chidi’s checkout, waiting', (await text(keyLine(2).getByTestId('billing-paystack-key-payments'))) === '0 paid · 1 waiting');
  rules = await houseRules(page, '[data-testid="billing-paystack"]');
  check('the keys on record: house rules', rules.length === 0, rules.join('; '));
  const keyTable = page.getByTestId('billing-payments-table');
  const keyTableText = () => text(keyTable);
  await expectSoon('Payments lists the three checkouts', countSoon(paymentRows, 3, 20_000));
  const keySelect = page.getByTestId('billing-payments-key');
  check('…with a Paystack key filter, now there are two keys', (await keySelect.count()) === 1);
  const keyHeads = (await keyTable.locator('thead th').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
  check('…and a Paystack key column before the reference', keyHeads.at(-2) === 'Paystack key' && keyHeads.at(-1) === 'Paystack reference', keyHeads.join(' | '));
  await pick(page, keySelect, `Key 1 · ${hintOf(KEY_A)}`);
  await expectSoon('choosing key 1 keeps Ada’s and Bola’s', soon(keyTableText, (t) => t.includes(adaRef) && t.includes(bolaRef) && !t.includes(chidiRef), 20_000));
  const keyCells = await Promise.all((await keyTable.locator('tbody td.bpp__key').all()).map((cell) => text(cell)));
  check('…each row naming key 1', keyCells.length === 2 && keyCells.every((cell) => cell === `Key 1 ${hintOf(KEY_A)}`), keyCells.join(' | '));
  check('…and Bola’s, paid after the change, reads Paid', /Paid/.test(await text(paymentRows.filter({ hasText: bolaRef }).locator('.adm-chip'))));
  await pick(page, keySelect, `Key 2 · ${hintOf(KEY_B)} (in use)`);
  await expectSoon('choosing key 2 keeps Chidi’s alone', soon(keyTableText, (t) => t.includes(chidiRef) && !t.includes(adaRef), 20_000));
  await pick(page, keySelect, 'Every key');
  await expectSoon('Every key brings all three back', countSoon(paymentRows, 3, 20_000));
  const [keyDownload] = await Promise.all([settled(page.waitForEvent('download', { timeout: 30_000 })), page.getByTestId('billing-payments-csv').click()]);
  const keyCsv = readFileSync(await keyDownload.path(), 'utf8').split(/\r?\n/).filter(Boolean);
  const csvLine = (ref) => keyCsv.find((line) => line.includes(ref)) ?? '';
  check(
    'the CSV ends with the Paystack key and a note, naming each payment’s key',
    (keyCsv[0] ?? '').endsWith(',Paystack key,Note') &&
      csvLine(adaRef).includes(`${hintOf(KEY_A)} (key 1)`) &&
      csvLine(bolaRef).includes(`${hintOf(KEY_A)} (key 1)`) &&
      csvLine(chidiRef).includes(`${hintOf(KEY_B)} (key 2)`),
    keyCsv[0],
  );
  rules = await houseRules(page, '[data-testid="billing-payments"]');
  check('Payments with two keys: house rules', rules.length === 0, rules.join('; '));
  await open(page, `/partners/${A.id}`, page.getByTestId('activity-list'));
  await expectSoon(
    'the partner’s Activity records the replacement: both keys, another account, and how long the old one is kept',
    soon(
      async () => (await page.getByTestId('activity-PAYSTACK_CONNECTED').allTextContents()).map((t) => t.replace(/\s+/g, ' ')).join(' | '),
      (t) =>
        t.includes(
          `Replaced the Paystack key (${hintOf(KEY_A)} → ${hintOf(KEY_B)}, another Paystack account). The old key is kept until ${keptUntil} to confirm payments started on it.`,
        ),
      20_000,
    ),
  );

  // ── Acheva's own partner, and a crafted address ───────────────────────────
  await open(page, `/partners/${acheva._id}`, page.getByText('Always live'));
  check("Acheva's own partner has no Billing card", (await page.getByTestId('partner-billing-card').count()) === 0);
  await open(page, `/partners/${acheva._id}/billing`, page.getByTestId('billing-failed'));
  check("…and its billing page says why there is none", /it is Acheva itself, whose universities are billed nobody per student/.test(await text(page.getByTestId('billing-failed'))));
  const before = requests.length;
  await open(page, '/partners/not-a-partner/billing', page.getByTestId('billing-failed'));
  check('a crafted address is refused on the page', (await text(page.getByTestId('billing-failed'))) === 'This partner could not be found.');
  check('…and never reaches the API', !requests.slice(before).some((r) => r.url.includes('not-a-partner') && !r.url.startsWith(APP)));

  // ── A partner that is not live counts nobody ──────────────────────────────
  const bBilling = await call('GET', `/partners/admin/${B.id}/billing`, { token: adminToken });
  const bCharge = await call('POST', `/partners/admin/${B.id}/billing/charges`, {
    token: adminToken,
    body: { side: 'ACHEVA', kind: 'ADD', amountKobo: 40000, startsOn: today, endsOn: null, reason: 'Agreed before going live.', version: bBilling.data?.charges?.version },
  });
  check("Acheva's charge can be set for a partner still setting up", bCharge.status === 201, `${bCharge.status} ${bCharge.message}`);
  const bCount = await call('POST', `/partners/admin/${B.id}/billing/count`, { token: adminToken });
  check('…but counting it counts nobody', bCount.status === 201 && bCount.data?.counted === 0 && (await db.collection('billablestudents').countDocuments({ school: V.schoolId })) === 0, JSON.stringify(bCount));
  await open(page, `/partners/${B.id}/billing`, page.getByTestId('billing-counts'));
  check('its page says it is not live, so nobody is counted', /is not live, so nobody is counted for now\./.test(await text(page.getByTestId('billing-counts-not-live'))));
  check('…and Count now is off', await page.getByTestId('billing-count-now').isDisabled());
  check('its Paystack is not connected, and says who connects it', (await text(page.getByTestId('billing-paystack-state'))) === 'Not connected' && /owners connect their own Paystack from their console/.test(await text(page.getByTestId('billing-paystack'))));

  // ── Partners: count every partner, and Acheva's settlement account ────────
  const Eze = await U.add('Eze');
  const otherLive = await db.collection('partners').countDocuments({ status: 'LIVE', isDefault: { $ne: true }, _id: { $nin: made.partners } });
  await open(page, '/partners', page.getByTestId('settlement-account'));
  await page.getByTestId('settlement-count-all').click();
  dialog = await dialogWith(page, 'Count every partner now?');
  check('Count every partner asks first, saying it counts live partners only', /each live partner's universities' rolls/.test(await text(dialog)));
  await dialog.getByRole('button', { name: 'Count now' }).click();
  const countedAll = await toastText(page);
  check(
    otherLive ? 'counting every partner counts the new student' : 'counting every partner counts the one new student',
    otherLive ? /more students? counted\./.test(countedAll) : countedAll === '1 more student counted. OK',
    countedAll,
  );
  await dismissToasts(page);
  check('…at the live partner, and nobody at the partner still setting up', (await db.collection('billablestudents').countDocuments({ student: Eze._id })) === 1 && (await db.collection('billablestudents').countDocuments({ school: V.schoolId })) === 0);

  // The settlement dialog. Paystack's lookups are played back (see the header).
  const lookups = [];
  let savedBody = null;
  await page.route(/^http:\/\/localhost:3000\/accounts\/resolve/, async (route) => {
    const body = openSealed(route.request().postDataJSON());
    lookups.push(body);
    if (body?.accountNumber === '0000000002') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: true, statusCode: 200, message: 'OK', data: { accountNumber: '0000000002', accountName: 'ACHEVA SHARE (STAGED)' } }) });
    }
    return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ status: false, statusCode: 400, message: 'No account with this number.', error: 'Bad Request' }) });
  });
  await page.route(/^http:\/\/localhost:3000\/partner-billing\/admin\/settlement$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    savedBody = openSealed(route.request().postDataJSON());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: true,
        statusCode: 200,
        message: 'OK',
        data: { account: { bankCode: '000014', accountNumber: '0000000002', accountName: 'ACHEVA SHARE (STAGED)', updatedAt: new Date().toISOString() }, partnersUpdated: 1 },
      }),
    });
  });
  await page.getByTestId('settlement-change').click();
  dialog = await dialogWith(page, "Acheva's settlement account");
  const nameBox = dialog.getByTestId('settlement-name');
  const number = dialog.getByTestId('settlement-number');
  const saveAccount = dialog.getByTestId('settlement-save');
  await expectSoon('the dialog opens on the saved account, its name shown without asking the bank', textSoon(nameBox, /ACHEVA TEST ACCOUNT/));
  check('…no lookup was made', lookups.length === 0);
  await number.fill('12345');
  await expectSoon('a short number asks for ten digits, and Save is off', textSoon(nameBox, /enter the 10-digit number/));
  check('…without asking the bank', lookups.length === 0 && (await saveAccount.isDisabled()));
  await number.fill('0000000001');
  await expectSoon('a number the bank does not know is named as such', textSoon(nameBox, 'No account with this number at ACCESS BANK. Check the number and the bank.'));
  check('…and cannot be saved', await saveAccount.isDisabled());
  await number.fill('0000000002');
  await expectSoon('the bank names the holder', textSoon(nameBox, /ACHEVA SHARE \(STAGED\)/));
  await expectSoon('…and Save opens', disabledSoon(saveAccount, false));
  await saveAccount.click();
  const savedToast = await toastText(page);
  check('saving names the account and how many partners were set up again', savedToast === "Saved: ACHEVA SHARE (STAGED). Acheva's share was set up again on 1 partner's Paystack. OK", savedToast);
  await dismissToasts(page);
  check('the save sent the bank and the number only, sealed', savedBody?.bankCode === '000014' && savedBody?.accountNumber === '0000000002' && Object.keys(savedBody).length === 2, JSON.stringify(savedBody));
  await expectSoon('the card shows the new account', textSoon(page.getByTestId('settlement-account'), /ACHEVA SHARE \(STAGED\).*0000000002/));
  await page.unroute(/^http:\/\/localhost:3000\/accounts\/resolve/);
  await page.unroute(/^http:\/\/localhost:3000\/partner-billing\/admin\/settlement$/);

  // ── A phone ───────────────────────────────────────────────────────────────
  const phoneCtx = await newContext(browser, seed, { viewport: PHONE, phone: true });
  const phone = await newPage(phoneCtx, 'admin-phone');
  await open(phone, `/partners/${A.id}/billing`, phone.getByTestId('billing-partner-name'));
  await expectSoon('phone: the top bar reads Billing', textSoon(phone.locator('.mbar__title'), 'Billing'));
  check('…with a back arrow', await phone.locator('.mbar__back').isVisible());
  check('…the partner’s name stays on the page, and the "←" link gives way to the arrow', (await phone.getByTestId('billing-partner-name').isVisible()) && !(await phone.locator('.adm-back').isVisible()));
  await phone.getByTestId('billing-payments-table').waitFor({ timeout: 30_000 });
  await phone.getByTestId('billing-counts-totals').waitFor({ timeout: 30_000 });
  await shot(phone, 'phone-billing');
  let tiny = await phoneProblems(phone);
  check('phone: Billing fits, with nothing too small to tap', tiny.length === 0, tiny.join('; '));
  rules = await houseRules(phone);
  check('phone: house rules', rules.length === 0, rules.join('; '));
  const cards = await phone.evaluate(() =>
    ['[data-testid="billing-payments-table"]', '[data-testid="billing-counts"] table'].map((selector) => {
      const head = document.querySelector(`${selector} thead`);
      return head ? getComputedStyle(head).display : 'missing';
    }),
  );
  check('phone: the payments and counts tables become cards', cards.every((display) => display === 'none'), cards.join(', '));
  const fonts = await phone.evaluate(() => {
    const size = (selector) => {
      const element = document.querySelector(`[data-testid="billing-payments"] ${selector}`);
      return element ? getComputedStyle(element).fontSize : null;
    };
    return { box: size('.mat-date-range-input-inner'), copy: size('.mat-date-range-input-mirror'), select: size('.mat-mdc-select') };
  });
  check('phone: the date range and the selects are 16 px (iOS does not zoom)', fonts.box === '16px' && fonts.copy === '16px' && fonts.select === '16px', JSON.stringify(fonts));
  await phone.getByTestId('billing-charge-acheva-add').click();
  await dialogWith(phone, 'Add a period');
  await shot(phone, 'phone-dialog');
  tiny = await phoneProblems(phone, 'mat-dialog-container');
  check('phone: the period dialog fits', tiny.length === 0, tiny.join('; '));
  await phone.locator('mat-dialog-container').getByRole('button', { name: 'Cancel' }).click();
  await gone(phone.locator('form.bpd'));
  await phone.locator('.mbar__back').click();
  await phone.waitForURL(new RegExp(`/partners/${A.id}$`), { timeout: 20_000 }).catch(() => undefined);
  check("phone: the back arrow goes to the partner's page", new RegExp(`/partners/${A.id}$`).test(phone.url()), phone.url());
  await expectSoon('…which the top bar names', textSoon(phone.locator('.mbar__title'), 'Partner'));
  await phoneCtx.close();

  // ── Where requests went ───────────────────────────────────────────────────
  // The console's index.html loads its typeface from Google Fonts; nothing else may leave.
  const FONTS = new Set(['https://fonts.googleapis.com', 'https://fonts.gstatic.com']);
  const elsewhere = requests.filter(
    (r) => !/^(data|blob):/.test(r.url) && new URL(r.url).origin !== new URL(APP).origin && !r.url.startsWith(`${DEV_API}/`) && !FONTS.has(new URL(r.url).origin),
  );
  check('the console talks to nothing but itself, the API and its fonts', elsewhere.length === 0, [...new Set(elsewhere.map((r) => new URL(r.url).origin))].join(', '));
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
  if (serverUp) await new Promise((resolve) => server.close(resolve));
  const partnerIds = made.partners;
  const txs = await db.collection('transactions').find({ partner: { $in: partnerIds } }).project({ _id: 1 }).toArray();
  await db.collection('documentissuances').deleteMany({ transaction: { $in: txs.map((t) => t._id) } });
  await db.collection('transactions').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('billablestudents').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('chargechanges').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerbillings').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerpaystacks').deleteMany({ partner: { $in: partnerIds } });
  // Every key each partner connected (white-label §8, 2026-12-24).
  await db.collection('partnerpaystackkeys').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerpayouts').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('accounts').deleteMany({ _id: { $in: made.accounts } });
  await db.collection('partnerauditevents').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('notifications').deleteMany({ $or: [{ 'meta.partnerId': { $in: partnerIds.map(String) } }, { recipient: { $in: made.admins } }] });
  await db.collection('accountdevices').deleteMany({ account: { $in: [...made.users, ...made.admins] } });
  await db.collection('signinchallenges').deleteMany({ account: { $in: [...made.users, ...made.admins] } });
  await db.collection('partnerusers').deleteMany({ _id: { $in: made.users } });
  await db.collection('admins').deleteMany({ _id: { $in: made.admins } });
  await db.collection('students').deleteMany({ _id: { $in: made.students } });
  await db.collection('schoolsettings').deleteMany({ _id: { $in: made.settings } });
  await db.collection('departments').deleteMany({ _id: { $in: made.departments } });
  await db.collection('faculties').deleteMany({ _id: { $in: made.faculties } });
  await db.collection('schools').deleteMany({ _id: { $in: made.schools } });
  await db.collection('partners').deleteMany({ _id: { $in: partnerIds }, isDefault: { $ne: true } });
  if (settingsBefore?.partnerSettlement) {
    await db.collection('platformsettings').updateOne({ key: 'GLOBAL' }, { $set: { partnerSettlement: settingsBefore.partnerSettlement } });
  } else {
    await db.collection('platformsettings').updateOne({ key: 'GLOBAL' }, { $unset: { partnerSettlement: '' } });
  }
  const left =
    (await db.collection('partners').countDocuments({ _id: { $in: partnerIds } })) +
    (await db.collection('admins').countDocuments({ _id: { $in: made.admins } })) +
    (await db.collection('schools').countDocuments({ _id: { $in: made.schools } })) +
    (await db.collection('transactions').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('billablestudents').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('partnerpayouts').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('accounts').countDocuments({ _id: { $in: made.accounts } }));
  check('cleaned up: the admin, the partners, their universities, payout accounts, payments and counts', left === 0);
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
