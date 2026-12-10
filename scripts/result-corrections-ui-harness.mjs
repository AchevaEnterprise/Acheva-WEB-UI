/**
 * Result Correction in real browsers (the user, 2026-12-09).
 *
 * The lecturer who uploaded a published result opens Result Correction,
 * finds the result, picks the student, and corrects the score on its own
 * page: Missing or Other, a description, the new scores graded as they type,
 * the student's answer script attached. Then the chain — the coordinator
 * returns it with a reason, the author fixes and resends it, and it climbs
 * coordinator → HOD → Dean → HOD to the Course Advisor, who publishes it.
 * Afterwards the score carries the Corrected tag (and no longer Missing),
 * and "About this score" tells the story — in the student's portal too,
 * without the description or any name. Each page is checked for weights
 * above 500 and any green, and at phone width for sideways scrolling.
 *
 * Test database only. Stages its own published result (the author uploaded
 * it, the coordinator handled it) and removes everything it made, putting
 * the advisor's `role` AND `otherRoles` back as they were.
 *
 *   RC_API=http://localhost:3100 RC_STAFF=http://localhost:4200 \
 *   RC_STUDENT_APP=http://localhost:4201 npm run test:result-corrections-ui
 *
 * The apps call :3000; every such call is rerouted to RC_API. Start that
 * API with STORAGE_DRIVER=local (scripts) and EMAIL_DELIVERY=log.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const API = process.env.RC_API ?? 'http://localhost:3100';
const STAFF = process.env.RC_STAFF ?? 'http://localhost:4200';
const STUDENT_APP = process.env.RC_STUDENT_APP ?? 'http://localhost:4201';
const DB = process.env.RC_DB ?? 'AchevaDB_e2e';
const PASSWORD = process.env.RC_PASSWORD ?? 'Password8@';
/** The course coordinator of MTH 103, and the 2025 set's Course Advisor. */
const COORDINATOR = process.env.RC_COORDINATOR ?? 'danielchinemerem302+2@gmail.com';
/** A lecturer of the same department — the staged result's uploader. */
const AUTHOR = process.env.RC_AUTHOR ?? 'danielchinemerem302+21@gmail.com';
const HOD = process.env.RC_HOD ?? 'danielchinemerem302+1@gmail.com';
const DEAN = process.env.RC_DEAN ?? 'danielchinemerem302@gmail.com';
const STUDENT = process.env.RC_STUDENT ?? 'danielchinemerem302+7@gmail.com';
const STORAGE_DIR = new URL('../../acheva-nestjs/.storage-local/', import.meta.url).pathname;
const SHOTS = new URL('../screenshots/result-corrections/', import.meta.url).pathname;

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

async function signIn(email, attempt = 1, path = '/auth/lecturers/signin') {
  const r = await call('POST', path, null, { email, password: PASSWORD });
  if (r.status === 429 && attempt <= 4) {
    await new Promise((done) => setTimeout(done, 15_000 * attempt));
    return signIn(email, attempt + 1, path);
  }
  if (!r.data?.accessToken) throw new Error(`sign-in ${email} → ${r.status} ${r.message ?? ''}`);
  const { accessToken, refreshToken, ...account } = r.data;
  return { accessToken, refreshToken, account };
}

/** A browser context whose :3000 calls go to the test API. */
async function plainContext(browser, viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  if (API !== 'http://localhost:3000') {
    await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
      route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
    );
  }
  return ctx;
}

/** …signed in already, the way the staff app stores a session. */
async function staffContext(browser, session, viewport = { width: 1440, height: 1000 }) {
  const ctx = await plainContext(browser, viewport);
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

/** Never `networkidle`: the shell holds the messaging stream open. */
async function open(page, path, ready) {
  await page.goto(`${STAFF}${path}`, { waitUntil: 'domcontentloaded' });
  await page.locator(ready).first().waitFor({ timeout: 30_000 });
}

/** Weight above 500, or a green, on anything visible inside `selector`. */
const brandProblems = (page, selector = '#container') =>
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

/** Shown within a few seconds — the page renders after the event, not during it. */
const seen = (locator, ms = 8000) =>
  locator
    .first()
    .waitFor({ timeout: ms })
    .then(() => true)
    .catch(() => false);

const sideways = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** A shot of every open page when a step throws, so the failure can be seen. */
async function shootAll(browser, label) {
  let n = 0;
  for (const ctx of browser.contexts()) {
    for (const page of ctx.pages()) {
      n += 1;
      await page.screenshot({ path: `${SHOTS}failure-${label}-${n}.png`, fullPage: true }).catch(() => undefined);
    }
  }
}

// A real 1×1 PNG — the "answer script".
const PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8cf00000301010018dd8db00000000049454e44ae426082',
  'hex',
);
const SCRIPT_FILE = `${SHOTS}answer-script.png`;
writeFileSync(SCRIPT_FILE, PNG);

await mongoose.connect(uri);
const db = mongoose.connection;
const Results = db.collection('results');
const Entries = db.collection('resultentries');
const Lecturers = db.collection('lecturers');
const Students = db.collection('students');
const Notifications = db.collection('notifications');
const Outbox = db.collection('emailoutbox');
const Corrections = db.collection('resultcorrections');

const startedAt = new Date();
const restore = { advisorOffices: null, authorOffices: null, standing: [], details: null, weightless: [] };
const DETAIL_FIELDS = ['sex', 'dateOfBirth', 'nationality', 'stateOfOrigin', 'modeOfEntry', 'programmeOption', 'programmeOptionId'];
let resultId = null;
let coordinatorDoc = null;
const browser = await chromium.launch();

try {
  coordinatorDoc = await Lecturers.findOne({ email: COORDINATOR });
  const authorDoc = await Lecturers.findOne({ email: AUTHOR });
  const hodDoc = await Lecturers.findOne({ email: HOD });
  const deanDoc = await Lecturers.findOne({ email: DEAN });
  const studentDoc = await Students.findOne({ email: STUDENT });
  const template = await Results.findOne({ uploadedBy: coordinatorDoc?._id, status: 'DRAFT', hasBeenSent: { $ne: true } });
  const course = template ? await db.collection('courses').findOne({ _id: template.course }) : null;
  check(
    'the test data has the people, the student and a result to copy',
    !!(coordinatorDoc && authorDoc && hodDoc && deanDoc && studentDoc && template && course),
  );

  const classmates = await Students.find({
    department: studentDoc.department,
    admissionYear: studentDoc.admissionYear,
    school: studentDoc.school,
    _id: { $ne: studentDoc._id },
    academicStanding: { $ne: 'GRADUATED' },
  })
    .limit(1)
    .toArray();
  const [a, b] = [studentDoc, ...classmates];
  restore.standing = await Students.find({ _id: { $in: [a._id, b._id] } })
    .project({ academicStanding: 1, extraYear: 1, graduatedSession: 1, pendingSession: 1, standingClosedSession: 1 })
    .toArray();
  restore.advisorOffices = { role: coordinatorDoc.role, otherRoles: coordinatorDoc.otherRoles ?? [] };
  restore.authorOffices = { id: authorDoc._id, role: authorDoc.role, otherRoles: authorDoc.otherRoles ?? [] };
  // The Course Coordinator office holds its holder on Settings until every
  // course they coordinate has a scoring weight. Give the ones without a
  // weight one for the run; they are cleared again afterwards.
  restore.weightless = (
    await db
      .collection('courses')
      .find({ assignedTo: coordinatorDoc._id, $or: [{ scoringPattern: null }, { scoringPattern: { $exists: false } }] })
      .project({ _id: 1 })
      .toArray()
  ).map((c) => c._id);
  if (restore.weightless.length) {
    await db
      .collection('courses')
      .updateMany({ _id: { $in: restore.weightless } }, { $set: { scoringPattern: { test: 30, lab: 0, exam: 70 } } });
  }

  // ── Stage: a published result the author uploaded and the coordinator handled ──
  resultId = new mongoose.Types.ObjectId();
  const { _id: _drop, ...rest } = template;
  const day = 24 * 3600 * 1000;
  const at = (daysAgo) => new Date(Date.now() - daysAgo * day);
  await Results.insertOne({
    ...rest,
    _id: resultId,
    uploadedBy: authorDoc._id,
    department: studentDoc.department,
    faculty: studentDoc.faculty ?? template.faculty,
    level: '100',
    admissionYear: studentDoc.admissionYear,
    status: 'PUBLISHED',
    publishedAt: at(3),
    hasBeenSent: true,
    currentHandler: coordinatorDoc._id,
    receivingHandler: coordinatorDoc._id,
    workflowHistory: [
      { action: 'FORWARDED', lecturer: authorDoc._id, lecturerRole: 'LECTURER', timestamp: at(9) },
      { action: 'APPROVED', lecturer: coordinatorDoc._id, lecturerRole: 'COURSE_COORDINATOR', timestamp: at(8) },
      { action: 'APPROVED', lecturer: hodDoc._id, lecturerRole: 'HOD', timestamp: at(7) },
      { action: 'APPROVED', lecturer: deanDoc._id, lecturerRole: 'DEAN', timestamp: at(6) },
      { action: 'APPROVED', lecturer: hodDoc._id, lecturerRole: 'HOD', timestamp: at(5) },
      { action: 'PUBLISHED', lecturer: coordinatorDoc._id, lecturerRole: 'COURSE_ADVISOR', timestamp: at(3) },
    ],
    referenceCourseAdvisors: [],
    copiedDeans: [],
    createdAt: at(10),
    updatedAt: at(3),
  });
  const entry = (s, scores, extra = {}) => ({
    _id: new mongoose.Types.ObjectId(),
    result: resultId,
    student: s._id,
    school: s.school,
    registrationNumber: s.registrationNumber,
    fullName: s.fullName,
    category: 'REGULAR',
    ...scores,
    voided: false,
    moderated: false,
    corrected: false,
    missingMarks: [],
    createdAt: at(10),
    updatedAt: at(3),
    ...extra,
  });
  // The student's exam script was lost: 25 F, Missing. It turns up marked 41.
  const target = entry(a, { test: 25, lab: 0, exam: 0, total: 25, grade: 'F', status: 'FAIL' }, { missingMarks: ['EXAM'] });
  const other = entry(b, { test: 25, lab: 0, exam: 30, total: 55, grade: 'C', status: 'PASS' });
  await Entries.insertMany([target, other]);
  const studentName = (a.fullName ?? '').toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase());

  // ── 1. The author finds the result and the student ─────────────────────────
  // Only the Lecturer and Course Coordinator offices start a correction
  // (the user, 2026-12-09): the uploader works as a Lecturer here.
  const authorFirst = await signIn(AUTHOR);
  await call('PATCH', '/auth/lecturers/switch-role', authorFirst.accessToken, { role: 'LECTURER' });
  const author = await signIn(AUTHOR);
  check('the uploader works as Lecturer', author.account?.role === 'LECTURER', author.account?.role);
  const authorCtx = await staffContext(browser, author);
  let page = await authorCtx.newPage();
  await open(page, '/dashboard', 'a[href="/result-corrections"]');
  const menuLink = page.locator('a[href="/result-corrections"]').first();
  check('Result Correction is on the lecturer’s menu', await menuLink.isVisible().catch(() => false));

  await open(page, '/result-corrections', '#container h3:has-text("Result Correction")');
  check(
    'the home page explains the module and offers Start a correction',
    (await page.locator('text=Correct a score on a published result').count()) > 0 &&
      (await page.locator('a:has-text("Start a correction")').count()) > 0,
  );
  check('the home page keeps to the brand', (await brandProblems(page)).length === 0, (await brandProblems(page)).join('; '));
  await page.screenshot({ path: `${SHOTS}1-home.png`, fullPage: true });

  await page.locator('a:has-text("Start a correction")').click();
  await page.locator('#container h3:has-text("Start a correction")').waitFor();
  await page.locator('input[aria-label="Search your published results"]').fill(course.courseCode);
  const resultRow = page.locator('tr.rc-row', { hasText: 'You uploaded it' }).first();
  await resultRow.waitFor({ timeout: 15_000 });
  check(
    'the start page lists the published result the lecturer uploaded',
    (await resultRow.textContent())?.includes(course.courseCode),
  );
  check('the start page keeps to the brand', (await brandProblems(page)).length === 0, (await brandProblems(page)).join('; '));
  await page.screenshot({ path: `${SHOTS}2-start.png`, fullPage: true });
  // The staged result is the newest published, so it is first among this course's rows.
  await page.locator('tr.rc-row', { hasText: course.courseCode }).first().click();
  await page.waitForURL(new RegExp(`/result-corrections/start/${resultId}`));
  await page.locator('#container h3:has-text("Choose the student")').waitFor();
  const studentRow = page.locator('tr.rc-row', { hasText: a.registrationNumber });
  await studentRow.waitFor();
  check(
    'the student’s published score shows, with its Missing tag',
    (await studentRow.locator('.score-tag--missing').count()) === 1 && (await studentRow.textContent()).includes('25'),
  );
  check('the students page keeps to the brand', (await brandProblems(page)).length === 0, (await brandProblems(page)).join('; '));
  await page.screenshot({ path: `${SHOTS}3-students.png`, fullPage: true });
  await studentRow.locator('button:has-text("Correct")').click();

  // ── 2. The correction page ─────────────────────────────────────────────────
  await page.waitForURL(/\/result-corrections\/new\?/);
  await page.locator('#container h3:has-text("Correct a score")').waitFor();
  check(
    'the page shows the published score, the lost exam marked Missing',
    (await page.locator('.ce-scores').textContent()).includes('25') && (await page.locator('.ce-missing').count()) === 1,
  );
  check(
    'a score with a lost part starts as a Missing correction',
    await page.locator('input[type=radio][value=MISSING]').isChecked(),
  );
  await page.locator('button:has-text("Send for approval")').click();
  check(
    'sending without a description says what is needed',
    await seen(page.locator('.ce-problem', { hasText: 'at least 10 characters' })),
  );
  check(
    'unchanged scores are refused before anything is sent',
    await seen(page.locator('.ce-problem', { hasText: 'same as the published' })),
  );
  await page.locator('textarea.ce-textarea').fill('The exam script was found in the departmental store. It is marked 41.');
  await page.locator('input[aria-label="New exam score"]').fill('41');
  const preview = page.locator('.ce-result');
  await seen(page.locator('.ce-result', { hasText: '66' }));
  check(
    'the new total is graded as it is typed (25 F → 66 B)',
    /25\s*F[\s\S]*66\s*B/.test(await preview.textContent()),
    (await preview.textContent()).replace(/\s+/g, ' '),
  );
  await page.locator('.ce-drop input[type=file]').setInputFiles(SCRIPT_FILE);
  check(
    'a script picked before the first save waits to be attached',
    await seen(page.locator('.ce-file', { hasText: 'attached when you save' })),
  );
  check('the correction page keeps to the brand', (await brandProblems(page)).length === 0, (await brandProblems(page)).join('; '));
  await page.screenshot({ path: `${SHOTS}4-editor.png`, fullPage: true });
  await page.locator('button:has-text("Save draft")').click();
  await page.waitForURL(/\/result-corrections\/[0-9a-f]{24}$/, { timeout: 20_000 });
  const correctionId = page.url().split('/').pop();
  await page.locator('.ce-file', { hasText: 'answer-script.png' }).locator('button:has-text("Remove")').waitFor();
  const saved = await Corrections.findOne({ _id: new mongoose.Types.ObjectId(correctionId) });
  check(
    'saving makes a draft with the new score and the script',
    saved?.status === 'DRAFT' && saved?.corrected?.total === 66 && saved?.corrected?.grade === 'B' && saved?.scripts?.length === 1,
    `${saved?.status} ${saved?.corrected?.total} ${saved?.corrected?.grade} ${saved?.scripts?.length}`,
  );
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.locator('.ce-file').first().locator('button:has-text("Open")').click(),
  ]);
  await popup.waitForURL(/^blob:/, { timeout: 15_000 }).catch(() => undefined);
  check('Open shows the script through the API', popup.url().startsWith('blob:'), popup.url());
  await popup.close();

  await page.locator('button:has-text("Send for approval")').click();
  await page.locator('mat-dialog-container button:has-text("Send for approval")').click();
  await page.locator('app-status-badge', { hasText: 'With the course coordinator' }).waitFor({ timeout: 20_000 });
  check('sending puts it with the course coordinator', true);
  check(
    'once sent, the author can no longer edit it',
    (await page.locator('textarea.ce-textarea').count()) === 0 && (await page.locator('.ce-compare').count()) === 1,
  );

  // ── 3. The coordinator returns it ──────────────────────────────────────────
  // The coordinator is also the student's Course Advisor. The coordinator's
  // desk is acted on from the Course Coordinator office only (the user,
  // 2026-12-10), so they work in it, as a real coordinator would.
  const firstSignIn = await signIn(COORDINATOR);
  await call('PATCH', '/auth/lecturers/switch-role', firstSignIn.accessToken, { role: 'COURSE_COORDINATOR' });
  const coordinator = await signIn(COORDINATOR);
  check('the coordinator works as Course Coordinator', coordinator.account?.role === 'COURSE_COORDINATOR', coordinator.account?.role);
  const coordinatorCtx = await staffContext(browser, coordinator);
  const cPage = await coordinatorCtx.newPage();
  await open(cPage, '/dashboard', 'a[href="/result-corrections"]');
  const badge = cPage.locator('a[href="/result-corrections"] .side-nav__menu-badge').first();
  await badge.waitFor({ timeout: 20_000 }).catch(() => undefined);
  check('the coordinator’s menu badge counts it', (await badge.textContent().catch(() => ''))?.trim() === '1');
  await open(cPage, '/result-corrections', '#container h3:has-text("Result Correction")');
  const mine = cPage.locator('tr.rc-row--mine', { hasText: studentName });
  await mine.waitFor();
  check('it is on the coordinator’s desk, marked Waiting on you', (await mine.locator('.rc-pill').textContent()).includes('Waiting on you'));
  await mine.click();
  await cPage.locator('button:has-text("Return")').waitFor();
  check(
    'the coordinator reads the change and the description',
    (await cPage.locator('.ce-compare').textContent()).includes('66') &&
      (await cPage.locator('.ce-description').textContent()).includes('departmental store'),
  );
  await cPage.locator('button:has-text("Return")').click();
  await cPage.locator('mat-dialog-container textarea').fill('Please say who found the script, and when.');
  await cPage.locator('mat-dialog-container button[type=submit]').click();
  await cPage.locator('app-status-badge', { hasText: 'Returned to you' }).waitFor({ timeout: 20_000 }).catch(() => undefined);
  const afterReturn = await Corrections.findOne({ _id: saved._id });
  check('the return takes it back to the author', afterReturn?.status === 'DRAFT' && String(afterReturn?.currentHandler) === String(authorDoc._id));

  // ── 4. The author fixes it and sends it again ──────────────────────────────
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.ce-callout').waitFor({ timeout: 20_000 });
  check(
    'the author sees who returned it and why',
    (await page.locator('.ce-callout').textContent()).includes('who found the script'),
  );
  await page.locator('textarea.ce-textarea').fill(
    'The exam script was found in the departmental store by the exams officer on 4 December. It is marked 41.',
  );
  await page.locator('button:has-text("Send for approval")').click();
  await page.locator('mat-dialog-container button:has-text("Send for approval")').click();
  await page.locator('app-status-badge', { hasText: 'With the course coordinator' }).waitFor({ timeout: 20_000 });
  const resent = await Corrections.findOne({ _id: saved._id });
  check('the edit was saved before it went', resent?.description.includes('exams officer'));

  // ── 5. Up the chain ────────────────────────────────────────────────────────
  // The coordinator approves from the list, ticked.
  await open(cPage, '/result-corrections', '#container h3:has-text("Result Correction")');
  const row = cPage.locator('tr.rc-row--mine', { hasText: studentName });
  await row.waitFor({ timeout: 20_000 });
  await row.locator('input[type=checkbox]').check();
  await cPage.locator('button:has-text("Approve (1)")').click();
  await cPage.locator('app-empty-state, tr.rc-row').first().waitFor();
  // Wait for the move itself, not a fixed time.
  let doc = null;
  for (let i = 0; i < 30; i++) {
    doc = await Corrections.findOne({ _id: saved._id });
    if (doc?.status === 'WITH_HOD') break;
    await new Promise((done) => setTimeout(done, 500));
  }
  check('the coordinator approves it from the list, to the HOD', doc?.status === 'WITH_HOD', doc?.status);

  const approveAs = async (email, expected, label) => {
    const session = await signIn(email);
    const ctx = await staffContext(browser, session);
    const p = await ctx.newPage();
    await open(p, `/result-corrections/${correctionId}`, 'button:has-text("Approve")');
    await p.locator('button:has-text("Approve")').click();
    await p.locator('mat-dialog-container button[type=submit]').click();
    await p.locator('app-status-badge', { hasText: expected.label }).waitFor({ timeout: 20_000 }).catch(() => undefined);
    doc = await Corrections.findOne({ _id: saved._id });
    check(label, doc?.status === expected.status, doc?.status);
    await ctx.close();
  };
  await approveAs(HOD, { status: 'WITH_DEAN', label: 'With the Dean' }, 'the HOD approves it to the Dean');
  await approveAs(DEAN, { status: 'WITH_HOD_FINAL', label: 'With the HOD' }, 'the Dean approves it back to the HOD');
  await approveAs(HOD, { status: 'WITH_ADVISOR', label: 'Ready to publish' }, 'the HOD sends it to the Course Advisor');

  // ── 6. The Course Advisor publishes ────────────────────────────────────────
  // Still in the Course Coordinator office, the same person sees it waiting
  // on them as Course Advisor, and cannot publish from here.
  await open(cPage, `/result-corrections/${correctionId}`, '.ce-callout');
  check(
    'from the Course Coordinator office the page says to switch to Course Advisor, with no Publish button',
    /waiting on you as Course Advisor/.test((await cPage.locator('.ce-callout').first().textContent()) ?? '') &&
      (await cPage.locator('button:has-text("Publish")').count()) === 0,
  );
  await cPage.screenshot({ path: `${SHOTS}5-wrong-office.png`, fullPage: true });
  await call('PATCH', '/auth/lecturers/switch-role', coordinator.accessToken, { role: 'COURSE_ADVISOR' });
  const advisor = await signIn(COORDINATOR);
  check('the advisor works as Course Advisor', advisor.account?.role === 'COURSE_ADVISOR', advisor.account?.role);
  const advisorCtx = await staffContext(browser, advisor);
  const aPage = await advisorCtx.newPage();
  await open(aPage, `/result-corrections/${correctionId}`, 'button:has-text("Publish")');
  check(
    'the advisor reads the route, every desk before them done',
    (await aPage.locator('.ce-route__step--done').count()) >= 4 &&
      (await aPage.locator('.ce-route__step--current').textContent()).includes('Course Advisor'),
  );
  check(
    'the advisor opens the script too (an office that handles it)',
    (await aPage.locator('.ce-file button:has-text("Open")').count()) === 1 &&
      (await aPage.locator('.ce-file button:has-text("Remove")').count()) === 0,
  );
  check('the review page keeps to the brand', (await brandProblems(aPage)).length === 0, (await brandProblems(aPage)).join('; '));
  await aPage.screenshot({ path: `${SHOTS}5-review.png`, fullPage: true });
  await aPage.locator('button:has-text("Publish")').click();
  check(
    'publishing says the GPA and CGPA follow',
    await seen(aPage.locator('mat-dialog-container', { hasText: 'GPA and CGPA' })),
  );
  await aPage.locator('mat-dialog-container button[type=submit]').click();
  await aPage.locator('app-status-badge', { hasText: 'Published' }).waitFor({ timeout: 20_000 }).catch(() => undefined);
  doc = await Corrections.findOne({ _id: saved._id });
  const patched = await Entries.findOne({ _id: target._id });
  check('the correction is published', doc?.status === 'PUBLISHED', doc?.status);
  check(
    'the entry carries the new score, Corrected, and no longer Missing',
    patched?.total === 66 && patched?.grade === 'B' && patched?.corrected === true && (patched?.missingMarks ?? []).length === 0,
    `${patched?.total} ${patched?.grade} ${patched?.corrected} ${patched?.missingMarks}`,
  );
  check(
    'the history lists every step',
    (await aPage.locator('.ce-trail__event').count()) >= 8,
    String(await aPage.locator('.ce-trail__event').count()),
  );
  await aPage.screenshot({ path: `${SHOTS}6-published.png`, fullPage: true });

  // ── 7. The tag, and "About this score" ─────────────────────────────────────
  await open(page, `/result-corrections/start/${resultId}`, '#container h3:has-text("Choose the student")');
  const after = page.locator('tr.rc-row', { hasText: a.registrationNumber });
  await after.waitFor();
  check(
    'the score now carries the Corrected tag, and no Missing tag',
    (await after.locator('.score-tag--corrected').count()) === 1 && (await after.locator('.score-tag--missing').count()) === 0,
  );
  await after.locator('.score-tag--corrected').click();
  const notes = page.locator('mat-dialog-container');
  await notes.waitFor();
  await notes.locator('text=Corrected').first().waitFor({ timeout: 15_000 });
  const notesText = (await notes.textContent()).replace(/\s+/g, ' ');
  check(
    '"About this score" shows the correction — before, after and who',
    notesText.includes('66') && notesText.includes('25') && /Published by/i.test(notesText),
    notesText.slice(0, 200),
  );
  await page.screenshot({ path: `${SHOTS}7-about.png`, fullPage: true });
  await page.keyboard.press('Escape');

  // ── 8. The student: the same tag, a window without names ──────────────────
  // The portal holds a student without transcript details on /details; give
  // them some for the run (put back in `finally`).
  restore.details = Object.fromEntries(DETAIL_FIELDS.map((field) => [field, studentDoc[field] ?? null]));
  const studentSession = await signIn(STUDENT, 1, '/auth/students/signin');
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
  const studentCtx = await plainContext(browser);
  const sp = await studentCtx.newPage();
  await sp.goto(`${STUDENT_APP}/auth/login`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await sp.locator('input[formcontrolname="email"]').fill(STUDENT);
  await sp.locator('input[formcontrolname="password"]').fill(PASSWORD);
  await sp.getByRole('button', { name: 'Log In' }).click();
  await sp.waitForURL(/\/(dashboard|details|payment-required)/, { timeout: 30_000 }).catch(() => undefined);
  check('the student signs in to their portal', /\/dashboard/.test(sp.url()), sp.url());
  await sp.goto(`${STUDENT_APP}/results?level=100&session=${encodeURIComponent(template.session)}`, {
    waitUntil: 'domcontentloaded',
    timeout: 90_000,
  });
  const studentTag = sp.locator('.score-tag--corrected:visible').first();
  const tagShown = await seen(studentTag, 45_000);
  check(`the student sees the Corrected tag on ${course.courseCode}`, tagShown);
  check('…and no Missing tag on it any more', (await sp.locator('.score-tag--missing:visible').count()) === 0);
  if (tagShown) {
    await studentTag.click();
    const sd = sp.locator('mat-dialog-container');
    await sd.getByText('corrected after it was published').waitFor({ timeout: 15_000 });
    const studentNote = (await sd.innerText()).replace(/\s+/g, ' ');
    check(
      'the student’s window shows the before and after, and when',
      studentNote.includes('66') && studentNote.includes('25') && /Corrected on/.test(studentNote),
      studentNote.slice(0, 160),
    );
    check(
      'it never shows the description or who handled it (staff only)',
      !studentNote.includes('departmental store') && !/Approved by|Corrected by/.test(studentNote),
    );
    const problems = await brandProblems(sp, 'mat-dialog-container');
    check('the student’s window keeps to the brand', problems.length === 0, problems.join('; '));
    await sp.screenshot({ path: `${SHOTS}8-student-about.png` });
  } else {
    await sp.screenshot({ path: `${SHOTS}failure-student-no-tag.png`, fullPage: true });
  }
  await studentCtx.close();

  // ── 9. The home list's Finished tab ────────────────────────────────────────
  await open(page, '/result-corrections', '#container h3:has-text("Result Correction")');
  await page.locator('button[role=tab]:has-text("Finished")').click();
  const done = page.locator('tr.rc-row', { hasText: studentName });
  await done.waitFor({ timeout: 15_000 });
  check('the author finds it under Finished, Published', (await done.textContent()).includes('Published'));

  // ── 10. On a phone ─────────────────────────────────────────────────────────
  const phoneCtx = await staffContext(browser, author, { width: 390, height: 844 });
  const phone = await phoneCtx.newPage();
  for (const [path, ready, name] of [
    // The page title is the top bar's on a phone; the heading is hidden.
    ['/result-corrections', '.rc-tabs', 'home'],
    [`/result-corrections/start/${resultId}`, 'tr.rc-row', 'students'],
    [`/result-corrections/${correctionId}`, '.ce-route', 'correction'],
  ]) {
    await open(phone, path, ready);
    if (name === 'home') {
      await phone.locator('button[role=tab]:has-text("Finished")').click();
      await phone.locator('tr.rc-row').first().waitFor();
    }
    const extra = await sideways(phone);
    check(`on a phone, the ${name} page does not scroll sideways`, extra <= 1, `${extra}px`);
    await phone.screenshot({ path: `${SHOTS}phone-${name}.png`, fullPage: true });
  }
  await phoneCtx.close();
} catch (error) {
  failures += 1;
  console.log(`FAIL  the run stopped — ${error.message}`);
  await shootAll(browser, 'stop');
} finally {
  await browser.close();
  if (resultId) {
    const created = { createdAt: { $gte: startedAt } };
    const made = await Corrections.find({ result: resultId }).toArray();
    for (const doc of made) {
      for (const script of doc.scripts ?? []) rmSync(resolve(STORAGE_DIR, script.key), { force: true });
    }
    const ids = made.map((doc) => doc._id);
    await Corrections.deleteMany({ result: resultId });
    await Entries.deleteMany({ result: resultId });
    await Notifications.deleteMany({
      ...created,
      $or: [
        { 'meta.type': 'correction' },
        { 'meta.correctionId': { $in: ids.map(String) } },
        { relatedResult: resultId },
      ],
    });
    await Outbox.deleteMany({ ...created, $or: [{ 'resultMovement.result': resultId }, { 'correction.id': { $in: ids.map(String) } }] });
    await Results.deleteOne({ _id: resultId });
  }
  if (coordinatorDoc && restore.advisorOffices) {
    await Lecturers.updateOne({ _id: coordinatorDoc._id }, { $set: restore.advisorOffices });
  }
  if (restore.weightless.length) {
    await db.collection('courses').updateMany({ _id: { $in: restore.weightless } }, { $set: { scoringPattern: null } });
  }
  if (restore.authorOffices) {
    const { id, ...offices } = restore.authorOffices;
    await Lecturers.updateOne({ _id: id }, { $set: offices });
  }
  for (const s of restore.standing) {
    const { _id, ...fields } = s;
    await Students.updateOne({ _id }, { $set: fields });
  }
  if (restore.details) await Students.updateOne({ email: STUDENT }, { $set: restore.details });
  rmSync(SCRIPT_FILE, { force: true });
  const left = resultId
    ? (await Entries.countDocuments({ result: resultId })) +
      (await Results.countDocuments({ _id: resultId })) +
      (await Corrections.countDocuments({ result: resultId }))
    : 0;
  console.log(`\n${checks - failures}/${checks} checks passed${left ? ` — ${left} documents left behind` : ''}`);
  await mongoose.disconnect();
  process.exit(failures === 0 && left === 0 ? 0 : 1);
}
