/**
 * Old results in browsers (the user, 2026-12-13): a Department Office
 * member makes a set on the management portal, uploads an Official Grade
 * Report, fixes what the checks mark and sends it; the Head sees the badge
 * move in the staff portal, returns it with a reason, and approves it once
 * it is sent again. The students become alumni, never students.
 *
 *   OR_API=http://localhost:3100 OR_STAFF=http://localhost:4200 \
 *   OR_MGMT=http://localhost:4400 npm run test:old-results-ui
 *
 * The apps' :3000 calls are rerouted to the test API (start it with
 * STORAGE_DRIVER=local). Refuses any database whose name lacks "e2e" or
 * "test"; removes every account, set, sheet, alumnus and file it made.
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
const OUT = process.env.OR_OUT ?? 'screenshots/old-results';
const STORAGE_DIR = new URL('../../acheva-nestjs/.storage-local/', import.meta.url).pathname;
const STAMP = Date.now();
const MEMBER = `office.archive.${STAMP}@e2e.acheva.test`;
const MEMBER_PASSWORD = 'Office8@pass';
const YEAR = '2008';

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}

const mongoose = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url))('mongoose');
const env = readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url), 'utf8');
const uri = env
  .match(/^DATABASE_URI=(.*)$/m)[1]
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);

let failures = 0;
const check = (name, pass, detail = '') => {
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

async function post(path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data, message: json.message };
}

async function signIn(path, email, password) {
  const { status, data, message } = await post(path, { email, password });
  if (status >= 300) throw new Error(`sign-in ${email} → ${status} ${message}`);
  const { accessToken, refreshToken, ...account } = data;
  return { accessToken, refreshToken, account };
}

const openPages = [];
const DEBUG = !!process.env.OR_DEBUG;

async function context(browser, seed, viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  ctx.on('page', (page) => {
    openPages.push(page);
    page.on('pageerror', (error) => console.log(`  page error: ${error.message.slice(0, 300)}`));
    if (DEBUG) {
      page.on('console', (m) => m.type() === 'error' && console.log(`  console: ${m.text().slice(0, 300)}`));
      page.on('framenavigated', (frame) => frame === page.mainFrame() && console.log(`  → ${frame.url()}`));
    }
  });
  if (API !== 'http://localhost:3000') {
    await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
      route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
    );
  }
  await ctx.addInitScript(seed.script, seed.args);
  return ctx;
}

const staffSeed = (s) => ({
  script: ([t, r, a]) => {
    if (location.protocol !== 'http:') return; // about:blank has no storage
    localStorage.setItem('token', t);
    localStorage.setItem('refresh_token', r);
    localStorage.setItem('active_account', a);
  },
  args: [s.accessToken, s.refreshToken, JSON.stringify(s.account)],
});

const mgmtSeed = (s) => ({
  script: ([t, r, a]) => {
    if (location.protocol !== 'http:') return; // about:blank has no storage
    localStorage.setItem('acheva-mgmt-token', t);
    localStorage.setItem('acheva-mgmt-refresh', r);
    localStorage.setItem('acheva-mgmt-account', a);
  },
  args: [s.accessToken, s.refreshToken, JSON.stringify(s.account)],
});

/** Never `networkidle`: the staff shell holds the message stream open. */
async function open(page, url, selector) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.locator(selector).first().waitFor({ timeout: 90_000 });
}

const text = async (locator) => ((await locator.first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();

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
      if (ownText && Number(style.fontWeight) > 500) {
        problems.push(`weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
      }
      if (green(style.color) || green(style.backgroundColor)) {
        problems.push(`green on <${el.tagName.toLowerCase()} class="${el.className}">`);
      }
    }
    return [...new Set(problems)].slice(0, 5);
  }, root);
}

const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

const csv = (rows) => rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\r\n');

mkdirSync(OUT, { recursive: true });
await mongoose.connect(uri);
const db = mongoose.connection;
const browser = await chromium.launch();
const made = { numbers: [], setIds: [] };
let department = null;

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
  department = hod.department;
  if (await db.collection('alumnisets').countDocuments({ department, admissionYear: YEAR })) {
    throw new Error(`The ${YEAR} set already exists in this department; clear it first.`);
  }
  const course = await db.collection('courses').findOne({ department, courseLoad: { $gte: 1 } });
  const current = await db.collection('students').findOne({ school: hod.school, registrationNumber: /^\d{11}$/ });
  if (!course || !current) throw new Error('The test database needs a course and a current student.');
  while (made.numbers.length < 3) {
    const candidate = `${YEAR}${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    const taken =
      (await db.collection('students').countDocuments({ registrationNumber: candidate })) +
      (await db.collection('alumni').countDocuments({ registrationNumber: candidate }));
    if (!taken && !made.numbers.includes(candidate)) made.numbers.push(candidate);
  }
  const [A, B, C] = made.numbers;

  // The sheet as a department would type it up, with two problems in it.
  const gradeReport = join(OUT, `grade-report-${STAMP}.csv`);
  writeFileSync(
    gradeReport,
    csv([
      ['OFFICIAL GRADE REPORT'],
      ['SN', 'NAMES', 'REG. NO.', 'TEST', 'EXAM', 'TOTAL', 'GRADE'],
      [1, 'OKAFOR CHINEDU A.', A, 25, 50, 75, 'A'],
      [2, 'EZE ADAEZE', B, 20, 21, 41, 'E'],
      [3, 'CURRENT PERSON', current.registrationNumber, 20, 40, 60, 'B'],
      [4, 'NWOSU BEN', C, 50, 70, 120, 'A'],
    ]),
  );
  const semesterResult = join(OUT, `semester-result-${STAMP}.csv`);
  writeFileSync(
    semesterResult,
    csv([
      ['SN', 'REG. NO.', 'NAMES', 'XYZ 101 (3)', 'XYZ 103 (2)', 'TNU', 'TGP', 'GPA'],
      [1, A, 'OKAFOR C. A.', 'A', 'B', 5, 23, 4.6],
    ]),
  );

  // A Department Office member, invited by the Head and joined through the API.
  const hodSession = await signIn('/auth/lecturers/signin', hod.email, PASSWORD);
  const invite = await post('/department-office/invites', { email: MEMBER }, hodSession.accessToken);
  const token = new URL(invite.data?.inviteLink ?? 'http://x').searchParams.get('token');
  const joined = await post('/auth/management/register', {
    token,
    email: MEMBER,
    titles: ['Mrs.'],
    firstname: 'Ngozi',
    lastname: 'Archivist',
    password: MEMBER_PASSWORD,
    confirmPassword: MEMBER_PASSWORD,
  });
  if (joined.status >= 300) throw new Error(`The office member could not join: ${joined.status} ${joined.message}`);
  const memberSession = await signIn('/auth/management/login', MEMBER, MEMBER_PASSWORD);

  // ── The office: a set ───────────────────────────────────────────────────
  const mgmt = await context(browser, mgmtSeed(memberSession));
  const mpage = await mgmt.newPage();
  await open(mpage, `${MGMT}/old-results`, '[data-testid="new-set"]');
  check('the office opens Old Results', /Old Results/.test(await text(mpage.locator('h1'))));
  await mpage.locator('[data-testid="new-set"]').click();
  await mpage.locator('[data-testid="set-year"]').fill(YEAR);
  await mpage.locator('[data-testid="set-levels"]').waitFor({ timeout: 10_000 });
  const levelRows = await mpage.locator('.levels__row').count();
  const firstSession = await mpage.locator('.levels__row input').first().inputValue();
  check('the levels fill in from the admission year', levelRows >= 1 && firstSession === `${YEAR}/2009`, `${levelRows} levels, first ${firstSession}`);
  await mpage.getByRole('button', { name: 'Add an extra year' }).click();
  const extra = mpage.locator('.levels__row', { hasText: 'Extra Year 1' });
  check('an extra year can be added', await extra.waitFor({ timeout: 10_000 }).then(() => true, () => false));
  await extra.getByRole('button', { name: 'Remove' }).click();
  check('and removed', await extra.waitFor({ state: 'detached', timeout: 10_000 }).then(() => true, () => false));
  await mpage.getByRole('button', { name: 'Create set' }).click();
  await mpage.waitForURL(/\/old-results\/sets\//, { timeout: 30_000 });
  await mpage.locator('[data-testid="upload-sheet"]').waitFor({ timeout: 30_000 });
  const setId = mpage.url().split('/').pop();
  made.setIds.push(new mongoose.Types.ObjectId(setId));
  check('the set page opens', /2008 set/.test(await text(mpage.locator('h1'))));
  check('each level is listed with its session', (await mpage.locator('section.level').count()) === levelRows);

  // ── Upload a grade report ───────────────────────────────────────────────
  await mpage.locator('[data-testid="upload-sheet"]').click();
  const download = mpage.waitForEvent('download', { timeout: 15_000 });
  await mpage.getByRole('button', { name: 'Grade report', exact: true }).click();
  check('a template downloads', /grade-report-template\.csv$/.test((await download).suggestedFilename()));
  await mpage.locator('[data-testid="upload-course"]').fill(course.courseCode);
  await mpage.locator('[data-testid="upload-file"]').setInputFiles(gradeReport);
  await mpage.locator('[data-testid="upload-submit"]').click();
  await mpage.waitForURL(/\/old-results\/sheets\//, { timeout: 60_000 });
  await mpage.locator('[data-testid="sheet-rows"]').waitFor({ timeout: 60_000 });
  const sheetId = mpage.url().split('/').pop();
  check('the upload opens as a draft', /Draft/.test(await text(mpage.locator('[data-testid="sheet-status"]'))));
  check('every row was read', (await mpage.locator('[data-testid="sheet-rows"] tbody tr').count()) === 4);
  const counted = await text(mpage.locator('[data-testid="sheet-counts"]'));
  const problems = (await mpage.locator('[data-testid="sheet-rows"] .issue--error').allTextContents()).map((t) => t.trim());
  check('the two problems are counted', /2 problems to fix/.test(counted) && problems.length === 2, `${counted} ${problems.join(' | ')}`);
  check('Send waits until they are fixed', await mpage.locator('[data-testid="sheet-send"]').isDisabled());
  check(
    'the current student is marked to fix',
    /a current student/.test(await text(mpage.locator('[data-testid="sheet-rows"] tbody tr').nth(2))),
  );
  const outlined = await mpage.locator('td.cell--error .in').evaluateAll((inputs) =>
    inputs.map((input) => getComputedStyle(input).borderTopColor),
  );
  check(
    'marked boxes are outlined in brand blue, not red',
    outlined.length >= 2 && outlined.every((colour) => colour === 'rgb(39, 147, 255)'),
    outlined.join(', '),
  );
  await mpage.locator('[data-testid="filter-errors"]').click();
  await mpage.locator('[data-testid="filter-errors"].mg-tab--on').waitFor({ timeout: 10_000 });
  check('To fix shows only those rows', (await mpage.locator('[data-testid="sheet-rows"] tbody tr').count()) === 2);
  const rules = await houseRules(mpage, 'main');
  check('brand rules on the sheet (no green, weight ≤ 500)', rules.length === 0, rules.join('; '));
  const overflow = await mpage
    .locator('[data-testid="sheet-rows"]')
    .evaluate((table) => table.parentElement.scrollWidth - table.parentElement.clientWidth);
  check('the whole grid fits a 1440 px screen', overflow <= 1, `${overflow}px over`);
  await mpage.screenshot({ path: `${OUT}/office-sheet-problems.png`, fullPage: true });

  // Fix them: drop the current student, correct the scores over 100.
  await mpage.locator('.mg-tab').first().click();
  await mpage.getByRole('button', { name: 'Remove row 4' }).waitFor({ timeout: 10_000 });
  await mpage.getByRole('button', { name: 'Remove row 3' }).click();
  await mpage.getByRole('button', { name: 'Remove row 4' }).waitFor({ state: 'detached', timeout: 10_000 });
  const last = mpage.locator('[data-testid="sheet-rows"] tbody tr').nth(2);
  await last.getByLabel('test', { exact: true }).fill('20');
  await last.getByLabel('test', { exact: true }).press('Tab');
  await last.getByLabel('exam', { exact: true }).fill('10');
  await last.getByLabel('exam', { exact: true }).press('Tab');
  await last.getByLabel('total', { exact: true }).fill('30');
  await last.getByLabel('total', { exact: true }).press('Tab');
  await last.getByLabel('Grade', { exact: true }).fill('F');
  await last.getByLabel('Grade', { exact: true }).press('Tab');
  check('unsaved changes are flagged', /You have changes/.test(await text(mpage.locator('[data-testid="sheet-counts"]'))));

  // Narrow the window to a phone's and back, mid-edit: the page must stay
  // the same page (one outlet), with the edits still in it.
  const kept = async () =>
    (await last.getByLabel('total', { exact: true }).inputValue()) === '30' &&
    /You have changes/.test(await text(mpage.locator('[data-testid="sheet-counts"]')));
  await mpage.setViewportSize({ width: 800, height: 1000 });
  await mpage.locator('nav.tabs').waitFor({ timeout: 10_000 });
  const onPhone = await kept();
  await mpage.setViewportSize({ width: 1440, height: 1000 });
  await mpage.locator('aside.shell__sidebar').waitFor({ timeout: 10_000 });
  const onDesktop = await kept();
  const outlets = await mpage.locator('main.shell__content > router-outlet').count();
  check(
    'narrowing the window to a phone and back keeps unsaved edits',
    onPhone && onDesktop && outlets === 1,
    `phone ${onPhone}, desktop ${onDesktop}, outlets ${outlets}`,
  );
  await mpage.locator('[data-testid="sheet-save"]').click();
  await mpage.getByText('Nothing to fix.').waitFor({ timeout: 30_000 });
  check('saving checks it again: nothing to fix', true);

  await mpage.locator('[data-testid="sheet-send"]').click();
  await mpage.locator('mat-dialog-container').getByRole('button', { name: 'Send to the Head' }).click();
  await mpage.locator('[data-testid="sheet-status"]', { hasText: 'With the Head' }).waitFor({ timeout: 30_000 });
  check('the office sends it to the Head', true);
  check('a sheet with the Head has no inputs', (await mpage.locator('[data-testid="sheet-rows"] input').count()) === 0);

  // ── The Head ────────────────────────────────────────────────────────────
  const staff = await context(browser, staffSeed(hodSession));
  const page = await staff.newPage();
  await open(page, `${STAFF}/dashboard`, 'nav, app-sidebar, .sidebar');
  const officeLink = page.locator('a[aria-label*="Department Office"][aria-label*="waiting on you"]');
  await officeLink.first().waitFor({ timeout: 60_000 }).catch(() => null);
  check('the Head’s Department Office item carries a badge', await officeLink.first().isVisible().catch(() => false));
  await page.getByRole('link', { name: /Department Office/ }).first().click();
  await page.locator('[data-testid="old-results-list"]').waitFor({ timeout: 60_000 });
  const squash = (value) => value.replace(/\s+/g, '').toUpperCase();
  check(
    'the sheet waits on the Head',
    /Waiting on you\s*1\b/.test(await text(page.locator('[data-testid="old-results-waiting"]'))) &&
      squash(await text(page.locator('[data-testid="old-results-list"]'))).includes(squash(course.courseCode)),
    await text(page.locator('[data-testid="old-results-panel"]')),
  );
  await page.locator('[data-testid="old-results-list"] tbody tr').first().click();
  await page.locator('[data-testid="review-rows"]').waitFor({ timeout: 60_000 });
  check('the review opens on the Head’s desk', /Waiting on you/.test(await text(page.locator('[data-testid="review-status"]'))));
  check('the Head reads every row', (await page.locator('[data-testid="review-rows"] tbody tr').count()) === 3);
  const staffRules = await houseRules(page, 'app-archive-review');
  check('brand rules on the review page', staffRules.length === 0, staffRules.join('; '));
  await page.screenshot({ path: `${OUT}/head-review.png`, fullPage: true });

  const original = page.waitForEvent('download', { timeout: 30_000 });
  await page.getByRole('button', { name: /^Original:/ }).first().click();
  check('the Head opens the original file', /\.csv$/.test((await original).suggestedFilename()));

  await page.locator('[data-testid="review-return"]').click();
  await page.locator('[data-testid="return-reason"]').fill('Check NWOSU BEN against the paper.');
  await page.locator('mat-dialog-container').getByRole('button', { name: 'Return', exact: true }).click();
  await page.locator('[data-testid="review-status"]', { hasText: 'Returned' }).waitFor({ timeout: 30_000 });
  check('the Head returns it with a reason', true);

  // The office reads why and sends it again; the Head's badge moves live.
  await open(page, `${STAFF}/dashboard`, 'nav, app-sidebar, .sidebar');
  await mpage.reload({ waitUntil: 'domcontentloaded' });
  await mpage.locator('[data-testid="returned-banner"]').waitFor({ timeout: 60_000 });
  check('the office sees the Head’s reason', /Check NWOSU BEN/.test(await text(mpage.locator('[data-testid="returned-banner"]'))));
  await mpage.locator('[data-testid="sheet-send"]').click();
  await mpage.locator('mat-dialog-container').getByRole('button', { name: 'Send to the Head' }).click();
  await mpage.locator('[data-testid="sheet-status"]', { hasText: 'With the Head' }).waitFor({ timeout: 30_000 });
  await officeLink.first().waitFor({ timeout: 30_000 }).catch(() => null);
  check('the Head’s badge moves without a reload', await officeLink.first().isVisible().catch(() => false));

  // A notification opens the sheet.
  await open(page, `${STAFF}/department-office/sheets/${sheetId}`, '[data-testid="review-rows"]');
  await page.locator('[data-testid="review-approve"] button').click();
  await page.locator('mat-dialog-container').getByRole('button', { name: 'Confirm' }).click();
  await page.locator('[data-testid="review-status"]', { hasText: 'Approved' }).waitFor({ timeout: 60_000 });
  check('the Head approves it', true);
  const alumni = await db.collection('alumni').countDocuments({ registrationNumber: { $in: [A, B, C] } });
  const students = await db.collection('students').countDocuments({ registrationNumber: { $in: [A, B, C] } });
  check('its three students are alumni, not students', alumni === 3 && students === 0, `${alumni} alumni, ${students} students`);
  await officeLink.first().waitFor({ state: 'detached', timeout: 15_000 }).catch(() => null);
  check('the badge clears', !(await officeLink.first().isVisible().catch(() => false)));

  // The office's bell opens the approved sheet.
  await open(mpage, `${MGMT}/old-results`, '[data-testid="sets-table"]');
  await mpage.locator('button.bell').click();
  const notice = mpage.locator('.panel button', { hasText: /approved/i }).first();
  await notice.waitFor({ timeout: 30_000 });
  await notice.click();
  await mpage.waitForURL(new RegExp(`/old-results/sheets/${sheetId}`), { timeout: 30_000 });
  check('the office’s notice opens the sheet', /Approved/.test(await text(mpage.locator('[data-testid="sheet-status"]'))));

  // ── A semester result, deleted as a draft ──────────────────────────────
  await open(mpage, `${MGMT}/old-results/sets/${setId}`, '[data-testid="upload-sheet"]');
  check('the set counts its alumni', /3 alumni/.test(await text(mpage.locator('.mg-page-head p'))));
  await mpage.locator('[data-testid="upload-sheet"]').click();
  await mpage.locator('#upload-kind-label').waitFor();
  await mpage.locator('[aria-labelledby~="upload-kind-label"]').click();
  await mpage.getByRole('option', { name: 'Semester Result' }).click();
  await mpage.locator('[data-testid="upload-file"]').setInputFiles(semesterResult);
  await mpage.locator('[data-testid="upload-submit"]').click();
  await mpage.locator('[data-testid="sheet-columns"]').waitFor({ timeout: 60_000 });
  check('a semester result lists its courses', /XYZ 101/.test(await text(mpage.locator('[data-testid="sheet-columns"]'))));
  check(
    'its grade cells are editable',
    (await mpage.locator('[data-testid="sheet-rows"] input[aria-label="XYZ 101"]').count()) === 1,
  );
  await mpage.locator('[data-testid="sheet-delete"]').click();
  await mpage.locator('mat-dialog-container').getByRole('button', { name: 'Delete' }).click();
  await mpage.waitForURL(/\/old-results\/sets\//, { timeout: 30_000 });
  await mpage.locator('[data-testid="upload-sheet"]').waitFor({ timeout: 30_000 });
  check(
    'a draft can be deleted',
    (await db.collection('archivesheets').countDocuments({ set: made.setIds[0] })) === 1,
  );
  await mpage.locator('section.level').first().waitFor({ timeout: 30_000 });
  await mpage.locator('section.level table').first().waitFor({ timeout: 30_000 });
  // Not fullPage: Chromium's full-page capture fires the shell's phone media
  // query, and the management layout rebuilds the page under the camera.
  await mpage.screenshot({ path: `${OUT}/office-set.png` });

  // ── Phones ──────────────────────────────────────────────────────────────
  const mphone = await context(browser, mgmtSeed(memberSession), { width: 390, height: 844 });
  const mp = await mphone.newPage();
  await open(mp, `${MGMT}/old-results/sheets/${sheetId}`, '[data-testid="sheet-rows"]');
  check('the office’s sheet does not scroll sideways on a phone', !(await sideways(mp)));
  check(
    'a phone names the sheet and says it swipes',
    (await mp.getByRole('heading', { name: /PHY 103 Official Grade Report/ }).isVisible()) &&
      (await mp.getByText('Swipe the sheet sideways').isVisible()),
  );
  await mp.screenshot({ path: `${OUT}/office-sheet-phone.png`, fullPage: true });
  await mphone.close();
  const sphone = await context(browser, staffSeed(hodSession), { width: 390, height: 844 });
  const sp = await sphone.newPage();
  await open(sp, `${STAFF}/department-office/sheets/${sheetId}`, '[data-testid="review-rows"]');
  check('the Head’s review does not scroll sideways on a phone', !(await sideways(sp)));
  check(
    'the Head’s phone names the sheet and says it swipes',
    (await sp.getByRole('heading', { name: /PHY 103 Official Grade Report/ }).isVisible()) &&
      (await sp.getByText('Swipe the sheet sideways').isVisible()),
  );
  await sp.screenshot({ path: `${OUT}/head-review-phone.png`, fullPage: true });
  await sphone.close();

  await mgmt.close();
  await staff.close();
} catch (error) {
  check('the run finished', false, error instanceof Error ? error.message.split('\n')[0] : String(error));
  for (const [index, page] of openPages.entries()) {
    if (!page.isClosed()) await page.screenshot({ path: `${OUT}/failure-${index}.png`, fullPage: true }).catch(() => null);
  }
} finally {
  const sheets = await db.collection('archivesheets').find({ set: { $in: made.setIds } }).toArray();
  for (const file of sheets.flatMap((sheet) => sheet.files ?? [])) {
    rmSync(join(STORAGE_DIR, file.key), { force: true });
  }
  const alumni = await db.collection('alumni').find({ registrationNumber: { $in: made.numbers } }).toArray();
  await db.collection('alumnigrades').deleteMany({ alumnus: { $in: alumni.map((a) => a._id) } });
  await db.collection('alumni').deleteMany({ _id: { $in: alumni.map((a) => a._id) } });
  await db.collection('notifications').deleteMany({ 'meta.sheetId': { $in: sheets.map((s) => String(s._id)) } });
  await db.collection('archivesheets').deleteMany({ set: { $in: made.setIds } });
  await db.collection('alumnisets').deleteMany({ _id: { $in: made.setIds } });
  await db.collection('managementusers').deleteMany({ email: MEMBER });
  await db.collection('managementinvites').deleteMany({ email: MEMBER });
  rmSync(join(OUT, `grade-report-${STAMP}.csv`), { force: true });
  rmSync(join(OUT, `semester-result-${STAMP}.csv`), { force: true });
  await browser.close();
  await mongoose.disconnect();
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
