/**
 * A university's feature switches, as people meet them (white-label §7; the
 * user, 2026-12-22: "a university's feature switches are saved and shown,
 * but the apps don't act on them … build this").
 *
 * It stages a university of its own on the TEST database and lends it to a
 * partner made for the run. It never borrows FUTO: switching registration
 * off releases held scores and switching payment deadlines off clears
 * payment locks, for good, and other harnesses rely on both. It signs in the
 * university's Head, a student, the DVC and Exams & Records, then narrows
 * the partner's ceiling in two steps:
 *
 *   0. everything on: each app offers each feature;
 *   1. only transfers, the management portal and the ID check. Every menu
 *      item, phone tab, More item, settings tile and dashboard card of an
 *      off feature is gone; typing its address sends you home saying why,
 *      before the page sends a single request; a tab opened before the
 *      switch leaves the page it was on when that page is refused; and an
 *      allowed page makes no refused request and shows no toast;
 *   2. the management portal off too: an open Exams & Records tab is signed
 *      out with the reason, the DVC's sign-in is refused with it, and the
 *      Head's Semester Results goes.
 *
 *   FS_API=http://localhost:3100 npm run test:feature-switches-ui
 *
 * Needs the staff (:4200), student (:4201) and management (:4400) dev
 * servers; their :3000 calls are sent to the test API. Everything it makes
 * is removed at the end. Screenshots go to screenshots/feature-switches/.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';

const backend = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url));
const mongoose = backend('mongoose');
const bcrypt = backend('bcryptjs');

const API = process.env.FS_API ?? 'http://localhost:3100';
const STAFF = process.env.FS_STAFF ?? 'http://localhost:4200';
const STUDENT = process.env.FS_STUDENT ?? 'http://localhost:4201';
const MGMT = process.env.FS_MGMT ?? 'http://localhost:4400';
const DB = process.env.FS_DB ?? 'AchevaDB_e2e';
const ADMIN = process.env.FS_ADMIN ?? 'members@acheva.app';
const PASSWORD = process.env.FS_PASSWORD ?? 'Password8@';
const SHOTS = new URL('../screenshots/feature-switches/', import.meta.url).pathname;
const STAMP = Date.now().toString(36);
const DOMAIN = 'e2e.acheva.test';
const DESKTOP = { width: 1440, height: 950 };
const PHONE = { width: 390, height: 844 };

const ALL = [
  'messaging', 'moderation', 'corrections', 'transcripts', 'transfers', 'dues', 'school-fees',
  'results-hold', 'registration', 'payment-deadlines', 'management', 'old-results', 'alumni', 'identity-check',
];
const PHASE_1 = ['transfers', 'management', 'identity-check'];
const PHASE_2 = ['transfers', 'identity-check'];

if (/:3000\b/.test(API)) {
  console.error('Refusing to run against :3000 — start a test API (AchevaDB_e2e) and set FS_API.');
  process.exit(2);
}
if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}
mkdirSync(SHOTS, { recursive: true });

const env = readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url), 'utf8');
const uri = env
  .match(/^DATABASE_URI=(.*)$/m)[1]
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);

/** The apps seal bodies (AES-GCM under SHA-256 of ACHEVA_PAYLOAD_KEY); open one to read a refusal's code. */
const PAYLOAD_SECRET =
  process.env.ACHEVA_PAYLOAD_KEY ??
  (() => {
    try {
      return readFileSync(new URL('../.env', import.meta.url), 'utf8').match(/^ACHEVA_PAYLOAD_KEY=(.*)$/m)?.[1]?.trim().replace(/^["']|["']$/g, '');
    } catch {
      return undefined;
    }
  })();
const openBody = (body) => {
  if (!body || typeof body !== 'object' || !('iv' in body) || !('encryptedData' in body) || !PAYLOAD_SECRET) return body;
  const key = createHash('sha256').update(PAYLOAD_SECRET, 'utf8').digest();
  const data = Buffer.from(body.encryptedData, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(body.iv, 'base64'));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString('utf8'));
};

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
  return { status: res.status, data: json.data, message, code: json.code ?? json.data?.code };
}
const deviceKey = () => randomBytes(32).toString('base64url');
async function signIn(path, email) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const r = await call('POST', path, { body: { email, password: PASSWORD, deviceKey: deviceKey() } });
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

/** Every toast that appears, whatever it says, for the harness to read (all three apps use the snack bar). */
function watchToasts() {
  window.__toasts = [];
  new MutationObserver(() => {
    for (const node of document.querySelectorAll('mat-snack-bar-container, .mat-mdc-snack-bar-container')) {
      if (node.dataset.seen) continue;
      node.dataset.seen = '1';
      setTimeout(() => window.__toasts.push(node.innerText.replace(/\s+/g, ' ').trim()), 150);
    }
  }).observe(document, { childList: true, subtree: true });
}

/** A session put into storage once per tab, so a sign-out is not undone by a reload. */
const seedFor = (keys, session, extra = {}) => {
  const { accessToken, refreshToken, ...account } = session;
  return {
    script: ([k, t, r, a]) => {
      try {
        if (sessionStorage.getItem('fs-seeded')) return;
        sessionStorage.setItem('fs-seeded', '1');
        localStorage.setItem(k.token, t);
        localStorage.setItem(k.refresh, r);
        localStorage.setItem(k.account, a);
      } catch {
        // A frame with no storage of its own; the app's frame has it.
      }
    },
    args: [keys, accessToken, refreshToken ?? accessToken, JSON.stringify({ ...account, ...extra })],
  };
};
const STAFF_KEYS = { token: 'token', refresh: 'refresh_token', account: 'active_account' };
const MGMT_KEYS = { token: 'acheva-mgmt-token', refresh: 'acheva-mgmt-refresh', account: 'acheva-mgmt-account' };

const pageErrors = [];
async function newContext(browser, seed, viewport = DESKTOP) {
  const phone = viewport.width < 768;
  const ctx = await browser.newContext({
    viewport,
    ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
  await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
    route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
  );
  if (seed) await ctx.addInitScript(seed.script, seed.args);
  await ctx.addInitScript(watchToasts);
  return ctx;
}

/** A page with a log of its refused requests (method, path, status and the refusal's code). */
async function openPage(ctx, label) {
  const page = await ctx.newPage();
  const log = { failed: [], requests: [] };
  page.on('request', (req) => {
    const url = req.url();
    if (url.startsWith('http://localhost:3000') || url.startsWith(API)) {
      log.requests.push(`${req.method()} ${url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]}`);
    }
  });
  page.on('response', async (res) => {
    const url = res.url();
    if (!(url.startsWith('http://localhost:3000') || url.startsWith(API)) || res.status() < 400) return;
    let code = '';
    try {
      const body = openBody(await res.json());
      code = body?.code ?? body?.data?.code ?? '';
    } catch {
      // Not JSON.
    }
    log.failed.push(`${res.status()} ${res.request().method()} ${url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]}${code ? ` ${code}` : ''}`);
  });
  page.on('pageerror', (error) => pageErrors.push(`${label}: ${String(error).slice(0, 200)}`));
  return { page, log };
}
const takeToasts = (page) => page.evaluate(() => (window.__toasts ?? []).splice(0)).catch(() => []);
/** Wait for a toast matching `pattern`; every toast seen meanwhile comes back too. */
async function toastSoon(page, pattern, timeout = 15_000) {
  const seen = [];
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    seen.push(...(await takeToasts(page)));
    if (seen.some((toast) => pattern.test(toast))) return { ok: true, seen };
    await sleep(250);
  }
  return { ok: false, seen };
}
const pathOf = (page, app) => page.url().replace(app, '').split('?')[0];
const shot = (page, name) => page.screenshot({ path: `${SHOTS}${name}.png` }).catch(() => undefined);
const quiet = (log) => log.failed.length === 0;
const reset = (log) => {
  log.failed.length = 0;
  log.requests.length = 0;
};

/** The hrefs a menu offers. */
const hrefs = (page, selector) =>
  page.locator(selector).evaluateAll((links) => links.map((a) => a.getAttribute('href')).filter(Boolean));
const texts = (page, selector) =>
  page.locator(selector).evaluateAll((nodes) => nodes.map((n) => n.textContent.replace(/\s+/g, ' ').trim()));

/** Brand colours only and nothing heavier than 500, in the given regions (what this change draws). */
async function houseRules(page, selector) {
  return page.evaluate((rootSelector) => {
    const problems = [];
    const green = (value) => {
      const m = value.match(/rgba?\((\d+), (\d+), (\d+)/);
      if (!m) return false;
      const [r, g, b] = m.slice(1).map(Number);
      return g > 120 && g > r + 40 && g > b + 40;
    };
    for (const scope of document.querySelectorAll(rootSelector)) {
      for (const el of [scope, ...scope.querySelectorAll('*')]) {
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden') continue;
        const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (ownText && Number(style.fontWeight) > 500) problems.push(`weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
        if (green(style.color) || green(style.backgroundColor)) problems.push(`green on <${el.tagName.toLowerCase()}>`);
      }
    }
    return problems;
  }, selector);
}

// The menus' addresses for each feature, as the apps draw them.
const STAFF_OFF_LINKS = ['/messages', '/moderation', '/result-corrections', '/school-fees', '/department-office', '/dues-management'];
const STAFF_KEPT_LINKS = ['/dashboard', '/result-management', '/dvc-results', '/transfers', '/history', '/support', '/user-settings'];
const STUDENT_OFF_LINKS = ['/registration', '/messages', '/school-fees', '/dues'];
const STUDENT_KEPT_LINKS = ['/dashboard', '/results', '/payment-history', '/support'];
const STAFF_LINKS = 'nav.side-nav__scroll a.side-nav__link';
const STUDENT_LINKS = 'app-side-bar nav a[href]';
const MGMT_LINKS = 'nav.shell__nav a.shell__item';

await mongoose.connect(uri, { serverSelectionTimeoutMS: 30_000 });
const db = mongoose.connection.db;
const { ObjectId } = mongoose.Types;
const staged = {
  school: null, faculty: null, department: null, lecturers: [], students: [], partner: null, management: [],
};
let browser;

try {
  // ── A university of the run's own, lent to a partner of the run's own ─────
  const acheva = await db.collection('partners').findOne({ isDefault: true });
  if (!acheva) throw new Error("Acheva's own partner is missing: start the API once so its migration runs.");
  const now = new Date();
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const tag = STAMP.toUpperCase();
  staged.school = new ObjectId();
  await db.collection('schools').insertOne({
    _id: staged.school, name: `Feature Switch University ${STAMP}`, acronym: `FS${tag.slice(-4)}`, address: 'Nowhere',
    isActive: true, partner: acheva._id, createdAt: now, updatedAt: now,
  });
  staged.faculty = new ObjectId();
  await db.collection('faculties').insertOne({
    _id: staged.faculty, name: `Faculty of Switches ${tag}`, code: `F${tag}`.slice(0, 8), school: staged.school,
    isActive: true, createdAt: now, updatedAt: now,
  });
  staged.department = new ObjectId();
  await db.collection('departments').insertOne({
    _id: staged.department, name: `Department of Switches ${tag}`, code: `D${tag}`.slice(0, 8), faculty: staged.faculty,
    levelCount: 4, isActive: true, options: [], createdAt: now, updatedAt: now,
  });
  const hodEmail = `fs.hod.${STAMP}@${DOMAIN}`;
  const hodId = new ObjectId();
  await db.collection('lecturers').insertOne({
    // A title too: a Head without one is held at sign-in (2026-12-08).
    _id: hodId, titles: ['Dr.'], firstname: 'Ngozi', lastname: 'Switch', email: hodEmail, password: passwordHash,
    faculty: staged.faculty, department: staged.department, school: staged.school, emailVerified: true, isActive: true,
    role: 'HOD', otherRoles: [], accountType: 'LECTURER', assignedLevel: 'NONE', assignedLevelAdmissionYear: null,
    accessLevel: 'HOD', extraYearIntakes: [], setFollowedSession: null, refreshTokens: [], createdAt: now, updatedAt: now,
  });
  staged.lecturers.push(hodId);
  const studentEmail = `fs.student.${STAMP}@${DOMAIN}`;
  const studentId = new ObjectId();
  await db.collection('students').insertOne({
    _id: studentId, fullName: 'Ada Switch', registrationNumber: `FS${tag}`, email: studentEmail, password: passwordHash,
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
  const created = await call('POST', '/partners/admin', {
    token: admin,
    body: {
      name: `Feature Switch Partner ${STAMP}`, brandName: 'Switchboard', slug: `fs-${STAMP}`, serialPrefix: prefix,
      teamEmailDomains: [DOMAIN], ownerEmail: `fs.owner.${STAMP}@${DOMAIN}`, achevaNote: 'feature-switches-ui harness',
    },
  });
  if (created.status >= 300) throw new Error(`create partner → ${created.status} ${created.message}`);
  staged.partner = new ObjectId(created.data.id);
  const setCeiling = async (allowed) => {
    const r = await call('PUT', `/partners/admin/${staged.partner}/features`, { token: admin, body: { allowed, required: [] } });
    if (r.status >= 300) throw new Error(`features ceiling → ${r.status} ${r.message}`);
  };
  await setCeiling(ALL);
  const lent = await call('POST', `/partners/admin/${staged.partner}/universities`, { token: admin, body: { schoolId: String(staged.school) } });
  if (lent.status >= 300) throw new Error(`lend the university → ${lent.status} ${lent.message}`);

  /** Acheva appoints an office; its holder accepts the invite and is signed in. */
  const appoint = async (office, email, titles, firstname, lastname) => {
    const invite = await call('POST', '/management/admin/invites', { token: admin, body: { school: String(staged.school), office, email } });
    if (invite.status >= 300) throw new Error(`invite ${office} → ${invite.status} ${invite.message}`);
    const token = new URL(invite.data.inviteLink).searchParams.get('token');
    const registered = await call('POST', '/auth/management/register', {
      body: { token, email, titles, firstname, lastname, password: PASSWORD, confirmPassword: PASSWORD, deviceKey: deviceKey() },
    });
    if (registered.status >= 300) throw new Error(`register ${office} → ${registered.status} ${registered.message}`);
    const user = await db.collection('managementusers').findOne({ email });
    if (user) staged.management.push(user._id);
    return registered.data?.accessToken ? registered.data : signIn('/auth/management/login', email);
  };
  const dvcEmail = `fs.dvc.${STAMP}@${DOMAIN}`;
  const recordsEmail = `fs.records.${STAMP}@${DOMAIN}`;
  const dvc = await appoint('DVC', dvcEmail, ['Prof.'], 'Chidi', 'Switch');
  const records = await appoint('EXAMS_RECORDS', recordsEmail, ['Mrs.'], 'Amaka', 'Switch');
  const hod = await signIn('/auth/lecturers/signin', hodEmail);
  const student = await signIn('/auth/students/signin', studentEmail);
  check('the staged Head signs in without a hold', !hod.profileUpdateRequired);

  const featuresOf = async (token) => (await call('GET', '/features/me', { token })).data?.features ?? [];
  const sameSet = (a, b) => a.length === b.length && a.every((key) => b.includes(key));
  check('everything on: the API reads every feature on', sameSet(await featuresOf(hod.accessToken), ALL), (await featuresOf(hod.accessToken)).join(', '));

  browser = await chromium.launch();
  const staffSeed = seedFor(STAFF_KEYS, hod);
  const studentSeed = seedFor(STAFF_KEYS, student, { detailsRequired: false });

  // ── 0. Everything on: each app offers each feature ───────────────────────
  // This Head's tab stays open on Moderation through the switch.
  const parkedCtx = await newContext(browser, staffSeed);
  const parked = await openPage(parkedCtx, 'staff (open before the switch)');
  await parked.page.goto(`${STAFF}/moderation`, { waitUntil: 'domcontentloaded' });
  await parked.page.locator('button.moderations-tab').first().waitFor({ timeout: 40_000 });
  await soon(async () => (await hrefs(parked.page, STAFF_LINKS)).includes('/moderation'));
  const staffBefore = await hrefs(parked.page, STAFF_LINKS);
  check(
    "everything on: the Head's menu offers every feature's page",
    [...STAFF_OFF_LINKS, ...STAFF_KEPT_LINKS].every((href) => staffBefore.includes(href)),
    `missing ${[...STAFF_OFF_LINKS, ...STAFF_KEPT_LINKS].filter((href) => !staffBefore.includes(href)).join(', ')}`,
  );
  await shot(parked.page, 'staff-menu-everything-on');

  const studentBeforeCtx = await newContext(browser, studentSeed);
  const studentBefore = await openPage(studentBeforeCtx, 'student (everything on)');
  await studentBefore.page.goto(`${STUDENT}/dashboard`, { waitUntil: 'domcontentloaded' });
  await soon(async () => (await hrefs(studentBefore.page, STUDENT_LINKS)).includes('/dues'), 40_000);
  const studentLinksBefore = await hrefs(studentBefore.page, STUDENT_LINKS);
  check(
    "everything on: the student's menu offers registration, messages, school fees and dues",
    STUDENT_OFF_LINKS.every((href) => studentLinksBefore.includes(href)),
    studentLinksBefore.join(', '),
  );
  check(
    "everything on: the student's dashboard has the dues card",
    Boolean(await soon(() => studentBefore.page.locator('app-analytics-card', { hasText: 'Departmental Dues' }).count(), 20_000)),
  );
  check('…and asks for the dues standing', Boolean(await soon(() => studentBefore.log.requests.some((r) => r.includes('/dues/my-standing')), 20_000)));
  await studentBefore.page.goto(`${STUDENT}/results`, { waitUntil: 'domcontentloaded' });
  check('everything on: the results page offers the academic record PDF', Boolean(await soon(() => studentBefore.page.locator('app-transcript-download').count(), 30_000)));
  await studentBeforeCtx.close();

  const recordsCtx = await newContext(browser, seedFor(MGMT_KEYS, records));
  const recordsTab = await openPage(recordsCtx, 'Exams & Records');
  await recordsTab.page.goto(`${MGMT}/dashboard`, { waitUntil: 'domcontentloaded' });
  await soon(async () => (await texts(recordsTab.page, MGMT_LINKS)).some((t) => /Old Results/.test(t)), 40_000);
  const recordsNavBefore = await texts(recordsTab.page, MGMT_LINKS);
  check(
    'everything on: Exams & Records are offered Messages and Old Results',
    recordsNavBefore.some((t) => /Messages/.test(t)) && recordsNavBefore.some((t) => /Old Results/.test(t)),
    recordsNavBefore.join(' · '),
  );
  const dvcCtx = await newContext(browser, seedFor(MGMT_KEYS, dvc));
  const dvcTab = await openPage(dvcCtx, 'DVC');
  await dvcTab.page.goto(`${MGMT}/dashboard`, { waitUntil: 'domcontentloaded' });
  check(
    'everything on: the DVC is offered Messages',
    Boolean(await soon(async () => (await texts(dvcTab.page, MGMT_LINKS)).some((t) => /Messages/.test(t)), 40_000)),
  );

  // ── 1. Only transfers, the management portal and the ID check ────────────
  await setCeiling(PHASE_1);
  check('phase 1: the API reads only what the ceiling allows', sameSet(await featuresOf(hod.accessToken), PHASE_1), (await featuresOf(hod.accessToken)).join(', '));
  check("phase 1: the student's university reads the same", sameSet(await featuresOf(student.accessToken), PHASE_1));

  // The tab that was open on Moderation: its next request is refused, and it goes home saying why.
  await takeToasts(parked.page);
  const otherTab = parked.page.locator('button.moderations-tab:not(.moderations-tab--active)').first();
  await otherTab.click();
  const leftModeration = await toastSoon(parked.page, /Moderation is not available at your university/);
  check('a tab open on Moderation is told Moderation is not available', leftModeration.ok, leftModeration.seen.join(' | ') || 'no toast');
  check('…and taken to the dashboard', Boolean(await soon(() => pathOf(parked.page, STAFF) === '/dashboard', 15_000)), pathOf(parked.page, STAFF));
  check(
    '…and its menu loses Moderation without a reload',
    Boolean(await soon(async () => !(await hrefs(parked.page, STAFF_LINKS)).includes('/moderation'), 15_000)),
  );
  check('…with one toast, not one per refused request', leftModeration.seen.length + (await takeToasts(parked.page)).length <= 1, leftModeration.seen.join(' | '));
  await shot(parked.page, 'staff-open-tab-left-moderation');
  await parkedCtx.close();

  // A fresh visit as the Head: the menu, the allowed pages, the closed ones.
  const staffCtx = await newContext(browser, staffSeed);
  const staff = await openPage(staffCtx, 'staff (phase 1)');
  await staff.page.goto(`${STAFF}/dashboard`, { waitUntil: 'domcontentloaded' });
  await soon(async () => (await hrefs(staff.page, STAFF_LINKS)).includes('/transfers'), 40_000);
  await sleep(1500);
  const staffLinks = await hrefs(staff.page, STAFF_LINKS);
  check("phase 1: the Head's menu has no page of an off feature", STAFF_OFF_LINKS.every((href) => !staffLinks.includes(href)), staffLinks.join(', '));
  check('…and keeps every page of an allowed one', STAFF_KEPT_LINKS.every((href) => staffLinks.includes(href)), staffLinks.join(', '));
  const rulesStaff = await houseRules(staff.page, 'nav.side-nav__scroll');
  check("house rules on the Head's menu", rulesStaff.length === 0, rulesStaff.join('; '));
  await shot(staff.page, 'staff-menu-phase-1');
  for (const route of ['dashboard', 'result-management', 'transfers', 'dvc-results', 'history', 'support', 'user-settings']) {
    reset(staff.log);
    await takeToasts(staff.page);
    await staff.page.goto(`${STAFF}/${route}`, { waitUntil: 'domcontentloaded' });
    await soon(async () => (await hrefs(staff.page, STAFF_LINKS)).length > 0, 30_000);
    await sleep(3000);
    const toasts = await takeToasts(staff.page);
    check(`phase 1: /${route} opens quietly for the Head`, toasts.length === 0 && quiet(staff.log), [...toasts, ...staff.log.failed].join(' | '));
    if (route === 'user-settings') {
      const tiles = await texts(staff.page, 'a.tile');
      check(
        '…and Settings offers no dues tiles, but keeps the rest',
        !tiles.some((t) => /Payout Account|Departmental Dues/.test(t)) && tiles.some((t) => /Lecturer Management/.test(t)),
        tiles.join(' · '),
      );
    }
  }
  const staffClosed = [
    ['moderation', /Moderation is not available/],
    ['messages', /Messages are not available/],
    ['department-office', /Old results are not available/],
    ['school-fees', /School fees are not available/],
    ['dues-management', /Departmental dues are not available/],
    ['result-corrections', /Result Correction is not available/],
    ['user-settings/hod/departmental-dues', /Departmental dues are not available/],
    ['user-settings/hod/payout-account', /Departmental dues are not available/],
  ];
  for (const [route, says] of staffClosed) {
    reset(staff.log);
    await takeToasts(staff.page);
    await staff.page.goto(`${STAFF}/${route}`, { waitUntil: 'domcontentloaded' });
    const told = await toastSoon(staff.page, says);
    const home = await soon(() => pathOf(staff.page, STAFF) === '/dashboard', 15_000);
    await sleep(1000);
    check(
      `phase 1: /${route} sends the Head home saying why, and sends nothing`,
      told.ok && Boolean(home) && quiet(staff.log),
      [pathOf(staff.page, STAFF), ...told.seen, ...staff.log.failed].join(' | '),
    );
  }
  const notAvailable = staff.page.locator('mat-snack-bar-container, .mat-mdc-snack-bar-container').first();
  await staff.page.goto(`${STAFF}/moderation`, { waitUntil: 'domcontentloaded' });
  await notAvailable.waitFor({ timeout: 15_000 }).catch(() => undefined);
  const rulesToast = await houseRules(staff.page, 'mat-snack-bar-container, .mat-mdc-snack-bar-container');
  check('house rules on the "Not available" notice', rulesToast.length === 0, rulesToast.join('; '));
  await shot(staff.page, 'staff-not-available');
  await staffCtx.close();

  // The Head on a phone: the tabs and More.
  const staffPhoneCtx = await newContext(browser, staffSeed, PHONE);
  const staffPhone = await openPage(staffPhoneCtx, 'staff phone (phase 1)');
  await staffPhone.page.goto(`${STAFF}/dashboard`, { waitUntil: 'domcontentloaded' });
  await staffPhone.page.locator('a.bnav__tab').first().waitFor({ timeout: 40_000 });
  await sleep(1500);
  const staffTabs = await hrefs(staffPhone.page, 'a.bnav__tab');
  check("phase 1: the Head's phone tabs drop Messages and keep the rest", !staffTabs.includes('/messages') && ['/dashboard', '/result-management', '/dvc-results'].every((href) => staffTabs.includes(href)), staffTabs.join(', '));
  await staffPhone.page.locator('button.bnav__tab', { hasText: 'More' }).click();
  await staffPhone.page.locator('.more__item').first().waitFor({ timeout: 15_000 });
  const staffMore = await texts(staffPhone.page, '.more__item .more__text');
  check(
    "…and More lists no page of an off feature",
    !staffMore.some((t) => /^(Messages|Moderation|Result Correction|School Fees|Department Office|Dues Management)\b/.test(t)) && staffMore.some((t) => /Transfers/.test(t)),
    staffMore.join(' · '),
  );
  check('…quietly', quiet(staffPhone.log) && (await takeToasts(staffPhone.page)).length === 0, staffPhone.log.failed.join(' | '));
  await shot(staffPhone.page, 'staff-phone-more-phase-1');
  await staffPhoneCtx.close();

  // The student.
  const studentCtx = await newContext(browser, studentSeed);
  const studentTab = await openPage(studentCtx, 'student (phase 1)');
  await studentTab.page.goto(`${STUDENT}/dashboard`, { waitUntil: 'domcontentloaded' });
  await soon(async () => (await hrefs(studentTab.page, STUDENT_LINKS)).includes('/payment-history'), 40_000);
  await sleep(3000);
  const studentLinks = await hrefs(studentTab.page, STUDENT_LINKS);
  check("phase 1: the student's menu has no registration, messages, school fees or dues", STUDENT_OFF_LINKS.every((href) => !studentLinks.includes(href)), studentLinks.join(', '));
  check('…and keeps the rest', STUDENT_KEPT_LINKS.every((href) => studentLinks.includes(href)), studentLinks.join(', '));
  check("…the dashboard has no dues card", (await studentTab.page.locator('app-analytics-card', { hasText: 'Departmental Dues' }).count()) === 0);
  check('…and never asks for the dues standing', !studentTab.log.requests.some((r) => r.includes('/dues/my-standing')));
  const studentToasts = await takeToasts(studentTab.page);
  check('…quietly', studentToasts.length === 0 && quiet(studentTab.log), [...studentToasts, ...studentTab.log.failed].join(' | '));
  const rulesStudent = await houseRules(studentTab.page, 'app-side-bar nav');
  check("house rules on the student's menu", rulesStudent.length === 0, rulesStudent.join('; '));
  await shot(studentTab.page, 'student-dashboard-phase-1');
  for (const route of ['results', 'payment-history', 'support', 'settings/profile']) {
    reset(studentTab.log);
    await studentTab.page.goto(`${STUDENT}/${route}`, { waitUntil: 'domcontentloaded' });
    await soon(async () => (await hrefs(studentTab.page, STUDENT_LINKS)).length > 0, 30_000);
    await sleep(3000);
    const toasts = await takeToasts(studentTab.page);
    check(`phase 1: /${route} opens quietly for the student`, toasts.length === 0 && quiet(studentTab.log), [...toasts, ...studentTab.log.failed].join(' | '));
    if (route === 'results') {
      check('…with no academic record PDF to download', (await studentTab.page.locator('app-transcript-download').count()) === 0);
    }
  }
  const studentClosed = [
    ['messages', /Messages are not available/],
    ['registration', /Compulsory registration is not available/],
    ['school-fees', /School fees are not available/],
    ['school-fees/receipt', /School fees are not available/],
    ['dues', /Departmental dues are not available/],
  ];
  for (const [route, says] of studentClosed) {
    reset(studentTab.log);
    await takeToasts(studentTab.page);
    await studentTab.page.goto(`${STUDENT}/${route}`, { waitUntil: 'domcontentloaded' });
    const told = await toastSoon(studentTab.page, says);
    const home = await soon(() => pathOf(studentTab.page, STUDENT) === '/dashboard', 15_000);
    await sleep(1000);
    check(
      `phase 1: /${route} sends the student home saying why, and sends nothing`,
      told.ok && Boolean(home) && quiet(studentTab.log),
      [pathOf(studentTab.page, STUDENT), ...told.seen, ...studentTab.log.failed].join(' | '),
    );
  }
  await studentCtx.close();

  const studentPhoneCtx = await newContext(browser, studentSeed, PHONE);
  const studentPhone = await openPage(studentPhoneCtx, 'student phone (phase 1)');
  await studentPhone.page.goto(`${STUDENT}/dashboard`, { waitUntil: 'domcontentloaded' });
  await studentPhone.page.locator('a.bnav__tab').first().waitFor({ timeout: 40_000 });
  await sleep(1500);
  const tabs = await studentPhone.page.locator('a.bnav__tab').evaluateAll((links) =>
    links.map((a) => `${a.querySelector('.bnav__label')?.textContent.trim()} ${a.getAttribute('href')}`),
  );
  check("phase 1: the student's phone tabs are Home, Results and Payments", tabs.length === 3 && /^Home /.test(tabs[0]) && /^Results /.test(tabs[1]), tabs.join(' · '));
  check('…and Payments opens the payment history', tabs.some((t) => t === 'Payments /payment-history'), tabs.join(' · '));
  await studentPhone.page.locator('button.bnav__tab', { hasText: 'More' }).click();
  await studentPhone.page.locator('.more__item').first().waitFor({ timeout: 15_000 });
  const studentMore = await texts(studentPhone.page, '.more__item .more__text .acva-para-2');
  check(
    '…and More lists no registration, school fees or dues',
    !studentMore.some((t) => /Course registration|School fees|Departmental dues/.test(t)) && studentMore.some((t) => /Payment history/.test(t)),
    studentMore.join(' · '),
  );
  check('…quietly', quiet(studentPhone.log) && (await takeToasts(studentPhone.page)).length === 0, studentPhone.log.failed.join(' | '));
  await shot(studentPhone.page, 'student-phone-more-phase-1');
  await studentPhoneCtx.close();

  // The management portal: Messages and Old Results go, the portal stays.
  await dvcTab.page.reload({ waitUntil: 'domcontentloaded' });
  await soon(async () => (await texts(dvcTab.page, MGMT_LINKS)).length > 0, 40_000);
  await sleep(1500);
  const dvcNav = await texts(dvcTab.page, MGMT_LINKS);
  check('phase 1: the DVC is no longer offered Messages', !dvcNav.some((t) => /Messages/.test(t)) && dvcNav.some((t) => /Results/.test(t)), dvcNav.join(' · '));
  reset(dvcTab.log);
  await takeToasts(dvcTab.page);
  await dvcTab.page.goto(`${MGMT}/messages`, { waitUntil: 'domcontentloaded' });
  const dvcTold = await toastSoon(dvcTab.page, /Messages are not available at your university/);
  check(
    "…and the DVC's /messages sends them home saying why",
    dvcTold.ok && Boolean(await soon(() => pathOf(dvcTab.page, MGMT) === '/dashboard', 15_000)) && quiet(dvcTab.log),
    [pathOf(dvcTab.page, MGMT), ...dvcTold.seen, ...dvcTab.log.failed].join(' | '),
  );
  await recordsTab.page.reload({ waitUntil: 'domcontentloaded' });
  await soon(async () => (await texts(recordsTab.page, MGMT_LINKS)).length > 0, 40_000);
  await sleep(1500);
  const recordsNav = await texts(recordsTab.page, MGMT_LINKS);
  check('phase 1: Exams & Records lose Messages and Old Results', !recordsNav.some((t) => /Messages|Old Results/.test(t)) && recordsNav.length > 0, recordsNav.join(' · '));
  const rulesMgmt = await houseRules(recordsTab.page, 'nav.shell__nav');
  check("house rules on the management portal's menu", rulesMgmt.length === 0, rulesMgmt.join('; '));
  await shot(recordsTab.page, 'records-menu-phase-1');
  for (const [route, says] of [['old-results', /Old results are not available/], ['messages', /Messages are not available/]]) {
    reset(recordsTab.log);
    await takeToasts(recordsTab.page);
    await recordsTab.page.goto(`${MGMT}/${route}`, { waitUntil: 'domcontentloaded' });
    const told = await toastSoon(recordsTab.page, says);
    const home = await soon(() => pathOf(recordsTab.page, MGMT) === '/dashboard', 15_000);
    await sleep(1000);
    check(
      `phase 1: /${route} sends Exams & Records home saying why, and sends nothing`,
      told.ok && Boolean(home) && quiet(recordsTab.log),
      [pathOf(recordsTab.page, MGMT), ...told.seen, ...recordsTab.log.failed].join(' | '),
    );
  }
  await recordsTab.page.goto(`${MGMT}/dashboard`, { waitUntil: 'domcontentloaded' });
  await soon(async () => (await texts(recordsTab.page, MGMT_LINKS)).length > 0, 40_000);
  await sleep(1500);
  await takeToasts(recordsTab.page);

  // ── 2. The management portal off too ──────────────────────────────────────
  await setCeiling(PHASE_2);
  check('phase 2: the API reads the management portal off', !(await featuresOf(hod.accessToken)).includes('management'));
  const refused = await call('POST', '/auth/management/login', { body: { email: dvcEmail, password: PASSWORD, deviceKey: deviceKey() } });
  check(
    "phase 2: the API refuses the DVC's sign-in, saying why",
    refused.status === 403 && /Management portal is not available at your university/.test(refused.message),
    `${refused.status} ${refused.code ?? ''} ${refused.message}`,
  );

  // The Exams & Records tab still open: its next request signs it out with the reason.
  // Exams & Records' menu item reads "Approved results".
  await recordsTab.page.locator(MGMT_LINKS, { hasText: /results/i }).first().click();
  const signedOut = await toastSoon(recordsTab.page, /Management portal is not available at your university/);
  check('an open Exams & Records tab is told the management portal is not available', signedOut.ok, signedOut.seen.join(' | ') || 'no toast');
  check('…and signed out to the sign-in page', Boolean(await soon(() => pathOf(recordsTab.page, MGMT) === '/login', 15_000)), pathOf(recordsTab.page, MGMT));
  check(
    '…its session gone from the browser',
    !(await recordsTab.page.evaluate(() => localStorage.getItem('acheva-mgmt-token'))),
  );
  await shot(recordsTab.page, 'records-signed-out-phase-2');
  await recordsCtx.close();
  await dvcCtx.close();

  // The DVC signing in afresh is refused, with the reason.
  const signInCtx = await newContext(browser, null);
  const signInTab = await openPage(signInCtx, 'DVC sign-in');
  await signInTab.page.goto(`${MGMT}/login`, { waitUntil: 'domcontentloaded' });
  await signInTab.page.locator('input[formcontrolname="email"]').fill(dvcEmail);
  await signInTab.page.locator('input[formcontrolname="password"]').fill(PASSWORD);
  await signInTab.page.locator('button.login-form__submit').click();
  const dvcRefused = await toastSoon(signInTab.page, /Management portal is not available at your university/);
  check("the DVC's sign-in is refused with the reason", dvcRefused.ok, dvcRefused.seen.join(' | ') || 'no toast');
  check('…and stays on the sign-in page', pathOf(signInTab.page, MGMT) === '/login', pathOf(signInTab.page, MGMT));
  await shot(signInTab.page, 'dvc-sign-in-refused-phase-2');
  await signInCtx.close();

  // The Head loses Semester Results.
  const staffAfterCtx = await newContext(browser, staffSeed);
  const staffAfter = await openPage(staffAfterCtx, 'staff (phase 2)');
  await staffAfter.page.goto(`${STAFF}/dashboard`, { waitUntil: 'domcontentloaded' });
  await soon(async () => (await hrefs(staffAfter.page, STAFF_LINKS)).includes('/transfers'), 40_000);
  await sleep(1500);
  const staffLinksAfter = await hrefs(staffAfter.page, STAFF_LINKS);
  check("phase 2: the Head's menu loses Semester Results", !staffLinksAfter.includes('/dvc-results') && staffLinksAfter.includes('/transfers'), staffLinksAfter.join(', '));
  reset(staffAfter.log);
  await takeToasts(staffAfter.page);
  await staffAfter.page.goto(`${STAFF}/dvc-results`, { waitUntil: 'domcontentloaded' });
  const semesterTold = await toastSoon(staffAfter.page, /Management portal is not available at your university/);
  check(
    '…and /dvc-results sends them home saying why, and sends nothing',
    semesterTold.ok && Boolean(await soon(() => pathOf(staffAfter.page, STAFF) === '/dashboard', 15_000)) && quiet(staffAfter.log),
    [pathOf(staffAfter.page, STAFF), ...semesterTold.seen, ...staffAfter.log.failed].join(' | '),
  );
  await staffAfterCtx.close();

  check('no page error in any app', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} catch (error) {
  failures += 1;
  console.log(`FAIL  the run stopped: ${error?.stack ?? error}`);
} finally {
  await browser?.close().catch(() => undefined);
  const people = [...staged.lecturers, ...staged.students, ...staged.management];
  if (staged.partner) {
    const users = await db.collection('partnerusers').find({ partner: staged.partner }).project({ _id: 1 }).toArray();
    const userIds = users.map((u) => u._id);
    await db.collection('accountdevices').deleteMany({ account: { $in: userIds } });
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
    (staged.school ? await db.collection('managementusers').countDocuments({ school: staged.school }) : 0);
  check('cleaned up: the university, its people, its management accounts and the partner', left === 0);
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
