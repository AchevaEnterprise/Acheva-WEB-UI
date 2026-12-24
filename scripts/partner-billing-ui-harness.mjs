/**
 * The partner console's Billing and Payments pages in browsers (white-label
 * §8, the user's money model, 2026-12-21/22). An owner connects the
 * partner's Paystack and sets its charge per student with the date-range
 * picker (the user: "a date range picker should be provided to select when
 * fee should apply"); Acheva sets its own charge; students are counted and
 * pay through a stand-in for Paystack that this script runs itself; the
 * owner reads who is counted and every payment, and downloads them. Then
 * dues and school fees on the partner's Paystack: the Billing card, Acheva
 * stopping and resuming them, and each kind of payment on Payments (the
 * kind kept in the address). A member reads all of it and changes nothing.
 * Then phones, the house rules and, with PB_CSP_APP, the production policy.
 *
 *   PB_API=http://localhost:3100 PB_APP=http://localhost:4500 \
 *   npm run test:partner-billing-ui
 *
 * The test API needs PARTNER_PAYSTACK_API_BASE=http://127.0.0.1:<PB_FAKE_PORT>
 * (default 3998: partners' Paystack calls go to the stand-in), DEVICE_CHECK=off
 * and EMAIL_DELIVERY=log. The console's :3000 calls are rerouted to it. Do
 * not run it beside `test:partner-billing` in acheva-nestjs: both listen on
 * the stand-in's port.
 *
 * PB_CSP_APP (optional) names the production build served with Vercel's
 * headers: in acheva-partner-WEB-UI run `npm run build`, then
 * `npm run serve:dist -- --port 4501 --api http://localhost:3000`.
 *
 * Refuses :3000 and any database whose name lacks "e2e" or "test". Acheva's
 * settlement account is written to the test database directly (Paystack's
 * test keys look up only three real accounts a day) and put back after.
 * Everything it made is removed. Screenshots are saved only for a failure,
 * unless PB_SHOTS names a folder for pictures of each page.
 */
import { chromium } from 'playwright';
import { createHmac, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';

const API = (process.env.PB_API ?? 'http://localhost:3100').replace(/\/+$/, '');
const APP = (process.env.PB_APP ?? 'http://localhost:4500').replace(/\/+$/, '');
const CSP_APP = process.env.PB_CSP_APP?.replace(/\/+$/, '') ?? null;
const DB = process.env.PB_DB ?? 'AchevaDB_e2e';
const FAKE_PORT = Number(process.env.PB_FAKE_PORT ?? 3998);
const OUT = process.env.PB_OUT ?? 'screenshots/partner-billing';
const SHOTS = process.env.PB_SHOTS ?? null;
const DEV_API = 'http://localhost:3000';
const STAMP = Date.now().toString(36);
const DOMAIN = 'e2e.acheva.test';
const SESSION = '2026/2027';
const PASSWORD = 'Billing-Console-7q!';
const OWNER = `pbu.owner.${STAMP}@${DOMAIN}`;
const MEMBER = `pbu.member.${STAMP}@${DOMAIN}`;
const PAYOUT_STOP_REASON = 'Their dues subaccount is being reviewed.';

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}". Use a test database.`);
  process.exit(2);
}
if (API === DEV_API || /127\.0\.0\.1:3000$/.test(API)) {
  console.error('Refusing to run against :3000, the dev API on the dev database. Start a test API (PB_API).');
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
/** Students and Acheva act through the API with tokens signed here (no sign-in to wait on). */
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

// ── The stand-in for Paystack ───────────────────────────────────────────────
const KEY_A = `sk_test_${randomBytes(24).toString('hex')}`;
const KEY_UNKNOWN = `sk_test_${randomBytes(24).toString('hex')}`;
const fake = { keys: new Set([KEY_A]), books: new Map(), requests: [], updates: [] };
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
    // Acheva resuming dues and school fees puts each subaccount back.
    if (req.method === 'PUT' && subMatch) {
      const sub = books.subaccounts.get(decodeURIComponent(subMatch[1]));
      if (!sub) return reply(res, 404, { status: false, message: 'Subaccount not found' });
      fake.updates.push({ code: sub.subaccount_code, body });
      if (body.account_number !== undefined) sub.account_number = body.account_number;
      if (body.settlement_bank !== undefined) sub.bank = body.settlement_bank === '044' ? 1 : 99;
      if (body.percentage_charge !== undefined) sub.percentage_charge = Number(body.percentage_charge);
      if (body.active !== undefined) sub.active = body.active !== false;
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
const seen = [];
const pageErrors = [];
const consoleErrors = [];
const openPages = [];

async function newBrowser(browser, { viewport = { width: 1440, height: 1000 }, phone = false } = {}) {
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
  return ctx;
}

async function newPage(ctx, label) {
  const page = await ctx.newPage();
  openPages.push({ page, label });
  page.on('request', (req) => {
    const headers = req.headers();
    seen.push({ label, url: req.url(), auth: headers.authorization ?? null });
  });
  page.on('pageerror', (err) => pageErrors.push(`${label}: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) consoleErrors.push(`${label}: ${msg.text()}`);
  });
  return page;
}

const open = async (page, base, path, ready) => {
  await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  if (ready) await ready.waitFor({ timeout: 60_000 });
  await clearStaleOverlay(page, ready);
};

/**
 * The dev server keeps a build error raised while no browser was connected
 * (an edit half made) and shows it to the next page that connects, even once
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

/** Opens the console once, so a buffered dev-server error lands here and not on a page under test. */
async function warmUp(browser) {
  const ctx = await browser.newContext();
  // Never the dev API, even for a sign-in page's first look.
  await ctx.route(/^http:\/\/localhost:3000\//, (route) => route.continue({ url: route.request().url().replace(DEV_API, API) }));
  const page = await ctx.newPage();
  await page.goto(`${APP}/login`, { waitUntil: 'domcontentloaded', timeout: 90_000 }).catch(() => undefined);
  await sleep(2_000);
  await clearStaleOverlay(page);
  await ctx.close();
}

/** True once `locator` is visible within `ms`: waits for the condition, never a fixed sleep. */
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
/** Two frames: a zoneless dialog's text lands a tick after it opens. */
const frames = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
/** Waits until `read()` passes `test`, then returns its last value. */
async function soon(read, test, ms = 15_000) {
  const until = Date.now() + ms;
  let value = await read();
  while (!test(value) && Date.now() < until) {
    await sleep(200);
    value = await read();
  }
  return value;
}

const toastText = async (page) => {
  const toast = page.locator('mat-snack-bar-container').last();
  await toast.waitFor({ timeout: 15_000 });
  return (await toast.innerText()).trim();
};
const dismissToasts = async (page) => {
  for (const button of await page.locator('mat-snack-bar-container button').all()) await button.click().catch(() => undefined);
  await page.locator('mat-snack-bar-container').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
};
/** A picture of the page, only when PB_SHOTS names a folder (to look at the pages by eye). */
const shot = async (page, name) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // Wait out any opening animation (a dialog fading in), never the endless
  // ones (a spinner), so the picture shows the page as it settles.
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
};
const stored = (page) => page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));

/**
 * The house rules on what is visible: no text heavier than 500, no green,
 * every button bordered. Tabs, More rows, icon buttons (no words, named by
 * an aria-label) and Material's own calendar cells are not buttons for the
 * border rule.
 */
async function houseRules(page) {
  return page.evaluate(() => {
    const problems = [];
    const green = (value) => {
      const m = value.match(/rgba?\((\d+), (\d+), (\d+)/);
      if (!m) return false;
      const [r, g, b] = m.slice(1).map(Number);
      return g > 120 && g > r + 40 && g > b + 40;
    };
    const notButtons = /tabs__tab|more__row|mbar__back|mdc-switch|pt-tab\b|mat-calendar/;
    for (const el of document.querySelectorAll('body *')) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') continue;
      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (ownText && Number(style.fontWeight) > 500) problems.push(`weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
      if (green(style.color) || green(style.backgroundColor)) problems.push(`green on <${el.tagName.toLowerCase()} class="${el.className}">`);
      const iconOnly = !el.textContent.trim() && !!el.getAttribute('aria-label');
      if (el.tagName === 'BUTTON' && !iconOnly && !notButtons.test(String(el.className))) {
        if (!(parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none')) problems.push(`button without a border: "${el.textContent.trim().slice(0, 30)}"`);
      }
    }
    return [...new Set(problems)].slice(0, 6);
  });
}

/**
 * On a phone: no sideways scrolling, and nothing to tap under 32 px. An
 * input inside a Material form field is left out: the whole field (48 px
 * and more) takes the tap and gives it to its input.
 */
async function phoneProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`scrolls sideways: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), [role=switch]')) {
      if (el.closest('.mat-mdc-slide-toggle, .mat-mdc-checkbox')) continue;
      if (el.tagName === 'INPUT' && el.closest('.mat-mdc-form-field')) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      if (rect.height < 32 || rect.width < 32) {
        problems.push(`small target ${Math.round(rect.width)}×${Math.round(rect.height)}: "${(el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 24)}"`);
      }
    }
    return [...new Set(problems)].slice(0, 6);
  });
}

async function signIn(page, base, email) {
  await open(page, base, '/login', page.locator('input[formcontrolname="email"]'));
  await page.locator('input[formcontrolname="email"]').fill(email);
  await page.locator('input[formcontrolname="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: /Sign in/ }).click();
  await page.waitForURL(/\/dashboard$/, { timeout: 60_000 });
}

/** Clicks the day in an open calendar, moving on a month or two if it is not shown. */
async function pickDay(page, day) {
  const cell = page.locator(`.mat-calendar-body-cell[aria-label="${cellLabel(day)}"]`);
  for (let i = 0; i < 3 && !(await cell.count()); i += 1) await page.locator('.mat-calendar-next-button').click();
  await cell.click();
}

/** Opens a mat-select by its label's id and picks an option by its text. */
async function choose(page, labelId, optionText) {
  await page.locator(`mat-select[aria-labelledby~="${labelId}"]`).click();
  await page.getByRole('option', { name: optionText, exact: true }).click();
  await page.locator('.cdk-overlay-pane mat-option').first().waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
}

// ── The run ─────────────────────────────────────────────────────────────────
await mongoose.connect(uri);
const db = mongoose.connection.db;
const { ObjectId } = mongoose.Types;
const made = { partners: [], users: [], schools: [], faculties: [], departments: [], students: [], settings: [], accounts: [] };
const settingsBefore = await db.collection('platformsettings').findOne({ key: 'GLOBAL' });
let browser;
let serverUp = false;

async function stagePartner() {
  const now = new Date();
  const id = new ObjectId();
  let serialPrefix;
  do {
    serialPrefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
  } while (serialPrefix === 'ACV' || (await db.collection('partners').findOne({ serialPrefix })));
  await db.collection('partners').insertOne({
    _id: id,
    name: `Billing Console Partner ${STAMP}`,
    slug: `pbu-${STAMP}`,
    serialPrefix,
    status: 'LIVE',
    isDefault: false,
    teamEmailDomains: [DOMAIN],
    domains: [],
    branding: { name: 'Brightpay', version: 1 },
    showPoweredBy: false,
    features: { allowed: [], required: [] },
    createdAt: now,
    updatedAt: now,
  });
  made.partners.push(id);
  const hash = await bcrypt.hash(PASSWORD, 10);
  for (const [email, isOwner, firstname] of [[OWNER, true, 'Ola'], [MEMBER, false, 'Tobi']]) {
    const userId = new ObjectId();
    await db.collection('partnerusers').insertOne({
      _id: userId, partner: id, firstname, lastname: 'Billing', email, password: hash, accountType: 'PARTNER', isOwner, isActive: true,
      refreshTokens: [], createdAt: now, updatedAt: now,
    });
    made.users.push(userId);
  }
  return { id: String(id), _id: id };
}

async function stageUniversity(partnerId, students) {
  const now = new Date();
  const tag = STAMP;
  const schoolId = new ObjectId();
  const facultyId = new ObjectId();
  const departmentId = new ObjectId();
  const name = `Billing Console University ${tag}`;
  await db.collection('schools').insertOne({ _id: schoolId, name, acronym: `PBU${tag.slice(-3).toUpperCase()}`, isActive: true, partner: partnerId, createdAt: now, updatedAt: now });
  made.schools.push(schoolId);
  await db.collection('faculties').insertOne({ _id: facultyId, name: `Faculty ${tag}`, school: schoolId, createdAt: now, updatedAt: now });
  made.faculties.push(facultyId);
  await db.collection('departments').insertOne({ _id: departmentId, name: `Department ${tag}`, faculty: facultyId, levelCount: 4, createdAt: now, updatedAt: now });
  made.departments.push(departmentId);
  const settingsId = new ObjectId();
  await db.collection('schoolsettings').insertOne({
    _id: settingsId, school: schoolId, activeSession: SESSION, activeSemester: '1ST SEMESTER', registrationGraceDays: 60, registrationGate: 'AUTO',
    createdAt: now, updatedAt: now,
  });
  made.settings.push(settingsId);
  const out = {};
  for (const [first, extra] of Object.entries(students)) {
    const studentId = new ObjectId();
    const email = `${first.toLowerCase()}.${tag}@${DOMAIN}`;
    await db.collection('students').insertOne({
      _id: studentId, firstname: first, lastname: 'Billing', fullName: `BILLING, ${first}`, email,
      registrationNumber: `PBU${tag}${first}`.toUpperCase(), school: schoolId, faculty: facultyId, department: departmentId,
      level: '100', admissionYear: 2026, accountType: 'STUDENT', emailVerified: true, isActive: true, academicStanding: 'IN_PROGRAMME',
      refreshTokens: [], createdAt: now, updatedAt: now, ...extra,
    });
    made.students.push(studentId);
    out[first] = { id: String(studentId), _id: studentId, token: sign({ id: studentId, email, accountType: 'STUDENT' }) };
  }
  return { schoolId, name, facultyId, departmentId, departmentName: `Department ${tag}`, students: out };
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
  const admin = await db.collection('admins').findOne({ isActive: { $ne: false } });
  if (!admin) throw new Error('No active admin on the test database.');
  const adminToken = sign({ id: admin._id, email: admin.email, accountType: 'ADMIN' });
  const A = await stagePartner();
  const U = await stageUniversity(A._id, { Ada: {}, Bola: {}, Chidi: {}, Dayo: { isActive: false, deactivatedAt: new Date() } });
  const { Ada, Bola } = U.students;
  await db.collection('platformsettings').updateOne(
    { key: 'GLOBAL' },
    { $set: { partnerSettlement: { bankCode: '000014', accountNumber: '0123456789', accountName: 'ACHEVA TEST ACCOUNT', updatedAt: new Date(), updatedBy: admin._id } } },
    { upsert: true },
  );
  const today = lagosToday();

  browser = await chromium.launch();
  await warmUp(browser);

  // ── The owner's Billing page, before anything is set ─────────────────────
  const desk = await newBrowser(browser);
  await desk.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: APP });
  const page = await newPage(desk, 'owner');
  await signIn(page, APP, OWNER);
  check('the owner signs in', true);
  await page.getByRole('link', { name: 'Billing', exact: true }).waitFor({ timeout: 30_000 });
  check('the menu has Billing and Payments', (await page.getByRole('link', { name: 'Billing', exact: true }).count()) === 1 && (await page.getByRole('link', { name: 'Payments', exact: true }).count()) === 1);
  // Right after sign-in the dashboard may still be settling and swallow the
  // first click: wait for the page it opens, and click again once if need be.
  for (let attempt = 0; attempt < 2 && !/\/billing$/.test(page.url()); attempt += 1) {
    await page.getByRole('link', { name: 'Billing', exact: true }).click();
    await page.waitForURL(/\/billing$/, { timeout: 10_000 }).catch(() => undefined);
  }
  await page.getByRole('heading', { name: 'Billing', exact: true }).waitFor({ timeout: 30_000 });
  const pays = page.locator('.bl__pays');
  await pays.waitFor({ timeout: 30_000 });
  check('before Acheva’s charge, nobody is counted', /Nobody is counted yet/.test(await pays.innerText()));
  const own = page.locator('section[aria-labelledby="bl-own"]');
  const achevas = page.locator('section[aria-labelledby="bl-acheva"]');
  check('the partner’s charge says none is set, and offers Add a period', /You have not set a charge yet, so a student counted pays only Acheva’s charge\./.test(await own.innerText()) && (await own.getByRole('button', { name: 'Add a period' }).count()) === 1);
  check('Acheva’s charge says Acheva has not set it, with nothing to press', /Acheva has not set its charge for you yet, so nobody is counted\./.test(await achevas.innerText()) && (await achevas.getByRole('button').count()) === 0);
  check('…and with no period, neither card repeats it in a "Days with no charge" box', (await own.locator('.ch__gaps').count()) === 0 && (await achevas.locator('.ch__gaps').count()) === 0);
  const connectButton = page.getByRole('button', { name: 'Connect Paystack' });
  check('Connect Paystack waits for a key', await connectButton.isDisabled());
  check('the counts card says nobody is counted', await within(page.getByText('Nobody is counted yet', { exact: true })));
  let rules = await houseRules(page);
  check('Billing: house rules (weight, colour, borders)', rules.length === 0, rules.join('; '));

  // ── Connecting the partner's Paystack ────────────────────────────────────
  const keyBox = page.locator('.ps__key');
  await keyBox.fill(`pk_test_${randomBytes(20).toString('hex')}`);
  await connectButton.click();
  const keyProblem = page.locator('.ps__problem');
  await keyProblem.waitFor({ timeout: 15_000 });
  check('a public key is refused, saying why', /public key/i.test(await keyProblem.innerText()), await keyProblem.innerText());
  const standInCalls = fake.requests.length;
  await keyBox.fill(KEY_UNKNOWN);
  await connectButton.click();
  await soon(() => keyProblem.innerText(), (text) => /refused/i.test(text));
  if (fake.requests.length === standInCalls) {
    throw new Error(`The API at ${API} is not calling the stand-in: start it with PARTNER_PAYSTACK_API_BASE=http://127.0.0.1:${FAKE_PORT}.`);
  }
  check('a key Paystack refuses is refused, and nothing is stored', /refused/i.test(await keyProblem.innerText()) && !(await db.collection('partnerpaystacks').findOne({ partner: A._id })), await keyProblem.innerText());
  await keyBox.fill(KEY_A);
  await connectButton.click();
  check('the right key connects', /Paystack connected/.test(await toastText(page)));
  await dismissToasts(page);
  const paystack = page.locator('section[aria-labelledby="ps-title"]');
  await paystack.getByText('Taking payments').waitFor({ timeout: 15_000 });
  check('the card says payments are being taken', true);
  check('the key shows only its last four characters, marked Test', (await paystack.locator('.ps__facts .ps__mono').innerText()).trim() === `sk_test_…${KEY_A.slice(-4)}` && (await paystack.locator('.ps__mode').innerText()).trim() === 'Test');
  check('Acheva’s subaccount is said to be set up', /Acheva’s subaccount is set up on your Paystack/.test(await paystack.innerText()));
  check('the key box is gone, with Replace key in its place', (await keyBox.count()) === 0 && (await paystack.getByRole('button', { name: 'Replace key' }).count()) === 1);
  const webhook = await paystack.locator('.ps__webhook-input').inputValue();
  check('the webhook address is the API’s, naming the partner', webhook.endsWith(`/transactions/webhook/paystack/${A.id}`) && webhook.startsWith('http'), webhook);
  check('the key is nowhere on the page or in the browser', !(await page.content()).includes(KEY_A) && !JSON.stringify(await stored(page)).includes(KEY_A));
  await paystack.getByRole('button', { name: 'Copy' }).click();
  await paystack.getByRole('button', { name: 'Copied' }).waitFor({ timeout: 10_000 });
  check('Copy puts the webhook address on the clipboard', (await page.evaluate(() => navigator.clipboard.readText())) === webhook);

  // ── A period with the date-range picker ──────────────────────────────────
  const dialog = page.locator('form.pd');
  const openDialog = async (button, title) => {
    await button.click();
    await dialog.getByRole('heading', { name: title }).waitFor({ timeout: 15_000 });
    await frames(page);
  };
  const refused = dialog.locator('.pd__refused').first();
  const gapsInDialog = () => dialog.locator('.pd__gaps li').allInnerTexts();
  await openDialog(own.getByRole('button', { name: 'Add a period' }), 'Add a period');
  const saveAdd = dialog.getByRole('button', { name: 'Add period' });
  check('Add period waits until the period is complete', await saveAdd.isDisabled());
  const dialogWidths = await page.evaluate(() => ({
    surface: Math.round(document.querySelector('.mat-mdc-dialog-surface')?.getBoundingClientRect().width ?? 0),
    form: Math.round(document.querySelector('form.pd')?.getBoundingClientRect().width ?? 0),
  }));
  check(
    'the form fills the period dialog (no empty band on the right)',
    dialogWidths.form > 0 && Math.abs(dialogWidths.surface - dialogWidths.form) <= 1 && dialogWidths.surface <= 521,
    JSON.stringify(dialogWidths),
  );
  const amount = dialog.locator('.pd__amount');
  await amount.pressSequentially('1500');
  check('the amount gains its comma as it is typed', (await amount.inputValue()) === '1,500', await amount.inputValue());
  check('…and is read back in words', await within(dialog.getByText('One thousand, five hundred naira')));
  const start = dialog.locator('.pd__start');
  const end = dialog.locator('.pd__end');
  const noEnd = dialog.getByRole('checkbox', { name: /No last day/ });
  await start.fill(dmy(addDays(today, -1)));
  await noEnd.check();
  await refused.waitFor({ timeout: 15_000 });
  check('a first day in the past is refused by the check, before anything is saved', /today or later/.test(await refused.innerText()), await refused.innerText());
  check('…and cannot be saved', await saveAdd.isDisabled());
  await start.fill('');
  await gone(refused);
  await dialog.locator('mat-datepicker-toggle button').click();
  await page.locator('.mat-datepicker-content').waitFor({ timeout: 10_000 });
  const yesterdayCell = page.locator(`.mat-calendar-body-cell[aria-label="${cellLabel(addDays(today, -1))}"]`);
  check('the calendar offers no day before today', !(await yesterdayCell.count()) || /mat-calendar-body-disabled/.test(await yesterdayCell.getAttribute('class')));
  const first = addDays(today, 2);
  const last = addDays(today, 5);
  await pickDay(page, first);
  await shot(page, 'calendar');
  await pickDay(page, last);
  await gone(page.locator('.mat-datepicker-content'));
  check('the picked range is written day first', (await start.inputValue()) === dmy(first) && (await end.inputValue()) === dmy(last), `${await start.inputValue()} – ${await end.inputValue()}`);
  check('picking a last day unticks "No last day"', !(await noEnd.isChecked()));
  const gaps = await soon(gapsInDialog, (rows) => rows.length >= 2);
  await shot(page, 'dialog-range');
  check(
    'the check says which days would be left with no charge',
    gaps.includes(`No charge from ${dmy(today)} to ${dmy(addDays(today, 1))}.`) && gaps.includes(`No charge from ${dmy(addDays(last, 1))} on.`),
    gaps.join(' | '),
  );
  const reason = dialog.locator('.pd__reason');
  await reason.fill('no');
  check('a reason under five characters keeps Save off', await saveAdd.isDisabled());
  await reason.fill('Our price for the 2026/2027 session.');
  await soon(() => saveAdd.isEnabled(), Boolean);
  check('a complete period with a reason can be saved', await saveAdd.isEnabled());
  // The period this run keeps: from today, with no last day.
  await start.fill(dmy(today));
  await noEnd.check();
  check('ticking "No last day" clears the last day', (await end.inputValue()) === '');
  await dialog.getByText('After this, a charge applies every day from today on.').waitFor({ timeout: 15_000 });
  check('a period from today with no end leaves no day uncharged', true);
  await soon(() => saveAdd.isEnabled(), Boolean);
  await saveAdd.click();
  check('saving says Acheva has been told', /Saved\. Acheva has been told\./.test(await toastText(page)));
  await dismissToasts(page);
  await gone(dialog);
  check('the card shows today’s charge, with no last day', /₦1,500\.00/.test(await own.locator('.ch__today').innerText()) && /with no last day/.test(await own.locator('.ch__today').innerText()));
  check('the period is listed as applying now, with Set last day', (await own.locator('.ch__row').count()) === 1 && /Applies now/.test(await own.locator('.ch__row').innerText()) && (await own.getByRole('button', { name: 'Set last day' }).count()) === 1);
  let billing = await db.collection('partnerbillings').findOne({ partner: A._id });
  const saved = billing?.partnerCharge?.[0];
  check('the API stored the day as typed, day first, and the amount in kobo', billing?.partnerCharge?.length === 1 && saved.startsOn === today && saved.endsOn === null && saved.amountKobo === 150000, JSON.stringify(saved));
  check('the change is listed with its reason', (await page.locator('.bl__event').count()) === 1 && /Reason: Our price for the 2026\/2027 session\./.test(await page.locator('.bl__event').innerText()));

  await openDialog(own.getByRole('button', { name: 'Add a period' }), 'Add a period');
  await amount.pressSequentially('2000');
  await start.fill(dmy(addDays(today, 30)));
  await noEnd.check();
  await refused.waitFor({ timeout: 15_000 });
  check('a period overlapping another is refused by the check', /overlaps/.test(await refused.innerText()), await refused.innerText());
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await gone(dialog);

  // Ending the period that applies now.
  await openDialog(own.getByRole('button', { name: 'Set last day' }), 'Set the last day');
  const lastDay = addDays(today, 20);
  await end.fill(dmy(lastDay));
  const endGaps = await soon(gapsInDialog, (rows) => rows.length >= 1);
  check('ending it says the days after go uncharged', endGaps.includes(`No charge from ${dmy(addDays(lastDay, 1))} on.`), endGaps.join(' | '));
  await reason.fill('This price runs to the end of the term.');
  const saveEnd = dialog.getByRole('button', { name: 'Save last day' });
  await soon(() => saveEnd.isEnabled(), Boolean);
  await saveEnd.click();
  await toastText(page);
  await dismissToasts(page);
  await gone(dialog);
  check('the card says until the last day', new RegExp(`until ${dmy(lastDay)}`).test(await own.locator('.ch__today').innerText()) && (await own.locator('.ch__row').innerText()).includes(`From ${dmy(today)} to ${dmy(lastDay)}`));

  // A coming period, changed, then removed.
  await openDialog(own.getByRole('button', { name: 'Add a period' }), 'Add a period');
  await amount.pressSequentially('1800');
  await start.fill(dmy(addDays(lastDay, 1)));
  await noEnd.check();
  await dialog.getByText('After this, a charge applies every day from today on.').waitFor({ timeout: 15_000 });
  await reason.fill('Next term’s price.');
  await soon(() => saveAdd.isEnabled(), Boolean);
  await saveAdd.click();
  await toastText(page);
  await dismissToasts(page);
  await gone(dialog);
  const coming = own.locator('.ch__row').nth(1);
  check('a later period is listed as coming, with Change and Remove', /Coming/.test(await coming.innerText()) && (await coming.getByRole('button', { name: 'Change' }).count()) === 1 && (await coming.getByRole('button', { name: 'Remove' }).count()) === 1);
  await openDialog(coming.getByRole('button', { name: 'Change' }), 'Change a period');
  check('Change opens with the period’s amount', (await amount.inputValue()) === '1,800', await amount.inputValue());
  await amount.fill('');
  await amount.pressSequentially('1900');
  await reason.fill('Agreed a little more.');
  const saveChange = dialog.getByRole('button', { name: 'Save changes' });
  await soon(() => saveChange.isEnabled(), Boolean);
  await saveChange.click();
  await toastText(page);
  await dismissToasts(page);
  await gone(dialog);
  check('the coming period takes its new amount', /₦1,900\.00 a student/.test(await own.locator('.ch__row').nth(1).innerText()));
  await openDialog(own.locator('.ch__row').nth(1).getByRole('button', { name: 'Remove' }), 'Remove a period');
  const removeButton = dialog.getByRole('button', { name: 'Remove period' });
  check('Remove is marked as a danger', /pt-btn--danger/.test(await removeButton.getAttribute('class')));
  await reason.fill('Not agreed after all.');
  await soon(() => removeButton.isEnabled(), Boolean);
  await removeButton.click();
  await toastText(page);
  await dismissToasts(page);
  await gone(dialog);
  check('the period is gone', (await own.locator('.ch__row').count()) === 1);
  check('the card names the days left with no charge', (await own.locator('.ch__gaps').innerText()).includes(`No charge from ${dmy(addDays(lastDay, 1))} on.`));

  // A stale page: Acheva sets its charge while the dialog is open.
  await openDialog(own.getByRole('button', { name: 'Add a period' }), 'Add a period');
  await amount.pressSequentially('1800');
  await start.fill(dmy(addDays(lastDay, 1)));
  await noEnd.check();
  await dialog.getByText('After this, a charge applies every day from today on.').waitFor({ timeout: 15_000 });
  billing = await db.collection('partnerbillings').findOne({ partner: A._id });
  const achevaSet = await call('POST', `/partners/admin/${A.id}/billing/charges`, {
    token: adminToken,
    body: { side: 'ACHEVA', kind: 'ADD', amountKobo: 50000, startsOn: today, endsOn: null, reason: 'Agreed with Brightpay.', version: billing.version },
  });
  if (achevaSet.status !== 201) throw new Error(`Acheva's charge → ${achevaSet.status} ${achevaSet.message}`);
  await amount.fill('');
  await amount.pressSequentially('1700');
  await refused.waitFor({ timeout: 15_000 });
  check('a page made before another change is told to reload', /changed since you opened the page/.test(await refused.innerText()), await refused.innerText());
  await dialog.getByRole('button', { name: 'Reload the charges' }).click();
  await gone(dialog);
  await soon(() => achevas.locator('.ch__today').innerText(), (text) => /₦500\.00/.test(text));
  check('Reload shows the charge Acheva set', /₦500\.00/.test(await achevas.locator('.ch__today').innerText()));
  check('Acheva’s charge stays read-only for the partner', (await achevas.getByRole('button').count()) === 0);
  const paysText = await pays.innerText();
  const total = nairaOf((await pays.locator('.bl__total').innerText()).trim());
  check(
    'a student counted today pays both charges and Paystack’s on top',
    /Your charge\s*₦1,500\.00/.test(paysText) && /Acheva’s charge\s*₦500\.00/.test(paysText) && total > 2000 && /Service charge/.test(paysText),
    paysText.slice(0, 300),
  );
  await shot(page, 'billing');
  check('the history names Acheva', /By Acheva · Reason: Agreed with Brightpay\./.test(await page.locator('.bl__events').innerText()));

  // ── Counting, and two students paying ────────────────────────────────────
  const counted = await call('POST', `/partners/admin/${A.id}/billing/count`, { token: adminToken });
  if (counted.status !== 201) throw new Error(`count → ${counted.status} ${counted.message}`);
  check('the active students are counted, not the switched-off one', (await db.collection('billablestudents').countDocuments({ school: U.schoolId })) === 3);
  await page.reload({ waitUntil: 'domcontentloaded' });
  const countsCard = page.locator('section[aria-labelledby="cc-title"]');
  await countsCard.locator('.cc__totals').waitFor({ timeout: 30_000 });
  const figures = async () => (await countsCard.locator('.cc__figure').allInnerTexts()).map((t) => t.trim());
  let shown = await figures();
  check('the totals: 3 counted, none paid, ₦1,500.00 of Acheva’s charge owed', shown[0] === '3' && shown[1] === '0' && shown[3] === '₦1,500.00', shown.join(' | '));
  const uniRow = countsCard.locator('tbody tr', { hasText: U.name });
  check('the university has its row', (await uniRow.count()) === 1 && /2026\/2027/.test(await uniRow.innerText()));
  await uniRow.click();
  const drill = countsCard.locator('.cc__students');
  await drill.locator('.pt-table--cards tbody tr').first().waitFor({ timeout: 15_000 });
  const studentRows = drill.locator('.pt-table--cards tbody tr');
  check('opening the row lists the counted students by name', (await studentRows.count()) === 3 && /BILLING, Ada/.test(await drill.innerText()) && !/Dayo/.test(await drill.innerText()));
  await drill.getByRole('tab', { name: 'Paid', exact: true }).click();
  await drill.getByText('No students here.').waitFor({ timeout: 15_000 });
  check('nobody under Paid yet', true);

  const adaRef = await checkout(Ada);
  const bolaRef = await checkout(Bola);
  pay(adaRef);
  const hookBody = JSON.stringify({ event: 'charge.success', data: { reference: adaRef, status: 'success', amount: 1 } });
  await call('POST', `/transactions/webhook/paystack/${A.id}`, { raw: hookBody, headers: { 'x-paystack-signature': hmac(KEY_A, hookBody) } });
  const settled = await soon(() => db.collection('transactions').findOne({ ref: adaRef }), (tx) => tx?.status === 'COMPLETED');
  check('Ada’s payment settles through the partner’s webhook', settled?.status === 'COMPLETED');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await countsCard.locator('.cc__totals').waitFor({ timeout: 30_000 });
  shown = await figures();
  check('the totals follow: 1 paid, ₦1,500.00 to the partner, ₦1,000.00 still owed to Acheva', shown[1] === '1' && shown[2] === '₦1,500.00' && shown[3] === '₦1,000.00', shown.join(' | '));
  await uniRow.click();
  await drill.getByRole('tab', { name: 'Paid', exact: true }).click();
  await soon(() => studentRows.count(), (n) => n === 1);
  check('Paid lists Ada alone', (await studentRows.count()) === 1 && /BILLING, Ada/.test(await studentRows.innerText()));
  await drill.getByRole('tab', { name: 'Not paid', exact: true }).click();
  await soon(() => studentRows.count(), (n) => n === 2);
  check('Not paid lists the other two', (await studentRows.count()) === 2 && !/BILLING, Ada/.test(await drill.innerText()));

  // ── Payments ─────────────────────────────────────────────────────────────
  await page.getByRole('link', { name: 'See payments' }).click();
  await page.getByRole('heading', { name: 'Payments', exact: true }).waitFor({ timeout: 30_000 });
  const rowsOf = page.locator('.pt-table--cards tbody tr');
  await soon(() => rowsOf.count(), (n) => n === 2, 20_000);
  const totals = (await page.locator('.py__figure').allInnerTexts()).map((t) => t.trim());
  check('the totals: one payment, ₦1,500.00 to the partner, ₦500.00 split to Acheva', totals[0] === '1' && totals[1] === '₦1,500.00' && totals[2] === '₦500.00', totals.join(' | '));
  const adaRow = rowsOf.filter({ hasText: adaRef });
  const bolaRow = rowsOf.filter({ hasText: bolaRef });
  await shot(page, 'payments');
  check('Ada’s payment is listed as paid, with both shares and its reference', /BILLING, Ada/.test(await adaRow.innerText()) && /Paid/.test(await adaRow.locator('.pt-chip').innerText()) && /₦1,500\.00/.test(await adaRow.innerText()) && /₦500\.00/.test(await adaRow.innerText()));
  check('Bola’s open checkout is listed as waiting', /Waiting/.test(await bolaRow.locator('.pt-chip').innerText()));
  rules = await houseRules(page);
  check('Payments: house rules', rules.length === 0, rules.join('; '));
  await choose(page, 'py-status-label', 'Paid');
  await soon(() => rowsOf.count(), (n) => n === 1);
  check('the status filter keeps the paid one', (await rowsOf.count()) === 1 && (await rowsOf.innerText()).includes(adaRef));
  check('a filter offers Clear', (await page.getByRole('button', { name: 'Clear' }).count()) === 1);
  await page.getByRole('button', { name: 'Clear' }).click();
  await soon(() => rowsOf.count(), (n) => n === 2);
  check('Clear brings both back', (await rowsOf.count()) === 2);
  await page.locator('.py__from').fill('01/01/2026');
  await page.locator('.py__to').fill('02/01/2026');
  await page.getByText('No payments match').waitFor({ timeout: 15_000 });
  check('dates with no payments say so', true);
  await page.getByRole('button', { name: 'Clear' }).click();
  await soon(() => rowsOf.count(), (n) => n === 2);
  await choose(page, 'py-school-label', U.name);
  await soon(() => rowsOf.count(), (n) => n === 2);
  check('the university filter keeps its payments', (await rowsOf.count()) === 2);
  await page.getByRole('button', { name: 'Clear' }).click();
  await soon(() => rowsOf.count(), (n) => n === 2);
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.getByRole('button', { name: 'Download CSV' }).click()]);
  const csv = readFileSync(await download.path(), 'utf8');
  check('Download CSV saves a .csv file', /^[\w.-]+\.csv$/.test(download.suggestedFilename()), download.suggestedFilename());
  check('the file lists both payments with their references', csv.includes(adaRef) && csv.includes(bolaRef) && csv.split(/\r?\n/).filter(Boolean).length >= 3, csv.slice(0, 200));

  // ── Dues and school fees on the partner's Paystack ───────────────────────
  // The university's school-fees account and a department's dues account,
  // with the subaccount Acheva made for the dues on the partner's Paystack,
  // and two dues paid there. Staged: `test:partner-payouts` in acheva-nestjs
  // makes them through real checkouts. (Number, bank) is unique, so the
  // numbers are drawn fresh.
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
      accountNumber: duesNumber, bankCode: '000014', currency: 'NGN', createdBy: admin._id, createdAt: stagedAt, updatedAt: stagedAt,
    },
    {
      _id: feesAccountId, purpose: 'SCHOOL_FEES', department: null, school: U.schoolId, accountName: 'BILLING UNIVERSITY FEES',
      accountNumber: feesNumber, bankCode: '000014', currency: 'NGN', createdBy: admin._id, createdAt: stagedAt, updatedAt: stagedAt,
    },
  ]);
  made.accounts.push(duesAccountId, feesAccountId);
  const duesCode = `ACCT_${randomBytes(6).toString('hex')}`;
  booksFor(KEY_A).subaccounts.set(duesCode, {
    subaccount_code: duesCode, business_name: `${U.departmentName} dues, ${U.name}`, account_number: duesNumber, settlement_bank: 'Access Bank',
    bank: 1, percentage_charge: 0, account_name: 'BILLING DEPARTMENT DUES', active: true, id: Math.floor(Math.random() * 1e6),
  });
  // Since 2026-12-24 every payment on a partner's Paystack names the key it
  // was opened with, so the staged dues name the key in use, as the API would.
  const connection = await db.collection('partnerpaystacks').findOne({ partner: A._id });
  await db.collection('partnerpayouts').insertOne({
    partner: A._id, account: duesAccountId, purpose: 'DEPARTMENT_DUES', school: U.schoolId, department: U.departmentId, bankCode: '000014',
    accountNumber: duesNumber, subaccountCode: duesCode, bankId: 1, accountName: 'BILLING DEPARTMENT DUES',
    madeUnder: connection?.connectedAt ?? null,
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
  const adaDuesRef = `TXNPBUDUES${STAMP}A`.toUpperCase();
  const bolaDuesRef = `TXNPBUDUES${STAMP}B`.toUpperCase();
  await db.collection('transactions').insertMany([duesPaid(Ada, adaDuesRef, null), duesPaid(Bola, bolaDuesRef, bolaNote)]);

  const payoutsCard = page.locator('section[aria-labelledby="po-title"]');
  const poLines = payoutsCard.locator('.po__line');
  const routing = async () => (await payoutsCard.locator('.po__routing').innerText()).trim();
  await open(page, APP, '/billing', payoutsCard);
  await soon(() => poLines.count(), (n) => n === 2, 20_000);
  check(
    'Billing has dues and school fees, on the partner’s Paystack, for both payout accounts',
    (await poLines.count()) === 2 && (await routing()) === 'On your Paystack' && (await payoutsCard.locator('.po__banner').count()) === 0,
    await routing(),
  );
  check(
    '…under the university, school fees first, its subaccount made at its first payment',
    (await payoutsCard.locator('.po__school').innerText()).trim() === U.name &&
      (await poLines.nth(0).locator('.po__label').innerText()).trim() === 'School fees' &&
      (await poLines.nth(0).locator('.po__state').innerText()).trim() === 'Set up at its first payment',
  );
  const poDues = payoutsCard.locator(`[data-payout="${duesAccountId}"]`);
  const poDuesText = (await poDues.innerText()).replace(/\s+/g, ' ');
  check(
    '…the dues account set up, named by its holder, bank and last four digits',
    (await poDues.locator('.po__label').innerText()).trim() === `Dues to ${U.departmentName}` &&
      (await poDues.locator('.po__state').innerText()).trim() === 'Set up' &&
      poDuesText.includes(`BILLING DEPARTMENT DUES · ACCESS BANK · …${duesNumber.slice(-4)}`) &&
      /Checked /.test(poDuesText),
    poDuesText,
  );
  check('…never a whole account number', !(await payoutsCard.innerText()).includes(duesNumber) && !(await payoutsCard.innerText()).includes(feesNumber));
  check('…and nothing for the partner to press: Acheva stops and resumes them', (await payoutsCard.getByRole('button').count()) === 0);
  rules = await houseRules(page);
  check('Billing with dues and school fees: house rules', rules.length === 0, rules.join('; '));

  // Acheva stops them (from the admin console), and the owner reads why.
  const payoutsStopped = await call('POST', `/partners/admin/${A.id}/billing/payouts/stop`, { token: adminToken, body: { reason: PAYOUT_STOP_REASON } });
  check('Acheva stops dues and school fees on the partner’s Paystack', payoutsStopped.status === 201 && payoutsStopped.data?.routing === 'ACHEVA', `${payoutsStopped.status} ${payoutsStopped.message}`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await payoutsCard.locator('.po__stopped').waitFor({ timeout: 30_000 });
  const stoppedText = (await payoutsCard.locator('.po__stopped').innerText()).replace(/\s+/g, ' ');
  check(
    '…the owner reads that they go through Acheva’s Paystack until Acheva resumes them, and why',
    stoppedText.startsWith('Dues and school fees go through Acheva’s Paystack until Acheva resumes them.') && stoppedText.includes(`Why: Acheva stopped them: ${PAYOUT_STOP_REASON}`),
    stoppedText,
  );
  check('…and the card’s chip says so', (await routing()) === 'Through Acheva’s Paystack', await routing());
  await open(page, APP, '/activity');
  check(
    'the partner’s Activity says Acheva stopped them, and why',
    await within(page.getByText(`Acheva stopped dues and school fees on Brightpay's Paystack: ${PAYOUT_STOP_REASON}`), 30_000),
  );
  const payoutsResumed = await call('POST', `/partners/admin/${A.id}/billing/payouts/resume`, { token: adminToken });
  check('Acheva resumes them', payoutsResumed.status === 201 && payoutsResumed.data?.routing === 'PARTNER' && !payoutsResumed.data?.stopped, `${payoutsResumed.status} ${payoutsResumed.message}`);
  check(
    '…having put the subaccount back to the department’s account, keeping nothing for the partner',
    fake.updates.some((update) => update.code === duesCode && update.body?.account_number === duesNumber && Number(update.body?.percentage_charge) === 0 && update.body?.active === true),
  );
  await open(page, APP, '/billing', payoutsCard);
  await soon(routing, (value) => value === 'On your Paystack', 20_000);
  check('…and the owner’s Billing says they are on the partner’s Paystack again', (await routing()) === 'On your Paystack' && (await payoutsCard.locator('.po__banner').count()) === 0);

  // Each kind of payment, from the card's links.
  const tabOn = page.locator('.py__kinds [role="tab"][aria-selected="true"]');
  const rowText = async () => (await rowsOf.allInnerTexts()).join(' ');
  await payoutsCard.getByRole('link', { name: 'Dues payments' }).click();
  await page.waitForURL(/\/payments\?kind=DUES$/, { timeout: 20_000 }).catch(() => undefined);
  await soon(rowText, (value) => value.includes(adaDuesRef) && value.includes(bolaDuesRef), 20_000);
  check(
    'Dues payments opens Payments on Departmental dues, listing the two dues paid on the partner’s Paystack',
    /\/payments\?kind=DUES$/.test(page.url()) && (await tabOn.innerText()).trim() === 'Departmental dues' && (await rowsOf.count()) === 2 && !(await rowText()).includes(adaRef),
    page.url(),
  );
  check(
    '…saying each went whole to its department, and nobody kept any of it',
    (await page.locator('.pt-page-head p').innerText()).trim() === 'Departmental dues paid on your Paystack, each whole to its department’s account.' &&
      (await page.locator('.py__whole').innerText()).trim() === 'You keep none of these payments, and neither does Acheva: each goes whole to its payout account.',
  );
  const duesFigures = (await page.locator('.py__figure').allInnerTexts()).map((t) => t.trim());
  check('the totals: 2 payments, ₦10,000.00 to the departments, ₦355.34 of Paystack’s charge', duesFigures.join(' | ') === '2 | ₦10,000.00 | ₦355.34', duesFigures.join(' | '));
  const duesHeads = (await page.locator('.pt-table--cards thead th').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
  check(
    '…by department and what it was toward, with what reached the department',
    duesHeads.join(' | ') === 'Student | Date | University | Department | Paid toward | Paid to the department | Paystack’s charge | Status | Paystack reference',
    duesHeads.join(' | '),
  );
  check('…and Bola’s says what the check of the split found', (await rowsOf.filter({ hasText: bolaDuesRef }).locator('.py__note').innerText()).trim() === bolaNote);
  rules = await houseRules(page);
  check('Departmental dues: house rules', rules.length === 0, rules.join('; '));
  const [duesDownload] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.getByRole('button', { name: 'Download CSV' }).click()]);
  const duesCsv = readFileSync(await duesDownload.path(), 'utf8');
  check(
    'Download CSV saves the dues under their own name, saying what reached each department',
    /^dues-payments-\d{4}-\d{2}-\d{2}\.csv$/.test(duesDownload.suggestedFilename()) &&
      /Paid to the department \(NGN\)/.test(duesCsv.split(/\r?\n/)[0] ?? '') &&
      duesCsv.includes(adaDuesRef) &&
      duesCsv.includes(bolaDuesRef) &&
      !duesCsv.includes(adaRef),
    `${duesDownload.suggestedFilename()} ${duesCsv.slice(0, 160)}`,
  );
  await page.locator('.py__kinds [role="tab"]', { hasText: 'School fees' }).click();
  const feesEmpty = page.getByText('When students pay school fees on your Paystack', { exact: false });
  await feesEmpty.waitFor({ timeout: 20_000 });
  check('School fees says none were paid on the partner’s Paystack yet, with nothing to download', (await page.getByRole('button', { name: 'Download CSV' }).isDisabled()));
  check('…and the address names the tab', /[?&]kind=SCHOOL_FEES(&|$)/.test(page.url()), page.url());
  await page.reload({ waitUntil: 'domcontentloaded' });
  await feesEmpty.waitFor({ timeout: 30_000 });
  check('…so a reload keeps it', (await tabOn.innerText()).trim() === 'School fees');
  await page.locator('.py__kinds [role="tab"]', { hasText: 'Service charge' }).click();
  await soon(rowText, (value) => value.includes(adaRef), 20_000);
  check(
    'Service charge lists the charge per student again, and the address drops the kind',
    !/kind=/.test(page.url()) && (await rowsOf.count()) === 2 && !(await rowText()).includes(adaDuesRef),
    page.url(),
  );
  await open(page, APP, '/payments?kind=NOPE', rowsOf.first());
  check('a made-up kind in the address shows the service charge', (await tabOn.innerText()).trim() === 'Service charge');

  // ── A member reads, and changes nothing ──────────────────────────────────
  const memberCtx = await newBrowser(browser);
  const mp = await newPage(memberCtx, 'member');
  await signIn(mp, APP, MEMBER);
  await open(mp, APP, '/billing', mp.locator('.bl__pays'));
  check('a member is told only an owner changes billing', await within(mp.getByText('Only an owner of your organisation can change the charge or connect Paystack.')));
  check('a member gets no Add a period, Set last day or Replace key', (await mp.getByRole('button', { name: /Add a period|Set last day|Replace key|Connect Paystack/ }).count()) === 0);
  check('…but reads the Paystack, the charges and the counts', /sk_test_…/.test(await mp.locator('.ps__facts').innerText()) && (await mp.locator('.cc__totals').count()) === 1);
  const account = JSON.parse((await stored(mp)).local['acheva-partner-account'] ?? '{}');
  await mp.evaluate((value) => localStorage.setItem('acheva-partner-account', value), JSON.stringify({ ...account, isOwner: true }));
  await open(mp, APP, '/billing', mp.locator('.bl__pays'));
  await soon(() => mp.getByRole('button', { name: 'Add a period' }).count(), (n) => n === 0);
  check('a forged owner flag is put right, and offers nothing', (await mp.getByRole('button', { name: 'Add a period' }).count()) === 0);
  await mp.getByRole('link', { name: 'Payments', exact: true }).click();
  await soon(() => mp.locator('.pt-table--cards tbody tr').count(), (n) => n === 2, 20_000);
  check('a member reads the payments', (await mp.locator('.pt-table--cards tbody tr').count()) === 2);
  await memberCtx.close();

  // ── A phone ──────────────────────────────────────────────────────────────
  const phone = await newBrowser(browser, { viewport: { width: 390, height: 844 }, phone: true });
  const pp = await newPage(phone, 'owner-phone');
  await signIn(pp, APP, OWNER);
  await pp.locator('.tabs__tab').first().waitFor({ timeout: 30_000 });
  await pp.locator('.tabs__tab', { hasText: 'More' }).click();
  const moreRow = (name) => pp.getByRole('button', { name, exact: true });
  await moreRow('Billing').waitFor({ timeout: 10_000 });
  check('More holds Billing, Payments and Activity', (await moreRow('Billing').count()) === 1 && (await moreRow('Payments').count()) === 1 && (await moreRow('Activity').count()) === 1);
  await moreRow('Billing').click();
  await pp.locator('.bl__pays').waitFor({ timeout: 30_000 });
  await pp.locator('.cc__totals').waitFor({ timeout: 30_000 });
  await shot(pp, 'phone-billing');
  let tiny = await phoneProblems(pp);
  check('Billing fits a phone', tiny.length === 0, tiny.join('; '));
  rules = await houseRules(pp);
  check('Billing on a phone: house rules', rules.length === 0, rules.join('; '));
  await pp.locator('section[aria-labelledby="bl-own"]').getByRole('button', { name: 'Add a period' }).click();
  await pp.locator('form.pd').getByRole('heading', { name: 'Add a period' }).waitFor({ timeout: 15_000 });
  await frames(pp);
  await shot(pp, 'phone-dialog');
  tiny = await phoneProblems(pp);
  check('the period dialog fits a phone', tiny.length === 0, tiny.join('; '));
  await pp.locator('form.pd').getByRole('button', { name: 'Cancel' }).click();
  await gone(pp.locator('form.pd'));
  await open(pp, APP, '/payments', pp.locator('.pt-table--cards tbody tr').first());
  await shot(pp, 'phone-payments');
  tiny = await phoneProblems(pp);
  check('Payments fits a phone', tiny.length === 0, tiny.join('; '));
  // Material sizes a range's first box from a hidden copy of its text: at a
  // smaller size than the box, "From" was clipped to "Fro".
  const rangeFonts = await pp.evaluate(() => {
    const size = (selector) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element).fontSize : null;
    };
    return { box: size('.mat-date-range-input-inner'), copy: size('.mat-date-range-input-mirror'), select: size('.mat-mdc-select') };
  });
  check(
    'on a phone the range of days is measured at its own size (16 px), and the selects match it',
    rangeFonts.box === '16px' && rangeFonts.copy === '16px' && rangeFonts.select === '16px',
    JSON.stringify(rangeFonts),
  );
  await phone.close();

  // ── Replacing the key keeps the record (2026-12-24) ──────────────────────
  // The user: "changing paystack should not give a clean record, we should
  // have our own record to reconcile with." Key B is on another Paystack
  // account (the stand-in keeps books per key). Bola's checkout was opened on
  // key A and is still unpaid: she pays it after the change, and it is still
  // confirmed, through the kept key A, and recorded under key 1.
  const KEY_B = `sk_test_${randomBytes(24).toString('hex')}`;
  fake.keys.add(KEY_B);
  const { Chidi } = U.students;
  const hintOf = (key) => `sk_test_…${key.slice(-4)}`;
  /** Integer kobo as the console writes it: 517767 → "₦5,177.67". */
  const naira = (kobo) => `₦${String(Math.floor(kobo / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${String(kobo % 100).padStart(2, '0')}`;
  /** What went through a key: the total charged on each payment it completed. */
  const paidThrough = async (keyId) =>
    (await db.collection('transactions').find({ partner: A._id, paystackKey: keyId, status: 'COMPLETED' }).toArray()).reduce(
      (sum, tx) => sum + (tx.metadata?.totalChargedKobo ?? tx.amount),
      0,
    );
  const textOf = async (locator) => ((await locator.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  const keyList = paystack.locator('[data-testid="paystack-keys"]');
  const keyLine = (seq) => keyList.locator(`li[data-key-seq="${seq}"]`);
  await open(page, APP, '/billing', paystack);
  await keyLine(1).waitFor({ timeout: 30_000 });
  check(
    'Keys on record lists the one key, in use',
    (await keyList.locator('li').count()) === 1 && (await textOf(keyLine(1).locator('[data-testid="paystack-key-state"]'))) === 'In use',
  );
  await paystack.getByRole('button', { name: 'Replace key' }).click();
  const newKeyBox = paystack.locator('.ps__key');
  await newKeyBox.waitFor({ timeout: 10_000 });
  // The test API runs with the default hold (PARTNER_RETIRED_KEY_HOLD_DAYS unset).
  check(
    'the new-key box says the key it replaces stays on record, kept 30 days',
    /The key it replaces stays on record, and is kept for 30 days so payments students started on it are still confirmed\./.test(
      await textOf(paystack.locator('.ps__form')),
    ),
  );
  await newKeyBox.fill(KEY_B);
  await paystack.locator('.ps__form').getByRole('button', { name: 'Replace key' }).click();
  check('replacing says the old key stays on record', /Key replaced\. The old key stays on record\./.test(await toastText(page)));
  await dismissToasts(page);
  await soon(() => keyList.locator('li').count(), (n) => n === 2);
  const [key1, key2] = await db.collection('partnerpaystackkeys').find({ partner: A._id }).sort({ seq: 1 }).toArray();
  check(
    'both keys are on record: key 1 replaced, key 2 in use, on another Paystack account',
    key1?.inUse === false && Boolean(key1?.retiredAt) && key2?.inUse === true && key2?.sameAccountAsBefore === false,
    JSON.stringify([key1, key2].map((key) => key && [key.seq, key.inUse, key.sameAccountAsBefore])),
  );
  const keptUntil = dmy(new Date(key1.retiredAt.getTime() + 30 * 86_400_000 + 3_600_000).toISOString().slice(0, 10));
  check(
    'Keys on record: key 2 first, in use, on a different Paystack account from key 1',
    (await keyList.locator('li').first().getAttribute('data-key-seq')) === '2' &&
      (await textOf(keyLine(2).locator('.pk__mono'))) === hintOf(KEY_B) &&
      (await textOf(keyLine(2).locator('[data-testid="paystack-key-state"]'))) === 'In use' &&
      (await textOf(keyLine(2).locator('[data-testid="paystack-key-account"]'))) === 'On a different Paystack account from key 1.',
    await textOf(keyLine(2)),
  );
  check(
    `…then key 1, kept until ${keptUntil}`,
    (await textOf(keyLine(1).locator('.pk__mono'))) === hintOf(KEY_A) &&
      (await textOf(keyLine(1).locator('[data-testid="paystack-key-state"]'))) === `Kept until ${keptUntil}` &&
      /Replaced \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2} by /.test(await textOf(keyLine(1))),
    await textOf(keyLine(1)),
  );
  const tookBefore = `3 paid, ${naira(await paidThrough(key1._id))} · 1 waiting`;
  check(
    '…with what it took: Ada’s charge and the two dues paid, and Bola’s checkout waiting',
    (await textOf(keyLine(1).locator('[data-testid="paystack-key-payments"]'))) === tookBefore,
    `${await textOf(keyLine(1).locator('[data-testid="paystack-key-payments"]'))} ≠ ${tookBefore}`,
  );
  check('Bola’s open checkout names key 1', String((await db.collection('transactions').findOne({ ref: bolaRef }))?.paystackKey) === String(key1._id));

  // Bola pays the checkout she opened before the change.
  const askedBefore = fake.requests.length;
  pay(bolaRef);
  const lateHook = JSON.stringify({ event: 'charge.success', data: { reference: bolaRef, status: 'success', amount: 1 } });
  await call('POST', `/transactions/webhook/paystack/${A.id}`, { raw: lateHook, headers: { 'x-paystack-signature': hmac(KEY_A, lateHook) } });
  // The webhook, or the reconciler within a minute: either asks the payment's own key.
  const latePaid = await soon(() => db.collection('transactions').findOne({ ref: bolaRef }), (tx) => tx?.status === 'COMPLETED', 75_000);
  check('Bola’s payment, paid on key 1 after the change, is confirmed and recorded', latePaid?.status === 'COMPLETED' && String(latePaid?.paystackKey) === String(key1._id));
  check(
    '…having been asked of key 1’s Paystack account, the old one',
    fake.requests.slice(askedBefore).some((r) => r.key === KEY_A && r.method === 'GET' && r.path === `/transaction/verify/${bolaRef}`),
  );
  const bolaCounted = await soon(() => db.collection('billablestudents').findOne({ student: Bola._id, partner: A._id }), (row) => Boolean(row?.paidAt));
  check('…so her service charge reads paid, and she is not asked to pay it again', Boolean(bolaCounted?.paidAt));
  const chidiRef = await checkout(Chidi);
  const chidiTx = await db.collection('transactions').findOne({ ref: chidiRef });
  check(
    'a checkout opened after the change goes on key 2, the new account',
    String(chidiTx?.paystackKey) === String(key2._id) && booksFor(KEY_B).transactions.has(chidiRef) && !booksFor(KEY_A).transactions.has(chidiRef),
  );
  await open(page, APP, '/billing', keyLine(2));
  const tookAfter = `4 paid, ${naira(await paidThrough(key1._id))}`;
  await soon(() => textOf(keyLine(1).locator('[data-testid="paystack-key-payments"]')), (text) => text === tookAfter, 20_000);
  check(
    'Billing: key 1 now shows Bola’s payment among the 4 it took, nothing waiting',
    (await textOf(keyLine(1).locator('[data-testid="paystack-key-payments"]'))) === tookAfter,
    `${await textOf(keyLine(1).locator('[data-testid="paystack-key-payments"]'))} ≠ ${tookAfter}`,
  );
  check('…and key 2 Chidi’s checkout, waiting', (await textOf(keyLine(2).locator('[data-testid="paystack-key-payments"]'))) === '0 paid · 1 waiting');
  rules = await houseRules(page);
  check('Billing with two keys: house rules', rules.length === 0, rules.join('; '));

  // Payments, one key at a time.
  await keyLine(1).getByRole('link', { name: 'Payments through key 1' }).click();
  await page.getByRole('heading', { name: 'Payments', exact: true }).waitFor({ timeout: 30_000 });
  await soon(rowText, (text) => text.includes(adaRef) && text.includes(bolaRef) && !text.includes(chidiRef), 20_000);
  check(
    'Payments through key 1 opens Payments on key 1’s payments, the key in the address',
    new URL(page.url()).searchParams.get('key') === String(key1._id) && (await rowsOf.count()) === 2 && (await rowText()).includes(bolaRef),
    page.url(),
  );
  const keySelect = page.locator('mat-select[aria-labelledby~="py-key-label"]');
  // The filter names its key once the list of keys has loaded.
  await soon(() => textOf(keySelect), (text) => text.startsWith('Key 1'), 20_000);
  check('…the Paystack key filter showing key 1', (await textOf(keySelect)) === `Key 1 · ${hintOf(KEY_A)}`, await textOf(keySelect));
  const keyHeads = (await page.locator('.pt-table--cards thead th').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
  check('…with a Paystack key column before the reference', keyHeads.at(-2) === 'Paystack key' && keyHeads.at(-1) === 'Paystack reference', keyHeads.join(' | '));
  const keyCells = await Promise.all((await page.locator('.pt-table--cards tbody td.py__key').all()).map(textOf));
  check('…each row naming key 1', keyCells.length === 2 && keyCells.every((cell) => cell === `Key 1 ${hintOf(KEY_A)}`), keyCells.join(' | '));
  check('…and Bola’s, paid after the change, reads Paid', /Paid/.test(await rowsOf.filter({ hasText: bolaRef }).locator('.pt-chip').innerText()));
  await choose(page, 'py-key-label', `Key 2 · ${hintOf(KEY_B)} (in use)`);
  await soon(rowText, (text) => text.includes(chidiRef) && !text.includes(adaRef), 20_000);
  check(
    'choosing key 2 lists Chidi’s checkout alone, waiting',
    (await rowsOf.count()) === 1 && /Waiting/.test(await rowsOf.first().locator('.pt-chip').innerText()) && new URL(page.url()).searchParams.get('key') === String(key2._id),
    page.url(),
  );
  await choose(page, 'py-key-label', 'Every key');
  await soon(() => rowsOf.count(), (n) => n === 3, 20_000);
  check('Every key lists all three, and the address drops the key', (await rowsOf.count()) === 3 && !new URL(page.url()).searchParams.has('key'), page.url());
  rules = await houseRules(page);
  check('Payments with two keys: house rules', rules.length === 0, rules.join('; '));
  const [keyDownload] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.getByRole('button', { name: 'Download CSV' }).click()]);
  const keyCsv = readFileSync(await keyDownload.path(), 'utf8').split(/\r?\n/).filter(Boolean);
  const csvLine = (ref) => keyCsv.find((line) => line.includes(ref)) ?? '';
  check(
    'the CSV ends with the Paystack key and a note, and names each payment’s key',
    (keyCsv[0] ?? '').endsWith(',Paystack key,Note') &&
      csvLine(adaRef).includes(`${hintOf(KEY_A)} (key 1)`) &&
      csvLine(bolaRef).includes(`${hintOf(KEY_A)} (key 1)`) &&
      csvLine(chidiRef).includes(`${hintOf(KEY_B)} (key 2)`),
    keyCsv[0],
  );
  await open(page, APP, '/activity');
  check(
    'the partner’s Activity records the replacement: both keys, another account, and how long the old one is kept',
    await within(
      page.getByText(`Replaced the Paystack key (${hintOf(KEY_A)} → ${hintOf(KEY_B)}, another Paystack account). The old key is kept until ${keptUntil} to confirm payments started on it.`),
      30_000,
    ),
  );

  // ── Under the production policy (CSP and Trusted Types) ──────────────────
  if (CSP_APP) {
    const head = await fetch(`${CSP_APP}/billing`);
    check('the served build sends the policy', /require-trusted-types-for 'script'/.test(head.headers.get('content-security-policy') ?? ''));
    const cspCtx = await newBrowser(browser);
    await cspCtx.addInitScript(() => {
      window.__violations = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const cp = await newPage(cspCtx, 'csp');
    const cspConsole = [];
    cp.on('console', (msg) => {
      if (/Content Security Policy|Trusted Type|TrustedHTML|TrustedScript/i.test(msg.text())) cspConsole.push(msg.text());
    });
    await signIn(cp, CSP_APP, OWNER);
    await cp.getByRole('link', { name: 'Billing', exact: true }).click();
    await cp.locator('.cc__totals').waitFor({ timeout: 30_000 });
    await cp.locator('[data-testid="paystack-keys"] li[data-key-seq="1"]').waitFor({ timeout: 30_000 });
    await cp.locator('section[aria-labelledby="bl-own"]').getByRole('button', { name: 'Add a period' }).click();
    await cp.locator('form.pd .pd__amount').waitFor({ timeout: 15_000 });
    await cp.locator('form.pd mat-datepicker-toggle button').click();
    await cp.locator('.mat-datepicker-content').waitFor({ timeout: 10_000 });
    await cp.keyboard.press('Escape');
    await gone(cp.locator('.mat-datepicker-content'));
    await cp.locator('form.pd').getByRole('button', { name: 'Cancel' }).click();
    await gone(cp.locator('form.pd'));
    await cp.getByRole('link', { name: 'Payments', exact: true }).click();
    await cp.locator('.pt-table--cards tbody tr').first().waitFor({ timeout: 30_000 });
    await cp.locator('mat-select[aria-labelledby~="py-status-label"]').click();
    await cp.locator('mat-option').first().waitFor({ timeout: 10_000 });
    await cp.keyboard.press('Escape');
    await gone(cp.locator('.cdk-overlay-pane mat-option'));
    await cp.locator('mat-select[aria-labelledby~="py-key-label"]').click();
    await cp.locator('mat-option').first().waitFor({ timeout: 10_000 });
    await cp.keyboard.press('Escape');
    const violations = await cp.evaluate(() => window.__violations ?? []);
    check(
      'under the policy: Billing (its keys on record), the dialog, the calendar and Payments (its key filter) break no rule',
      violations.length === 0 && cspConsole.length === 0,
      [...violations, ...cspConsole].slice(0, 3).join(' | '),
    );
    await cspCtx.close();
  }

  // ── Where requests went ──────────────────────────────────────────────────
  const consoleOrigins = new Set([new URL(APP).origin, ...(CSP_APP ? [new URL(CSP_APP).origin] : [])]);
  const elsewhere = seen.filter((r) => !/^(data|blob):/.test(r.url) && !consoleOrigins.has(new URL(r.url).origin) && !r.url.startsWith(`${DEV_API}/`));
  check('the console talks to nothing but itself and the API', elsewhere.length === 0, [...new Set(elsewhere.map((r) => new URL(r.url).origin))].join(', '));
  const leaked = seen.filter((r) => r.auth && !r.url.startsWith(`${DEV_API}/`));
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
  await db.collection('notifications').deleteMany({ 'meta.partnerId': { $in: partnerIds.map(String) } });
  await db.collection('accountdevices').deleteMany({ kind: 'PARTNER', account: { $in: made.users } });
  await db.collection('signinchallenges').deleteMany({ kind: 'PARTNER', account: { $in: made.users } });
  await db.collection('partnerusers').deleteMany({ _id: { $in: made.users } });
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
    (await db.collection('schools').countDocuments({ _id: { $in: made.schools } })) +
    (await db.collection('transactions').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('billablestudents').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('partnerpayouts').countDocuments({ partner: { $in: partnerIds } })) +
    (await db.collection('accounts').countDocuments({ _id: { $in: made.accounts } }));
  check('cleaned up: the partner, its university, its payout accounts, its payments and its counts', left === 0);
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
