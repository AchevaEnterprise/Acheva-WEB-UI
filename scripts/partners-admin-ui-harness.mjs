/**
 * Acheva's side of white-label in a browser: the admin console's Partners
 * page (the user, 2026-12-21). An admin sets a partner up through the dialog,
 * then runs it from its page: details, "Powered by Acheva", the feature
 * ceiling and its cascade, lending a university and taking it back,
 * closing one (its data exported, the ZIP downloaded, prepared again,
 * reopened), the team (an invite, a withdrawal, the owner switched off and
 * on), addresses, and the partner's standing, ending with a suspension
 * that decides each of its universities and whose reason the partner's
 * team reads. Phones, the house rules and crafted addresses too.
 *
 *   PA_API=http://localhost:3100 PA_API_LOG=<that server's log> \
 *   PA_ADMIN_APP=http://localhost:4300 npm run test:partners-admin-ui
 *
 * The server needs EMAIL_DELIVERY=log (invite links are read from its log),
 * STORAGE_DRIVER=local (exports are written under acheva-nestjs's
 * .storage-local) and DEVICE_CHECK=off. The console's :3000 calls are
 * rerouted to it. The run refuses :3000 and any database whose name lacks
 * "e2e" or "test". It closes only universities it stages itself, never a
 * real one (closing signs everyone there out), and removes everything it
 * made, stored exports included.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';

const API = (process.env.PA_API ?? 'http://localhost:3100').replace(/\/+$/, '');
const LOG = process.env.PA_API_LOG;
const APP = (process.env.PA_ADMIN_APP ?? 'http://localhost:4300').replace(/\/+$/, '');
const DB = process.env.PA_DB ?? 'AchevaDB_e2e';
const ADMIN = process.env.PA_ADMIN ?? 'members@acheva.app';
const ADMIN_PASSWORD = process.env.PA_ADMIN_PASSWORD ?? 'Password8@';
const OUT = process.env.PA_OUT ?? 'screenshots/partners-admin';
const STAMP = Date.now().toString(36);
const DOMAIN = 'e2e.acheva.test';
const SECOND_DOMAIN = 'harness.acheva.test';
const NAME = `Admin Harness ${STAMP}`;
const SLUG = `pa-${STAMP}`;
const OWNER = `pa.owner.${STAMP}@${DOMAIN}`;
const MEMBER = `pa.member.${STAMP}@${SECOND_DOMAIN}`;
const OWNER_PASSWORD = 'Partner-Admin-UI-7q!';
const REASON = 'Invoice 7 is overdue.';
const CLOSE_REASON = 'Its contract with Brightpath ended.';
const STORAGE_DIR = fileURLToPath(new URL(`../../acheva-nestjs/${process.env.STORAGE_LOCAL_DIR ?? '.storage-local'}/`, import.meta.url));
const HOST = `portal.${SLUG}.test`;
const DEV_API = 'http://localhost:3000';
const DESKTOP = { width: 1440, height: 1000 };
const PHONE = { width: 390, height: 844 };

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}". Use a test database.`);
  process.exit(2);
}
if (API === DEV_API) {
  console.error('Refusing to run against :3000, the dev API on the dev database. Start a test API (PA_API).');
  process.exit(2);
}
if (!LOG) {
  console.error('Set PA_API_LOG to the log of the server at PA_API (EMAIL_DELIVERY=log).');
  process.exit(2);
}

const nest = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url));
const mongoose = nest('mongoose');
const env = readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url), 'utf8');
const uri = env
  .match(/^DATABASE_URI=(.*)$/m)[1]
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);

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
  return { status: res.status, data: json.data, message, code: json.code ?? json.data?.code };
}

const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');
const logSize = () => statSync(LOG).size;
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The invite link the server wrote to its log for this address, after `offset`. */
async function inviteLink(email, offset) {
  const pattern = new RegExp(`partner invite for ${escapeRe(email)}: (\\S+)`, 'gi');
  for (let i = 0; i < 60; i += 1) {
    const found = [...plain(readFileSync(LOG).subarray(offset).toString('utf8')).matchAll(pattern)];
    if (found.length) return found.at(-1)[1];
    await sleep(250);
  }
  return null;
}

/** The same rule as the page's `slugFrom` (partner-rules.ts). */
const slugFrom = (name) =>
  name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .slice(0, 30)
    .replace(/-+$/, '');

/** The API's `withoutEndStop`: a reason quoted mid-sentence loses its full stop. */
const withoutEndStop = (value) => value.trim().replace(/[\s.!?…]+$/u, '');

/** The name the console gives a downloaded export (partner-exports.ts `fileName`). */
const exportSlug = (name) =>
  name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'university';

/** Each entry of a ZIP, inflated, its CRC checked: a minimal reader. */
function readZip(buffer) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65_557); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('no end-of-central-directory record');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const entries = [];
  for (let n = 0; n < count; n += 1) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error(`bad central header ${n}`);
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const packed = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(start, start + packed);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    entries.push({ name, data, crcOk: (crc32(data) >>> 0) === crc });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

// ── Browsers ────────────────────────────────────────────────────────────────

const pageErrors = [];
const requests = [];

async function newContext(browser, seed, { viewport = DESKTOP, phone = false } = {}) {
  const ctx = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1 });
  const ip = address();
  await ctx.route(/^http:\/\/localhost:3000\//, (route) => {
    const request = route.request();
    return route.continue({ url: request.url().replace(DEV_API, API), headers: { ...request.headers(), 'x-forwarded-for': ip } });
  });
  await ctx.addInitScript(seed.script, seed.args);
  ctx.on('page', (page) => {
    page.on('pageerror', (err) => pageErrors.push(err.message.slice(0, 300)));
    page.on('request', (req) => requests.push({ method: req.method(), url: req.url() }));
  });
  return ctx;
}

async function open(page, path, ready) {
  await page.goto(`${APP}${path}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  if (ready) await ready.first().waitFor({ timeout: 60_000 });
}

/**
 * A waiter that may never be awaited: when a step fails first, the waiter
 * rejects once the browser closes in `finally`, and an unhandled rejection
 * ends Node mid-clean-up (a run on 2026-12-22 left a closed university and
 * its partner behind that way). Awaiting it still throws as usual.
 */
const settled = (promise) => {
  promise.catch(() => undefined);
  return promise;
};

/** Waits for the next answer to `method path` (path matched as a prefix, any host). */
const answer = (page, method, path) =>
  settled(
    page.waitForResponse((res) => res.request().method() === method && new URL(res.url()).pathname.startsWith(path), {
      timeout: 60_000,
    }),
  );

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
const text = async (locator) => ((await locator.first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();

/**
 * Waits up to `ms` for `read()` to give `want` (a value, or a RegExp for
 * text). A page updates a frame after the event that changed it, so a read
 * straight after an action can see the page as it was.
 */
async function soon(read, want, ms = 8_000) {
  const ok = (value) => (want instanceof RegExp ? want.test(String(value)) : value === want);
  const end = Date.now() + ms;
  let value = await read();
  while (!ok(value) && Date.now() < end) {
    await sleep(50);
    value = await read();
  }
  return { ok: ok(value), value: String(value) };
}
const valueSoon = (locator, want, ms) => soon(() => locator.first().inputValue().catch(() => ''), want, ms);
const textSoon = (locator, want, ms) => soon(() => text(locator), want, ms);
const disabledSoon = (locator, want = true, ms) => soon(() => locator.first().isDisabled().catch(() => !want), want, ms);
const checkedSoon = (locator, want = true, ms) => soon(() => locator.first().isChecked().catch(() => !want), want, ms);
/** `check` for a reading from `soon`. */
const expectSoon = async (name, reading) => {
  const { ok, value } = await reading;
  check(name, ok, value);
};
/** Two frames: Angular's zoneless scheduler has run by then (it races a timeout and a frame). */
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
  await frames(page);
  return dialog;
}

/** Picks `option` in the mat-select `select` (a locator), once its panel opens. */
async function pick(page, select, option) {
  await select.click();
  const choice = page.locator('mat-option', { hasText: option }).first();
  await choice.waitFor({ timeout: 15_000 });
  await choice.click();
  await page.locator('.cdk-overlay-pane mat-option').first().waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
}

/**
 * The house rules on what is visible inside `root`: no text heavier than
 * 500, no green, every text button with an edge: a border, or a solid fill
 * that is not white (a filled button already looks like one). A switch and
 * a tab are not text buttons (the user's rule, 2026-12-09). The brand
 * card's swatches draw the partner's own colours.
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
        if (!el.closest('.pdp__colour') && (green(style.color) || green(style.backgroundColor))) {
          problems.push(`green on <${el.tagName.toLowerCase()} class="${el.className}">`);
        }
        const tabOrSwitch = ['switch', 'tab'].includes(el.getAttribute('role') ?? '') || el.classList.contains('adm-tab');
        if (el.tagName === 'BUTTON' && !tabOrSwitch && el.textContent.trim()) {
          const fill = style.backgroundColor.match(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?/);
          const filled = !!fill && Number(fill[4] ?? 1) > 0 && !(Number(fill[1]) > 240 && Number(fill[2]) > 240 && Number(fill[3]) > 240);
          const bordered = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none';
          if (!bordered && !filled) {
            problems.push(`button without a border: "${el.textContent.trim().slice(0, 30)}"`);
          }
          if (Number(style.fontWeight) > 400) problems.push(`button label weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
        }
      }
    }
    return [...new Set(problems)].slice(0, 6);
  }, root);
}

/** On a phone: no sideways scrolling, and nothing to tap under 32 px. */
async function phoneProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`scrolls sideways: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    for (const el of document.querySelectorAll('main button, main a[href], main input:not([type=hidden]), main [role=switch]')) {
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
    return [...new Set(problems)].slice(0, 6);
  });
}

/**
 * A picture of the whole page. Finite animations (a dialog opening) finish
 * first; the skeleton's shimmer never does, so it is left out. The console
 * scrolls inside `main`, not the document, so a full-page capture would
 * stitch the frame mid-page: the window is made as tall as the content
 * instead, then put back.
 */
const shot = async (page, name) => {
  mkdirSync(OUT, { recursive: true });
  await page.evaluate(() =>
    Promise.race([
      Promise.all(
        document
          .getAnimations()
          .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
          .map((animation) => animation.finished.catch(() => undefined)),
      ),
      new Promise((resolve) => setTimeout(resolve, 5_000)),
    ]),
  );
  const size = page.viewportSize();
  // A desktop scrolls the document (the sidebar is sticky); a phone scrolls
  // `main` between its top bar and tabs. Whichever is taller.
  const tall = await page.evaluate(() => {
    const main = document.querySelector('main.shell__content, main.m-shell__content');
    if (!main || document.querySelector('mat-dialog-container')) return window.innerHeight;
    const box = main.getBoundingClientRect();
    const inner = box.top + main.scrollHeight + Math.max(0, window.innerHeight - box.bottom);
    return Math.ceil(Math.max(document.documentElement.scrollHeight, inner));
  });
  const grow = size && tall > size.height;
  if (grow) {
    await page.setViewportSize({ width: size.width, height: Math.min(tall, 8_000) });
    await frames(page);
  }
  await page.screenshot({ path: `${OUT}/${name}.png` });
  if (grow) await page.setViewportSize(size);
};

// ── The run ─────────────────────────────────────────────────────────────────

await mongoose.connect(uri);
const db = mongoose.connection.db;
const { ObjectId } = mongoose.Types;
const made = { partners: [], users: [] };
/** The universities this run makes. Never a real one: closing signs everyone there out. */
const staged = { schools: [], faculties: [], departments: [], students: [], lecturers: [] };
const bcrypt = nest('bcryptjs');
let browser;

/** A university with a faculty, a department, one student and one member of staff. */
async function stageUniversity(name, partnerId) {
  const now = new Date();
  const tag = `${STAMP}${staged.schools.length + 1}`.toUpperCase();
  const password = await bcrypt.hash('Staged-Account-9z!', 4);
  const school = { _id: new ObjectId(), name, acronym: `PA${tag.slice(-4)}`, isActive: true, partner: partnerId, createdAt: now, updatedAt: now };
  await db.collection('schools').insertOne(school);
  staged.schools.push(school._id);
  const facultyId = new ObjectId();
  await db.collection('faculties').insertOne({ _id: facultyId, name: `Faculty of Staging ${tag}`, school: school._id, createdAt: now, updatedAt: now });
  staged.faculties.push(facultyId);
  const departmentId = new ObjectId();
  await db.collection('departments').insertOne({ _id: departmentId, name: `Department of Staging ${tag}`, faculty: facultyId, levelCount: 4, createdAt: now, updatedAt: now });
  staged.departments.push(departmentId);
  const registrationNumber = `PA${tag}`;
  const studentId = new ObjectId();
  await db.collection('students').insertOne({
    _id: studentId, firstname: 'Ada', lastname: 'Staged', email: `pa.student.${tag.toLowerCase()}@${DOMAIN}`, password,
    registrationNumber, school: school._id, faculty: facultyId, department: departmentId, level: '100', admissionYear: 2025,
    accountType: 'STUDENT', emailVerified: true, isActive: true, refreshTokens: [`staged-refresh-${tag}`], createdAt: now, updatedAt: now,
  });
  staged.students.push(studentId);
  const lecturerId = new ObjectId();
  await db.collection('lecturers').insertOne({
    _id: lecturerId, firstname: 'Obi', lastname: 'Staged', email: `pa.staff.${tag.toLowerCase()}@${DOMAIN}`, password,
    school: school._id, faculty: facultyId, department: departmentId, role: 'LECTURER', otherRoles: [], accessLevel: 'LECTURER',
    accountType: 'LECTURER', emailVerified: true, isActive: true, refreshTokens: [`staged-refresh-staff-${tag}`], createdAt: now, updatedAt: now,
  });
  staged.lecturers.push(lecturerId);
  return { ...school, registrationNumber, studentId, lecturerId };
}

/** Whether the closure cleared the stored sessions of everyone at `school`. */
async function sessionsCleared(school) {
  const student = await db.collection('students').findOne({ _id: school.studentId });
  const lecturer = await db.collection('lecturers').findOne({ _id: school.lecturerId });
  return !student?.refreshTokens?.length && !lecturer?.refreshTokens?.length;
}

/** "2026-12-22" for a moment, in this machine's time, as the console names the file. */
const localDay = (value) => {
  const at = new Date(value);
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
};
/** "22/12/2026", as the console prints a day. */
const printedDay = (value) => {
  const at = new Date(value);
  return `${String(at.getDate()).padStart(2, '0')}/${String(at.getMonth() + 1).padStart(2, '0')}/${at.getFullYear()}`;
};

try {
  const adminSession = await call('POST', '/auth/admins/login', {
    body: { email: ADMIN, password: ADMIN_PASSWORD, deviceKey: randomBytes(32).toString('base64url') },
  });
  if (adminSession.status >= 300) throw new Error(`admin sign-in → ${adminSession.status} ${adminSession.message}`);
  const { accessToken: admin, refreshToken: adminRefresh, ...adminAccount } = adminSession.data;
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
    args: [admin, adminRefresh ?? '', JSON.stringify(adminAccount)],
  };

  const acheva = await db.collection('partners').findOne({ isDefault: true });
  if (!acheva) throw new Error("Acheva's own partner is missing: start the API once so its migration runs.");
  // A university of Acheva's own, made for the run, to lend, close and reopen.
  const school = await stageUniversity(`Admin Harness University ${STAMP}`, acheva._id);

  let prefix;
  do {
    prefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
  } while (prefix === 'ACV' || (await db.collection('partners').findOne({ serialPrefix: prefix })));

  browser = await chromium.launch();
  const ctx = await newContext(browser, seed);
  const page = await ctx.newPage();

  // ── The list and the menu ─────────────────────────────────────────────────
  await open(page, '/dashboard', page.locator('a.shell__item'));
  const menu = page.locator('a.shell__item', { hasText: 'Partners' });
  check('the menu has Partners', await within(menu, 30_000));
  await menu.click();
  await page.waitForURL(/\/partners$/, { timeout: 30_000 });
  const achevaRow = page.getByTestId('partner-row-acheva');
  check("the list starts with Acheva's own partner", await within(achevaRow, 30_000));
  check("…marked as Acheva's own", /Acheva's own/.test(await text(achevaRow)), await text(achevaRow));
  check('house rules on the list', (await houseRules(page)).length === 0, (await houseRules(page)).join('; '));
  await shot(page, 'list');

  // ── Creating one: the dialog fills itself in and refuses what the API would ─
  await page.getByTestId('partner-new').click();
  let dialog = await dialogWith(page, 'New partner');
  await dialog.getByTestId('pc-name').fill(NAME);
  await expectSoon('the slug fills itself in from the name', valueSoon(dialog.getByTestId('pc-slug'), slugFrom(NAME)));
  await expectSoon('so does a serial prefix', valueSoon(dialog.getByTestId('pc-prefix'), /^[A-Z]{3}$/));
  await dialog.getByTestId('pc-slug').fill('admin');
  await expectSoon('a slug kept for Acheva is refused', textSoon(dialog.getByTestId('pc-slug-problem'), /kept for Acheva/));
  await dialog.getByTestId('pc-prefix').fill('acv');
  await expectSoon('the prefix is upper-cased as it is typed', valueSoon(dialog.getByTestId('pc-prefix'), 'ACV'));
  await expectSoon("ACV is refused as Acheva's own", textSoon(dialog.getByTestId('pc-prefix-problem'), /Acheva's own prefix/));
  await dialog.getByTestId('pc-domains').fill('acheva.app');
  await expectSoon("an Acheva address is refused for the team's domains", textSoon(dialog.getByTestId('pc-domains-problem'), /belongs to Acheva/));
  await dialog.getByTestId('pc-domains').fill(`${DOMAIN}`);
  await dialog.getByTestId('pc-owner').fill(`someone@example.com`);
  await expectSoon("an owner off the team's domains is refused", textSoon(dialog.getByTestId('pc-owner-problem'), /@e2e\.acheva\.test/));
  await expectSoon('Set up stays off while anything is wrong', disabledSoon(dialog.getByTestId('pc-create')));
  await dialog.getByTestId('pc-name').fill(`${NAME} again`);
  await frames(page);
  check('a slug typed by hand is not overwritten by the name', (await dialog.getByTestId('pc-slug').inputValue()) === 'admin', await dialog.getByTestId('pc-slug').inputValue());
  await dialog.getByTestId('pc-name').fill(NAME);
  await dialog.getByTestId('pc-brand').fill('Brightpath');
  await dialog.getByTestId('pc-slug').fill(SLUG.toUpperCase());
  await expectSoon('the slug is lower-cased as it is typed', valueSoon(dialog.getByTestId('pc-slug'), SLUG));
  await dialog.getByTestId('pc-prefix').fill(prefix);
  await dialog.getByTestId('pc-owner').fill(OWNER);
  await dialog.getByTestId('pc-note').fill('partners-admin-ui harness');
  check('house rules in the dialog', (await houseRules(page, 'mat-dialog-container')).length === 0, (await houseRules(page, 'mat-dialog-container')).join('; '));
  await shot(page, 'create-dialog');
  let offset = logSize();
  const createdAnswer = answer(page, 'POST', '/partners/admin');
  await dialog.getByTestId('pc-create').click();
  check('Set up and invite is answered', (await createdAnswer).status() === 201);
  await page.waitForURL(/\/partners\/[0-9a-f]{24}$/, { timeout: 30_000 });
  const partnerId = page.url().split('/').pop();
  made.partners.push(new ObjectId(partnerId));
  check('…and opens the new partner, saying the invite went', /is set up\. An invite went to pa\.owner\./.test(await toastText(page)));
  const ownerLink = await inviteLink(OWNER, offset);
  check("the owner's invite is emailed (written to the test API's log)", !!ownerLink);
  const ownerToken = ownerLink ? new URLSearchParams(new URL(ownerLink).hash.slice(1)).get('token') : null;

  // ── The partner's page ────────────────────────────────────────────────────
  await page.getByTestId('partner-detail-name').waitFor({ timeout: 30_000 });
  check('the page names the partner', (await text(page.getByTestId('partner-detail-name'))) === NAME);
  check('it starts as Setting up', (await text(page.getByTestId('partner-detail-status'))) === 'Setting up');
  check('its slug and serials', (await text(page.getByTestId('partner-detail-slug'))) === SLUG && (await text(page.getByTestId('partner-detail-prefix'))) === `${prefix}-…`);
  check("the team's email domain", (await text(page.getByTestId('partner-detail-domains'))) === `@${DOMAIN}`, await text(page.getByTestId('partner-detail-domains')));
  check("Acheva's note", (await text(page.getByTestId('partner-detail-note'))) === 'partners-admin-ui harness');
  check('"Powered by Acheva" starts off', (await page.getByTestId('partner-powered-by').getAttribute('aria-checked')) === 'false');
  check('the owner is listed as invited', await within(page.getByTestId(`invite-${OWNER}`), 20_000));
  const html = await page.content();
  check('the invite link is never on the page', !!ownerToken && !html.includes(ownerToken) && !/#token=/.test(html));
  check('the activity says Acheva set it up', await within(page.getByTestId('activity-PARTNER_CREATED'), 20_000));
  check('…and sent the invite', await within(page.getByTestId('activity-INVITE_SENT')));
  await page.getByTestId('activity-partner').click();
  await expectSoon('nothing yet by the partner', textSoon(page.getByTestId('activity-list'), /^Nothing here yet\.$/));
  await page.getByTestId('activity-all').click();
  await page.getByTestId('activity-PARTNER_CREATED').waitFor({ timeout: 20_000 });
  check('house rules on the partner page', (await houseRules(page)).length === 0, (await houseRules(page)).join('; '));
  await shot(page, 'detail');

  // A slug in use is refused by the API, and the dialog says so.
  await open(page, '/partners', page.getByTestId('partner-new'));
  await page.getByTestId('partner-new').click();
  dialog = await dialogWith(page, 'New partner');
  await dialog.getByTestId('pc-name').fill(`${NAME} copy`);
  await dialog.getByTestId('pc-slug').fill(SLUG);
  let otherPrefix;
  do {
    otherPrefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
  } while (otherPrefix === 'ACV' || otherPrefix === prefix || (await db.collection('partners').findOne({ serialPrefix: otherPrefix })));
  await dialog.getByTestId('pc-prefix').fill(otherPrefix);
  await dialog.getByTestId('pc-owner').fill(`pa.copy.${STAMP}@example.com`);
  await dialog.getByTestId('pc-create').click();
  await expectSoon('a slug already in use: the API refuses and the dialog says why', textSoon(dialog.getByTestId('pc-error'), /already uses that slug/, 20_000));
  check('…and nothing is made', (await db.collection('partners').countDocuments({ slug: SLUG })) === 1);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await gone(page.locator('mat-dialog-container'));

  await open(page, `/partners/${partnerId}`, page.getByTestId('partner-detail-name'));

  // ── Edit details ──────────────────────────────────────────────────────────
  await page.getByTestId('partner-edit').click();
  dialog = await dialogWith(page, `Edit ${NAME}`);
  await dialog.getByTestId('pe-prefix').fill('AC');
  await expectSoon('a short prefix keeps Save off', disabledSoon(dialog.getByTestId('pe-save')));
  await dialog.getByTestId('pe-prefix').fill(prefix);
  await dialog.getByTestId('pe-domains').fill(`${DOMAIN}, ${SECOND_DOMAIN}`);
  await dialog.getByTestId('pe-note').fill('Edited by the harness.');
  const edited = answer(page, 'PATCH', `/partners/admin/${partnerId}`);
  await dialog.getByTestId('pe-save').click();
  check('Edit details saves', (await edited).status() === 200);
  check('…and says so', /Details saved/.test(await toastText(page)));
  await dismissToasts(page);
  await page.waitForFunction((id) => document.querySelector('[data-testid="partner-detail-note"]')?.textContent?.includes('Edited by the harness.'), null, { timeout: 15_000 }).catch(() => undefined);
  check('the new note shows', (await text(page.getByTestId('partner-detail-note'))) === 'Edited by the harness.');
  check('both team domains show', (await text(page.getByTestId('partner-detail-domains'))) === `@${DOMAIN} or @${SECOND_DOMAIN}`, await text(page.getByTestId('partner-detail-domains')));
  const stored = await db.collection('partners').findOne({ _id: new ObjectId(partnerId) });
  check('…saved in the database', stored?.achevaNote === 'Edited by the harness.' && stored?.teamEmailDomains?.join() === `${DOMAIN},${SECOND_DOMAIN}`);
  check('the activity names the domains change', await within(page.getByTestId('activity-PARTNER_UPDATED'), 20_000));
  check("…and never Acheva's note, which the partner reads too", !/Edited by the harness/.test(await text(page.getByTestId('activity-list'))));

  // ── "Powered by Acheva" ───────────────────────────────────────────────────
  await page.getByTestId('partner-powered-by').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="partner-powered-by"]')?.getAttribute('aria-checked') === 'true', null, { timeout: 15_000 }).catch(() => undefined);
  check('the switch turns "Powered by Acheva" on', (await page.getByTestId('partner-powered-by').getAttribute('aria-checked')) === 'true');
  check('…in the database', (await db.collection('partners').findOne({ _id: new ObjectId(partnerId) }))?.showPoweredBy === true);
  await page.getByTestId('partner-powered-by').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="partner-powered-by"]')?.getAttribute('aria-checked') === 'false', null, { timeout: 15_000 }).catch(() => undefined);
  check('…and off again', (await db.collection('partners').findOne({ _id: new ObjectId(partnerId) }))?.showPoweredBy === false);
  await dismissToasts(page);

  // ── The feature ceiling and its cascade ───────────────────────────────────
  const allow = (key) => page.getByTestId(`allow-${key}`);
  const requireBox = (key) => page.getByTestId(`require-${key}`);
  check('every feature starts allowed', (await page.locator('[data-testid^="allow-"]:not(:checked)').count()) === 0);
  await allow('management').uncheck();
  const followers = await soon(async () => !(await allow('old-results').isChecked()) && !(await allow('alumni').isChecked()), true);
  check('taking the Management portal away takes Old results and Alumni with it', followers.ok);
  await expectSoon('…and says so', textSoon(page.getByTestId('features-followed'), /Also taken away, because they need Management portal: Old results, Alumni accounts\./));
  await allow('alumni').check();
  const needs = await soon(async () => (await allow('old-results').isChecked()) && (await allow('management').isChecked()), true);
  check('allowing Alumni brings back what it needs', needs.ok);
  await expectSoon('…and says so', textSoon(page.getByTestId('features-followed'), /Also allowed, because Alumni accounts needs it: Old results, Management portal\./));
  check('back where it started: nothing to save', await gone(page.getByTestId('features-save'), 5_000));
  await allow('transfers').uncheck();
  await expectSoon('a feature not allowed cannot be required', disabledSoon(requireBox('transfers')));
  await allow('management').uncheck();
  await requireBox('transcripts').check();
  const featuresSaved = answer(page, 'PUT', `/partners/admin/${partnerId}/features`);
  await page.getByTestId('features-save').click();
  check('Save features is answered', (await featuresSaved).status() === 200);
  check('…and says the partner sees them at once', /Features saved/.test(await toastText(page)));
  await dismissToasts(page);
  const ceiling = (await db.collection('partners').findOne({ _id: new ObjectId(partnerId) }))?.features;
  check(
    'the ceiling is saved as ticked',
    !!ceiling &&
      !ceiling.allowed.includes('management') &&
      !ceiling.allowed.includes('old-results') &&
      !ceiling.allowed.includes('alumni') &&
      !ceiling.allowed.includes('transfers') &&
      ceiling.required.join() === 'transcripts',
    JSON.stringify(ceiling),
  );
  check('the activity records it', await within(page.getByTestId('activity-FEATURES_SET'), 20_000));
  // The partner reads the same line on its console: names, and "Brightpath", never "you".
  const featuresEvent = await text(page.getByTestId('activity-FEATURES_SET'));
  check(
    '…in words: what went, and what became required',
    featuresEvent.includes(
      'Acheva changed what Brightpath may offer: took away Department transfers, Management portal, Old results, Alumni accounts; made Academic record PDF required.',
    ),
    featuresEvent,
  );
  check(
    '…its lists as what was added and removed, by name, never the stored keys',
    /May offer\s*Removed: Department transfers, Management portal, Old results, Alumni accounts/.test(featuresEvent) &&
      /Required\s*Added: Academic record PDF/.test(featuresEvent) &&
      !/old-results|school-fees|messaging/.test(featuresEvent),
    featuresEvent,
  );

  // ── Lending a university, and taking it back ──────────────────────────────
  await pick(page, page.getByTestId('assign-pick'), school.name);
  const given = answer(page, 'POST', `/partners/admin/${partnerId}/universities`);
  await page.getByTestId('assign-give').click();
  check('Give to Brightpath is answered', (await given).status() === 201 || (await given).status() === 200);
  const row = page.getByTestId(`university-${school._id}`);
  check('the university is listed under the partner', await within(row, 20_000));
  await expectSoon('…with what it has on, not chosen yet', textSoon(row, /Not chosen yet/));
  check('…and in the database', String((await db.collection('schools').findOne({ _id: school._id }))?.partner) === partnerId);
  await dismissToasts(page);
  check('the activity records it', await within(page.getByTestId('activity-UNIVERSITY_ASSIGNED'), 20_000));
  await expectSoon('…naming the partner it went to', textSoon(page.getByTestId('activity-UNIVERSITY_ASSIGNED'), new RegExp(escapeRe(`Acheva gave Brightpath ${school.name}.`))));
  await page.getByTestId(`release-${school._id}`).click();
  dialog = await dialogWith(page, `Move ${school.name} back to Acheva?`);
  await dialog.getByTestId('release-confirm-name').fill('not the name');
  await expectSoon('moving it back waits for its name', disabledSoon(dialog.getByTestId('release-confirm')));
  await dialog.getByTestId('release-confirm-name').fill(`  ${school.name.toUpperCase().replace(/ /g, '  ')} `);
  await expectSoon('…typed in any case and spacing', disabledSoon(dialog.getByTestId('release-confirm'), false));
  const released = answer(page, 'DELETE', `/partners/admin/${partnerId}/universities/${school._id}`);
  await dialog.getByTestId('release-confirm').click();
  check('Move to Acheva is answered', (await released).status() === 200);
  check('the university leaves the list', await gone(row, 20_000));
  const back = await db.collection('schools').findOne({ _id: school._id });
  check("…and is Acheva's own again, its choices cleared", String(back?.partner) === String(acheva._id) && !Object.prototype.hasOwnProperty.call(back ?? {}, 'features'));
  await dismissToasts(page);

  // ── Closing a university: its data exported, downloaded, reopened ─────────
  await pick(page, page.getByTestId('assign-pick'), school.name);
  const regiven = answer(page, 'POST', `/partners/admin/${partnerId}/universities`);
  await page.getByTestId('assign-give').click();
  check('the university is given again, to be closed', [200, 201].includes((await regiven).status()));
  await row.waitFor({ timeout: 20_000 });
  await dismissToasts(page);
  await page.getByTestId(`close-${school._id}`).click();
  dialog = await dialogWith(page, `Close ${school.name}?`);
  await expectSoon('closing says who is signed out', textSoon(dialog, /its 1 student and 1 member of staff are signed out at once/));
  await expectSoon('…and that the partner no longer holds it', textSoon(dialog, /Brightpath no longer holds it/));
  const closeButton = dialog.getByTestId('close-university-confirm');
  await dialog.getByTestId('close-university-reason').fill('abc');
  await dialog.getByTestId('close-university-name').fill(school.name);
  await expectSoon('closing needs a real reason', disabledSoon(closeButton));
  await dialog.getByTestId('close-university-reason').fill(CLOSE_REASON);
  await dialog.getByTestId('close-university-name').fill('not the name');
  await expectSoon("…and the university's name typed", disabledSoon(closeButton));
  await dialog.getByTestId('close-university-name').fill(` ${school.name.toLowerCase()} `);
  await expectSoon('…in any case and spacing', disabledSoon(closeButton, false));
  check('house rules in the close dialog', (await houseRules(page, 'mat-dialog-container')).length === 0, (await houseRules(page, 'mat-dialog-container')).join('; '));
  await shot(page, 'close-dialog');
  const closedAnswer = answer(page, 'POST', `/partners/admin/${partnerId}/universities/${school._id}/close`);
  await closeButton.click();
  check('Export and close is answered', [200, 201].includes((await closedAnswer).status()));
  check('…and says its data is being exported', /is closed\. Its data is being exported\./.test(await toastText(page)));
  await dismissToasts(page);
  check("the university leaves the partner's list", await gone(row, 20_000));
  const shut = await db.collection('schools').findOne({ _id: school._id });
  check(
    "it is switched off and Acheva's again, the reason and the partner it left kept",
    shut?.isActive === false &&
      String(shut?.partner) === String(acheva._id) &&
      shut?.closure?.reason === CLOSE_REASON &&
      String(shut?.closure?.formerPartner) === partnerId &&
      !Object.prototype.hasOwnProperty.call(shut ?? {}, 'features'),
    JSON.stringify(shut?.closure ?? {}),
  );
  check('everyone there is signed out: their stored sessions are gone', await sessionsCleared(school));
  const exportRow = await db.collection('universityexports').findOne({ school: school._id });
  check('an export of its data is started', !!exportRow);
  const exportId = String(exportRow?._id);
  const exportLine = page.getByTestId(`export-${exportId}`);
  check('the page lists the closed university and its data', await within(exportLine, 20_000));
  await expectSoon('…closed today', textSoon(exportLine, new RegExp(`Closed on ${escapeRe(printedDay(Date.now()))}`)));
  await expectSoon('the ZIP becomes ready, with no reload', textSoon(page.getByTestId(`export-status-${exportId}`), /^Ready\b/, 120_000));
  await expectSoon(
    '…saying its size and what it holds',
    textSoon(page.getByTestId(`export-status-${exportId}`), /^Ready [\d.]+ (bytes|KB|MB) · [\d,]+ records? in \d+ files/),
  );
  await expectSoon(
    'the activity records the closure, with its reason',
    textSoon(
      page.getByTestId('activity-UNIVERSITY_CLOSED').first(),
      new RegExp(escapeRe(`Acheva closed ${school.name}: ${withoutEndStop(CLOSE_REASON)}. Its data is being exported.`)),
      20_000,
    ),
  );
  check('house rules with a closed university', (await houseRules(page)).length === 0, (await houseRules(page)).join('; '));
  await shot(page, 'closed');

  // The ZIP, fetched with the admin's token and handed to the browser.
  const finishedAt = (await db.collection('universityexports').findOne({ _id: exportRow?._id }))?.finishedAt;
  const downloading = settled(page.waitForEvent('download', { timeout: 60_000 }));
  const fetched = answer(page, 'GET', `/partners/admin/exports/${exportId}/download`);
  await page.getByTestId(`export-download-${exportId}`).click();
  check("Download ZIP asks the API, with the admin's token", (await fetched).status() === 200);
  const download = await downloading;
  const expectedName = `${exportSlug(school.name)}-data-${localDay(finishedAt ?? Date.now())}.zip`;
  check('the file is named for the university and the day it was prepared', download.suggestedFilename() === expectedName, download.suggestedFilename());
  let entries = [];
  try {
    entries = readZip(readFileSync(await download.path()));
  } catch (error) {
    check('the download is a ZIP', false, error.message);
  }
  check('it is a real ZIP, every entry intact', entries.length > 1 && entries.every((entry) => entry.crcOk), `${entries.length} entries`);
  check('…with a README naming the university', !!entries.find((entry) => entry.name === 'README.txt')?.data.toString('utf8').includes(school.name));
  check("…its student's record", !!entries.find((entry) => entry.name === 'students.csv')?.data.toString('utf8').includes(school.registrationNumber));
  check(
    '…and never a password or a session',
    !entries.some((entry) => /\$2[aby]\$\d{2}\$|staged-refresh-/.test(entry.data.toString('utf8'))),
  );
  check('…and says so', /data is downloading/.test(await toastText(page)));
  await dismissToasts(page);
  await expectSoon('the download is counted', textSoon(exportLine.locator('td').nth(2), '1'));
  check('…and on the activity', await within(page.getByTestId('activity-UNIVERSITY_EXPORT_DOWNLOADED'), 20_000));
  await expectSoon('…naming whose data it was', textSoon(page.getByTestId('activity-UNIVERSITY_EXPORT_DOWNLOADED').first(), new RegExp(escapeRe(`Acheva downloaded ${school.name}`))));

  // Acheva's own page lists it, closed, to reopen.
  await open(page, `/partners/${String(acheva._id)}`, page.getByTestId(`university-${school._id}`));
  await expectSoon("Acheva's own page lists it as closed", textSoon(page.getByTestId(`university-${school._id}`), /Closed: its data was exported/));
  check('…with Reopen beside it', await within(page.getByTestId(`reopen-${school._id}`)));

  // A failed export is prepared again.
  await db.collection('universityexports').updateOne({ _id: exportRow?._id }, { $set: { status: 'FAILED', error: 'The harness stopped this export.' } });
  await open(page, `/partners/${partnerId}`, page.getByTestId(`export-retry-${exportId}`));
  await expectSoon('a failed export says so, and why', textSoon(page.getByTestId(`export-status-${exportId}`), /^Failed\s*The harness stopped this export\.$/));
  check('…and offers no download', (await page.getByTestId(`export-download-${exportId}`).count()) === 0);
  const retried = answer(page, 'POST', `/partners/admin/exports/${exportId}/retry`);
  await page.getByTestId(`export-retry-${exportId}`).click();
  check('Prepare again is answered', [200, 201].includes((await retried).status()));
  await expectSoon('…and the ZIP is ready again, on its own', textSoon(page.getByTestId(`export-status-${exportId}`), /^Ready\b/, 120_000));
  await dismissToasts(page);

  // Reopened, served by Acheva.
  await page.getByTestId(`export-reopen-${school._id}`).click();
  dialog = await dialogWith(page, `Reopen ${school.name}?`);
  const reopened = answer(page, 'POST', `/partners/admin/universities/${school._id}/reopen`);
  await dialog.getByRole('button', { name: 'Reopen' }).click();
  check('Reopen is answered', [200, 201].includes((await reopened).status()));
  check('…and says so', /is open again/.test(await toastText(page)));
  await dismissToasts(page);
  await expectSoon('the row reads reopened, served by Acheva', textSoon(exportLine, /Reopened since, served by Acheva/));
  check('…with no Reopen left', await gone(page.getByTestId(`export-reopen-${school._id}`), 10_000));
  check('…and the ZIP still there to download', await within(page.getByTestId(`export-download-${exportId}`)));
  const reopenedSchool = await db.collection('schools').findOne({ _id: school._id });
  check("the university is open again, Acheva's own", reopenedSchool?.isActive === true && !reopenedSchool?.closure && String(reopenedSchool?.partner) === String(acheva._id));
  await expectSoon(
    'the activity records the reopening',
    textSoon(page.getByTestId('activity-UNIVERSITY_REOPENED').first(), new RegExp(escapeRe(`Acheva reopened ${school.name}, now served by Acheva.`)), 20_000),
  );

  // ── The team ──────────────────────────────────────────────────────────────
  await page.getByTestId('team-invite-email').fill('someone@gmail.com');
  await expectSoon("an address off the team's domains is refused before sending", textSoon(page.getByTestId('partner-team'), /@e2e\.acheva\.test or @harness\.acheva\.test/));
  await expectSoon('…and Send stays off', disabledSoon(page.getByTestId('team-invite-send')));
  await page.getByTestId('team-invite-email').fill(MEMBER);
  offset = logSize();
  const invited = answer(page, 'POST', `/partners/admin/${partnerId}/invites`);
  await page.getByTestId('team-invite-send').click();
  check('Send invite is answered', (await invited).status() === 201);
  check('…and the invite is listed', await within(page.getByTestId(`invite-${MEMBER}`), 20_000));
  check("…emailed, its link nowhere on the page", !!(await inviteLink(MEMBER, offset)) && !/#token=/.test(await page.content()));
  await dismissToasts(page);
  await page.getByTestId(`withdraw-${MEMBER}`).click();
  dialog = await dialogWith(page, `Withdraw the invite to ${MEMBER}?`);
  const withdrawn = answer(page, 'DELETE', `/partners/admin/${partnerId}/invites/`);
  await dialog.getByRole('button', { name: 'Withdraw' }).click();
  check('Withdraw is answered', (await withdrawn).status() === 200);
  check('…and the invite is gone', await gone(page.getByTestId(`invite-${MEMBER}`), 20_000));
  await dismissToasts(page);

  // The owner joins from their email; Acheva switches them off and on.
  const deviceKey = randomBytes(32).toString('base64url');
  const joined = await call('POST', '/auth/partners/register', {
    body: { token: ownerToken, email: OWNER, firstname: 'Ada', lastname: 'Harness', password: OWNER_PASSWORD, confirmPassword: OWNER_PASSWORD, deviceKey },
  });
  if (joined.data?.id) made.users.push(new ObjectId(joined.data.id));
  check('the owner joins from the emailed link', joined.status === 201, `${joined.status} ${joined.message}`);
  await open(page, `/partners/${partnerId}`, page.getByTestId(`member-${OWNER}`));
  await expectSoon('the owner is on the team as Owner', textSoon(page.getByTestId(`member-${OWNER}`), /Owner/));
  check('the activity shows them joining, by the partner', await within(page.getByTestId('activity-MEMBER_JOINED'), 20_000));
  await page.getByTestId(`switch-off-${OWNER}`).click();
  dialog = await dialogWith(page, 'Switch off Ada Harness?');
  await expectSoon('switching off an owner warns about running the team', textSoon(dialog, /They are an owner/));
  await dialog.getByRole('button', { name: 'Switch off' }).click();
  check('the owner shows as switched off', await within(page.getByTestId(`member-${OWNER}`).getByText('Switched off'), 20_000));
  check('…and cannot sign in', (await call('POST', '/auth/partners/login', { body: { email: OWNER, password: OWNER_PASSWORD, deviceKey } })).status >= 400);
  await dismissToasts(page);
  await page.getByTestId(`switch-on-${OWNER}`).click();
  dialog = await dialogWith(page, 'Switch Ada Harness back on?');
  await dialog.getByRole('button', { name: 'Switch on' }).click();
  check('switched back on', await within(page.getByTestId(`switch-off-${OWNER}`), 20_000));
  check('…and they can sign in again', (await call('POST', '/auth/partners/login', { body: { email: OWNER, password: OWNER_PASSWORD, deviceKey } })).status === 200);
  await dismissToasts(page);

  // ── Addresses ─────────────────────────────────────────────────────────────
  await page.getByTestId('domain-add').click();
  await page.getByTestId('domain-host-0').fill('portal.acheva.app');
  await expectSoon('an Acheva address is refused', textSoon(page.getByTestId('domain-row-0'), /belongs to Acheva/));
  await expectSoon('…and Save stays off', disabledSoon(page.getByTestId('domains-save')));
  await page.getByTestId('domain-host-0').fill(`https://${HOST}`);
  await expectSoon('a pasted link is explained', textSoon(page.getByTestId('domain-row-0'), /without http/));
  await page.getByTestId('domain-host-0').fill(HOST);
  await page.getByTestId('domain-add').click();
  await page.getByTestId('domain-host-1').fill(HOST);
  await expectSoon('the same address twice is refused', textSoon(page.getByTestId('domains-problem'), /listed once/));
  await page.getByTestId('domain-row-1').getByRole('button', { name: 'Remove' }).click();
  await page.getByTestId('domain-verified-0').check();
  const domainsSaved = answer(page, 'PUT', `/partners/admin/${partnerId}/domains`);
  await page.getByTestId('domains-save').click();
  check('Save addresses is answered', (await domainsSaved).status() === 200);
  const domains = (await db.collection('partners').findOne({ _id: new ObjectId(partnerId) }))?.domains ?? [];
  check('the address is saved as checked', domains.length === 1 && domains[0].host === HOST && domains[0].app === 'STUDENT' && !!domains[0].verifiedAt, JSON.stringify(domains));
  await expectSoon(
    "the activity names the partner's new address, as an addition",
    textSoon(
      page.getByTestId('activity-DOMAINS_SET').first(),
      new RegExp(`Acheva set Brightpath's addresses: ${escapeRe(HOST)} \\(student, live\\)\\.\\s*Addresses\\s*Added: ${escapeRe(HOST)} \\(student, live\\)`),
      20_000,
    ),
  );
  // A partner still setting up serves nothing under its own name.
  const brand = await call('GET', `/branding?host=${encodeURIComponent(HOST)}`);
  check("while it is setting up, its checked address still shows Acheva's brand", brand.data?.default === true && brand.data?.name === 'Acheva', JSON.stringify(brand.data ?? {}).slice(0, 200));
  await dismissToasts(page);
  await page.getByTestId('domain-row-0').getByRole('button', { name: 'Remove' }).click();
  const domainsCleared = answer(page, 'PUT', `/partners/admin/${partnerId}/domains`);
  await page.getByTestId('domains-save').click();
  await domainsCleared;
  check('removed again', ((await db.collection('partners').findOne({ _id: new ObjectId(partnerId) }))?.domains ?? []).length === 0);
  await expectSoon(
    "…and the activity says the partner's addresses went",
    textSoon(
      page.getByTestId('activity-DOMAINS_SET').first(),
      new RegExp(`Acheva removed Brightpath's addresses\\.\\s*Addresses\\s*Removed: ${escapeRe(HOST)} \\(student, live\\)`),
      20_000,
    ),
  );
  await dismissToasts(page);

  // ── Standing: live, then suspended with a reason the team reads ───────────
  await page.getByTestId('partner-set-live').click();
  dialog = await dialogWith(page, `Set ${NAME} live?`);
  await dialog.getByRole('button', { name: 'Set live' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="partner-detail-status"]')?.textContent?.trim() === 'Live', null, { timeout: 20_000 }).catch(() => undefined);
  check('Set live', (await text(page.getByTestId('partner-detail-status'))) === 'Live');
  await expectSoon(
    'the activity says so, the standing in the words the page uses',
    textSoon(page.getByTestId('activity-STATUS_CHANGED').first(), /^Acheva Acheva set Brightpath live\.\s*Status\s*Setting up\s*→\s*changed to\s*Live\b/, 20_000),
  );
  await dismissToasts(page);
  // Live, a checked address serves the partner's brand (suspended, it will not).
  const liveDomains = await call('PUT', `/partners/admin/${partnerId}/domains`, {
    token: admin,
    body: { domains: [{ app: 'STUDENT', host: HOST, verified: true }] },
  });
  const liveBrand = await call('GET', `/branding?host=${encodeURIComponent(HOST)}`);
  check('live, its checked address serves its brand', liveDomains.status === 200 && liveBrand.data?.name === 'Brightpath', `${liveDomains.status} ${JSON.stringify(liveBrand.data ?? {}).slice(0, 160)}`);

  // Suspending decides each university first: the reopened one stays open
  // under Acheva, a second is exported and closed. None runs on unwatched.
  const leaving = await stageUniversity(`Admin Harness Leaving ${STAMP}`, acheva._id);
  for (const each of [school, leaving]) {
    const gave = await call('POST', `/partners/admin/${partnerId}/universities`, { token: admin, body: { schoolId: String(each._id) } });
    check(`${each === school ? 'the reopened university' : 'a second university'} is given to the partner`, gave.status < 300, `${gave.status} ${gave.message}`);
  }
  await open(page, `/partners/${partnerId}`, page.getByTestId(`university-${leaving._id}`));
  await page.getByTestId('partner-suspend').click();
  dialog = await dialogWith(page, `Suspend ${NAME}?`);
  const suspendButton = dialog.getByTestId('partner-suspend-confirm');
  check('the suspend dialog asks about each of its universities', (await dialog.locator('[data-testid^="suspend-decision-"]').count()) === 2);
  await dialog.getByTestId('partner-suspend-reason').fill('abc');
  await expectSoon('a suspension needs a real reason', disabledSoon(suspendButton));
  await dialog.getByTestId('partner-suspend-reason').fill(REASON);
  await expectSoon('…and a decision for every university', disabledSoon(suspendButton));
  check('…none chosen for them in advance', (await dialog.locator('input[type="radio"]:checked').count()) === 0);
  await dialog.getByTestId(`suspend-move-${school._id}`).click();
  await expectSoon('one decided of two is not enough', disabledSoon(suspendButton));
  await dialog.getByTestId(`suspend-close-${leaving._id}`).click();
  await expectSoon('with both decided, Suspend can go', disabledSoon(suspendButton, false));
  await expectSoon('the button says what it closes', textSoon(suspendButton, 'Suspend and close 1 university'));
  await expectSoon(
    'the dialog says what happens to each',
    textSoon(
      dialog.getByTestId('partner-suspend-summary'),
      '1 university moves to Acheva and stays open; 1 is exported and closed. Nobody there can sign in until you reopen it.',
    ),
  );
  check('house rules in the suspend dialog', (await houseRules(page, 'mat-dialog-container')).length === 0, (await houseRules(page, 'mat-dialog-container')).join('; '));
  await shot(page, 'suspend-dialog');
  const suspended = answer(page, 'PATCH', `/partners/admin/${partnerId}/status`);
  await suspendButton.click();
  check('Suspend is answered', (await suspended).status() === 200);
  check('…and says what was closed is being exported', /is suspended\. What you closed is being exported\./.test(await toastText(page)));
  await dismissToasts(page);
  const suspendedBrand = await call('GET', `/branding?host=${encodeURIComponent(HOST)}`);
  check("suspended, its address shows Acheva's brand again", suspendedBrand.data?.default === true && suspendedBrand.data?.name === 'Acheva', JSON.stringify(suspendedBrand.data ?? {}).slice(0, 160));
  const stayed = await db.collection('schools').findOne({ _id: school._id });
  check("the university moved to Acheva stays open, Acheva's own", stayed?.isActive === true && String(stayed?.partner) === String(acheva._id) && !stayed?.closure);
  const left = await db.collection('schools').findOne({ _id: leaving._id });
  check(
    'the other is closed, the suspension its reason',
    left?.isActive === false && left?.closure?.reason === `Brightpath was suspended (${withoutEndStop(REASON)})`,
    JSON.stringify(left?.closure ?? {}),
  );
  check('…and everyone there signed out', await sessionsCleared(leaving));
  await expectSoon('the partner holds no university now', textSoon(page.getByTestId('partner-universities'), /^Universities \(0\)/));
  const leavingExport = await db.collection('universityexports').findOne({ school: leaving._id });
  check('the closed one is exported and listed with the first', !!leavingExport && (await within(page.getByTestId(`export-${leavingExport._id}`), 20_000)));
  await expectSoon('…its ZIP ready, with no reload', textSoon(page.getByTestId(`export-status-${leavingExport?._id}`), /^Ready\b/, 120_000));
  await expectSoon(
    'the activity records the closure, the suspension its reason',
    textSoon(
      page.getByTestId('activity-list'),
      new RegExp(escapeRe(`Acheva closed ${leaving.name}: Brightpath was suspended (${withoutEndStop(REASON)}). Its data is being exported.`)),
      20_000,
    ),
  );
  await expectSoon('…and the move to Acheva', textSoon(page.getByTestId('activity-list'), new RegExp(escapeRe(`Acheva moved ${school.name} back to Acheva.`))));
  await page.getByTestId('partner-suspended-reason').waitFor({ timeout: 20_000 }).catch(() => undefined);
  await expectSoon('the page shows it suspended', textSoon(page.getByTestId('partner-detail-status'), 'Suspended'));
  await expectSoon('…with the reason', textSoon(page.getByTestId('partner-suspended-reason'), REASON));
  await expectSoon('the team card says nobody new can join', textSoon(page.getByTestId('partner-team'), /Nobody new can join/));
  await expectSoon('no university can be given meanwhile', textSoon(page.getByTestId('partner-universities'), /Lift the suspension/));
  const refused = await call('POST', '/auth/partners/login', { body: { email: OWNER, password: OWNER_PASSWORD, deviceKey } });
  check("the partner's owner is refused at sign-in, reading Acheva's reason", refused.status === 403 && refused.message.includes(`Acheva's reason: ${REASON}`), `${refused.status} ${refused.message}`);
  check('house rules while suspended', (await houseRules(page)).length === 0, (await houseRules(page)).join('; '));
  await expectSoon(
    'the activity shows the suspension at once, with its reason',
    textSoon(page.getByTestId('activity-STATUS_CHANGED').first(), new RegExp(`^Acheva Acheva suspended Brightpath: ${escapeRe(REASON)}\\s*Status\\s*Live\\s*→\\s*changed to\\s*Suspended\\b`), 20_000),
  );
  await shot(page, 'suspended');
  await dismissToasts(page);
  await page.getByTestId('partner-resume-setup').click();
  dialog = await dialogWith(page, `Lift ${NAME}'s suspension?`);
  await dialog.getByRole('button', { name: 'Resume while setting up' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="partner-detail-status"]')?.textContent?.trim() === 'Setting up', null, { timeout: 20_000 }).catch(() => undefined);
  check('the suspension is lifted, back to setting up', (await text(page.getByTestId('partner-detail-status'))) === 'Setting up');
  const lifted = await db.collection('partners').findOne({ _id: new ObjectId(partnerId) });
  check('…its reason cleared', lifted?.status === 'SETUP' && !lifted?.suspendedReason);
  check('…and the owner can sign in again', (await call('POST', '/auth/partners/login', { body: { email: OWNER, password: OWNER_PASSWORD, deviceKey } })).status === 200);
  // The tab asks the API again; wait for that answer, not for rows the
  // "All" list already shows.
  const byAcheva = settled(
    page.waitForResponse(
      (res) => res.request().method() === 'GET' && res.url().includes(`/partners/admin/${partnerId}/activity`) && /[?&]actor=ACHEVA\b/.test(res.url()),
      { timeout: 30_000 },
    ),
  );
  await page.getByTestId('activity-acheva').click();
  check('By Acheva asks the API for what Acheva did', (await byAcheva).status() === 200);
  await frames(page);
  await expectSoon('…and shows the suspension and its reason', textSoon(page.getByTestId('activity-list'), new RegExp(escapeRe(`Acheva suspended Brightpath: ${REASON}`))));
  check('…and nothing the partner did', (await page.getByTestId('activity-MEMBER_JOINED').count()) === 0);
  const achevaEntries = await text(page.getByTestId('activity-list'));
  check('every Acheva entry names the partner, never "you" (its team reads them too)', !/\byour?\b/i.test(achevaEntries), achevaEntries.match(/.{0,50}\byour?\b.{0,50}/i)?.[0] ?? '');
  await page.getByTestId('activity-all').click();

  // ── The list again: search and the status filter ──────────────────────────
  await open(page, '/partners', page.getByTestId(`partner-row-${SLUG}`));
  const teamCell = await text(page.getByTestId(`partner-row-${SLUG}`).locator('td').nth(3));
  check('the list shows the partner with its team', /^1 member$/.test(teamCell), teamCell);
  await page.getByTestId('partner-search').fill(STAMP);
  await gone(achevaRow, 10_000);
  check('search finds it by name, leaving the rest', (await within(page.getByTestId(`partner-row-${SLUG}`))) && (await page.locator('[data-testid^="partner-row-"]').count()) === 1);
  await pick(page, page.getByTestId('partner-status-filter'), 'Suspended');
  check('a status it does not have hides it', await within(page.getByTestId('partner-empty'), 10_000));
  check('…and the filter is kept in the address', /status=SUSPENDED/.test(page.url()));
  await pick(page, page.getByTestId('partner-status-filter'), 'Setting up');
  check('its own status shows it', await within(page.getByTestId(`partner-row-${SLUG}`), 10_000));
  await page.getByTestId(`partner-row-${SLUG}`).click();
  check('a row opens its partner', await page.waitForURL(new RegExp(`/partners/${partnerId}$`), { timeout: 15_000 }).then(() => true, () => false));

  // ── Crafted addresses ─────────────────────────────────────────────────────
  const before = requests.length;
  await open(page, '/partners/not-an-id', page.getByTestId('partner-missing'));
  check('a malformed id shows "could not be found"', await within(page.getByTestId('partner-missing')));
  check('…without asking the API with it', !requests.slice(before).some((r) => /\/partners\/admin\/not-an-id/.test(r.url)));
  await open(page, `/partners/${new ObjectId().toHexString()}`, page.getByTestId('partner-missing'));
  check('an unknown partner shows "could not be found"', await within(page.getByTestId('partner-missing')));
  await open(page, '/partners/acheva', page.getByTestId('partner-missing'));
  check("a slug in the address is not an id either", await within(page.getByTestId('partner-missing')));

  // Acheva's own partner is read-only where it must be.
  const achevaId = String(acheva._id);
  await open(page, `/partners/${achevaId}`, page.getByTestId('partner-detail-name'));
  check("Acheva's own partner reads Always live, with no standing buttons", (await text(page.getByTestId('partner-detail-status'))) === 'Always live' && !(await page.getByTestId('partner-suspend').count()));
  check('…its features cannot be changed', await page.locator('[data-testid^="allow-"]').first().isDisabled());
  check('…and it has no team, addresses or "Powered by" switch', !(await page.getByTestId('partner-team').count()) && !(await page.getByTestId('partner-domains').count()) && !(await page.getByTestId('partner-powered-by').count()));

  // ── Phones ────────────────────────────────────────────────────────────────
  const phoneCtx = await newContext(browser, seed, { viewport: PHONE, phone: true });
  const phone = await phoneCtx.newPage();
  await open(phone, '/partners', phone.getByTestId(`partner-row-${SLUG}`));
  check('phone: the list fits, with tap targets', (await phoneProblems(phone)).length === 0, (await phoneProblems(phone)).join('; '));
  await expectSoon('phone: the top bar names the page', textSoon(phone.locator('.mbar__title'), 'Partners'));
  // A card's first line is the name and its status; labelled cells start
  // below, or a short one squeezes the name into a narrow column.
  const crowded = await phone.evaluate(() =>
    [...document.querySelectorAll('main .adm-table tbody tr')].flatMap((tr) => {
      const title = tr.children[0].getBoundingClientRect();
      return [...tr.children]
        .filter((td) => td.hasAttribute('data-label'))
        .filter((td) => {
          const box = td.getBoundingClientRect();
          return box.height && box.top < title.bottom - 2 && box.bottom > title.top + 2;
        })
        .map((td) => `${tr.children[0].textContent.trim().slice(0, 20)}: ${td.dataset.label}`);
    }),
  );
  check('phone: each card gives the name its own line, with its status', crowded.length === 0, crowded.join('; '));
  await shot(phone, 'phone-list');
  await phone.getByTestId(`partner-row-${SLUG}`).click();
  await phone.getByTestId('partner-activity').waitFor({ timeout: 30_000 });
  // Its rows, with their change lines, count towards fitting the screen.
  check('phone: the activity loads', await within(phone.locator('[data-testid="activity-list"] .pa__row').first(), 30_000));
  // The top bar says only "Partner": the page's own heading names which one.
  check('phone: the page still names the partner', (await phone.getByTestId('partner-detail-name').isVisible()) && (await text(phone.getByTestId('partner-detail-name'))) === NAME);
  check('phone: the partner page fits, with tap targets', (await phoneProblems(phone)).length === 0, (await phoneProblems(phone)).join('; '));
  await expectSoon('phone: the top bar reads Partner', textSoon(phone.locator('.mbar__title'), 'Partner'));
  check('…with a back arrow', await phone.locator('.mbar__back').isVisible());
  const sideFirst = await phone.evaluate(() => {
    const side = document.querySelector('[data-testid="partner-status-card"]')?.getBoundingClientRect().top ?? 0;
    const main = document.querySelector('[data-testid="partner-universities"]')?.getBoundingClientRect().top ?? 0;
    return side < main;
  });
  check('phone: its standing comes first', sideFirst);
  check('phone: house rules', (await houseRules(phone)).length === 0, (await houseRules(phone)).join('; '));
  await shot(phone, 'phone-detail');
  await phone.locator('.mbar__back').click();
  check('phone: the back arrow returns to the list', await phone.waitForURL(/\/partners$/, { timeout: 15_000 }).then(() => true, () => false));
  await phoneCtx.close();

  check('no page error in any browser', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  await ctx.close();
} catch (error) {
  failures += 1;
  console.log(`FAIL  the run stopped: ${error?.stack ?? error}`);
} finally {
  await browser?.close().catch(() => undefined);
  // The staged universities go, with their people, exports and stored ZIPs.
  if (staged.schools.length) {
    await db.collection('universityexports').deleteMany({ school: { $in: staged.schools } });
    for (const id of staged.schools) rmSync(join(STORAGE_DIR, 'university-exports', String(id)), { recursive: true, force: true });
    const people = [...staged.students, ...staged.lecturers];
    await db.collection('accountdevices').deleteMany({ account: { $in: people } });
    await db.collection('students').deleteMany({ _id: { $in: staged.students } });
    await db.collection('lecturers').deleteMany({ _id: { $in: staged.lecturers } });
    await db.collection('departments').deleteMany({ _id: { $in: staged.departments } });
    await db.collection('faculties').deleteMany({ _id: { $in: staged.faculties } });
    await db.collection('schools').deleteMany({ _id: { $in: staged.schools } });
  }
  const ours = await db.collection('partners').find({ slug: { $in: [SLUG] } }).project({ _id: 1 }).toArray();
  const partnerIds = [...new Set([...made.partners.map(String), ...ours.map((p) => String(p._id))])].map((id) => new ObjectId(id));
  const users = await db.collection('partnerusers').find({ partner: { $in: partnerIds } }).project({ _id: 1 }).toArray();
  const userIds = [...new Set([...users.map((u) => String(u._id)), ...made.users.map(String)])].map((id) => new ObjectId(id));
  await db.collection('accountdevices').deleteMany({ kind: 'PARTNER', account: { $in: userIds } });
  await db.collection('signinchallenges').deleteMany({ kind: 'PARTNER', account: { $in: userIds } });
  await db.collection('partnerusers').deleteMany({ _id: { $in: userIds } });
  await db.collection('partnerinvites').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partnerauditevents').deleteMany({ partner: { $in: partnerIds } });
  await db.collection('partners').deleteMany({ _id: { $in: partnerIds }, isDefault: { $ne: true } });
  const partnersLeft = await db.collection('partners').countDocuments({ _id: { $in: partnerIds } });
  const schoolsLeft = await db.collection('schools').countDocuments({ _id: { $in: staged.schools } });
  const exportsLeft = await db.collection('universityexports').countDocuments({ school: { $in: staged.schools } });
  check('cleaned up: the partner, its team, the staged universities and their exports', partnersLeft === 0 && schoolsLeft === 0 && exportsLeft === 0);
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
