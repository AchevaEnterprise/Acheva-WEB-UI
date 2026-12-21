/**
 * Exams & Records bring in old results (the user, 2026-12-21: "recall that
 * exams and record units can also upload results"), in browsers. E&R work
 * on ANY department of the university, so they choose one first; that
 * department's Head approves, exactly as for its own Department Office.
 *
 *   - management portal, as Exams & Records: Old Results in the menu, a
 *     department picker before anything else, New set off until one is
 *     chosen, the choice kept in the address; a set, a grade report
 *     uploaded and sent to that Head;
 *   - staff portal, as that Head: the sheet listed and reviewed "from Exams
 *     & Records", then approved (its students become alumni);
 *   - back in the management portal: the sheet reads Approved; the picker
 *     page on a phone.
 *
 *   OR_API=http://localhost:3100 OR_STAFF=http://localhost:4200 \
 *   OR_MGMT=http://localhost:4400 npm run test:old-results-records-ui
 *
 * The test API runs with DEVICE_CHECK=off and STORAGE_DRIVER=local; the
 * apps' :3000 calls are rerouted to it. Refuses any database whose name
 * lacks "e2e" or "test"; removes every account, set, sheet, alumnus and
 * file it made.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const API = process.env.OR_API ?? 'http://localhost:3100';
const STAFF = process.env.OR_STAFF ?? 'http://localhost:4200';
const MGMT = process.env.OR_MGMT ?? 'http://localhost:4400';
const DB = process.env.OR_DB ?? 'AchevaDB_e2e';
const PASSWORD = process.env.OR_PASSWORD ?? 'Password8@';
const OUT = process.env.OR_OUT ?? 'screenshots/old-results-records';
const STORAGE_DIR = new URL('../../acheva-nestjs/.storage-local/', import.meta.url).pathname;
const STAMP = Date.now();
const CLERK = `records.clerk.${STAMP}@e2e.acheva.test`;
const CLERK_PASSWORD = 'Records8@pass';
const YEAR = '2007';

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}

const backend = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url));
const mongoose = backend('mongoose');
const bcrypt = backend('bcryptjs');
const env = readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url), 'utf8');
const uri = env
  .match(/^DATABASE_URI=(.*)$/m)[1]
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);

let passes = 0;
let failures = 0;
const check = (name, pass, detail = '') => {
  if (pass) passes += 1;
  else failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail && !pass ? ` — ${detail}` : ''}`);
};

async function signIn(path, email, password) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status >= 300 || !json.data?.accessToken) throw new Error(`sign-in ${email} → ${res.status} ${json.message}`);
  const { accessToken, refreshToken, ...account } = json.data;
  return { accessToken, refreshToken, account };
}

async function context(browser, seed, viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  ctx.on('page', (page) => page.on('pageerror', (error) => console.log(`  page error: ${error.message.slice(0, 300)}`)));
  await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
    route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
  );
  await ctx.addInitScript(seed.script, seed.args);
  return ctx;
}

const seedWith = (keys) => (s) => ({
  script: ([k, t, r, a]) => {
    if (location.protocol !== 'http:') return;
    localStorage.setItem(k[0], t);
    localStorage.setItem(k[1], r);
    localStorage.setItem(k[2], a);
  },
  args: [keys, s.accessToken, s.refreshToken, JSON.stringify(s.account)],
});
const staffSeed = seedWith(['token', 'refresh_token', 'active_account']);
const mgmtSeed = seedWith(['acheva-mgmt-token', 'acheva-mgmt-refresh', 'acheva-mgmt-account']);

/** Never `networkidle`: the shells hold the message stream open. */
async function open(page, url, selector) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.locator(selector).first().waitFor({ timeout: 90_000 });
}

const text = async (locator) => ((await locator.first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
const csv = (rows) => rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');

/** Weight above 500, or a green, on anything visible inside `root`. */
async function houseRules(page, root) {
  return page.evaluate((rootSelector) => {
    const problems = [];
    const scope = document.querySelector(rootSelector) ?? document.body;
    const green = (value) => {
      const m = value.match(/rgba?\((\d+), (\d+), (\d+)/);
      if (!m) return false;
      const [r, g, b] = m.slice(1).map(Number);
      return g > 120 && g > r + 40 && g > b + 40;
    };
    for (const el of scope.querySelectorAll('*')) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const style = getComputedStyle(el);
      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (ownText && Number(style.fontWeight) > 500) problems.push(`weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
      if (green(style.color) || green(style.backgroundColor)) problems.push(`green on <${el.tagName.toLowerCase()} class="${el.className}">`);
    }
    return [...new Set(problems)].slice(0, 5);
  }, root);
}

mkdirSync(OUT, { recursive: true });
await mongoose.connect(uri);
const db = mongoose.connection.db;
const browser = await chromium.launch();
const made = { numbers: [], setIds: [], clerk: null };

try {
  const hod = await db.collection('lecturers').findOne({
    role: 'HOD',
    isActive: { $ne: false },
    emailVerified: true,
    mustUpdateProfile: { $ne: true },
    firstname: { $nin: [null, ''] },
    titles: { $exists: true, $ne: [] },
    department: { $ne: null },
  });
  if (!hod) throw new Error('No named Head (role HOD) on the test database.');
  const department = await db.collection('departments').findOne({ _id: hod.department });
  if (await db.collection('alumnisets').countDocuments({ department: hod.department, admissionYear: YEAR })) {
    throw new Error(`The ${YEAR} set already exists in ${department.name}; clear it first.`);
  }
  const course = await db.collection('courses').findOne({ department: hod.department, courseLoad: { $gte: 1 } });
  if (!course) throw new Error('The test database needs a course in the Head’s department.');
  while (made.numbers.length < 2) {
    const candidate = `${YEAR}${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    const taken =
      (await db.collection('students').countDocuments({ registrationNumber: candidate })) +
      (await db.collection('alumni').countDocuments({ registrationNumber: candidate }));
    if (!taken && !made.numbers.includes(candidate)) made.numbers.push(candidate);
  }
  const [A, B] = made.numbers;
  const gradeReport = join(OUT, `grade-report-${STAMP}.csv`);
  writeFileSync(
    gradeReport,
    csv([
      ['SN', 'NAMES', 'REG. NO.', 'TEST', 'EXAM', 'TOTAL', 'GRADE'],
      [1, 'ADEBAYO FOLAKE T.', A, 25, 45, 70, 'A'],
      [2, 'UCHE EMMANUEL', B, 15, 30, 45, 'E'],
    ]),
  );

  // A member of Exams & Records at the Head's university.
  const inserted = await db.collection('managementusers').insertOne({
    school: hod.school,
    office: 'EXAMS_RECORDS',
    department: null,
    isTeamHead: false,
    email: CLERK,
    password: await bcrypt.hash(CLERK_PASSWORD, 10),
    accountType: 'MANAGEMENT',
    emailVerified: true,
    isActive: true,
    refreshTokens: [],
    mustUpdateProfile: false,
    formerHolders: [],
    titles: ['Mr.'],
    firstname: 'Records',
    middlename: null,
    lastname: 'Clerk',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  made.clerk = inserted.insertedId;
  const clerk = await signIn('/auth/management/login', CLERK, CLERK_PASSWORD);

  // ── Exams & Records: choose a department first ──────────────────────────
  const mgmt = await context(browser, mgmtSeed(clerk));
  const mpage = await mgmt.newPage();
  await open(mpage, `${MGMT}/old-results`, '[data-testid="department-picker"]');
  check('E&R have Old Results in the menu', await mpage.getByRole('link', { name: /Old Results/ }).first().isVisible());
  check('Old Results opens on a department picker', await mpage.getByTestId('department-picker').isVisible());
  check('New set is off until a department is chosen', await mpage.getByTestId('new-set').isDisabled());
  check('the page says why', /Choose a department/.test(await text(mpage.locator('main'))));
  const pickerRules = await houseRules(mpage, 'main');
  check('brand rules on the picker page', pickerRules.length === 0, pickerRules.join('; '));
  await mpage.screenshot({ path: `${OUT}/records-picker.png`, fullPage: true });

  await mpage.getByTestId('department-picker').click();
  const options = await mpage.getByRole('option').allTextContents();
  check('the picker lists the university’s departments', options.length > 1 && options.some((o) => o.trim() === department.name), `${options.length} options`);
  await mpage.getByRole('option', { name: department.name, exact: true }).click();
  await mpage.waitForURL(new RegExp(`department=${hod.department}`), { timeout: 15_000 });
  check('the choice stays in the address', mpage.url().includes(`department=${hod.department}`));
  await mpage.locator('[data-testid="new-set"]:not([disabled])').waitFor({ timeout: 30_000 });
  check('New set opens once a department is chosen', await mpage.getByTestId('new-set').isEnabled());

  // ── A set and a grade report ────────────────────────────────────────────
  await mpage.getByTestId('new-set').click();
  await mpage.getByTestId('set-year').fill(YEAR);
  await mpage.getByTestId('set-levels').waitFor({ timeout: 10_000 });
  await mpage.getByRole('button', { name: 'Create set' }).click();
  await mpage.waitForURL(/\/old-results\/sets\//, { timeout: 30_000 });
  await mpage.getByTestId('upload-sheet').waitFor({ timeout: 30_000 });
  const setId = mpage.url().split('/').pop().split('?')[0];
  made.setIds.push(new mongoose.Types.ObjectId(setId));
  const set = await db.collection('alumnisets').findOne({ _id: made.setIds[0] });
  check('the set is made in the chosen department', String(set?.department) === String(hod.department), String(set?.department));
  check('the set page names the year', new RegExp(`${YEAR} set`).test(await text(mpage.locator('h1'))));

  await mpage.getByTestId('upload-sheet').click();
  await mpage.getByTestId('upload-course').fill(course.courseCode);
  await mpage.getByTestId('upload-file').setInputFiles(gradeReport);
  await mpage.getByTestId('upload-submit').click();
  await mpage.waitForURL(/\/old-results\/sheets\//, { timeout: 60_000 });
  await mpage.getByTestId('sheet-rows').waitFor({ timeout: 60_000 });
  const sheetId = mpage.url().split('/').pop().split('?')[0];
  const stored = await db.collection('archivesheets').findOne({ _id: new mongoose.Types.ObjectId(sheetId) });
  check('the sheet is marked as uploaded by Exams & Records', stored?.uploadedBy === 'EXAMS_RECORDS', stored?.uploadedBy);
  check('every row was read, nothing to fix', (await mpage.locator('[data-testid="sheet-rows"] tbody tr').count()) === 2 && (await mpage.getByText('Nothing to fix.').count()) > 0);
  await mpage.getByTestId('sheet-send').click();
  await mpage.locator('mat-dialog-container').getByRole('button', { name: 'Send to the Head' }).click();
  await mpage.locator('[data-testid="sheet-status"]', { hasText: 'With the Head' }).waitFor({ timeout: 30_000 });
  check('E&R send it to that department’s Head', true);
  const sheetRules = await houseRules(mpage, 'main');
  check('brand rules on the sheet page', sheetRules.length === 0, sheetRules.join('; '));

  // ── The Head ────────────────────────────────────────────────────────────
  const hodSession = await signIn('/auth/lecturers/signin', hod.email, PASSWORD);
  const staff = await context(browser, staffSeed(hodSession));
  const page = await staff.newPage();
  await open(page, `${STAFF}/department-office`, '[data-testid="old-results-list"]');
  const row = page.locator('[data-testid="old-results-list"] tbody tr', { hasText: 'Exams & Records' });
  check('the Head’s list says it came from Exams & Records', (await row.count()) >= 1, await text(page.locator('[data-testid="old-results-list"]')));
  await open(page, `${STAFF}/department-office/sheets/${sheetId}`, '[data-testid="review-rows"]');
  check('the review says it came from Exams & Records', /from Exams & Records/.test(await text(page.locator('app-archive-review'))));
  check('the Head returns it to Exams & Records, not "the office"', /Return to Exams & Records/.test(await text(page.getByTestId('review-return'))), await text(page.getByTestId('review-return')));
  await page.screenshot({ path: `${OUT}/head-review.png`, fullPage: true });
  await page.locator('[data-testid="review-approve"] button').click();
  await page.locator('mat-dialog-container').getByRole('button', { name: 'Confirm' }).click();
  await page.locator('[data-testid="review-status"]', { hasText: 'Approved' }).waitFor({ timeout: 60_000 });
  const alumni = await db.collection('alumni').countDocuments({ registrationNumber: { $in: [A, B] } });
  const students = await db.collection('students').countDocuments({ registrationNumber: { $in: [A, B] } });
  check('the Head approves it: two alumni, no students', alumni === 2 && students === 0, `${alumni} alumni, ${students} students`);
  await staff.close();

  // ── Back with Exams & Records ───────────────────────────────────────────
  await open(mpage, `${MGMT}/old-results/sheets/${sheetId}`, '[data-testid="sheet-status"]');
  check('E&R see the sheet approved', /Approved/.test(await text(mpage.getByTestId('sheet-status'))));
  await mgmt.close();

  const phone = await context(browser, mgmtSeed(clerk), { width: 390, height: 844 });
  const ppage = await phone.newPage();
  await open(ppage, `${MGMT}/old-results?department=${hod.department}`, '[data-testid="sets-table"]');
  check('on a phone, the chosen department’s sets load from the address', (await text(ppage.getByTestId('sets-table'))).includes(YEAR));
  check('on a phone, no sideways scroll', !(await sideways(ppage)));
  await ppage.screenshot({ path: `${OUT}/records-phone.png`, fullPage: true });
  await phone.close();
} catch (error) {
  failures += 1;
  console.log(`FAIL  the run stopped — ${error.stack ?? error}`);
} finally {
  const sheets = await db.collection('archivesheets').find({ set: { $in: made.setIds } }).toArray();
  for (const file of sheets.flatMap((sheet) => sheet.files ?? [])) rmSync(join(STORAGE_DIR, file.key), { force: true });
  const alumni = await db.collection('alumni').find({ registrationNumber: { $in: made.numbers } }).toArray();
  await db.collection('alumnigrades').deleteMany({ alumnus: { $in: alumni.map((a) => a._id) } });
  await db.collection('alumni').deleteMany({ _id: { $in: alumni.map((a) => a._id) } });
  await db.collection('notifications').deleteMany({ 'meta.sheetId': { $in: sheets.map((s) => String(s._id)) } });
  await db.collection('archivesheets').deleteMany({ set: { $in: made.setIds } });
  await db.collection('alumnisets').deleteMany({ _id: { $in: made.setIds } });
  if (made.clerk) {
    await db.collection('managementusers').deleteOne({ _id: made.clerk });
    await db.collection('accountdevices').deleteMany({ account: made.clerk });
  }
  rmSync(join(OUT, `grade-report-${STAMP}.csv`), { force: true });
  await browser.close();
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
