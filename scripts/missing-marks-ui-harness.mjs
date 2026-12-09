/**
 * Missing marks in real browsers (2026-12-09).
 *
 * What the API harness (`acheva-nestjs` `npm run test:missing-marks`) cannot
 * see: the lecturer ticks a part missing from the row menu, the row shows 0
 * "missing" and the Missing tag, the banner counts it, the tag opens "About
 * this score"; then, once published, the student sees the same tag in their
 * portal and opens the same window.
 *
 * Test database only. Stages a copy of the lecturer's draft for the
 * student's set, publishes it through the API, and removes everything it
 * made (the advisor's offices are put back exactly as they were).
 *
 *   MM_API=http://localhost:3100 MM_STAFF=http://localhost:4200 \
 *   MM_STUDENT_APP=http://localhost:4201 npm run test:missing-marks-ui
 *
 * The apps call :3000; every such call is rerouted to MM_API.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';

const API = process.env.MM_API ?? 'http://localhost:3100';
const STAFF = process.env.MM_STAFF ?? 'http://localhost:4200';
const STUDENT_APP = process.env.MM_STUDENT_APP ?? 'http://localhost:4201';
const DB = process.env.MM_DB ?? 'AchevaDB_e2e';
const PASSWORD = process.env.MM_PASSWORD ?? 'Password8@';
const LECTURER = process.env.MM_LECTURER ?? 'danielchinemerem302+2@gmail.com';
const STUDENT = process.env.MM_STUDENT ?? 'danielchinemerem302+7@gmail.com';
const SHOTS = new URL('../screenshots/missing-marks/', import.meta.url).pathname;

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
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

let failures = 0;
let checks = 0;
const check = (name, pass, detail = '') => {
  checks += 1;
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const call = async (method, path, token, body) => {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await r.json().catch(() => null);
  return { status: r.status, data: json?.data, message: json?.message };
};

async function signIn(path, email, attempt = 1) {
  const r = await call('POST', path, null, { email, password: PASSWORD });
  if (r.status === 429 && attempt <= 4) {
    await new Promise((resolve) => setTimeout(resolve, 15_000 * attempt));
    return signIn(path, email, attempt + 1);
  }
  if (!r.data?.accessToken) throw new Error(`sign-in ${email} → ${r.status} ${r.message ?? ''}`);
  const { accessToken, refreshToken, ...account } = r.data;
  return { accessToken, refreshToken, account };
}

const waitFor = async (probe, ms = 20_000) => {
  const until = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value || Date.now() > until) return value;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
};

/** A browser context whose :3000 calls go to the test API. */
async function newContext(browser, viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({ viewport });
  if (API !== 'http://localhost:3000') {
    await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
      route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
    );
  }
  return ctx;
}

/** Signed in already, the way the staff app stores a session. */
async function staffContext(browser, session) {
  const ctx = await newContext(browser);
  await ctx.addInitScript(
    ([t, r, a]) => {
      if (!localStorage.getItem('token')) {
        localStorage.setItem('token', t);
        localStorage.setItem('refresh_token', r);
        localStorage.setItem('active_account', a);
      }
    },
    [session.accessToken, session.refreshToken ?? session.accessToken, JSON.stringify(session.account)],
  );
  return ctx;
}

/** Weight above 500, or a green, on anything visible inside `selector`. */
const brandProblems = (page, selector) =>
  page.evaluate((root) => {
    const problems = [];
    const scope = document.querySelector(root);
    if (!scope) return ['nothing to check'];
    for (const el of scope.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      if (!el.getClientRects().length || style.visibility === 'hidden') continue;
      const weight = Number(style.fontWeight);
      if (weight > 500 && el.textContent?.trim()) problems.push(`weight ${weight}: ${el.textContent.trim().slice(0, 30)}`);
      for (const value of [style.color, style.backgroundColor, style.borderTopColor]) {
        const m = value.match(/\d+(\.\d+)?/g);
        if (!m) continue;
        const [r, g, b, alpha = 1] = m.map(Number);
        if (Number(alpha) > 0 && g > r + 40 && g > b + 20) problems.push(`green ${value}: ${el.className}`);
      }
    }
    return [...new Set(problems)].slice(0, 5);
  }, selector);

await mongoose.connect(uri);
const db = mongoose.connection;
const Results = db.collection('results');
const Entries = db.collection('resultentries');
const Lecturers = db.collection('lecturers');
const Students = db.collection('students');
const Notifications = db.collection('notifications');
const Outbox = db.collection('emailoutbox');

const startedAt = new Date();
const restore = { advisorOffices: null, standing: [], details: null };
const DETAIL_FIELDS = ['sex', 'dateOfBirth', 'nationality', 'stateOfOrigin', 'modeOfEntry', 'programmeOption', 'programmeOptionId'];
let resultId = null;
let advisor = null;
const browser = await chromium.launch();

try {
  // ── Stage: a copy of the lecturer's draft for the student's set ──────────
  const lecturerDoc = await Lecturers.findOne({ email: LECTURER });
  const studentDoc = await Students.findOne({ email: STUDENT });
  const template = await Results.findOne({ uploadedBy: lecturerDoc?._id, status: 'DRAFT', hasBeenSent: { $ne: true } });
  check('the test data has the lecturer, the student and a draft to copy', !!(lecturerDoc && studentDoc && template));
  const classmates = await Students.find({
    department: studentDoc.department,
    admissionYear: studentDoc.admissionYear,
    school: studentDoc.school,
    _id: { $ne: studentDoc._id },
  })
    .limit(2)
    .toArray();
  const students = [studentDoc, ...classmates];

  resultId = new mongoose.Types.ObjectId();
  const { _id: _drop, ...rest } = template;
  await Results.insertOne({
    ...rest,
    _id: resultId,
    department: studentDoc.department,
    faculty: studentDoc.faculty ?? template.faculty,
    admissionYear: studentDoc.admissionYear,
    status: 'DRAFT',
    hasBeenSent: false,
    currentHandler: lecturerDoc._id,
    receivingHandler: null,
    workflowHistory: [],
    referenceCourseAdvisors: [],
    copiedDeans: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const course = await db.collection('courses').findOne({ _id: template.course });

  const lecturer = await signIn('/auth/lecturers/signin', LECTURER);
  const seeded = await call(
    'POST',
    '/results/entries/bulk',
    lecturer.accessToken,
    students.map((s) => ({
      result: String(resultId),
      registrationNumber: s.registrationNumber,
      fullName: s.fullName,
      category: 'REGULAR',
      test: 20,
      exam: 50,
      total: 70,
    })),
  );
  check('three scored rows to work with', seeded.status === 201 || seeded.status === 200, `${seeded.status} ${course?.courseCode}`);

  // ── Lecturer: mark the exam missing from the row menu ────────────────────
  const staffCtx = await staffContext(browser, lecturer);
  const page = await staffCtx.newPage();
  const uploadUrl = `${STAFF}/my-result/upload-result?resultId=${resultId}`;
  await page.goto(uploadUrl, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const menuButton = page.getByRole('button', { name: `Options for ${studentDoc.fullName}` });
  await menuButton.waitFor({ timeout: 60_000 });
  check('every row has an options menu', (await page.locator('button.row-menu').count()) >= students.length);
  await menuButton.click();
  await page.getByRole('menuitem', { name: 'Mark missing…' }).click();
  const dialog = page.locator('mat-dialog-container');
  await dialog.getByText('Mark missing', { exact: true }).waitFor({ timeout: 10_000 });
  const saveButton = dialog.getByRole('button', { name: 'Save' });
  check('Save waits until something changes', await saveButton.isDisabled());
  const offered = (await dialog.locator('mat-checkbox').allInnerTexts()).map((text) => text.trim());
  check('the parts offered are the course’s own', offered.includes('Missing exam script'), offered.join(', '));
  check('there is no note box', (await dialog.locator('textarea, input[type="text"]').count()) === 0);
  await dialog.locator('mat-checkbox[data-part="EXAM"] input').check();
  const effect = await dialog.locator('.mm-effect').innerText().catch(() => '');
  check('ticking the exam says what it does: 0, and an F', /0/.test(effect) && /\bF\b/.test(effect), effect);
  await page.screenshot({ path: `${SHOTS}/mark-missing-dialog.png` });
  await saveButton.click();
  await dialog.waitFor({ state: 'detached', timeout: 10_000 });

  const row = page.locator('tr', { has: page.getByRole('button', { name: `Options for ${studentDoc.fullName}` }) });
  await row.locator('.score-tag--missing').waitFor({ timeout: 10_000 });
  // innerText follows text-transform, so compare without case.
  check('the row is tagged Missing at once', /^missing$/i.test((await row.locator('.score-tag--missing').innerText()).trim()));
  check('the exam cell reads 0, missing', /0\s*missing/i.test(await row.locator('.score-missing').first().innerText()));
  const saved = await waitFor(async () => {
    const entry = await Entries.findOne({ result: resultId, registrationNumber: studentDoc.registrationNumber });
    return entry?.missingMarks?.includes('EXAM') ? entry : null;
  });
  check(
    'it reaches the server: exam 0, the mark, and an F',
    !!saved && saved.exam === 0 && saved.grade === 'F',
    saved ? `${saved.exam} ${saved.total} ${saved.grade} [${saved.missingMarks}]` : 'not synced',
  );
  await page.screenshot({ path: `${SHOTS}/lecturer-row-tagged.png` });

  // The banner counts the whole result — it comes with the entries.
  await page.goto(uploadUrl, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const banner = page.locator('app-missing-marks-banner .mmb');
  await banner.waitFor({ timeout: 60_000 });
  const bannerText = (await banner.innerText()).replace(/\s+/g, ' ');
  check('the banner counts it after a reload', /1 student has missing marks/i.test(bannerText) && /exam script/i.test(bannerText), bannerText);

  // The tag is a button: it opens "About this score".
  const reloadedRow = page.locator('tr', { has: page.getByRole('button', { name: `Options for ${studentDoc.fullName}` }) });
  await reloadedRow.locator('.score-tag--missing').click();
  await dialog.getByText('About this score').waitFor({ timeout: 15_000 });
  await dialog.getByText('Missing exam script').waitFor({ timeout: 15_000 });
  const notesText = (await dialog.innerText()).replace(/\s+/g, ' ');
  check('the window says what is missing and what it did', /graded F/i.test(notesText), notesText.slice(0, 160));
  check('…and who marked it', notesText.includes(lecturerDoc.firstname ?? '§'), lecturerDoc.firstname);
  check('the window keeps to the brand', (await brandProblems(page, 'mat-dialog-container')).length === 0, (await brandProblems(page, 'mat-dialog-container')).join('; '));
  await page.screenshot({ path: `${SHOTS}/lecturer-about-this-score.png` });
  await staffCtx.close();

  // ── Publish (through the API, as the set's Course Advisor) ───────────────
  advisor = await Lecturers.findOne({
    department: studentDoc.department,
    $or: [{ role: 'COURSE_ADVISOR' }, { otherRoles: 'COURSE_ADVISOR' }],
    assignedLevelAdmissionYear: String(studentDoc.admissionYear),
    isActive: { $ne: false },
  });
  check('the set has a Course Advisor', !!advisor, advisor?.email);
  // switch-role rewrites role AND otherRoles — both are put back.
  restore.advisorOffices = { role: advisor.role, otherRoles: advisor.otherRoles ?? [] };
  restore.standing = await Students.find({ _id: { $in: students.map((s) => s._id) } })
    .project({ academicStanding: 1, extraYear: 1, graduatedSession: 1, pendingSession: 1, standingClosedSession: 1 })
    .toArray();
  let ca = (await signIn('/auth/lecturers/signin', advisor.email)).accessToken;
  if (advisor.role !== 'COURSE_ADVISOR') {
    const switched = await call('PATCH', '/auth/lecturers/switch-role', ca, { role: 'COURSE_ADVISOR' });
    ca = switched.data?.accessToken ?? ca;
  }
  await Results.updateOne(
    { _id: resultId },
    { $set: { status: 'COMPLETE', hasBeenSent: true, currentHandler: advisor._id, receivingHandler: advisor._id } },
  );
  const published = await call('PATCH', `/results/${resultId}/publish`, ca);
  check('the Course Advisor publishes it', published.status === 200, `${published.status} ${published.message ?? ''}`);

  // ── Student: the same tag, the same window ──────────────────────────────
  // The portal holds a student without transcript details on /details; give
  // them some for the run (put back in `finally`).
  restore.details = Object.fromEntries(DETAIL_FIELDS.map((field) => [field, studentDoc[field] ?? null]));
  const studentSession = await signIn('/auth/students/signin', STUDENT);
  const details = await call('GET', '/students/me/details', studentSession.accessToken);
  if (details.data?.required) {
    const filled = await call('PATCH', '/students/me/details', studentSession.accessToken, {
      sex: 'FEMALE',
      dateOfBirth: '2005-03-14',
      nationality: 'Nigerian',
      stateOfOrigin: 'Imo',
      modeOfEntry: 'UTME',
      ...(details.data.options?.length ? { programmeOptionId: details.data.options[0]._id ?? details.data.options[0].id } : {}),
    });
    check('the student’s transcript details are filled in for the run', filled.status === 200, `${filled.status} ${filled.message ?? ''}`);
  }
  for (const [label, viewport] of [
    ['desktop', { width: 1440, height: 1000 }],
    ['phone', { width: 390, height: 844 }],
  ]) {
    const ctx = await newContext(browser, viewport);
    const sp = await ctx.newPage();
    await sp.goto(`${STUDENT_APP}/auth/login`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await sp.locator('input[formcontrolname="email"]').fill(STUDENT);
    await sp.locator('input[formcontrolname="password"]').fill(PASSWORD);
    await sp.getByRole('button', { name: 'Log In' }).click();
    await sp.waitForURL(/\/(dashboard|details)/, { timeout: 30_000 }).catch(() => undefined);
    if (/\/details/.test(sp.url())) {
      check(`(${label}) the student is not held for details`, false, 'held on /details — give them details in the test DB');
      await ctx.close();
      continue;
    }
    const level = String(template.level ?? studentDoc.level);
    await sp.goto(
      `${STUDENT_APP}/results?level=${encodeURIComponent(level)}&session=${encodeURIComponent(template.session)}`,
      { waitUntil: 'domcontentloaded', timeout: 90_000 },
    );
    const tag = sp.locator('.score-tag--missing:visible').first();
    const shown = await tag.waitFor({ timeout: 45_000 }).then(() => true).catch(() => false);
    check(`(${label}) the student sees the Missing tag on ${course?.courseCode}`, shown);
    if (!shown) {
      await sp.screenshot({ path: `${SHOTS}/student-${label}-no-tag.png`, fullPage: true });
      await ctx.close();
      continue;
    }
    await sp.screenshot({ path: `${SHOTS}/student-${label}-results.png`, fullPage: label === 'desktop' });
    await tag.click();
    const sd = sp.locator('mat-dialog-container');
    await sd.getByText('About this score').waitFor({ timeout: 15_000 });
    await sd.getByText('Missing exam script').waitFor({ timeout: 15_000 });
    const studentNote = (await sd.innerText()).replace(/\s+/g, ' ');
    check(`(${label}) …and opens the note: missing exam, graded F`, /graded F/i.test(studentNote), studentNote.slice(0, 120));
    const problems = await brandProblems(sp, 'mat-dialog-container');
    check(`(${label}) the student’s window keeps to the brand`, problems.length === 0, problems.join('; '));
    await sp.screenshot({ path: `${SHOTS}/student-${label}-about-this-score.png` });
    await ctx.close();
  }
} catch (error) {
  failures += 1;
  console.log(`FAIL  the harness stopped: ${error?.stack ?? error}`);
} finally {
  await browser.close();
  if (resultId) {
    const created = { createdAt: { $gte: startedAt } };
    await Entries.deleteMany({ result: { $in: [resultId, String(resultId)] } });
    await Notifications.deleteMany({ ...created, $or: [{ relatedResult: resultId }, { 'meta.resultId': String(resultId) }] });
    await Notifications.deleteMany({ ...created, title: { $regex: '^(A note on your|Missing marks on)' } });
    await Outbox.deleteMany({ ...created, 'resultMovement.result': resultId });
    for (const name of ['registrationreviews', 'documentissuances', 'resultcomments']) {
      await db.collection(name).deleteMany({ result: resultId }).catch(() => undefined);
    }
    await Results.deleteOne({ _id: resultId });
  }
  if (advisor && restore.advisorOffices) await Lecturers.updateOne({ _id: advisor._id }, { $set: restore.advisorOffices });
  if (restore.details) await Students.updateOne({ email: STUDENT }, { $set: restore.details });
  for (const s of restore.standing) {
    const { _id, ...fields } = s;
    await Students.updateOne({ _id }, { $set: fields });
  }
  const left = resultId
    ? (await Entries.countDocuments({ result: { $in: [resultId, String(resultId)] } })) +
      (await Results.countDocuments({ _id: resultId }))
    : 0;
  console.log(`\n${checks - failures}/${checks} checks passed${left ? ` — ${left} documents left behind` : ''}`);
  console.log(`Screenshots: ${SHOTS}`);
  await mongoose.disconnect();
  process.exit(failures === 0 && left === 0 ? 0 : 1);
}
