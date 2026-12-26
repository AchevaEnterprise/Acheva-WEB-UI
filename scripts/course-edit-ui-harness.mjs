/**
 * Course edit and delete in browsers (the user, 2026-12-24): "if a result
 * has been created on a course, you should not be able to delete the
 * course … a course can be edited, and the change only applies from the
 * moment it was edited upwards … this is for both HOD and admin."
 *
 *   CU_API=http://localhost:3100 CU_STAFF=http://localhost:4200 \
 *   CU_ADMIN_APP=http://localhost:4300 npm run test:course-edit-ui
 *
 * The Head (staff portal, Course Management) and Acheva (admin console,
 * Courses) each open Edit and Delete: the forward-only line, the units and
 * the curriculum rows that follow them, the Course Type locked by a
 * result, a semester's minimum raised only when they say so, a course
 * with a result that cannot be deleted (Edit instead), and one with none
 * that can. Brand rules on every dialog, and the Head's page on a phone.
 *
 * The apps' :3000 calls are rerouted to the test API. It stages its own
 * department, Head, courses and one draft result, so no real course or
 * curriculum is touched. Refuses the dev API (:3000) and any database
 * whose name lacks "e2e" or "test". Removes everything it made.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const API = (process.env.CU_API ?? 'http://localhost:3100').replace(/\/+$/, '');
const STAFF = (process.env.CU_STAFF ?? 'http://localhost:4200').replace(/\/+$/, '');
const ADMIN_APP = (process.env.CU_ADMIN_APP ?? 'http://localhost:4300').replace(/\/+$/, '');
const DB = process.env.CU_DB ?? 'AchevaDB_e2e';
const ADMIN = process.env.CU_ADMIN ?? 'members@acheva.app';
const ADMIN_PASSWORD = process.env.CU_ADMIN_PASSWORD ?? 'Password8@';
const OUT = process.env.CU_OUT ?? 'screenshots/course-edit';
const STAMP = Date.now();
const HEAD_PASSWORD = `Edit8@${randomBytes(6).toString('hex')}`;
const FIRST = '1ST SEMESTER';

if (/:3000(\/|$)/.test(API)) {
  console.error('Refusing to run against the dev API on :3000.');
  process.exit(2);
}
if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}

const nestRequire = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url));
const mongoose = nestRequire('mongoose');
const bcrypt = nestRequire('bcryptjs');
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

const letters = (n) =>
  Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');

async function call(method, path, { body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, message: json.message, code: json.code };
}

async function context(browser, seed, viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({ viewport });
  await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
    route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
  );
  await ctx.addInitScript(seed.script, seed.args);
  return ctx;
}

const staffSeed = (s) => ({
  script: ([t, r, a]) => {
    if (!localStorage.getItem('token')) {
      localStorage.setItem('token', t);
      localStorage.setItem('refresh_token', r);
      localStorage.setItem('active_account', a);
    }
  },
  args: [s.accessToken, s.refreshToken, JSON.stringify(s.account)],
});

const adminSeed = (s) => ({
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
  args: [s.accessToken, s.refreshToken ?? '', JSON.stringify(s.account)],
});

/** Never `networkidle`: the staff shell holds the message stream open. */
async function open(page, url, selector) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.locator(selector).first().waitFor({ timeout: 90_000 });
  // A dev server shows an error raised while no browser was connected on
  // the next page that connects, even once fixed: reload past it.
  if (await page.locator('vite-error-overlay').count()) {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 90_000 });
    await page.locator(selector).first().waitFor({ timeout: 90_000 });
  }
}

/** Waits for text anywhere on the page (a snack bar's innerText is empty while it animates in). */
async function seen(page, text, timeout = 15_000) {
  try {
    await page.waitForFunction((t) => document.body.textContent.includes(t), text, { timeout });
    return true;
  } catch {
    return false;
  }
}

async function soon(fn, timeout = 15_000) {
  const until = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value || Date.now() > until) return value;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Weight above 500, a green, an unfilled button without a border, or a button label above 400, inside `root`. */
async function houseRules(page, root) {
  return page.evaluate((rootSelector) => {
    const problems = [];
    const scope = document.querySelector(rootSelector) ?? document.body;
    // rgb()/rgba(), or color(srgb …), which is how a color-mix() computes.
    const channels = (value) => {
      const rgb = value.match(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?/);
      if (rgb) return { r: +rgb[1], g: +rgb[2], b: +rgb[3], a: rgb[4] === undefined ? 1 : +rgb[4] };
      const srgb = value.match(/color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)(?: \/ ([\d.]+))?\)/);
      if (srgb) return { r: srgb[1] * 255, g: srgb[2] * 255, b: srgb[3] * 255, a: srgb[4] === undefined ? 1 : +srgb[4] };
      return null;
    };
    const green = (value) => {
      const c = channels(value);
      return !!c && c.a > 0 && c.g > 120 && c.g > c.r + 40 && c.g > c.b + 40;
    };
    for (const el of scope.querySelectorAll('*')) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const style = getComputedStyle(el);
      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (ownText && Number(style.fontWeight) > 500) {
        problems.push(`weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
      }
      if (green(style.color) || green(style.backgroundColor)) {
        problems.push(`green on <${el.tagName.toLowerCase()} class="${el.className}">`);
      }
      const iconOnly = !el.textContent.trim() && !!el.getAttribute('aria-label');
      if (el.tagName === 'BUTTON' && !iconOnly && !el.closest('mat-radio-button')) {
        // A filled button's fill is its edge; an unfilled one needs a border.
        const fill = channels(style.backgroundColor);
        const filled = !!fill && fill.a > 0 && !(fill.r > 240 && fill.g > 240 && fill.b > 240);
        const bordered = parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none';
        if (!bordered && !filled) {
          problems.push(`button without a border: "${el.textContent.trim().slice(0, 30)}" (background ${style.backgroundColor}, class "${el.className}")`);
        }
        const label = el.querySelector('.mdc-button__label') ?? el;
        if (Number(getComputedStyle(label).fontWeight) > 400) {
          problems.push(`button label weight ${getComputedStyle(label).fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
        }
      }
    }
    return [...new Set(problems)].slice(0, 6);
  }, root);
}

async function shot(page, name) {
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false }).catch(() => undefined);
}

/** The value a Material select shows (its placeholder does not count). */
const selected = async (page, selectId) =>
  ((await page.locator(`#${selectId} .mat-mdc-select-value-text`).textContent().catch(() => '')) ?? '').trim();

/**
 * Opens a Material select by its id and picks the option whose text is
 * exactly `text`. A select with no options yet will not open, so it tries
 * again until the option is there.
 */
async function pick(page, selectId, text) {
  const exact = new RegExp(`^\\s*${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
  const option = page.locator('mat-option').filter({ hasText: exact }).first();
  const until = Date.now() + 30_000;
  while (!(await option.isVisible().catch(() => false))) {
    if (Date.now() > until) throw new Error(`"${text}" is not offered in #${selectId}`);
    if (!(await page.locator('.mat-mdc-select-panel').count())) await page.locator(`#${selectId}`).click();
    await page.waitForTimeout(400);
  }
  await option.click();
  await soon(async () => (await selected(page, selectId)) === text, 10_000);
}

/** True once the element's centre is on screen and nothing covers it. */
const inSight = (locator) =>
  soon(
    () =>
      locator
        .evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return !!top && (top === el || el.contains(top));
        })
        .catch(() => false),
    5_000,
  );

const dialogs = (page) => page.locator('mat-dialog-container');
const closed = async (page) => {
  try {
    await dialogs(page).first().waitFor({ state: 'detached', timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
};

mkdirSync(OUT, { recursive: true });
await mongoose.connect(uri);
const db = mongoose.connection;
const { ObjectId } = mongoose.Types;
const browser = await chromium.launch();

const now = new Date();
const DEPT = new ObjectId();
const HEAD = new ObjectId();
const RESULT = new ObjectId();
let school = null;
let prefix = null;

try {
  // ── The setting: a faculty of a university, and a free code prefix ────
  let faculty = null;
  for (const department of await db.collection('departments').find({ name: /physics/i, isActive: { $ne: false } }).toArray()) {
    faculty = await db.collection('faculties').findOne({ _id: department.faculty, school: { $ne: null } });
    if (faculty) break;
  }
  faculty ??= await db.collection('faculties').findOne({ school: { $ne: null } });
  if (!faculty) throw new Error('No faculty with a university on the test database.');
  school = faculty.school;
  const schoolDoc = await db.collection('schools').findOne({ _id: school });
  if (!schoolDoc) throw new Error('The faculty names a university that does not exist.');
  for (let i = 0; i < 20 && !prefix; i += 1) {
    const candidate = `Q${letters(2)}`;
    const used = await db.collection('courses').countDocuments({ school, courseCode: new RegExp(`^${candidate} `) });
    if (!used) prefix = candidate;
  }
  if (!prefix) throw new Error('Could not find a free course-code prefix.');
  const template = await db.collection('results').findOne({ school }, { sort: { updatedAt: -1 } });
  if (!template) throw new Error('No result in that university to copy.');

  // ── Staging: a department, its Head ───────────────────────────────────
  const deptName = `Course Edit UI ${STAMP}`;
  await db.collection('departments').insertOne({
    _id: DEPT,
    name: deptName,
    code: `CU${letters(4)}`,
    faculty: faculty._id,
    isActive: true,
    options: [],
    levelCount: 5,
    createdAt: now,
    updatedAt: now,
    __v: 0,
  });
  const headEmail = `course.edit.ui.${STAMP}@e2e.acheva.test`;
  const headLastname = `Editui${letters(3).toLowerCase()}`;
  await db.collection('lecturers').insertOne({
    _id: HEAD,
    titles: ['Dr'],
    firstname: 'Coursehead',
    middlename: '',
    lastname: headLastname,
    email: headEmail,
    password: bcrypt.hashSync(HEAD_PASSWORD, 10),
    faculty: faculty._id,
    department: DEPT,
    school,
    emailVerified: true,
    isActive: true,
    role: 'HOD',
    otherRoles: [],
    accountType: 'LECTURER',
    assignedLevel: 'NONE',
    accessLevel: 'HOD',
    refreshTokens: [],
    extraYearIntakes: [],
    formerHolders: [],
    mustUpdateProfile: false,
    createdAt: now,
    updatedAt: now,
    __v: 0,
  });

  const signin = await call('POST', '/auth/lecturers/signin', {
    body: { email: headEmail, password: HEAD_PASSWORD, deviceKey: randomBytes(32).toString('base64url') },
  });
  if (signin.status >= 300) throw new Error(`Head sign-in → ${signin.status} ${signin.message}`);
  const { accessToken: headToken, refreshToken: headRefresh, ...headAccount } = signin.data;

  // ── The courses: A has a result, B and C have none ────────────────────
  const code = (n) => `${prefix} ${n}`;
  const title = (n) => `Course Edit UI ${n} ${STAMP}`;
  const ids = {};
  for (const [key, n, units] of [['A', 101, 3], ['B', 103, 2], ['C', 105, 2]]) {
    const created = await call('POST', '/courses', {
      token: headToken,
      body: {
        courseCode: code(n),
        courseTitle: title(n),
        level: '100',
        semester: FIRST,
        courseLoad: units,
        faculty: String(faculty._id),
        department: String(DEPT),
      },
    });
    const doc = await db.collection('courses').findOne({ school, courseCode: code(n) });
    if (!doc) throw new Error(`Could not stage ${code(n)}: ${created.status} ${created.message}`);
    ids[key] = doc._id;
    const row = await call('POST', '/curriculum/entry', {
      token: headToken,
      body: { departmentId: String(DEPT), courseId: String(doc._id), level: '100', semester: FIRST, units, type: 'COMPULSORY' },
    });
    if (row.status >= 300) throw new Error(`Could not put ${code(n)} on the curriculum: ${row.status} ${row.message}`);
  }
  const A = code(101);
  const B = code(103);
  const C = code(105);
  const oldTitleA = title(101);

  // A draft of the Head's own on A: "a result has been created on it".
  const { _id: _unused, ...rest } = template;
  await db.collection('results').insertOne({
    ...rest,
    _id: RESULT,
    course: ids.A,
    courseSnapshot: null,
    status: 'DRAFT',
    hasBeenSent: false,
    uploadedBy: HEAD,
    currentHandler: HEAD,
    receivingHandler: null,
    department: DEPT,
    faculty: faculty._id,
    school,
    workflowHistory: [],
    createdAt: now,
    updatedAt: now,
  });

  // The semester's minimum is exactly what its compulsory courses come to
  // (3 + 2 + 2), so one more unit on C lifts it.
  await db.collection('curriculumblocksettings').insertOne({
    school,
    department: DEPT,
    level: '100',
    semester: FIRST,
    minUnits: 7,
    updatedBy: null,
    createdAt: now,
    updatedAt: now,
  });
  const block = () => db.collection('curriculumblocksettings').findOne({ department: DEPT, level: '100', semester: FIRST });
  const course = (key) => db.collection('courses').findOne({ _id: ids[key] });
  const rowOf = (key) => db.collection('curriculumcourses').findOne({ department: DEPT, course: ids[key], isActive: { $ne: false } });

  // ══ The Head, on the staff portal ═════════════════════════════════════
  const staffCtx = await context(browser, staffSeed({ accessToken: headToken, refreshToken: headRefresh, account: headAccount }));
  const staff = await staffCtx.newPage();
  const PAGE = `${STAFF}/user-settings/hod/course-management`;
  await open(staff, PAGE, `[data-testid="edit-${C}"]`);
  const staffButton = (kind, c) => staff.locator(`[data-testid="${kind}-${c}"] button`);
  check(
    'the Head sees Edit and Delete on each of the three courses',
    (await Promise.all([A, B, C].flatMap((c) => [staffButton('edit', c).count(), staffButton('delete', c).count()]))).every((n) => n === 1),
  );
  const tableRules = await houseRules(staff, 'app-course-management table');
  check('Course Management keeps the house rules (weight, no green, bordered buttons)', tableRules.length === 0, tableRules.join('; '));

  // ── Edit C: one more unit lifts the semester's minimum ────────────────
  await staffButton('edit', C).click();
  const lead = staff.locator('mat-dialog-container [data-testid="forward-only"]');
  await lead.waitFor({ timeout: 20_000 });
  check('the edit dialog says a change applies from now on', /applies from now on/.test(await lead.textContent()));
  check('…and that C has no results yet', (await lead.textContent()).includes('has no results yet'));
  check('C\'s Course Type can change (no result locks it)', (await staff.locator('mat-dialog-container [data-testid="shape-locked"]').count()) === 0);
  const units = staff.locator('mat-dialog-container [data-testid="units"]');
  check('the units read 2', (await units.textContent()).trim() === '2', await units.textContent());
  check('the dialog lists the curriculum row', (await staff.locator('mat-dialog-container').textContent()).includes(deptName));
  await staff.locator('mat-dialog-container .ce-units__row app-button').nth(1).locator('button').click();
  check('+ makes it 3', (await soon(async () => (await units.textContent()).trim() === '3')) === true, await units.textContent());
  check('the dialog says the rows follow the units', await staff.locator('mat-dialog-container [data-testid="rows-follow"]').isVisible());
  await shot(staff, 'staff-edit-units');
  await staff.locator('mat-dialog-actions button', { hasText: /^\s*Save\s*$/ }).click();
  const refusal = staff.locator('mat-dialog-container [data-testid="refusal"]');
  await refusal.waitFor({ timeout: 20_000 }).catch(() => undefined);
  const refusalText = (await refusal.textContent().catch(() => '')) ?? '';
  check('saving asks first: the compulsory courses would come to 8, over the minimum of 7', /8/.test(refusalText) && /7/.test(refusalText), refusalText.trim());
  const raise = refusal.locator('button');
  check('…offering "Raise to 8 units and save"', /Raise to 8 units and save/.test((await raise.textContent().catch(() => '')) ?? ''));
  check('…and Save waits while the question stands', await staff.locator('mat-dialog-actions button', { hasText: /^\s*Save\s*$/ }).isDisabled());
  check('…the question is on screen', await inSight(raise));
  check('…and no error toast repeats it', !(await staff.evaluate(() => document.body.textContent.includes('Invalid Request'))));
  const editRules = await houseRules(staff, 'mat-dialog-container');
  check('the edit dialog keeps the house rules', editRules.length === 0, editRules.join('; '));
  await shot(staff, 'staff-edit-raise');
  check('nothing was saved before the answer', (await course('C')).courseLoad === 2 && (await block()).minUnits === 7);
  await raise.click();
  check('raising and saving closes the dialog', await closed(staff));
  check('…with "saved" and the minimum raised', (await seen(staff, `${C} saved`)) && (await seen(staff, 'Minimum raised')));
  check('C has 3 units now, and so has its row', (await course('C')).courseLoad === 3 && (await rowOf('C'))?.units === 3);
  check('the minimum is 8 now', (await block()).minUnits === 8, JSON.stringify((await block())?.minUnits));
  check('the list shows 3 Units for C', await soon(async () => (await staff.locator('tr', { hasText: C }).textContent()).includes('3 Units')));

  // ── Edit A: it has a result, which keeps A as it was ──────────────────
  await staffButton('edit', A).click();
  await lead.waitFor({ timeout: 20_000 });
  check('A\'s dialog says 1 result keeps A as it was', (await lead.textContent()).includes('1 result keeps'), (await lead.textContent()).trim());
  check('A\'s Course Type is locked, and says why', await staff.locator('mat-dialog-container [data-testid="shape-locked"]').isVisible());
  check(
    '…its choices cannot be picked',
    (await staff.locator('mat-dialog-container input[type="radio"]').evaluateAll((inputs) => inputs.length > 0 && inputs.every((i) => i.disabled))) === true,
  );
  const newTitleA = `Course Edit UI Renamed ${STAMP}`;
  await staff.locator('mat-dialog-container #ce-title').fill(newTitleA);
  await staff.locator('mat-dialog-actions button', { hasText: /^\s*Save\s*$/ }).click();
  check('renaming A saves', await closed(staff));
  check('…"1 result keeps the course as it was"', await seen(staff, '1 result keeps the course as it was'));
  const renamed = await course('A');
  check('A is renamed', renamed.courseTitle === newTitleA, renamed.courseTitle);
  const kept = await db.collection('results').findOne({ _id: RESULT });
  check('the result made before keeps the old title', kept?.courseSnapshot?.courseTitle === oldTitleA, JSON.stringify(kept?.courseSnapshot?.courseTitle));
  const lastEdit = renamed.editHistory?.at(-1);
  check('the edit is signed by the Head', !!lastEdit?.byName && lastEdit.byName.includes(headLastname) && lastEdit.byName !== 'Acheva', lastEdit?.byName);
  check('the list shows the new title', await soon(async () => (await staff.locator('table').textContent()).includes(newTitleA)));

  // ── Delete A: refused, with Edit instead ──────────────────────────────
  await staffButton('delete', A).click();
  await staff.locator('mat-dialog-container [data-testid="delete-refusal"]').waitFor({ timeout: 20_000 });
  check('A cannot be deleted', (await staff.locator('mat-dialog-container h2').textContent()).includes("can't be deleted"));
  const deleteRefusal = (await staff.locator('mat-dialog-container [data-testid="delete-refusal"]').textContent()).trim();
  check('…because it has a result', /result/.test(deleteRefusal), deleteRefusal);
  const blockedRules = await houseRules(staff, 'mat-dialog-container');
  check('the refusal keeps the house rules', blockedRules.length === 0, blockedRules.join('; '));
  await shot(staff, 'staff-delete-refused');
  await staff.locator('mat-dialog-actions button', { hasText: 'Edit instead' }).click();
  check('"Edit instead" opens A\'s edit dialog', await soon(async () => (await staff.locator('mat-dialog-container h2').allTextContents()).some((t) => t.includes(`Edit ${A}`))));
  await staff.locator('mat-dialog-actions button', { hasText: 'Cancel' }).click();
  check('…and Cancel closes it', await closed(staff));
  check('A is still there', !!(await course('A')));

  // ── Delete B: no results, so it goes ──────────────────────────────────
  await staffButton('delete', B).click();
  const confirm = staff.locator('mat-dialog-container [data-testid="delete-confirm"]');
  await confirm.waitFor({ timeout: 20_000 });
  check('B can be deleted: it has no results', (await confirm.textContent()).includes('has no results'));
  check('…and the dialog names the curriculum it leaves', (await staff.locator('mat-dialog-container').textContent()).includes(deptName));
  const confirmRules = await houseRules(staff, 'mat-dialog-container');
  check('the delete dialog keeps the house rules', confirmRules.length === 0, confirmRules.join('; '));
  await shot(staff, 'staff-delete-confirm');
  await staff.locator('mat-dialog-actions button', { hasText: /^\s*Delete\s*$/ }).click();
  check('deleting closes the dialog', await closed(staff));
  check('…with "Course deleted"', await seen(staff, 'Course deleted'));
  check('B is gone, with its curriculum row', !(await course('B')) && (await db.collection('curriculumcourses').countDocuments({ course: ids.B })) === 0);
  check('…and from the list', await soon(async () => (await staffButton('edit', B).count()) === 0));

  // ── The Head's page on a phone ────────────────────────────────────────
  const phoneCtx = await context(
    browser,
    staffSeed({ accessToken: headToken, refreshToken: headRefresh, account: headAccount }),
    { width: 390, height: 844 },
  );
  const phone = await phoneCtx.newPage();
  await open(phone, PAGE, `[data-testid="edit-${C}"]`);
  check('on a phone the page does not scroll sideways', await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const tap = await phone.locator(`[data-testid="edit-${C}"] button`).boundingBox();
  check('…and Edit is a tap target of 32 px or more', (tap?.height ?? 0) >= 32, JSON.stringify(tap));
  // B is gone: A (3) + C (3) = 6. With a minimum of 6, one more unit on C
  // is a question again, and on a phone it sits below the form.
  await db.collection('curriculumblocksettings').updateOne({ department: DEPT, level: '100', semester: FIRST }, { $set: { minUnits: 6 } });
  await phone.locator(`[data-testid="edit-${C}"] button`).click();
  await phone.locator('mat-dialog-container [data-testid="forward-only"]').waitFor({ timeout: 20_000 });
  const fit = await phone.locator('mat-dialog-container').boundingBox();
  check('…and the edit dialog fits the screen', !!fit && fit.x >= 0 && fit.x + fit.width <= 391, JSON.stringify(fit));
  await shot(phone, 'staff-phone-edit');
  await phone.locator('mat-dialog-container .ce-units__row app-button').nth(1).locator('button').click();
  await phone.locator('mat-dialog-actions button', { hasText: /^\s*Save\s*$/ }).click();
  const phoneRaise = phone.locator('mat-dialog-container [data-testid="refusal"] button');
  await phoneRaise.waitFor({ timeout: 20_000 }).catch(() => undefined);
  check('…where the minimum question scrolls into sight', await inSight(phoneRaise));
  await shot(phone, 'staff-phone-raise');
  await phone.locator('mat-dialog-actions button', { hasText: 'Cancel' }).click();
  await closed(phone);
  check('…and Cancel leaves C as it was', (await course('C')).courseLoad === 3 && (await block()).minUnits === 6);
  await phoneCtx.close();
  await staffCtx.close();

  // ══ Acheva, on the admin console ══════════════════════════════════════
  // B is gone: A (3) + C (3) = 6. A minimum of 6 makes one more unit on C
  // a question again.
  await db.collection('curriculumblocksettings').updateOne({ department: DEPT, level: '100', semester: FIRST }, { $set: { minUnits: 6 } });
  const adminSession = await call('POST', '/auth/admins/login', {
    body: { email: ADMIN, password: ADMIN_PASSWORD, deviceKey: randomBytes(32).toString('base64url') },
  });
  if (adminSession.status >= 300) throw new Error(`admin sign-in → ${adminSession.status} ${adminSession.message}`);
  const { accessToken: adminToken, refreshToken: adminRefresh, ...adminAccount } = adminSession.data;
  const adminCtx = await context(browser, adminSeed({ accessToken: adminToken, refreshToken: adminRefresh, account: adminAccount }));
  const admin = await adminCtx.newPage();
  await open(admin, `${ADMIN_APP}/courses`, '#cur-school');
  // The page picks the first school, its first faculty and that faculty's
  // first department by itself: let it finish before choosing.
  await soon(async () => (await selected(admin, 'cur-school')).length > 0, 30_000);
  await soon(async () => (await selected(admin, 'cur-dept')).length > 0, 15_000);
  if ((await selected(admin, 'cur-school')) !== schoolDoc.name) {
    await pick(admin, 'cur-school', schoolDoc.name);
    await soon(async () => (await selected(admin, 'cur-dept')).length > 0, 15_000);
  }
  if ((await selected(admin, 'cur-faculty')) !== faculty.name) {
    await pick(admin, 'cur-faculty', faculty.name);
    await soon(async () => (await selected(admin, 'cur-dept')).length > 0, 15_000);
  }
  await pick(admin, 'cur-dept', deptName);
  await admin.getByRole('button', { name: '100', exact: true }).click();
  await admin.getByRole('button', { name: '1st', exact: true }).click();
  await admin.locator(`[data-testid="edit-${C}"]`).waitFor({ timeout: 20_000 });
  check('Acheva sees A and C on the department\'s 100 Level, first semester', (await admin.locator(`[data-testid="edit-${A}"]`).count()) === 1);
  check('…and not B, which the Head deleted', (await admin.locator(`[data-testid="edit-${B}"]`).count()) === 0);
  const adminTable = await houseRules(admin, 'table');
  check('the Courses table keeps the house rules', adminTable.length === 0, adminTable.join('; '));

  // ── Edit C: one more unit, the minimum raised when asked ──────────────
  await admin.locator(`[data-testid="edit-${C}"]`).click();
  const adminLead = admin.locator('mat-dialog-container [data-testid="forward-only"]');
  await adminLead.waitFor({ timeout: 20_000 });
  check('Acheva\'s dialog says a change applies from now on, and whose course it is', /applies from now on/.test(await adminLead.textContent()) && (await adminLead.textContent()).includes(deptName));
  const adminUnits = admin.locator('mat-dialog-container [data-testid="units"]');
  check('the units read 3', (await adminUnits.textContent()).trim() === '3', await adminUnits.textContent());
  await admin.getByRole('button', { name: 'One unit more' }).click();
  check('+ makes it 4', (await soon(async () => (await adminUnits.textContent()).trim() === '4')) === true);
  check('…and the rows follow', await admin.locator('mat-dialog-container [data-testid="rows-follow"]').isVisible());
  await admin.locator('mat-dialog-container button[type="submit"]').click();
  const adminRefusal = admin.locator('mat-dialog-container [data-testid="refusal"]');
  await adminRefusal.waitFor({ timeout: 20_000 }).catch(() => undefined);
  const adminRaise = adminRefusal.locator('button');
  check('saving asks to raise the minimum to 7', /Raise to 7 units and save/.test((await adminRaise.textContent().catch(() => '')) ?? ''), (await adminRefusal.textContent().catch(() => ''))?.trim());
  check('…and Save waits', await admin.locator('mat-dialog-container button[type="submit"]').isDisabled());
  check('…the question scrolls into sight in the dialog', await inSight(adminRaise));
  const adminEditRules = await houseRules(admin, 'mat-dialog-container');
  check('Acheva\'s edit dialog keeps the house rules', adminEditRules.length === 0, adminEditRules.join('; '));
  await shot(admin, 'admin-edit-raise');
  await adminRaise.click();
  check('raising and saving closes the dialog', await closed(admin));
  check('…"C saved" and the minimum raised', (await seen(admin, `${C} saved.`)) && (await seen(admin, 'Minimum raised')));
  check('C has 4 units, its row too, and the minimum is 7', (await course('C')).courseLoad === 4 && (await rowOf('C'))?.units === 4 && (await block()).minUnits === 7);
  check('Acheva\'s edit is signed "Acheva"', (await course('C')).editHistory?.at(-1)?.byName === 'Acheva', (await course('C')).editHistory?.at(-1)?.byName);

  // ── Delete A: refused even for Acheva ─────────────────────────────────
  await admin.locator(`[data-testid="delete-${A}"]`).click();
  await admin.locator('mat-dialog-container [data-testid="delete-refusal"]').waitFor({ timeout: 20_000 });
  check('Acheva cannot delete A either: it has a result', /result/.test(await admin.locator('mat-dialog-container [data-testid="delete-refusal"]').textContent()));
  const adminBlocked = await houseRules(admin, 'mat-dialog-container');
  check('the refusal keeps the house rules', adminBlocked.length === 0, adminBlocked.join('; '));
  await admin.locator('mat-dialog-container button', { hasText: 'Edit instead' }).click();
  check('"Edit instead" opens A\'s edit dialog, its Course Type locked', await soon(async () => (await admin.locator('mat-dialog-container [data-testid="shape-locked"]').count()) === 1));
  await admin.locator('mat-dialog-container button', { hasText: 'Cancel' }).click();
  await closed(admin);

  // ── Delete C: no results, so it goes ──────────────────────────────────
  await admin.locator(`[data-testid="delete-${C}"]`).click();
  await admin.locator('mat-dialog-container [data-testid="delete-confirm"]').waitFor({ timeout: 20_000 });
  check('Acheva may delete C: it has no results', (await admin.locator('mat-dialog-container [data-testid="delete-confirm"]').textContent()).includes('has no results'));
  const adminConfirm = await houseRules(admin, 'mat-dialog-container');
  check('the delete dialog keeps the house rules', adminConfirm.length === 0, adminConfirm.join('; '));
  await shot(admin, 'admin-delete-confirm');
  await admin.locator('mat-dialog-container button', { hasText: /^\s*Delete\s*$/ }).click();
  check('deleting closes the dialog', await closed(admin));
  check('…"C deleted from the catalogue"', await seen(admin, `${C} deleted from the catalogue.`));
  check('C is gone, with its row', !(await course('C')) && (await db.collection('curriculumcourses').countDocuments({ course: ids.C })) === 0);
  check('…and from the table', await soon(async () => (await admin.locator(`[data-testid="edit-${C}"]`).count()) === 0));
  await adminCtx.close();
} catch (error) {
  failures += 1;
  console.log(`FAIL  ${error?.message ?? error}`);
} finally {
  try {
    const staged = school && prefix
      ? await db.collection('courses').find({ school, courseCode: new RegExp(`^${prefix} `) }).project({ _id: 1 }).toArray()
      : [];
    const courseIds = staged.map((c) => c._id);
    await db.collection('results').deleteMany({ _id: RESULT });
    if (courseIds.length) {
      await db.collection('curriculumcourses').deleteMany({ course: { $in: courseIds } });
      await db.collection('courses').deleteMany({ _id: { $in: courseIds } });
      await db.collection('notifications').deleteMany({ 'meta.courseId': { $in: courseIds.map(String) } });
    }
    await db.collection('curriculumcourses').deleteMany({ department: DEPT });
    await db.collection('curriculumblocksettings').deleteMany({ department: DEPT });
    await db.collection('notifications').deleteMany({ recipient: HEAD });
    await db.collection('lecturers').deleteMany({ _id: HEAD });
    await db.collection('departments').deleteMany({ _id: DEPT });
    const left =
      (courseIds.length ? await db.collection('courses').countDocuments({ _id: { $in: courseIds } }) : 0) +
      (await db.collection('results').countDocuments({ _id: RESULT })) +
      (await db.collection('lecturers').countDocuments({ _id: HEAD })) +
      (await db.collection('departments').countDocuments({ _id: DEPT }));
    check('everything staged is removed', left === 0, `${left} left`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  cleanup — ${error?.message ?? error}`);
  }
  await browser.close();
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
