/**
 * A code on new devices, in the browser (the user, 2026-12-20). Drives the
 * four apps against a TEST server with the device check ON:
 *
 *  - staff, student, management and admin: the right password on a fresh
 *    browser shows "Check your email" instead of signing in; a wrong code
 *    says so under the box; the code from the email opens the session;
 *  - the resend button waits out its minute ("New code in … s");
 *  - each app's Devices card lists this browser as "This device";
 *  - Remove on one browser signs the other out on its next page;
 *  - the remembered browser signs in again with no code;
 *  - the code step on a phone: no sideways scroll;
 *  - brand rules on the step and the card (nothing above 500, no green).
 *
 * Every API call the apps make to :3000 is sent to DCU_API. Codes are read
 * from that server's log (it must run with EMAIL_DELIVERY=log). Setup uses
 * DCU_PLAIN_API, a server on the same database with DEVICE_CHECK=off.
 * Puts back what it touches; refuses a database without "e2e" or "test".
 *
 *   DCU_API=http://localhost:3101 DCU_API_LOG=<its log> \
 *   DCU_PLAIN_API=http://localhost:3100 npm run test:device-code-ui
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const API = process.env.DCU_API ?? 'http://localhost:3101';
const PLAIN_API = process.env.DCU_PLAIN_API ?? 'http://localhost:3100';
const LOG = process.env.DCU_API_LOG;
const DB = process.env.DCU_DB ?? 'AchevaDB_e2e';
const PASSWORD = process.env.DCU_PASSWORD ?? 'Password8@';
const APPS = {
  staff: process.env.DCU_STAFF ?? 'http://localhost:4200',
  student: process.env.DCU_STUDENT_APP ?? 'http://localhost:4201',
  management: process.env.DCU_MGMT ?? 'http://localhost:4400',
  admin: process.env.DCU_ADMIN ?? 'http://localhost:4300',
};
const ACCOUNTS = {
  staff: process.env.DCU_LECTURER ?? 'e2e.cc.lect79610@futo.edu.ng',
  student: process.env.DCU_STUDENT ?? 'sim.phy400.1@acheva.sim',
  admin: process.env.DCU_ADMIN_EMAIL ?? 'members@acheva.app',
  management: `device.ui.${Date.now().toString(36)}@example.com`, // a DVC made for the run
};
const SHOTS = new URL('../screenshots/device-code/', import.meta.url).pathname;

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}
if (!LOG) {
  console.error('Set DCU_API_LOG to the log of the server at DCU_API (it must run with EMAIL_DELIVERY=log).');
  process.exit(2);
}
mkdirSync(SHOTS, { recursive: true });

const mongoose = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url))('mongoose');
const env = readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url), 'utf8');
const uri = env
  .match(/^DATABASE_URI=(.*)$/m)[1]
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);

let checks = 0;
let failures = 0;
const check = (name, pass, detail = '') => {
  checks += 1;
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const call = async (method, path, { token, body, base = PLAIN_API } = {}) => {
  const r = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await r.json().catch(() => null);
  return { status: r.status, data: json?.data, message: json?.message };
};

const logSize = () => statSync(LOG).size;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The newest code the server logged for this email after `offset`. */
async function codeFromLog(email, offset) {
  const pattern = new RegExp(`sign-in code for ${escape(email)}: (\\d{6})`, 'gi');
  for (let i = 0; i < 60; i += 1) {
    const found = [...readFileSync(LOG).subarray(offset).toString('utf8').matchAll(pattern)];
    if (found.length) return found.at(-1)[1];
    await sleep(250);
  }
  return null;
}

/** A fresh browser — a new device to Acheva — whose :3000 calls reach the test API. */
async function newContext(browser, viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({ viewport });
  await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
    route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
  );
  return ctx;
}

const LOGIN_PATH = { staff: '/auth/login', student: '/auth/login', management: '/login', admin: '/login' };
const DEVICES_PATH = { staff: '/profile', student: '/settings/security', management: '/profile', admin: '/settings' };

async function submitPassword(page, app) {
  await page.goto(`${APPS[app]}${LOGIN_PATH[app]}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.locator('input[formcontrolname="email"]').fill(ACCOUNTS[app]);
  await page.locator('input[formcontrolname="password"]').fill(PASSWORD);
  if (app === 'staff' || app === 'student') {
    await page.locator('app-button button').first().click();
  } else {
    await page.locator('button[type="submit"]').click();
  }
}

/** Font weights above 500 and green colours inside a selector. */
async function brandProblems(page, selector) {
  return page.evaluate((sel) => {
    const problems = [];
    const green = (value) => {
      const m = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (!m) return false;
      const [r, g, b] = m.slice(1).map(Number);
      return g > 120 && g > r + 40 && g > b + 20;
    };
    for (const root of document.querySelectorAll(sel)) {
      for (const el of [root, ...root.querySelectorAll('*')]) {
        const style = getComputedStyle(el);
        if (!el.getClientRects().length) continue;
        if (Number(style.fontWeight) > 500 && el.textContent.trim()) problems.push(`weight ${style.fontWeight}: ${el.textContent.trim().slice(0, 30)}`);
        for (const prop of ['color', 'backgroundColor', 'borderTopColor']) {
          if (green(style[prop])) problems.push(`${prop} ${style[prop]} on ${el.tagName.toLowerCase()}`);
        }
      }
    }
    return [...new Set(problems)].slice(0, 5);
  }, selector);
}

const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/**
 * Password, then the code step: a wrong code is refused on the page, the
 * right one signs in. Returns the page signed in.
 */
async function signInWithCode(browser, app, { viewport, wrongCodeFirst = false, shot } = {}) {
  const ctx = await newContext(browser, viewport);
  const page = await ctx.newPage();
  const offset = logSize();
  await submitPassword(page, app);
  const step = page.locator('app-device-code-step');
  const shown = await step.waitFor({ timeout: 20_000 }).then(() => true, () => false);
  check(`${app}: a new browser is asked for the emailed code`, shown, shown ? '' : page.url());
  if (!shown) return { ctx, page, signedIn: false };
  const code = await codeFromLog(ACCOUNTS[app], offset);
  check(`${app}: the code was emailed`, !!code);
  if (shot) await page.screenshot({ path: `${SHOTS}${shot}.png`, fullPage: true });

  if (wrongCodeFirst) {
    const wrong = code === '000000' ? '111111' : '000000';
    await page.locator('input[name="deviceCode"]').fill(wrong);
    await step.locator('button', { hasText: 'Continue' }).click();
    const error = step.locator('[role="alert"]');
    const said = await error.waitFor({ timeout: 10_000 }).then(() => error.innerText(), () => '');
    check(`${app}: a wrong code is refused under the box`, /isn't right|tries? left|not right/i.test(said), said);
    const waiting = await step.getByText(/New code in \d+ s/).isVisible();
    check(`${app}: "Send a new code" waits out its minute`, waiting);
  }
  await page.locator('input[name="deviceCode"]').fill(code ?? '');
  await step.locator('button', { hasText: 'Continue' }).click();
  const left = await page
    .waitForURL((url) => !/\/(auth\/)?login/.test(url.pathname), { timeout: 20_000 })
    .then(() => true, () => false);
  check(`${app}: the right code signs in`, left, page.url());
  return { ctx, page, signedIn: left };
}

async function openDevices(page, app) {
  await page.goto(`${APPS[app]}${DEVICES_PATH[app]}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const card = page.locator('app-devices-card');
  await card.locator('ul').first().waitFor({ timeout: 20_000 }).catch(() => undefined);
  return card;
}

// ── Setup ──────────────────────────────────────────────────────────────────

await mongoose.connect(uri);
const db = mongoose.connection;
const Students = db.collection('students');
const Lecturers = db.collection('lecturers');
const Admins = db.collection('admins');
const Managers = db.collection('managementusers');
const Invites = db.collection('managementinvites');
const Devices = db.collection('accountdevices');
const Challenges = db.collection('signinchallenges');

const DETAIL_FIELDS = ['sex', 'dateOfBirth', 'nationality', 'stateOfOrigin', 'modeOfEntry', 'programmeOption', 'programmeOptionId'];
const studentDoc = await Students.findOne({ email: ACCOUNTS.student });
const lecturerDoc = await Lecturers.findOne({ email: ACCOUNTS.staff });
const adminDoc = await Admins.findOne({ email: ACCOUNTS.admin });
for (const [name, row] of [['student', studentDoc], ['lecturer', lecturerDoc], ['admin', adminDoc]]) {
  if (!row) {
    console.error(`No ${name} for this run on ${DB}.`);
    process.exit(2);
  }
}
const restore = [
  [Students, studentDoc._id, { refreshTokens: studentDoc.refreshTokens ?? [], revokedDevices: studentDoc.revokedDevices ?? [], ...Object.fromEntries(DETAIL_FIELDS.map((f) => [f, studentDoc[f] ?? null])) }],
  [Lecturers, lecturerDoc._id, { refreshTokens: lecturerDoc.refreshTokens ?? [], revokedDevices: lecturerDoc.revokedDevices ?? [], role: lecturerDoc.role, otherRoles: lecturerDoc.otherRoles ?? [] }],
  [Admins, adminDoc._id, { refreshTokens: adminDoc.refreshTokens ?? [], revokedDevices: adminDoc.revokedDevices ?? [] }],
];
const accountIds = [studentDoc._id, lecturerDoc._id, adminDoc._id];
const devicesBefore = await Devices.find({ account: { $in: accountIds } }).toArray();
let dvcId = null;
const browser = await chromium.launch();

try {
  // The student portal holds a student without transcript details on /details.
  const studentSession = await call('POST', '/auth/students/signin', { body: { email: ACCOUNTS.student, password: PASSWORD } });
  const details = await call('GET', '/students/me/details', { token: studentSession.data?.accessToken });
  if (details.data?.required) {
    const filled = await call('PATCH', '/students/me/details', {
      token: studentSession.data?.accessToken,
      body: {
        sex: 'FEMALE',
        dateOfBirth: '2005-03-14',
        nationality: 'Nigerian',
        stateOfOrigin: 'Imo',
        modeOfEntry: 'UTME',
        ...(details.data.options?.length ? { programmeOptionId: details.data.options[0]._id ?? details.data.options[0].id } : {}),
      },
    });
    check('setup: the student’s transcript details are filled in for the run', filled.status === 200, `${filled.status} ${filled.message ?? ''}`);
  }

  // A DVC for the management portal, signed up on ANOTHER browser key so the
  // run's browser is new to the account.
  const adminSession = await call('POST', '/auth/admins/login', { body: { email: ACCOUNTS.admin, password: PASSWORD } });
  const invite = await call('POST', '/management/admin/invites', {
    token: adminSession.data?.accessToken,
    body: { school: String(lecturerDoc.school), office: 'DVC', email: ACCOUNTS.management },
  });
  const inviteToken = new URL(invite.data?.inviteLink || 'http://x/?token=').searchParams.get('token');
  const registered = await call('POST', '/auth/management/register', {
    body: {
      token: inviteToken,
      email: ACCOUNTS.management,
      titles: ['Prof.'],
      firstname: 'Device',
      lastname: 'Check',
      password: PASSWORD,
      confirmPassword: PASSWORD,
      deviceKey: randomBytes(32).toString('base64url'),
    },
  });
  check('setup: a DVC for the management portal', registered.status === 201, `${invite.status} ${registered.status} ${registered.message ?? ''}`);
  dvcId = (await Managers.findOne({ email: ACCOUNTS.management }))?._id ?? null;

  // ── Every app: the step, a wrong code, the right one, the Devices card ────
  const desktops = {};
  for (const app of ['staff', 'student', 'management', 'admin']) {
    const run = await signInWithCode(browser, app, { wrongCodeFirst: true, shot: `${app}-code-step` });
    desktops[app] = run;
    if (!run.signedIn) continue;
    const card = await openDevices(run.page, app);
    const current = card.locator('li', { hasText: 'This device' });
    const listed = await current.first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
    check(`${app}: Devices lists this browser as "This device"`, listed);
    const standing = listed ? await current.first().innerText() : '';
    check(`${app}: …remembered, and in use now`, /Remembered/.test(standing) && /in use now/.test(standing), standing.replace(/\s+/g, ' '));
    const problems = await brandProblems(run.page, 'app-devices-card');
    check(`${app}: the Devices card keeps to the brand`, problems.length === 0, problems.join('; '));
    await card.scrollIntoViewIfNeeded().catch(() => undefined);
    await run.page.screenshot({ path: `${SHOTS}${app}-devices.png`, fullPage: true });
  }

  // Brand rules on the step itself, on a phone, for each app.
  for (const app of ['staff', 'student', 'management', 'admin']) {
    const ctx = await newContext(browser, { width: 390, height: 844 });
    const page = await ctx.newPage();
    await submitPassword(page, app);
    const shown = await page.locator('app-device-code-step').waitFor({ timeout: 20_000 }).then(() => true, () => false);
    check(`${app} (phone): the code step shows`, shown);
    if (shown) {
      const over = await sideways(page);
      check(`${app} (phone): no sideways scroll`, over <= 1, `${over}px`);
      const problems = await brandProblems(page, 'app-device-code-step');
      check(`${app}: the code step keeps to the brand`, problems.length === 0, problems.join('; '));
      const back = page.locator('app-device-code-step button', { hasText: 'Back to sign in' });
      const box = await back.boundingBox();
      check(`${app} (phone): "Back to sign in" is a 44 px target`, !!box && box.height >= 43, box ? `${Math.round(box.height)}px` : 'none');
      await page.screenshot({ path: `${SHOTS}${app}-code-step-phone.png`, fullPage: true });
      await back.click();
      const form = await page.locator('input[formcontrolname="password"]').waitFor({ timeout: 5_000 }).then(() => true, () => false);
      check(`${app} (phone): "Back to sign in" returns to the form`, form);
    }
    await ctx.close();
  }

  // ── Remove: one browser signs the other out at once (every app) ──────────
  const LOGIN_URL = { staff: /\/auth\/login/, student: /\/auth\/login/, management: /^\/login/, admin: /^\/login/ };
  for (const app of ['staff', 'student', 'management', 'admin']) {
    const laptop = desktops[app];
    if (!laptop?.signedIn) continue;
    const phone = await signInWithCode(browser, app, { viewport: { width: 390, height: 844 } });
    if (phone.signedIn) {
      const card = await openDevices(laptop.page, app);
      const others = () => card.locator('li', { hasNotText: 'This device' });
      const shownOther = await others().first().waitFor({ timeout: 15_000 }).then(() => true, () => false);
      check(`${app}: the laptop lists the phone too`, shownOther);
      if (shownOther) {
        // The run's DVC also has the browser it signed up on: count down by one.
        const before = await others().count();
        await others().first().locator('button', { hasText: 'Remove' }).click();
        const dialog = laptop.page.locator('mat-dialog-container');
        await dialog.waitFor({ timeout: 10_000 });
        if (app === 'staff') await laptop.page.screenshot({ path: `${SHOTS}staff-remove-confirm.png` });
        await dialog.locator('button').filter({ hasText: /yes|remove|confirm|continue/i }).last().click();
        let left = await others().count();
        for (let i = 0; i < 40 && left >= before; i += 1) {
          await sleep(250);
          left = await others().count();
        }
        check(`${app}: Remove takes the phone off the list`, left === before - 1, `${before} → ${left}`);
        await phone.page.goto(`${APPS[app]}/dashboard`, { waitUntil: 'domcontentloaded' });
        const out = await phone.page
          .waitForURL((url) => LOGIN_URL[app].test(url.pathname), { timeout: 20_000 })
          .then(() => true, () => false);
        check(`${app}: …and the phone is signed out on its next page`, out, phone.page.url());
      }
    }
    await phone.ctx.close();
  }

  // The staff laptop was remembered: signing out and in again needs no code.
  const laptop = desktops.staff;
  if (laptop?.signedIn) {
    await laptop.page.evaluate(() => {
      for (const key of Object.keys(localStorage)) if (key !== 'acheva-device-key') localStorage.removeItem(key);
    });
    const offset = logSize();
    await submitPassword(laptop.page, 'staff');
    const straightIn = await laptop.page
      .waitForURL((url) => !/\/auth\/login/.test(url.pathname), { timeout: 20_000 })
      .then(() => true, () => false);
    const codeAsked = await laptop.page.locator('app-device-code-step').isVisible().catch(() => false);
    await sleep(1000);
    const mailed = new RegExp(`sign-in code for ${escape(ACCOUNTS.staff)}`, 'i').test(readFileSync(LOG).subarray(offset).toString('utf8'));
    check('staff: a remembered browser signs in again with no code', straightIn && !codeAsked && !mailed, laptop.page.url());
  }
} catch (error) {
  failures += 1;
  console.error('FAIL  the run stopped:', error);
} finally {
  await browser.close().catch(() => undefined);
  for (const [model, id, fields] of restore) await model.updateOne({ _id: id }, { $set: fields });
  await Devices.deleteMany({ account: { $in: accountIds } });
  if (devicesBefore.length) await Devices.insertMany(devicesBefore);
  await Challenges.deleteMany({ account: { $in: [...accountIds, ...(dvcId ? [dvcId] : [])] } }).catch(() => undefined);
  if (dvcId) {
    await Devices.deleteMany({ account: dvcId });
    await Managers.deleteOne({ _id: dvcId });
  }
  await Invites.deleteMany({ email: ACCOUNTS.management });
  await mongoose.disconnect();
  console.log(`\n${checks - failures}/${checks} checks passed. Screenshots: ${SHOTS}`);
  process.exit(failures ? 1 : 0);
}
