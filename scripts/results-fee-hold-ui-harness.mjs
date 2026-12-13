/**
 * Results held until school fees are paid — what the student sees
 * (the user, 2026-12-10). Drives the student portal against the test API:
 *
 *  - the dashboard says the results are held, with the reason and a Pay
 *    button, hides the CGPA and shows no error toast;
 *  - Results goes straight to School Fees (2026-12-12), which says at the
 *    top that the results open once they pay — with the reason — beside the
 *    Pay button and the receipt upload; no error toast;
 *  - once a payment lands, Results opens, and the dashboard shows the CGPA
 *    again;
 *  - on a phone the same, with no sideways scroll, keeping to the brand
 *    (no weight above 500, no green), every button bordered.
 *
 *   npm run test:results-fee-hold-ui
 *   (test API on :3100, student portal on :4201; RF_* env to override)
 *
 * Stages a published fee for the student's class and removes it afterwards.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';

const API = process.env.RF_API ?? 'http://localhost:3100';
const STUDENT_APP = process.env.RF_STUDENT_APP ?? 'http://localhost:4201';
const DB = process.env.RF_DB ?? 'AchevaDB_e2e';
const PASSWORD = process.env.RF_PASSWORD ?? 'Password8@';
const STUDENT = process.env.RF_STUDENT ?? 'sim.phy400.1@acheva.sim';
const SHOTS = new URL('../screenshots/results-fee-hold/', import.meta.url).pathname;
const DETAIL_FIELDS = ['sex', 'dateOfBirth', 'nationality', 'stateOfOrigin', 'modeOfEntry', 'programmeOption', 'programmeOptionId'];

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}
mkdirSync(SHOTS, { recursive: true });

const mongoose = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url))('mongoose');
const env = readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url), 'utf8');
const uri = env.match(/^DATABASE_URI=(.*)$/m)[1].trim().replace(/^["']|["']$/g, '').replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);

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

/** A browser context whose :3000 calls go to the test API. */
async function context(browser, viewport) {
  const ctx = await browser.newContext({ viewport });
  if (API !== 'http://localhost:3000') {
    await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
      route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
    );
  }
  return ctx;
}
async function signIn(page) {
  await page.goto(`${STUDENT_APP}/auth/login`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.locator('input[formcontrolname="email"]').fill(STUDENT);
  await page.locator('input[formcontrolname="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log In' }).click();
  await page.waitForURL(/\/(dashboard|details|payment-required)/, { timeout: 30_000 }).catch(() => undefined);
}
const seen = (locator, timeout = 20_000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const toastCount = (page) => page.locator('mat-snack-bar-container, .mat-mdc-snack-bar-container').count();

/** Weight above 500, a green, or a borderless button inside `selector`. */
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
      if ((el.tagName === 'BUTTON' || el.classList.contains('btn')) && parseFloat(style.borderTopWidth) === 0) {
        problems.push(`button without a border: ${el.textContent.trim().slice(0, 30)}`);
      }
    }
    return problems;
  }, selector);

await mongoose.connect(uri, { serverSelectionTimeoutMS: 30_000 });
const db = mongoose.connection;
const Students = db.collection('students');
const startedAt = new Date();
const student = await Students.findOne({ email: STUDENT });
const settings = await db.collection('schoolsettings').findOne({ school: student.school });
const session = settings.activeSession;
if (await db.collection('schoolfeeplans').findOne({ school: student.school, session })) {
  console.error(`A school-fee plan already exists for ${session}; this harness stages its own.`);
  process.exit(2);
}
const restoreDetails = Object.fromEntries(DETAIL_FIELDS.map((field) => [field, student[field] ?? null]));
// A paid student is registered by Acheva's sweep (every 10 minutes), which
// can also hold scores for courses left off: both are put back.
const heldBefore = (
  await db.collection('resultentries').find({ student: student._id, awaitingRegistrationDecision: true }).project({ _id: 1 }).toArray()
).map((entry) => entry._id);
const restoreSemester = settings.activeSemester;
// First semester: one payment opens the results.
await db.collection('schoolsettings').updateOne({ school: student.school }, { $set: { activeSemester: '1ST SEMESTER' } });

const due = (days) => new Date(Date.now() + days * 86_400_000);
const planId = (
  await db.collection('schoolfeeplans').insertOne({
    school: student.school, session, status: 'PUBLISHED',
    instalments: [{ position: 1, dueDate: due(20), note: null }, { position: 2, dueDate: due(60), note: null }],
    publishedAt: new Date(), collectionStartedAt: null, updatedBy: null, createdAt: new Date(), updatedAt: new Date(),
  })
).insertedId;
const feeId = (
  await db.collection('schoolfees').insertOne({
    plan: planId, school: student.school, session, department: student.department, level: student.level, option: null,
    amount: 15_000_000, collectionStartedAt: null, createdAt: new Date(), updatedAt: new Date(),
  })
).insertedId;

const browser = await chromium.launch();
try {
  // The portal holds a student without transcript details on /details.
  const token = (await call('POST', '/auth/students/signin', null, { email: STUDENT, password: PASSWORD })).data?.accessToken;
  const details = await call('GET', '/students/me/details', token);
  if (details.data?.required) {
    const filled = await call('PATCH', '/students/me/details', token, {
      sex: 'FEMALE', dateOfBirth: '2004-05-20', nationality: 'Nigerian', stateOfOrigin: 'Imo', modeOfEntry: 'UTME',
      ...(details.data.options?.length ? { programmeOptionId: details.data.options[0]._id ?? details.data.options[0].id } : {}),
    });
    check('the student’s details are filled in for the run', filled.status === 200, `${filled.status} ${filled.message ?? ''}`);
  }

  // ── Desktop: unpaid.
  const ctx = await context(browser, { width: 1440, height: 1000 });
  const page = await ctx.newPage();
  await signIn(page);
  check('the student signs in to their dashboard', /\/dashboard/.test(page.url()), page.url());
  const banner = page.locator('.dash__owed', { hasText: 'Your results are held' });
  check('the dashboard says the results are held', await seen(banner));
  const bannerText = (await banner.first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('…with the reason (what to pay)', /Pay at least ₦45,000\.00 of ₦150,000\.00/.test(bannerText), bannerText.slice(0, 140));
  check('…and a Pay school fees button', (await banner.getByText('Pay school fees').count()) > 0);
  await page.waitForTimeout(2500); // let the dashboard's other requests settle
  const header = (await page.locator('.dash, main').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('the CGPA is not shown while held', !/CGPA\s*\d/.test(header), header.slice(0, 120));
  check('no error toast on the dashboard', (await toastCount(page)) === 0);
  await page.screenshot({ path: `${SHOTS}1-dashboard-held.png` });

  await page.goto(`${STUDENT_APP}/results`, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(/\/school-fees\?held=results/, { timeout: 20_000 }).catch(() => undefined);
  check('Results goes straight to School Fees', /\/school-fees\?held=results/.test(page.url()), page.url());
  const line = page.getByTestId('results-held-line');
  check('…which says at the top why they are there', await seen(line));
  const lineText = (await line.innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('…with the reason (what to pay)', /Pay at least ₦45,000\.00 of ₦150,000\.00/.test(lineText), lineText.slice(0, 160));
  const lineFirst = await page.evaluate(() => {
    const held = document.querySelector('[data-testid="results-held-line"]');
    const panel = document.querySelector('section.dues .panel, section.dues .dues__card, section.dues app-skeleton');
    return !!held && (!panel || held.getBoundingClientRect().top <= panel.getBoundingClientRect().top);
  });
  check('…above everything else on the page', lineFirst);
  // The staged plan has no payout account, so the page says online payment is
  // not open yet instead of offering Paystack; either is the way to pay.
  const payWay = page.getByRole('button', { name: /with Paystack/ }).or(page.getByText(/cannot receive school fees through Acheva yet/));
  check('…beside the way to pay', await seen(payWay.first()));
  check('…and the receipt upload for bank payments', (await page.locator('a[href="/school-fees/receipt"]').count()) > 0);
  check('no error toast on the fees page', (await toastCount(page)) === 0);
  let problems = await brandProblems(page, 'section.dues');
  check('the fees page keeps to the brand, every button bordered', problems.length === 0, problems.join('; '));
  await page.screenshot({ path: `${SHOTS}2-results-held.png` });

  await page.goto(`${STUDENT_APP}/school-fees`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'School Fees' }).waitFor({ timeout: 20_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  check('opened from the menu, School Fees carries no held line', (await page.getByTestId('results-held-line').count()) === 0);

  // ── A payment lands (40% of the fee).
  await db.collection('transactions').insertOne({
    ref: `TXNRFUI${Date.now()}`, type: 'SCHOOL_FEES', amount: 6_000_000, charge: 0, currency: 'NGN', status: 'COMPLETED',
    payer: student._id, schoolFee: feeId, session, department: student.department, paymentMethod: 'PAYSTACK',
    metadata: { purpose: 'SCHOOL_FEES', session }, createdAt: new Date(), updatedAt: new Date(),
  });
  await page.goto(`${STUDENT_APP}/results`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  check('after paying, Results opens', /\/results(\?|$)/.test(page.url()), page.url());
  check('…and stays open (no bounce to School Fees)', !/school-fees/.test(page.url()), page.url());
  check('…with no error toast', (await toastCount(page)) === 0);
  await page.screenshot({ path: `${SHOTS}3-results-open.png` });

  await page.goto(`${STUDENT_APP}/dashboard`, { waitUntil: 'domcontentloaded' });
  await page.locator('app-academic-term').first().waitFor({ timeout: 20_000 }).catch(() => undefined);
  await page.waitForTimeout(2500);
  check('the dashboard banner is gone', (await page.locator('.dash__owed', { hasText: 'Your results are held' }).count()) === 0);
  const after = (await page.locator('.dash, main').first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  check('…and the CGPA is back', /CGPA\s*\d/.test(after), after.slice(0, 120));
  await ctx.close();

  // ── Phone: held again (the payment removed).
  await db.collection('transactions').deleteMany({ payer: student._id, type: 'SCHOOL_FEES', createdAt: { $gte: startedAt } });
  const phone = await context(browser, { width: 390, height: 844 });
  const pp = await phone.newPage();
  await signIn(pp);
  await pp.goto(`${STUDENT_APP}/results`, { waitUntil: 'domcontentloaded' });
  await pp.waitForURL(/\/school-fees\?held=results/, { timeout: 20_000 }).catch(() => undefined);
  check('on a phone, Results goes to School Fees too', /\/school-fees\?held=results/.test(pp.url()), pp.url());
  await pp.getByTestId('results-held-line').waitFor({ timeout: 20_000 }).catch(() => undefined);
  check('…with the line at the top', (await pp.getByTestId('results-held-line').count()) === 1);
  const sideways = await pp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('…with no sideways scroll', sideways <= 1, `${sideways}px`);
  const small = await pp.evaluate(() =>
    [...document.querySelectorAll('section.dues a, section.dues button')]
      .filter((el) => el.getClientRects().length && el.getBoundingClientRect().height < 32)
      .map((el) => el.textContent.trim()),
  );
  check('…and every tap target is at least 32 px tall', small.length === 0, small.join(', '));
  problems = await brandProblems(pp, 'section.dues');
  check('…keeping to the brand', problems.length === 0, problems.join('; '));
  await pp.screenshot({ path: `${SHOTS}4-phone-held.png`, fullPage: true });
  await phone.close();
} catch (error) {
  check('the run finished', false, String(error?.message ?? error));
} finally {
  await browser.close();
  await db.collection('schoolfees').deleteMany({ plan: planId });
  await db.collection('schoolfeeplans').deleteOne({ _id: planId });
  await db.collection('transactions').deleteMany({ payer: student._id, type: 'SCHOOL_FEES', createdAt: { $gte: startedAt } });
  await db.collection('paymentreminders').deleteMany({ student: student._id, createdAt: { $gte: startedAt } });
  await db.collection('schoolsettings').updateOne({ school: student.school }, { $set: { activeSemester: restoreSemester } });
  await Students.updateOne({ _id: student._id }, { $set: restoreDetails });
  await db.collection('courseregistrations').deleteMany({ student: student._id, createdAt: { $gte: startedAt } });
  await db.collection('electivereviews').deleteMany({ student: student._id, createdAt: { $gte: startedAt } });
  await db.collection('resultentries').updateMany(
    { student: student._id, awaitingRegistrationDecision: true, _id: { $nin: heldBefore } },
    { $set: { awaitingRegistrationDecision: false } },
  );
  await mongoose.disconnect();
}

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
