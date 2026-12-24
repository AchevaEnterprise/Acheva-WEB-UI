/**
 * The service charge in the student portal (white-label §8; the user's
 * money model, 2026-12-21/22: "partner's charge + acheva's charge, that is
 * what each student will pay", and "the students can pay anytime").
 *
 * A partner's student, on the partner's own address (`<slug>.localhost`),
 * finds Service Charge in the menu, reads the session's line and its sum,
 * and pays on the partner's Paystack (a stand-in this script runs, its
 * checkout page played back in the browser). They press Pay again and are
 * taken back to the same checkout, then once Paystack has the money they
 * are told it went through and land on the success page. They read the
 * line paid, download the receipt and find the payment in Payment History.
 * A second student meets payments paused, then resumed; a student of
 * Acheva's own university has no such page. Then a phone, the house rules,
 * the partner's colours, Acheva named nowhere, and where every request
 * went.
 *
 * Departmental Dues too (the user's choice, 2026-12-23: no Acheva fee on
 * dues at a partner's university; the student pays Paystack's charge on
 * top, as for school fees). On the partner's address the dues page names
 * the charge and Pay and Pay the balance carry the total; at Acheva's own
 * university nothing is added.
 *
 *   SC_API=http://localhost:3100 npm run test:service-charge-ui
 *
 * Needs the student portal on :4201 (SC_STUDENT) and a test API (SC_API)
 * started with PARTNER_PAYSTACK_API_BASE=http://127.0.0.1:<SC_FAKE_PORT>
 * (default 3998) and DEVICE_CHECK=off. The portal's :3000 calls are
 * rerouted to it. Do not run it beside `test:partner-billing`,
 * `test:partner-billing-ui` or `test:partner-billing-admin-ui`: all four
 * listen on the stand-in's port.
 *
 * Refuses :3000 and any database whose name lacks "e2e" or "test". Stages
 * its own admin, partner, universities and students, and removes
 * everything it made. Screenshots are saved only for a failure, unless
 * SC_SHOTS names a folder for pictures of each page.
 */
import { chromium } from 'playwright';
import { createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';

const API = (process.env.SC_API ?? 'http://localhost:3100').replace(/\/+$/, '');
const STUDENT_APP = (process.env.SC_STUDENT ?? 'http://localhost:4201').replace(/\/+$/, '');
const DB = process.env.SC_DB ?? 'AchevaDB_e2e';
const FAKE_PORT = Number(process.env.SC_FAKE_PORT ?? 3998);
const OUT = process.env.SC_OUT ?? 'screenshots/service-charge';
const SHOTS = process.env.SC_SHOTS ?? null;
const DEV_API = 'http://localhost:3000';
const CHECKOUT = 'https://checkout.paystack.test';
const STAMP = Date.now().toString(36);
const DOMAIN = 'e2e.acheva.test';
const SESSION = '2026/2027';
const DUES_KOBO = 3_750_000; // ₦37,500, in two payments
const BRAND = 'Lumora';
/** The partner's colours: purple, nothing like Acheva's blue. */
const PRIMARY = '#6A1B9A';
const PRIMARY_RGB = 'rgb(106, 27, 154)';
const SECONDARY = '#CE93D8';
const SLUG = `sc-${STAMP}`;
/** The student portal on the partner's address. */
const PARTNER_APP = STUDENT_APP.replace('//localhost', `//${SLUG}.localhost`);
const PASSWORD = 'Service-Charge-UI-7q!';
const STOP_REASON = 'Checking the split with Lumora.';
const DESKTOP = { width: 1440, height: 950 };
const PHONE = { width: 390, height: 844 };
const FEATURES = [
  'messaging', 'moderation', 'corrections', 'transcripts', 'transfers', 'dues', 'school-fees', 'results-hold',
  'registration', 'payment-deadlines', 'management', 'old-results', 'alumni', 'identity-check',
];

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}". Use a test database.`);
  process.exit(2);
}
if (API === DEV_API || /127\.0\.0\.1:3000$/.test(API)) {
  console.error('Refusing to run against :3000, the dev API on the dev database. Start a test API (SC_API).');
  process.exit(2);
}
if (PARTNER_APP === STUDENT_APP) {
  console.error(`SC_STUDENT must be a localhost address (it is ${STUDENT_APP}): the partner's address is <slug>.localhost.`);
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
/** Acheva's admin and the partner's owner act through the API with tokens signed here. */
const sign = (payload) => jwt.sign(JSON.parse(JSON.stringify(payload)), env.ACCESS_TOKEN_SECRET, { expiresIn: '1h' });
/** A call the portal made to the API: to :3000 as it was written, or to the test API it was rerouted to. */
const isApiCall = (url) => url.startsWith(`${DEV_API}/`) || url.startsWith(`${API}/`);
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
/** Kobo as the portal prints it: ₦2,030.46. */
/** Paystack's local pricing and the total that leaves `kobo` in full, as the API has them. */
const paystackOn = (total) => Math.min(Math.ceil((total * 15) / 1000) + (total < 250_000 ? 0 : 10_000), 200_000);
const grossUp = (kobo) => {
  let total = kobo;
  for (let i = 0; i < 20; i += 1) {
    const next = kobo + paystackOn(total);
    if (next === total) break;
    total = next;
  }
  while (total - paystackOn(total) < kobo) total += 1;
  return { totalKobo: total, chargeKobo: total - kobo };
};
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const lagosToday = () => new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);

async function call(method, path, { token, body, origin } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': address(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  const message = Array.isArray(json.message) ? json.message.join(' ') : String(json.message ?? '');
  return { status: res.status, data: json.data, message };
}

/** A body the portal sealed (`{iv, encryptedData}`, AES-256-GCM), opened; a plain one as it is. */
function openSealed(body) {
  if (!body || typeof body !== 'object' || !('iv' in body) || !('encryptedData' in body) || !PAYLOAD_SECRET) return body;
  const key = createHash('sha256').update(PAYLOAD_SECRET, 'utf8').digest();
  const data = Buffer.from(body.encryptedData, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(body.iv, 'base64'));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString('utf8'));
}

// ── The stand-in for the partner's Paystack ─────────────────────────────────
const KEY = `sk_test_${randomBytes(24).toString('hex')}`;
const fake = { subaccounts: new Map(), transactions: new Map(), requests: [] };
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
    fake.requests.push({ method: req.method, path: req.url, body });
    if (key !== KEY) return reply(res, 401, { status: false, message: 'Invalid key' });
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
      fake.subaccounts.set(code, sub);
      return reply(res, 201, { status: true, message: 'Subaccount created', data: sub });
    }
    const subMatch = url.pathname.match(/^\/subaccount\/([^/]+)$/);
    if (req.method === 'GET' && subMatch) {
      const sub = fake.subaccounts.get(decodeURIComponent(subMatch[1]));
      return sub ? reply(res, 200, { status: true, message: 'Subaccount retrieved', data: sub }) : reply(res, 404, { status: false, message: 'Subaccount not found' });
    }
    if (req.method === 'POST' && url.pathname === '/transaction/initialize') {
      fake.transactions.set(body.reference, { ...body, status: 'abandoned' });
      return reply(res, 200, {
        status: true,
        message: 'Authorization URL created',
        data: { authorization_url: `${CHECKOUT}/${body.reference}`, access_code: 'ac_e2e', reference: body.reference },
      });
    }
    const verifyMatch = url.pathname.match(/^\/transaction\/verify\/([^/]+)$/);
    if (req.method === 'GET' && verifyMatch) {
      const tx = fake.transactions.get(decodeURIComponent(verifyMatch[1]));
      if (!tx) return reply(res, 400, { status: false, message: 'Transaction reference not found' });
      const amount = Number(tx.amount);
      const sub = tx.subaccount ? fake.subaccounts.get(tx.subaccount) : null;
      const subShare = sub ? amount - Number(tx.transaction_charge) : 0;
      return reply(res, 200, {
        status: true,
        message: 'Verification successful',
        data: {
          status: tx.status,
          reference: tx.reference,
          amount,
          currency: 'NGN',
          channel: 'card',
          paid_at: new Date().toISOString(),
          subaccount: sub ? { ...sub, bank_id: sub.bank } : {},
          fees_split: sub ? { paystack: 100, integration: amount - subShare - 100, subaccount: subShare, params: { bearer: tx.bearer } } : null,
        },
      });
    }
    return reply(res, 404, { status: false, message: `No such route on the stand-in: ${req.method} ${url.pathname}` });
  });
});
const initializes = () => fake.requests.filter((r) => r.method === 'POST' && r.path === '/transaction/initialize');
/** The student pays on Paystack's page: from now on Paystack says it succeeded. */
const pay = (reference) => {
  const tx = fake.transactions.get(reference);
  if (tx) tx.status = 'success';
  return Boolean(tx);
};

// ── Browsers ────────────────────────────────────────────────────────────────
const pageErrors = [];
const consoleErrors = [];
const requests = [];
const failedCalls = [];
const openPages = [];
/** While true, a page the portal leaves for is held back a moment, so its toast can be read first. */
let holdNavigation = false;

/**
 * Every toast that appears, reported to the harness at once (the portal uses the snack bar).
 * Reported, not kept in the page: a toast shown as the portal leaves for Paystack is gone with the
 * page, and the page cannot be read while that navigation is pending. textContent, as innerText
 * is empty while the snack bar is still animating in.
 */
function watchToasts() {
  new MutationObserver(() => {
    for (const node of document.querySelectorAll('mat-snack-bar-container')) {
      if (node.dataset.seen) continue;
      const read = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (!read) continue;
      node.dataset.seen = '1';
      window.__harnessToast?.(read);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true });
}
/** The toasts the pages reported, each with its page. */
const reportedToasts = [];

/** A session put into storage once per tab, so the portal's own changes to it stand. */
const seedFor = (session) => {
  const { accessToken, refreshToken, ...account } = session;
  return {
    script: ([t, r, a]) => {
      try {
        if (sessionStorage.getItem('sc-seeded')) return;
        sessionStorage.setItem('sc-seeded', '1');
        localStorage.setItem('token', t);
        localStorage.setItem('refresh_token', r);
        localStorage.setItem('active_account', a);
      } catch {
        // A frame with no storage of its own; the app's frame has it.
      }
    },
    args: [accessToken, refreshToken ?? accessToken, JSON.stringify({ ...account, detailsRequired: false })],
  };
};

async function newContext(browser, seed, viewport = DESKTOP) {
  const phone = viewport.width < 768;
  const ctx = await browser.newContext({
    viewport,
    ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
    timezoneId: 'Africa/Lagos',
    acceptDownloads: true,
  });
  const ip = address();
  await ctx.route(/^http:\/\/localhost:3000\//, (route) => {
    const request = route.request();
    return route.continue({ url: request.url().replace(DEV_API, API), headers: { ...request.headers(), 'x-forwarded-for': ip } });
  });
  // Paystack's checkout page, played back: the student pays "there".
  await ctx.route(`${CHECKOUT}/**`, async (route) => {
    if (holdNavigation) await sleep(2_500);
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Checkout</title><h1>Checkout</h1>' });
  });
  // The success page, held back the same way when the portal sends a student there.
  await ctx.route(/\/dues\/complete\?/, async (route) => {
    if (holdNavigation && route.request().isNavigationRequest()) await sleep(2_500);
    return route.continue();
  });
  await ctx.addInitScript(seed.script, seed.args);
  await ctx.exposeBinding('__harnessToast', ({ page }, text) => {
    reportedToasts.push({ page, text: String(text) });
  });
  await ctx.addInitScript(watchToasts);
  return ctx;
}

async function newPage(ctx, label) {
  const page = await ctx.newPage();
  openPages.push({ page, label });
  page.on('request', (req) => requests.push({ label, method: req.method(), url: req.url(), auth: req.headers().authorization ?? null }));
  page.on('response', async (res) => {
    if (!isApiCall(res.url()) || res.status() < 400) return;
    let code = '';
    try {
      const body = openSealed(await res.json());
      code = body?.code ?? '';
    } catch {
      // Not JSON.
    }
    failedCalls.push(`${label}: ${res.status()} ${res.request().method()} ${res.url().replace(/^https?:\/\/[^/]+/, '').split('?')[0]}${code ? ` ${code}` : ''}`);
  });
  page.on('pageerror', (err) => pageErrors.push(`${label}: ${err.message.slice(0, 300)}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) consoleErrors.push(`${label}: ${msg.text().slice(0, 300)}`);
  });
  return page;
}

/** A page of the portal, once its shell is up (a partner's brand arrives first). */
async function open(page, app, path, ready) {
  await page.goto(`${app}${path}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  if (ready) await ready.first().waitFor({ timeout: 60_000 });
  await clearStaleOverlay(page, ready);
}

/**
 * The dev server keeps a build error raised while no browser was connected and shows it on the
 * NEXT page that connects, even once it is fixed. Reload once; an overlay that comes back is a
 * real build error, and the run stops on it.
 */
async function clearStaleOverlay(page, ready) {
  const overlay = page.locator('vite-error-overlay');
  if (!(await overlay.count())) return;
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
  if (ready) await ready.first().waitFor({ timeout: 60_000 });
  await sleep(1_500);
  if (await overlay.count()) throw new Error('the student portal’s dev server shows a build error: fix it, then run again');
}

/** Opens each address once so a buffered dev-server error lands here, not on a page under test. */
async function warmUp(browser) {
  const ctx = await browser.newContext();
  // Never the dev API, even for a brand lookup.
  await ctx.route(/^http:\/\/localhost:3000\//, (route) => route.continue({ url: route.request().url().replace(DEV_API, API) }));
  const page = await ctx.newPage();
  for (const app of [STUDENT_APP, PARTNER_APP]) {
    await page.goto(`${app}/auth/login`, { waitUntil: 'domcontentloaded', timeout: 90_000 }).catch(() => undefined);
    await sleep(2_000);
    await clearStaleOverlay(page);
  }
  await ctx.close();
}

const within = (locator, ms = 15_000) =>
  locator
    .first()
    .waitFor({ timeout: ms })
    .then(() => true)
    .catch(() => false);
const text = async (locator) => ((await locator.first().textContent({ timeout: 5_000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();

/** Waits up to `ms` for `read()` to give `want` (a value, a RegExp for text, or a test). */
async function soon(read, want, ms = 15_000) {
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
const expectSoon = async (name, reading) => {
  const { ok, value } = await reading;
  check(name, ok, value.slice(0, 300));
};
/** The side bar's lit items, by address. */
const litItems = (page) => () => page.locator('app-side-bar nav a[aria-current="page"]').evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href')));
/** The toasts `page` reported since the last read. */
const takeToasts = async (page) => {
  const mine = [];
  for (let i = reportedToasts.length - 1; i >= 0; i--) {
    if (reportedToasts[i].page === page) mine.unshift(...reportedToasts.splice(i, 1).map((toast) => toast.text));
  }
  return mine;
};
/** A toast matching `pattern`, read while the page is still there; every toast seen comes back. */
async function toastSoon(page, pattern, ms = 10_000) {
  const seen = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    seen.push(...(await takeToasts(page)));
    if (seen.some((toast) => pattern.test(toast))) return { ok: true, seen };
    await sleep(100);
  }
  return { ok: false, seen };
}
/** Everything a person reads on the page, the tab's title included. */
const readable = (page) => page.evaluate(() => `${document.title}\n${document.body.innerText}`);

/** No text heavier than 500, no green, every text button with an edge and a label of 400 at most. */
async function houseRules(page, root) {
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
        if ((el.tagName === 'BUTTON' || el.classList.contains('btn')) && el.textContent.trim()) {
          const bordered = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none';
          if (!bordered) problems.push(`button without a border: "${el.textContent.trim().slice(0, 30)}"`);
          if (Number(style.fontWeight) > 400) problems.push(`button label weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
          if (style.fontSize !== '14px') problems.push(`button label ${style.fontSize}: "${el.textContent.trim().slice(0, 30)}"`);
        }
      }
    }
    return [...new Set(problems)].slice(0, 6);
  }, root);
}

/** Any of Acheva's two blues drawn inside `root` (on a partner's address there should be none). */
async function achevaBlues(page, root) {
  return page.evaluate((rootSelector) => {
    const blues = new Set(['rgb(39, 147, 255)', 'rgb(119, 187, 255)']);
    const found = [];
    for (const scope of document.querySelectorAll(rootSelector)) {
      for (const el of [scope, ...scope.querySelectorAll('*')]) {
        const style = getComputedStyle(el);
        for (const prop of ['color', 'backgroundColor', 'borderTopColor', 'borderBottomColor', 'outlineColor', 'fill', 'stroke']) {
          const value = style[prop].replace(/rgba\((\d+), (\d+), (\d+), 1\)/, 'rgb($1, $2, $3)');
          if (blues.has(value)) found.push(`${prop} on <${el.tagName.toLowerCase()} class="${el.className}">`);
        }
      }
    }
    return [...new Set(found)].slice(0, 6);
  }, root);
}

/** On a phone: no sideways scrolling, and nothing to tap under 44 px inside `root`. */
async function phoneProblems(page, root) {
  return page.evaluate((rootSelector) => {
    const problems = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`scrolls sideways: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    for (const scope of document.querySelectorAll(rootSelector)) {
      for (const el of scope.querySelectorAll('button, a[href]')) {
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        if (rect.height < 44) problems.push(`small target ${Math.round(rect.width)}×${Math.round(rect.height)}: "${el.textContent.trim().slice(0, 24)}"`);
      }
    }
    return [...new Set(problems)].slice(0, 6);
  }, root);
}

/** A picture of the page, only when SC_SHOTS names a folder. */
async function shot(page, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

// ── The run ─────────────────────────────────────────────────────────────────
await mongoose.connect(uri);
const db = mongoose.connection.db;
const { ObjectId } = mongoose.Types;
const made = { admins: [], partners: [], users: [], schools: [], faculties: [], departments: [], students: [], settings: [], dues: [] };
const settingsBefore = await db.collection('platformsettings').findOne({ key: 'GLOBAL' });
let browser;
let serverUp = false;

async function stageUniversity(partnerId, tag, names) {
  const now = new Date();
  const schoolId = new ObjectId();
  const facultyId = new ObjectId();
  const departmentId = new ObjectId();
  await db.collection('schools').insertOne({
    _id: schoolId, name: `Service Charge University ${tag} ${STAMP}`, acronym: `SC${tag}${STAMP.slice(-3).toUpperCase()}`, address: 'Nowhere',
    isActive: true, partner: partnerId, createdAt: now, updatedAt: now,
  });
  made.schools.push(schoolId);
  await db.collection('faculties').insertOne({ _id: facultyId, name: `Faculty ${tag} ${STAMP}`, code: `F${tag}${STAMP.slice(-3)}`, school: schoolId, isActive: true, createdAt: now, updatedAt: now });
  made.faculties.push(facultyId);
  await db.collection('departments').insertOne({
    _id: departmentId, name: `Department ${tag} ${STAMP}`, code: `D${tag}${STAMP.slice(-3)}`, faculty: facultyId, levelCount: 4, isActive: true, options: [],
    createdAt: now, updatedAt: now,
  });
  made.departments.push(departmentId);
  const settingsId = new ObjectId();
  await db.collection('schoolsettings').insertOne({
    _id: settingsId, school: schoolId, activeSession: SESSION, activeSemester: '1ST SEMESTER', registrationGraceDays: 60, registrationGate: 'AUTO',
    createdAt: now, updatedAt: now,
  });
  made.settings.push(settingsId);
  const hash = await bcrypt.hash(PASSWORD, 4);
  const out = {};
  for (const first of names) {
    const _id = new ObjectId();
    const email = `sc.${first.toLowerCase()}.${tag.toLowerCase()}.${STAMP}@${DOMAIN}`;
    await db.collection('students').insertOne({
      _id, firstname: first, lastname: 'Charge', fullName: `${first} Charge`, email, password: hash,
      registrationNumber: `SC${tag}${STAMP}${first}`.toUpperCase(), school: schoolId, faculty: facultyId, department: departmentId,
      level: '100', admissionYear: '2026', accountType: 'STUDENT', emailVerified: true, isActive: true, academicStanding: 'IN_PROGRAMME',
      extraYear: 0, transferredFrom: [], sex: 'FEMALE', dateOfBirth: new Date('2007-04-05'), nationality: 'Nigerian', stateOfOrigin: 'Imo',
      modeOfEntry: 'UTME', programmeOption: null, programmeOptionId: null, paymentHolds: [], refreshTokens: [], createdAt: now, updatedAt: now,
    });
    made.students.push(_id);
    out[first] = { _id, id: String(_id), email };
  }
  return { schoolId, facultyId, departmentId, students: out };
}

async function signInStudent(email) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const r = await call('POST', '/auth/students/signin', { body: { email, password: PASSWORD, deviceKey: randomBytes(32).toString('base64url') } });
    if (r.status === 429) {
      console.log('  (sign-in rate limit — waiting a minute)');
      await sleep(61_000);
      continue;
    }
    if (!r.data?.accessToken) throw new Error(`student sign-in → ${r.status} ${r.message} (the test API needs DEVICE_CHECK=off)`);
    return r.data;
  }
  throw new Error('student sign-in kept hitting the rate limit');
}

try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(FAKE_PORT, '127.0.0.1', resolve);
  });
  serverUp = true;
  const today = lagosToday();
  const now = new Date();

  // ── Staging: Acheva's admin, a partner, its university, Acheva's university ──
  const adminId = new ObjectId();
  const adminEmail = `sc.admin.${STAMP}@${DOMAIN}`;
  await db.collection('admins').insertOne({
    _id: adminId, firstname: 'Charge', lastname: 'Harness', email: adminEmail, accountType: 'ADMIN',
    password: await bcrypt.hash(PASSWORD, 4), emailVerified: true, isActive: true, refreshTokens: [], createdAt: now, updatedAt: now,
  });
  made.admins.push(adminId);
  const adminToken = sign({ id: adminId, email: adminEmail, accountType: 'ADMIN' });
  await db.collection('platformsettings').updateOne(
    { key: 'GLOBAL' },
    { $set: { partnerSettlement: { bankCode: '000014', accountNumber: '0123456789', accountName: 'ACHEVA TEST ACCOUNT', updatedAt: now, updatedBy: adminId } } },
    { upsert: true },
  );
  const acheva = await db.collection('partners').findOne({ isDefault: true });
  if (!acheva) throw new Error("Acheva's own partner is missing: start the API once so its migration runs.");

  const partnerId = new ObjectId();
  let serialPrefix;
  do {
    serialPrefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
  } while (serialPrefix === 'ACV' || (await db.collection('partners').findOne({ serialPrefix })));
  await db.collection('partners').insertOne({
    _id: partnerId, name: `Service Charge Partner ${STAMP}`, slug: SLUG, serialPrefix, status: 'LIVE', isDefault: false,
    teamEmailDomains: [DOMAIN], domains: [],
    branding: {
      name: BRAND, shortName: BRAND, primary: PRIMARY, secondary: SECONDARY, logo: null, logoOnDark: null, icon: null,
      supportEmail: null, termsUrl: null, privacyUrl: null, websiteUrl: null, version: 1,
    },
    showPoweredBy: false, features: { allowed: FEATURES, required: [] }, achevaNote: null, createdAt: now, updatedAt: now,
  });
  made.partners.push(partnerId);
  const ownerId = new ObjectId();
  const ownerEmail = `sc.owner.${STAMP}@${DOMAIN}`;
  await db.collection('partnerusers').insertOne({
    _id: ownerId, partner: partnerId, firstname: 'Ola', lastname: 'Charge', email: ownerEmail, password: await bcrypt.hash(PASSWORD, 4),
    accountType: 'PARTNER', isOwner: true, isActive: true, refreshTokens: [], createdAt: now, updatedAt: now,
  });
  made.users.push(ownerId);
  const ownerToken = sign({ id: ownerId, email: ownerEmail, accountType: 'PARTNER', partner: { _id: partnerId }, isOwner: true, name: 'Ola Charge' });

  const U = await stageUniversity(partnerId, 'U', ['Ada', 'Bola']);
  const W = await stageUniversity(acheva._id, 'W', ['Femi']);
  // Departmental dues at both (the user's choice, 2026-12-23): at the partner's university the
  // student pays Paystack's charge on top; at Acheva's, nothing is added.
  for (const uni of [U, W]) {
    const dueId = new ObjectId();
    await db.collection('dues').insertOne({
      _id: dueId, createdBy: adminId, updatedBy: null, department: uni.departmentId, faculty: uni.facultyId, school: uni.schoolId,
      name: `Departmental dues ${STAMP}`, description: null, amount: DUES_KOBO, session: SESSION, mirroredFromSession: null,
      instalments: [
        { position: 1, amount: DUES_KOBO / 2, dueDate: new Date('2027-01-31T00:00:00Z'), note: null },
        { position: 2, amount: DUES_KOBO / 2, dueDate: new Date('2027-06-30T00:00:00Z'), note: null },
      ],
      type: 'DEPARTMENTAL', frequency: 'ONE_TIME', status: 'ACTIVE', currency: 'NGN', metadata: {}, level: 'EVERY_YEAR',
      publishedAt: now, collectionStartedAt: null, closedAt: null, amountHistory: [], createdAt: now, updatedAt: now,
    });
    made.dues.push(dueId);
  }

  const connected = await call('PUT', '/partners/me/billing/paystack', { token: ownerToken, body: { secretKey: KEY } });
  if (connected.status !== 200) {
    throw new Error(`Paystack connect → ${connected.status} ${connected.message} (is the API at ${API} started with PARTNER_PAYSTACK_API_BASE=http://127.0.0.1:${FAKE_PORT}?)`);
  }
  const own = await call('POST', '/partners/me/billing/charges', {
    token: ownerToken,
    body: { kind: 'ADD', amountKobo: 150_000, startsOn: today, endsOn: null, reason: 'Our price for this session.', version: 0 },
  });
  if (own.status !== 201) throw new Error(`the partner's charge → ${own.status} ${own.message}`);
  const theirs = await call('POST', `/partners/admin/${partnerId}/billing/charges`, {
    token: adminToken,
    body: { side: 'ACHEVA', kind: 'ADD', amountKobo: 50_000, startsOn: today, endsOn: null, reason: 'Agreed with Lumora for this session.', version: own.data.version },
  });
  if (theirs.status !== 201) throw new Error(`Acheva's charge → ${theirs.status} ${theirs.message}`);
  const counted = await call('POST', `/partners/admin/${partnerId}/billing/count`, { token: adminToken });
  check('staging: both of the partner’s students are counted for the session', counted.status === 201 && counted.data?.counted === 2, `${counted.status} ${JSON.stringify(counted.data)} ${counted.message}`);

  const sessions = {};
  for (const [name, student] of [...Object.entries(U.students), ...Object.entries(W.students)]) sessions[name] = await signInStudent(student.email);
  const mine = await call('GET', '/service-charge/me', { token: sessions.Ada.accessToken });
  const line = mine.data?.lines?.[0];
  if (!line) throw new Error(`Ada has no line: ${mine.status} ${mine.message}`);
  check('staging: the line is both charges, ₦2,000.00, with Paystack’s charge on top', line.chargeKobo === 200_000 && line.totalKobo === 200_000 + line.processingFeeKobo && line.processingFeeKobo > 0, JSON.stringify(line));

  browser = await chromium.launch();
  await warmUp(browser);

  // ── Ada, on the partner's address ─────────────────────────────────────────
  const adaCtx = await newContext(browser, seedFor(sessions.Ada));
  const ada = await newPage(adaCtx, 'ada');
  await open(ada, PARTNER_APP, '/dashboard', ada.locator('app-side-bar nav a[href]'));
  const menuLink = ada.locator('app-side-bar nav a[href="/service-charge"]');
  check('the menu offers Service Charge to a student the partner charges', await within(menuLink, 20_000));
  check('…by that name', (await text(menuLink)).includes('Service Charge'), await text(menuLink));
  const links = await ada.locator('app-side-bar nav a[href]').evaluateAll((anchors) => anchors.map((a) => a.getAttribute('href')));
  check('…right after Departmental Dues', links.indexOf('/service-charge') === links.indexOf('/dues') + 1 && links.indexOf('/dues') >= 0, links.join(' '));
  await expectSoon('the tab wears the partner’s name, not Acheva’s', soon(() => ada.title(), (title) => title.includes(BRAND) && !/acheva/i.test(title)));

  await menuLink.click();
  await ada.waitForURL(/\/service-charge$/, { timeout: 20_000 });
  const lines = ada.getByTestId('service-charge-line');
  await lines.first().waitFor({ timeout: 30_000 });
  check('the page is headed Service Charge', (await text(ada.locator('app-service-charge h1'))) === 'Service Charge');
  await expectSoon('the menu lights Service Charge, and only it', soon(litItems(ada), (lit) => lit.length === 1 && lit[0] === '/service-charge'));
  check('one line, for the session', (await lines.count()) === 1 && (await lines.first().getAttribute('data-session')) === SESSION);
  check('…not paid yet', (await text(ada.getByTestId('service-charge-state'))) === 'Not paid yet', await text(ada.getByTestId('service-charge-state')));
  // innerText, not textContent: the rows are separate elements with no spaces between them.
  const sum = await ada.getByTestId('service-charge-sum').evaluate((el) => el.innerText.replace(/\s+/g, ' ').trim());
  check(
    'the sum: the charge, Paystack’s charge on top, and what the student pays',
    sum === `Service charge ${naira(line.chargeKobo)} Paystack’s charge ${naira(line.processingFeeKobo)} You pay ${naira(line.totalKobo)}`,
    sum,
  );
  const payButton = ada.getByTestId('service-charge-pay');
  check('Pay names the amount and Paystack', (await text(payButton)) === `Pay ${naira(line.totalKobo)} with Paystack` && (await payButton.isEnabled()), await text(payButton));
  check('Pay is in the partner’s colour', (await payButton.evaluate((el) => getComputedStyle(el).backgroundColor)) === PRIMARY_RGB);
  check('the page says it has no deadline and holds nothing back', /no deadline, and nothing in your portal waits on it/.test(await text(ada.locator('app-service-charge header'))));
  check('Acheva is named nowhere on the page', !/acheva/i.test(await readable(ada)));
  let problems = await achevaBlues(ada, 'app-service-charge');
  check('none of Acheva’s blues on the page', problems.length === 0, problems.join('; '));
  problems = await houseRules(ada, 'app-service-charge');
  check('house rules: weight, colour, bordered 14 px buttons', problems.length === 0, problems.join('; '));
  await shot(ada, 'desktop-unpaid');

  // Pay: to the partner's Paystack.
  await Promise.all([ada.waitForURL(`${CHECKOUT}/**`, { timeout: 30_000 }), payButton.click()]);
  const ref = decodeURIComponent(new URL(ada.url()).pathname.slice(1));
  const init = fake.transactions.get(ref) ?? {};
  check('Pay opens the partner’s Paystack checkout', initializes().length === 1 && Boolean(init.reference), ada.url());
  check('…for the total, from the student’s email', Number(init.amount) === line.totalKobo && init.email === U.students.Ada.email, JSON.stringify({ amount: init.amount }));
  check('…and Paystack will send them back to the partner’s address', init.callback_url === `${PARTNER_APP}/dues/complete`, init.callback_url);
  const pending = await db.collection('transactions').findOne({ ref });
  check(
    'the payment is recorded: a service charge, pending, against the partner',
    pending?.type === 'SERVICE_CHARGE' && pending.status === 'PENDING' && pending.amount === 200_000 && String(pending.partner) === String(partnerId),
    JSON.stringify({ type: pending?.type, status: pending?.status, amount: pending?.amount }),
  );

  // Back without paying, and Pay again: the same checkout, told so.
  await ada.goBack({ waitUntil: 'domcontentloaded' });
  await lines.first().waitFor({ timeout: 60_000 });
  holdNavigation = true;
  await payButton.click();
  let toast = await toastSoon(ada, /Continuing your payment/);
  await ada.waitForURL(`${CHECKOUT}/**`, { timeout: 30_000 });
  holdNavigation = false;
  check('Pay again says it is continuing the payment', toast.ok && toast.seen.some((t) => t.includes(`You already started paying the ${SESSION} service charge`)), toast.seen.join(' | '));
  check('…and goes back to the same checkout, opening no second one', decodeURIComponent(new URL(ada.url()).pathname.slice(1)) === ref && initializes().length === 1, ada.url());

  // Paid on Paystack; back in the portal, Pay says it went through and shows it.
  pay(ref);
  await ada.goBack({ waitUntil: 'domcontentloaded' });
  await lines.first().waitFor({ timeout: 60_000 });
  holdNavigation = true;
  await payButton.click();
  toast = await toastSoon(ada, /That payment went through/);
  await ada.waitForURL(/\/dues\/complete\?reference=/, { timeout: 30_000 });
  holdNavigation = false;
  check('once Paystack has the money, Pay says the payment went through', toast.ok && toast.seen.some((t) => t.includes('Your earlier payment was completed')), toast.seen.join(' | '));
  check('…and goes to its success page on the partner’s address', ada.url() === `${PARTNER_APP}/dues/complete?reference=${encodeURIComponent(ref)}`, ada.url());
  const title = ada.locator('.success__title');
  await expectSoon('the success page says the service charge is paid', textSoon(title, 'Your service charge is paid', 60_000));
  check('…headed with the session', (await text(ada.locator('.success__eyebrow'))) === `Service charge · ${SESSION}`, await text(ada.locator('.success__eyebrow')));
  check('…with Paystack’s charge and the total charged', (await text(ada.locator('app-payment-success'))).includes(`+ ${naira(line.processingFeeKobo)} Paystack charge · ${naira(line.totalKobo)} charged in all`));
  const back = ada.locator('app-payment-complete a', { hasText: 'Back to service charge' });
  // Every payment ends on /dues/complete: the menu must not say this was Departmental Dues.
  await expectSoon('the success page lights Service Charge in the menu, not Departmental Dues', soon(litItems(ada), (lit) => lit.length === 1 && lit[0] === '/service-charge'));
  check('…and leads back to the service charge', (await back.getAttribute('href')) === '/service-charge');
  // The verify address is still Acheva's (white-label: until the domains slice), and the success
  // page names it beside the receipt's serial. Nothing else may.
  const successCopy = (await readable(ada)).replaceAll('verify.acheva.app', '');
  check('Acheva is named nowhere on the success page, but the verify address', !/acheva/i.test(successCopy), successCopy.match(/.{0,60}acheva.{0,60}/i)?.[0] ?? '');
  problems = await houseRules(ada, 'app-payment-complete');
  check('success page: house rules', problems.length === 0, problems.join('; '));
  problems = await achevaBlues(ada, 'app-payment-complete');
  check('success page: none of Acheva’s blues', problems.length === 0, problems.join('; '));
  await shot(ada, 'desktop-success');
  const settled = await db.collection('transactions').findOne({ ref });
  const paidLine = await db.collection('billablestudents').findOne({ _id: new ObjectId(line.id) });
  check('the payment settled and the line is paid', settled?.status === 'COMPLETED' && Boolean(paidLine?.paidAt) && paidLine.achevaPaidKobo === 50_000);

  await back.click();
  await ada.waitForURL(/\/service-charge$/, { timeout: 20_000 });
  await expectSoon('the line now reads Paid', textSoon(ada.getByTestId('service-charge-state'), 'Paid'));
  check('…with what was paid and when', /^₦2,000\.00 paid on \d{1,2} [A-Z][a-z]{2} \d{4}$/.test(await text(ada.getByTestId('service-charge-paid'))), await text(ada.getByTestId('service-charge-paid')));
  check('…its reference', (await text(ada.getByTestId('service-charge-line'))).includes(`Reference ${ref}`));
  check('…and no Pay button', (await payButton.count()) === 0);
  await shot(ada, 'desktop-paid');
  const receiptButton = ada.getByTestId('service-charge-receipt');
  const [download] = await Promise.all([ada.waitForEvent('download', { timeout: 60_000 }), receiptButton.click()]);
  const fileName = download.suggestedFilename();
  const head = readFileSync(await download.path()).subarray(0, 5).toString('latin1');
  check('Download receipt saves a PDF filed under the partner’s name', fileName.startsWith(`${BRAND}_Receipt_${ref}`) && fileName.endsWith('.pdf') && head === '%PDF-', `${fileName} ${head}`);

  await ada.locator('app-side-bar nav a[href="/payment-history"]').click();
  const row = ada.locator('button.row', { hasText: 'Service charge' });
  check('Payment History lists it as the service charge', await within(row, 30_000));
  const rowText = await text(row);
  check('…for the session, ₦2,000.00, Paid', rowText.includes(SESSION) && rowText.includes(naira(200_000)) && rowText.includes('Paid'), rowText);
  await adaCtx.close();

  // ── Departmental dues on the partner's address: Paystack's charge on top ──
  const duesCtx = await newContext(browser, seedFor(sessions.Ada));
  const dues = await newPage(duesCtx, 'ada-dues');
  await open(dues, PARTNER_APP, '/dues', dues.locator('#dues-amount'));
  const half = DUES_KOBO / 2;
  const chargeLine = dues.locator('#dues-amount-charge');
  check("dues: the partner's student is told Paystack's charge is paid on top", await within(chargeLine), await text(dues.locator('app-dues')));
  check(
    '…naming what goes to the dues and what Paystack takes',
    (await text(chargeLine)) === `${naira(half)} goes to your dues; ${naira(grossUp(half).chargeKobo)} is Paystack's charge, paid on top.`,
    await text(chargeLine),
  );
  const duesPay = dues.locator('app-dues button', { hasText: 'with Paystack' });
  check('…and Pay names the total', (await text(duesPay)) === `Pay ${naira(grossUp(half).totalKobo)} with Paystack`, await text(duesPay));
  const duesBalance = dues.locator('app-dues button', { hasText: 'Pay the balance' });
  check('…as does paying the balance', (await text(duesBalance)) === `Pay the balance · ${naira(grossUp(DUES_KOBO).totalKobo)}`, await text(duesBalance));
  await dues.locator('#dues-amount').fill('20,000');
  await expectSoon('…and both follow the amount typed', textSoon(chargeLine, `${naira(2_000_000)} goes to your dues; ${naira(grossUp(2_000_000).chargeKobo)} is Paystack's charge, paid on top.`));
  check('…Pay too', (await text(duesPay)) === `Pay ${naira(grossUp(2_000_000).totalKobo)} with Paystack`, await text(duesPay));
  problems = await houseRules(dues, 'app-dues');
  check('dues: house rules', problems.length === 0, problems.join('; '));
  check('dues: Acheva is named nowhere', !/acheva/i.test(await readable(dues)));
  await shot(dues, 'dues-partner');
  await duesCtx.close();

  // ── Bola: payments paused, then resumed ───────────────────────────────────
  const stopped = await call('POST', `/partners/admin/${partnerId}/billing/paystack/stop`, { token: adminToken, body: { reason: STOP_REASON } });
  if (stopped.status !== 201) throw new Error(`stop → ${stopped.status} ${stopped.message}`);
  const bolaCtx = await newContext(browser, seedFor(sessions.Bola));
  const bola = await newPage(bolaCtx, 'bola');
  await open(bola, PARTNER_APP, '/service-charge', bola.getByTestId('service-charge-line'));
  await expectSoon('with payments stopped, the student is told they are paused', textSoon(bola.getByTestId('service-charge-paused'), 'Payments of this charge are paused. Please try again later.'));
  check('…Pay waits', await bola.getByTestId('service-charge-pay').isDisabled());
  check('…and neither Acheva nor the reason it gave is named', !/acheva/i.test(await readable(bola)) && !(await readable(bola)).includes(STOP_REASON));
  await shot(bola, 'desktop-paused');
  const resumed = await call('POST', `/partners/admin/${partnerId}/billing/paystack/resume`, { token: adminToken });
  check('staging: Acheva resumes the partner’s checkouts', resumed.status === 201 && resumed.data?.checkoutsOpen === true, `${resumed.status} ${resumed.message}`);
  await bola.reload({ waitUntil: 'domcontentloaded' });
  await bola.getByTestId('service-charge-line').first().waitFor({ timeout: 60_000 });
  await expectSoon('once resumed, the notice goes and Pay is back', soon(async () => (await bola.getByTestId('service-charge-paused').count()) === 0 && (await bola.getByTestId('service-charge-pay').isEnabled()), true));
  await bolaCtx.close();

  // ── Femi, at Acheva's own university, on Acheva's address ─────────────────
  const femiCtx = await newContext(browser, seedFor(sessions.Femi));
  const femi = await newPage(femiCtx, 'femi');
  const answer = femi.waitForResponse((res) => isApiCall(res.url()) && new URL(res.url()).pathname === '/service-charge/me', { timeout: 60_000 });
  await open(femi, STUDENT_APP, '/dashboard', femi.locator('app-side-bar nav a[href="/payment-history"]'));
  const femiState = openSealed(await (await answer).json().catch(() => ({})));
  check("a student of Acheva's own university is told no charge applies", femiState?.data?.applies === false, JSON.stringify(femiState?.data));
  await femi.waitForTimeout(500);
  check('…and has no Service Charge in the menu', (await femi.locator('app-side-bar nav a[href="/service-charge"]').count()) === 0);
  await femi.goto(`${STUDENT_APP}/service-charge`, { waitUntil: 'domcontentloaded' });
  await femi.waitForURL(/\/dashboard$/, { timeout: 30_000 }).catch(() => undefined);
  check('…and a typed address goes to the dashboard', new URL(femi.url()).pathname === '/dashboard', femi.url());
  const femiToasts = await takeToasts(femi);
  check('…without a word of error', femiToasts.length === 0, femiToasts.join(' | '));
  await open(femi, STUDENT_APP, '/dues', femi.locator('#dues-amount'));
  check("dues at Acheva's own university add nothing on top", (await femi.locator('#dues-amount-charge').count()) === 0);
  const femiPay = femi.locator('app-dues button', { hasText: 'with Paystack' });
  check('…and Pay names the dues alone', (await text(femiPay)) === `Pay ${naira(DUES_KOBO / 2)} with Paystack`, await text(femiPay));
  await femiCtx.close();

  // ── A phone: Bola, on the partner's address ───────────────────────────────
  const phoneCtx = await newContext(browser, seedFor(sessions.Bola), PHONE);
  const phone = await newPage(phoneCtx, 'bola-phone');
  await open(phone, PARTNER_APP, '/dashboard', phone.locator('app-bottom-nav'));
  const payments = phone.locator('a.bnav__tab', { hasText: 'Payments' });
  check('phone: the Payments tab opens School Fees, which the university has', (await payments.getAttribute('href')) === '/school-fees', await payments.getAttribute('href'));
  await phone.locator('button.bnav__tab', { hasText: 'More' }).click();
  const moreRow = phone.locator('.more__item', { hasText: 'Service charge' });
  check('phone: More offers the service charge', await within(moreRow));
  check('…"Pay it any time"', (await text(moreRow)).includes('Pay it any time'), await text(moreRow));
  await shot(phone, 'phone-more');
  await moreRow.click();
  await phone.waitForURL(/\/service-charge$/, { timeout: 20_000 });
  await phone.getByTestId('service-charge-line').first().waitFor({ timeout: 30_000 });
  const sheetGone = await phone
    .locator('mat-bottom-sheet-container')
    .waitFor({ state: 'detached', timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  check('phone: More closes as the service charge opens', sheetGone);
  check('phone: the top bar names the page', (await text(phone.locator('.mbar__title'))) === 'Service Charge', await text(phone.locator('.mbar__title')));
  check('phone: the Payments tab is lit on it', (await text(phone.locator('.bnav__tab--on'))).includes('Payments') && (await payments.getAttribute('aria-current')) === 'page');
  const fit = await phone.getByTestId('service-charge-pay').evaluate((button) => {
    const box = button.getBoundingClientRect();
    const holder = button.parentElement.getBoundingClientRect();
    return { height: box.height, width: box.width, room: holder.width };
  });
  check('phone: Pay spans the card and is at least 44 px tall', fit.height >= 44 && fit.width >= fit.room - 1, JSON.stringify(fit));
  problems = await phoneProblems(phone, 'app-service-charge');
  check('phone: no sideways scrolling, nothing to tap under 44 px', problems.length === 0, problems.join('; '));
  problems = await houseRules(phone, 'app-service-charge');
  check('phone: house rules', problems.length === 0, problems.join('; '));
  check('phone: Acheva is named nowhere', !/acheva/i.test(await readable(phone)));
  await shot(phone, 'phone-unpaid');
  await phoneCtx.close();

  // ── Where requests went ───────────────────────────────────────────────────
  const origins = new Set([new URL(STUDENT_APP).origin, new URL(PARTNER_APP).origin, DEV_API, new URL(API).origin, CHECKOUT, 'https://fonts.googleapis.com', 'https://fonts.gstatic.com']);
  const elsewhere = requests.filter((r) => !/^(data|blob):/.test(r.url) && !origins.has(new URL(r.url).origin));
  check('the portal talks to nothing but itself, the API, Paystack’s checkout and its fonts', elsewhere.length === 0, [...new Set(elsewhere.map((r) => new URL(r.url).origin))].join(', '));
  const leaked = requests.filter((r) => r.auth && !isApiCall(r.url));
  check('a token is only ever sent to the API', leaked.length === 0, leaked.map((r) => r.url).slice(0, 3).join(', '));
  check('no request to the API was refused', failedCalls.length === 0, failedCalls.slice(0, 4).join(' | '));
  check('no page threw', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('nothing was logged as an error', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (error) {
  failures += 1;
  console.log(`FAIL  harness error — ${error.stack ?? error}`);
  if (pageErrors.length) console.log(`      page errors: ${pageErrors.slice(0, 3).join(' | ')}`);
  if (failedCalls.length) console.log(`      refused calls: ${failedCalls.slice(0, 4).join(' | ')}`);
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
  await db.collection('transactions').deleteMany({ $or: [{ partner: { $in: partnerIds } }, { payer: { $in: made.students } }] });
  await db.collection('billablestudents').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('chargechanges').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerbillings').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerpaystacks').deleteMany({ partner: { $in: partnerIds } });
  // Every key each partner connected (white-label §8, 2026-12-24).
  await db.collection('partnerpaystackkeys').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerauditevents').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('notifications').deleteMany({
    $or: [{ 'meta.partnerId': { $in: partnerIds.map(String) } }, { recipient: { $in: [...made.admins, ...made.students] } }],
  });
  const accounts = [...made.users, ...made.admins, ...made.students];
  await db.collection('accountdevices').deleteMany({ account: { $in: accounts } });
  await db.collection('signinchallenges').deleteMany({ account: { $in: accounts } });
  await db.collection('partnerusers').deleteMany({ _id: { $in: made.users } });
  await db.collection('admins').deleteMany({ _id: { $in: made.admins } });
  await db.collection('students').deleteMany({ _id: { $in: made.students } });
  await db.collection('dues').deleteMany({ _id: { $in: made.dues } });
  await db.collection('schoolsettings').deleteMany({ _id: { $in: made.settings } });
  await db.collection('departments').deleteMany({ _id: { $in: made.departments } });
  await db.collection('faculties').deleteMany({ _id: { $in: made.faculties } });
  await db.collection('schools').deleteMany({ _id: { $in: made.schools } });
  await db.collection('partners').deleteMany({ _id: { $in: partnerIds }, isDefault: { $ne: true } });
  // A request still being served when the browser closed can count a student after the first
  // delete (opening the charge counts whoever opens it). With the partner, its universities and
  // students gone, nothing can count one again, so this pass is the last word.
  await db.collection('billablestudents').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('transactions').deleteMany({ $or: [{ partner: { $in: partnerIds } }, { payer: { $in: made.students } }] });
  if (settingsBefore?.partnerSettlement) {
    await db.collection('platformsettings').updateOne({ key: 'GLOBAL' }, { $set: { partnerSettlement: settingsBefore.partnerSettlement } });
  } else {
    await db.collection('platformsettings').updateOne({ key: 'GLOBAL' }, { $unset: { partnerSettlement: '' } });
  }
  const left =
    (await db.collection('partners').countDocuments({ _id: { $in: partnerIds } })) +
    (await db.collection('admins').countDocuments({ _id: { $in: made.admins } })) +
    (await db.collection('students').countDocuments({ _id: { $in: made.students } })) +
    (await db.collection('schools').countDocuments({ _id: { $in: made.schools } })) +
    (await db.collection('transactions').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('billablestudents').countDocuments({ partner: { $in: partnerIds } }));
  check('cleaned up: the admin, the partner, both universities, the students, payments and counts', left === 0);
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
