/**
 * Alumni in a browser (the user, 2026-12-21): "make sure there is a
 * difference between Alumni and Students … alumni will not have some data
 * like Level, CA, etc during their sign up prefill, so just replace those
 * with 'Alumni'".
 *
 * Seeds one alumnus and their grades straight into the archive (the upload
 * and the Head's approval are `test:old-results-ui`), then, in the student
 * portal, as that person would:
 *   - finds the record on the sign-up form: their name, "Alumni" for the
 *     level, and no rule on what the email says;
 *   - signs up, enters the emailed code, signs in and lands on /alumni;
 *   - reads the record (Level and Course Advisor say "Alumni", each
 *     semester's GPA, the CGPA) and downloads the PDF;
 *   - is kept off the student pages; Settings shows their devices;
 *   - signs in on a phone, a new device, with the emailed sign-in code.
 * A current student is kept off /alumni.
 *
 *   AU_API=http://localhost:3101 AU_API_LOG=<that server's log> \
 *   AU_PLAIN_API=http://localhost:3100 AU_STUDENT_APP=http://localhost:4201 \
 *   npm run test:alumni-ui
 *
 * AU_API runs with the device check ON and EMAIL_DELIVERY=log (the sign-in
 * code is read from its log); AU_PLAIN_API is a server on the same database
 * with DEVICE_CHECK=off, used only to sign the current student in. The
 * portal's :3000 calls are rerouted to the test API. Refuses any database
 * whose name lacks "e2e" or "test"; removes everything it made.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';

const API = process.env.AU_API ?? 'http://localhost:3101';
const PLAIN_API = process.env.AU_PLAIN_API ?? 'http://localhost:3100';
const LOG = process.env.AU_API_LOG;
const APP = process.env.AU_STUDENT_APP ?? 'http://localhost:4201';
const DB = process.env.AU_DB ?? 'AchevaDB_e2e';
const STUDENT_EMAIL = process.env.AU_STUDENT ?? 'sim.phy400.1@acheva.sim';
const STUDENT_PASSWORD = process.env.AU_STUDENT_PASSWORD ?? 'Password8@';
const OUT = process.env.AU_OUT ?? 'screenshots/alumni';
const STAMP = Date.now();
const PASSWORD = 'Alumni#2026x';

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}
if (!LOG) {
  console.error('Set AU_API_LOG to the log of the server at AU_API (EMAIL_DELIVERY=log, device check on).');
  process.exit(2);
}

const mongoose = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url))('mongoose');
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const logSize = () => statSync(LOG).size;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
async function codeFromLog(email, offset) {
  const pattern = new RegExp(`sign-in code for ${escape(email)}: (\\d{6})`, 'gi');
  for (let i = 0; i < 60; i += 1) {
    const found = [...readFileSync(LOG).subarray(offset).toString('utf8').matchAll(pattern)];
    if (found.length) return found.at(-1)[1];
    await sleep(250);
  }
  return null;
}

async function newContext(browser, { viewport = { width: 1440, height: 1000 }, api = API, seed } = {}) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  ctx.on('page', (page) => page.on('pageerror', (error) => console.log(`  page error: ${error.message.slice(0, 300)}`)));
  await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
    route.continue({ url: route.request().url().replace('http://localhost:3000', api) }),
  );
  if (seed) await ctx.addInitScript(seed.script, seed.args);
  return ctx;
}

const text = async (locator) => ((await locator.first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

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

/** The password form, then the code step when this browser is new. */
async function signIn(page, email, password) {
  await page.goto(`${APP}/auth/login`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.locator('input[formcontrolname="email"]').waitFor({ timeout: 60_000 });
  await page.locator('input[formcontrolname="email"]').fill(email);
  await page.locator('input[formcontrolname="password"]').fill(password);
  await page.locator('app-button button').first().click();
}

mkdirSync(OUT, { recursive: true });
await mongoose.connect(uri);
const db = mongoose.connection.db;
const browser = await chromium.launch();
const made = { sets: [], alumni: [] };

try {
  const department = await db.collection('departments').findOne({ faculty: { $ne: null }, isActive: { $ne: false } });
  const faculty = await db.collection('faculties').findOne({ _id: department.faculty });
  const school = await db.collection('schools').findOne({ _id: faculty.school });
  let number = null;
  while (!number) {
    const candidate = `2008${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    const taken =
      (await db.collection('students').countDocuments({ registrationNumber: candidate })) +
      (await db.collection('alumni').countDocuments({ registrationNumber: candidate }));
    if (!taken) number = candidate;
  }

  // ── The archive ─────────────────────────────────────────────────────────
  const set = await db.collection('alumnisets').insertOne({
    school: school._id,
    department: department._id,
    admissionYear: '2008',
    levels: [
      { key: '100', level: 100, extraYear: null, session: '2008/2009' },
      { key: '200', level: 200, extraYear: null, session: '2009/2010' },
    ],
    createdBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  made.sets.push(set.insertedId);
  const sheet = new mongoose.Types.ObjectId();
  const first = `Ifeoma${String(STAMP % 1000).padStart(3, '0')}`;
  const fullName = `OKONKWO ${first.toUpperCase()} GRACE`;
  const alumnus = await db.collection('alumni').insertOne({
    school: school._id,
    faculty: null,
    department: department._id,
    set: set.insertedId,
    admissionYear: '2008',
    registrationNumber: number,
    fullName,
    firstSheet: sheet,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const id = alumnus.insertedId;
  made.alumni.push(id);
  const grade = (session, semester, courseCode, units, letter, total, level = 100) => ({
    alumnus: id,
    school: school._id,
    department: department._id,
    registrationNumber: number,
    level,
    extraYear: null,
    session,
    semester,
    courseCode,
    courseKey: courseCode.replace(/\s/g, ''),
    courseTitle: `${courseCode} title`,
    units,
    course: null,
    test: null,
    lab: null,
    exam: null,
    total,
    grade: letter,
    gradePoint: { A: 5, B: 4, C: 3, D: 2, E: 1, F: 0 }[letter],
    sheets: [sheet],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.collection('alumnigrades').insertMany([
    grade('2008/2009', '1ST SEMESTER', 'MTH 101', 3, 'A', 75),
    grade('2008/2009', '1ST SEMESTER', 'PHY 101', 2, 'C', 52),
    grade('2008/2009', '1ST SEMESTER', 'CHM 101', 3, 'F', 30),
    grade('2008/2009', '2ND SEMESTER', 'MTH 102', 3, 'B', 64),
    grade('2009/2010', '1ST SEMESTER', 'MTH 201', 4, 'A', 80, 200),
  ]);
  // 21 over 8; 12 over 3 (33 over 11); 20 over 4 (53 over 15).
  const expected = { first: '2.63', cgpa: '3.53' };
  const email = `alumnus.${STAMP}@e2e.acheva.test`;

  // ── Sign-up finds the record ────────────────────────────────────────────
  const ctx = await newContext(browser);
  const page = await ctx.newPage();
  // The select opens empty if clicked before the school list arrives.
  const schoolsLoaded = page.waitForResponse((r) => /\/schools(\?|$)/.test(r.url()), { timeout: 60_000 });
  await page.goto(`${APP}/auth/create-account`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await schoolsLoaded;
  await page.locator('mat-select[formcontrolname="school"]').waitFor({ timeout: 60_000 });
  await page.locator('mat-select[formcontrolname="school"]').click();
  await page.locator('mat-option', { hasText: school.name }).first().click();
  await page.locator('input[formcontrolname="registrationNumber"]').fill(number);
  const line = page.getByTestId('alumni-line');
  const found = await line.waitFor({ timeout: 20_000 }).then(() => true, () => false);
  check('sign-up: the number is found in the archive, as an alumnus', found);
  check('sign-up: the line says so', /archive as an alumnus/.test(await text(line)), await text(line));
  await page.waitForFunction(
    () => document.querySelector('input[formcontrolname="fullname"]')?.value?.length > 0,
    null,
    { timeout: 10_000 },
  ).catch(() => undefined);
  check(
    'sign-up: their name is filled in from the record',
    (await page.locator('input[formcontrolname="fullname"]').inputValue()).toUpperCase() === fullName,
    await page.locator('input[formcontrolname="fullname"]').inputValue(),
  );
  const levelShown = await text(page.getByTestId('level-select'));
  check('sign-up: the level reads "Alumni", not a level', levelShown === 'Alumni', levelShown);
  const departmentSelect = page.locator('mat-select[formcontrolname="department"]');
  await page.waitForFunction(
    () => !document.querySelector('mat-select[formcontrolname="department"]')?.classList.contains('mat-mdc-select-empty'),
    null,
    { timeout: 15_000 },
  ).catch(() => undefined);
  check('sign-up: the department is the archive’s', (await text(departmentSelect)) === department.name, await text(departmentSelect));
  check('sign-up: the admission year is the set’s', (await text(page.locator('mat-select[formcontrolname="admissionYear"]'))) === '2008');
  const emailLabel = await text(page.locator('p.label-text', { hasText: /Email/ }));
  check('sign-up: the email is not asked as a "School Email"', emailLabel === 'Email', emailLabel);

  await page.locator('input[formcontrolname="email"]').fill(email);
  await page.locator('input[formcontrolname="password"]').fill(PASSWORD);
  await page.locator('input[formcontrolname="confirm_password"]').fill(PASSWORD);
  const submit = page.locator('app-button', { hasText: 'Create Account' }).locator('button');
  check('sign-up: no rule about names in the email (removed 2026-12-21)', !(await page.getByText(/one of your names/).count()));
  check('sign-up: Create Account opens', await submit.isEnabled());
  // The fields, not the page's older heading (weight 600 from before this).
  check('sign-up: house rules (weights, no green)', (await houseRules(page, '.form-wrap')).length === 0, (await houseRules(page, '.form-wrap')).join('; '));
  await page.screenshot({ path: `${OUT}/sign-up.png`, fullPage: true });
  await submit.click();
  const confirmed = await page.waitForURL(/\/auth\/confirm-email/, { timeout: 20_000 }).then(() => true, () => false);
  check('sign-up: Create Account goes to the code page', confirmed, page.url());
  const stored = await db.collection('alumni').findOne({ _id: id });
  check('sign-up: the record now holds the email, unproved', stored?.email === email && stored?.emailVerified === false);
  check('sign-up: no student was made', (await db.collection('students').countDocuments({ registrationNumber: number })) === 0);

  // ── The emailed code ────────────────────────────────────────────────────
  const verification = await db.collection('verifications').findOne({ userId: id, type: 'EMAIL_VERIFICATION' });
  await page.locator('input[placeholder="Enter code"]').fill(verification?.token ?? '');
  await page.locator('app-button', { hasText: 'Confirm Code' }).locator('button').click();
  const toLogin = await page.waitForURL(/\/auth\/login/, { timeout: 20_000 }).then(() => true, () => false);
  check('confirm: the code proves the email and goes to sign-in', toLogin, page.url());
  check('confirm: the record is verified', (await db.collection('alumni').findOne({ _id: id }))?.emailVerified === true);

  // ── Sign in: lands on the alumni page ───────────────────────────────────
  await signIn(page, email, PASSWORD);
  const landed = await page.waitForURL(/\/alumni(\/|$|\?)/, { timeout: 30_000 }).then(() => true, () => false);
  check('sign-in: the browser that proved the email needs no code, and lands on /alumni', landed, page.url());
  const profile = page.getByTestId('alumni-profile');
  await profile.waitFor({ timeout: 30_000 }).catch(() => undefined);
  check('record: the level reads "Alumni"', (await text(page.getByTestId('alumni-level'))) === 'Alumni', await text(page.getByTestId('alumni-level')));
  check('record: the Course Advisor reads "Alumni"', (await text(page.getByTestId('alumni-advisor'))) === 'Alumni', await text(page.getByTestId('alumni-advisor')));
  check('record: the CGPA is worked out from the archive', (await text(page.getByTestId('alumni-cgpa'))).includes(expected.cgpa), await text(page.getByTestId('alumni-cgpa')));
  check('record: the bar names them and says Alumni', (await text(page.getByTestId('alumni-name'))).toUpperCase().includes(first.toUpperCase()));
  const sessions = await page.locator('[data-testid^="alumni-session-"]').count();
  check('record: one card per session', sessions === 2, String(sessions));
  const gpas = await page.getByTestId('alumni-gpa').allTextContents();
  check('record: each semester closes with its GPA', gpas.length === 3 && gpas[0].includes(expected.first), JSON.stringify(gpas));
  const body = await text(page.locator('main, body'));
  check('record: every course is listed', ['MTH 101', 'PHY 101', 'CHM 101', 'MTH 102', 'MTH 201'].every((code) => body.includes(code)));
  check('record: nothing a student has (fees, registration, results menu)', !/School Fees|Registration|Dues/.test(await text(page.locator('header, nav').first())));
  check('record: house rules (weights, no green)', (await houseRules(page, 'body')).length === 0, (await houseRules(page, 'body')).join('; '));
  check('record: no sideways scroll at 1440 px', !(await sideways(page)));
  await page.screenshot({ path: `${OUT}/record.png`, fullPage: true });

  const download = page.waitForEvent('download', { timeout: 60_000 }).catch(() => null);
  await page.getByTestId('alumni-download').click();
  const file = await download;
  const pdfPath = file ? await file.path() : null;
  const pdf = pdfPath ? readFileSync(pdfPath) : null;
  if (file) await file.saveAs(`${OUT}/record.pdf`);
  check('record: Download PDF gives a PDF', !!pdf && pdf.subarray(0, 4).toString() === '%PDF', file?.suggestedFilename() ?? 'no download');
  const issued = await db.collection('documentissuances').findOne({ alumnus: id });
  check('record: the copy is issued with a serial to verify', /^ACV-/.test(issued?.serial ?? ''), JSON.stringify(issued?.serial));

  // ── Kept off the student pages ──────────────────────────────────────────
  for (const path of ['/dashboard', '/results', '/school-fees']) {
    await page.goto(`${APP}${path}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const back = await page.waitForURL(/\/alumni(\/|$|\?)/, { timeout: 20_000 }).then(() => true, () => false);
    check(`guard: ${path} sends an alumnus back to /alumni`, back, page.url());
  }

  await page.goto(`${APP}/alumni/settings`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const card = page.locator('app-devices-card');
  await card.locator('li').first().waitFor({ timeout: 20_000 }).catch(() => undefined);
  check('settings: the Devices card lists this browser', (await card.locator('li').count()) >= 1);
  check('settings: a password reset by email is offered', await page.getByRole('button', { name: /Email me a code/ }).isVisible());
  check('settings: house rules (weights, no green)', (await houseRules(page, 'body')).length === 0, (await houseRules(page, 'body')).join('; '));
  await page.screenshot({ path: `${OUT}/settings.png`, fullPage: true });

  // ── A phone: a new device asks for the sign-in code ─────────────────────
  const phone = await newContext(browser, { viewport: { width: 390, height: 844 } });
  const mobile = await phone.newPage();
  const offset = logSize();
  await signIn(mobile, email, PASSWORD);
  const step = mobile.locator('app-device-code-step');
  const asked = await step.waitFor({ timeout: 20_000 }).then(() => true, () => false);
  check('phone: a new device is asked for the emailed code', asked);
  const code = await codeFromLog(email, offset);
  check('phone: the code was emailed to the alumnus', !!code);
  await mobile.locator('input[name="deviceCode"]').fill(code ?? '');
  await step.locator('button', { hasText: 'Continue' }).click();
  const onPhone = await mobile.waitForURL(/\/alumni(\/|$|\?)/, { timeout: 30_000 }).then(() => true, () => false);
  check('phone: the right code signs in to /alumni', onPhone, mobile.url());
  await mobile.getByTestId('alumni-profile').waitFor({ timeout: 30_000 }).catch(() => undefined);
  check('phone: the record shows "Alumni" for the level', (await text(mobile.getByTestId('alumni-level'))) === 'Alumni');
  check('phone: no sideways scroll', !(await sideways(mobile)));
  const clipped = await mobile.evaluate(() =>
    [...document.querySelectorAll('.record__scroll')].filter((box) => box.scrollWidth > box.clientWidth + 1).length,
  );
  check('phone: every semester table fits its card (title under the code)', clipped === 0, `${clipped} table(s) scroll`);
  check('phone: house rules (weights, no green)', (await houseRules(mobile, 'body')).length === 0, (await houseRules(mobile, 'body')).join('; '));
  await mobile.screenshot({ path: `${OUT}/record-phone.png`, fullPage: true });
  await phone.close();
  await ctx.close();

  // ── A current student's sign-up names their own department ─────────────
  const student = await db.collection('students').findOne({ email: STUDENT_EMAIL });
  if (student) {
    const studentDepartment = await db.collection('departments').findOne({ _id: student.department });
    const studentSchool = await db.collection('schools').findOne({ _id: student.school });
    const lookCtx = await newContext(browser);
    const look = await lookCtx.newPage();
    const listed = look.waitForResponse((r) => /\/schools(\?|$)/.test(r.url()), { timeout: 60_000 });
    await look.goto(`${APP}/auth/create-account`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await listed;
    await look.locator('mat-select[formcontrolname="school"]').click();
    await look.locator('mat-option', { hasText: studentSchool.name }).first().click();
    await look.locator('input[formcontrolname="registrationNumber"]').fill(student.registrationNumber);
    await look.waitForFunction(
      () => !document.querySelector('mat-select[formcontrolname="department"]')?.classList.contains('mat-mdc-select-empty'),
      null,
      { timeout: 20_000 },
    ).catch(() => undefined);
    const shown = await text(look.locator('mat-select[formcontrolname="department"]'));
    check('sign-up: a current student sees their own department, not the faculty’s first', shown === studentDepartment?.name, `${shown} (expected ${studentDepartment?.name})`);
    check('sign-up: and no alumni line', (await look.getByTestId('alumni-line').count()) === 0);
    check('sign-up: and their level, not "Alumni"', /Level/.test(await text(look.getByTestId('level-select'))), await text(look.getByTestId('level-select')));
    await lookCtx.close();
  }

  // ── A current student is kept off /alumni ───────────────────────────────
  const signedIn = await fetch(`${PLAIN_API}/auth/students/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: STUDENT_EMAIL, password: STUDENT_PASSWORD }),
  }).then((r) => r.json()).catch(() => null);
  const session = signedIn?.data;
  if (session?.accessToken) {
    const { accessToken, refreshToken, ...account } = session;
    const studentCtx = await newContext(browser, {
      api: PLAIN_API,
      seed: {
        script: ([t, r, a]) => {
          if (location.protocol !== 'http:') return;
          localStorage.setItem('token', t);
          localStorage.setItem('refresh_token', r);
          localStorage.setItem('active_account', a);
        },
        args: [accessToken, refreshToken, JSON.stringify({ ...account, detailsRequired: false })],
      },
    });
    const studentPage = await studentCtx.newPage();
    await studentPage.goto(`${APP}/alumni`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    const away = await studentPage.waitForURL((url) => !/^\/alumni/.test(url.pathname), { timeout: 20_000 }).then(() => true, () => false);
    check('guard: a current student is sent away from /alumni', away, studentPage.url());
    await studentCtx.close();
  } else {
    check('setup: the current student signs in on the plain API', false, JSON.stringify(signedIn?.message ?? signedIn));
  }
} catch (error) {
  failures += 1;
  console.log(`FAIL  the run stopped — ${error.stack ?? error}`);
} finally {
  const alumni = made.alumni;
  await db.collection('alumnigrades').deleteMany({ alumnus: { $in: alumni } });
  await db.collection('verifications').deleteMany({ userId: { $in: alumni } });
  await db.collection('accountdevices').deleteMany({ account: { $in: alumni } });
  await db.collection('signinchallenges').deleteMany({ account: { $in: alumni } });
  await db.collection('documentissuances').deleteMany({ alumnus: { $in: alumni } });
  await db.collection('alumni').deleteMany({ _id: { $in: alumni } });
  await db.collection('alumnisets').deleteMany({ _id: { $in: made.sets } });
  await browser.close();
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
