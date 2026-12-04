/**
 * The DVC chain in real browsers, across three apps (the user, 2026-11-13):
 *
 *   admin console  — Acheva invites a university's DVC and head of Exams & Records
 *   management app — each accepts the invite and lands on their dashboard
 *   staff portal   — the HOD prepares and sends a class's Semester Result,
 *                    the Dean sends it to the DVC
 *   management app — the DVC opens it, downloads the PDF and approves it;
 *                    Exams & Records file it; the head invites a teammate
 *   staff portal   — the Dean sends it out; the Course Advisor reads it
 *
 * plus the house rules on every new page: brand blue only, nothing heavier
 * than weight 500.
 *
 *   DC_API=http://localhost:3100 DC_STAFF=http://localhost:4210 \
 *   DC_MGMT=http://localhost:4410 DC_ADMIN=http://localhost:4310 \
 *   npm run test:dvc-chain-ui
 *
 * Test database only (the API's database name must contain "e2e" or
 * "test"); everything it makes is removed at the end.
 *
 * Credential routes allow 5 calls a minute. Run this a minute AFTER
 * `test:result-submissions` (which signs management accounts in many times),
 * or a sign-up's automatic sign-in is refused and the run stops at
 * "waitForURL /dashboard" — the throttle working, not the app failing.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';

const API = process.env.DC_API ?? 'http://localhost:3100';
const STAFF = process.env.DC_STAFF ?? 'http://localhost:4210';
const MGMT = process.env.DC_MGMT ?? 'http://localhost:4410';
const ADMIN_APP = process.env.DC_ADMIN ?? 'http://localhost:4310';
const DB = process.env.DC_DB ?? 'AchevaDB_e2e';
const PASSWORD = process.env.DC_PASSWORD ?? 'Password8@';
const ADMIN = process.env.DC_ADMIN_EMAIL ?? 'members@acheva.app';
const HOD = process.env.DC_HOD ?? 'danielchinemerem302+1@gmail.com';
const DEAN = process.env.DC_DEAN ?? 'danielchinemerem302@gmail.com';
const OUT = process.env.DC_OUT ?? 'screenshots/dvc-chain';
const STAMP = Date.now();
const DVC_EMAIL = `dvc.ui.${STAMP}@futo.edu.ng`;
const HEAD_EMAIL = `records.ui.${STAMP}@futo.edu.ng`;
const MEMBER_EMAIL = `records.mate.${STAMP}@futo.edu.ng`;
const NEW_PASSWORD = 'Harness8@pass';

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
let checks = 0;
const check = (name, pass, detail = '') => {
  checks += 1;
  if (!pass) failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

async function signIn(path, email, password = PASSWORD, attempt = 1) {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.status === 429 && attempt <= 4) {
    await new Promise((resolve) => setTimeout(resolve, 20_000 * attempt));
    return signIn(path, email, password, attempt + 1);
  }
  if (!res.ok) throw new Error(`sign-in ${email} → ${res.status}`);
  const { data } = await res.json();
  const { accessToken, refreshToken, ...account } = data;
  return { accessToken, refreshToken, account };
}

/** A browser context whose :3000 calls go to the test API, signed in as needed. */
async function context(browser, seed) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  if (API !== 'http://localhost:3000') {
    await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
      route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
    );
  }
  if (seed) await ctx.addInitScript(seed.script, seed.args);
  return ctx;
}

const staffSeed = (session) => ({
  script: ([t, r, a]) => {
    localStorage.setItem('token', t);
    localStorage.setItem('refresh_token', r);
    localStorage.setItem('active_account', a);
  },
  args: [session.accessToken, session.refreshToken, JSON.stringify(session.account)],
});

const adminSeed = (session) => ({
  script: ([t, a]) => {
    localStorage.setItem('acheva-admin-token', t);
    localStorage.setItem('acheva-admin-account', a);
  },
  args: [session.accessToken, JSON.stringify(session.account)],
});

/** Navigate and wait for the page — never `networkidle` (the staff shell holds an SSE stream open). */
async function open(page, url, selector) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.locator(selector).first().waitFor({ timeout: 90_000 });
}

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
      if (ownText && Number(style.fontWeight) > 500 && !el.closest('.paper')) {
        problems.push(`weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
      }
      if (green(style.color) || green(style.backgroundColor)) {
        problems.push(`green on <${el.tagName.toLowerCase()} class="${el.className}">`);
      }
    }
    return [...new Set(problems)].slice(0, 5);
  }, root);
}

mkdirSync(OUT, { recursive: true });
await mongoose.connect(uri);
const db = mongoose.connection;
const startedAt = new Date();
const hodDoc = await db.collection('lecturers').findOne({ email: HOD });
const advisor = await db.collection('lecturers').findOne({
  department: hodDoc.department,
  assignedLevel: '100',
  assignedLevelAdmissionYear: '2025',
});
const advisorRole = advisor.role;
await db.collection('lecturers').updateOne({ _id: advisor._id }, { $set: { role: 'COURSE_ADVISOR' } });

const browser = await chromium.launch({ headless: true });
let sheetId = null;

try {
  const adminSession = await signIn('/auth/admins/login', ADMIN);
  const hodSession = await signIn('/auth/lecturers/signin', HOD);
  const deanSession = await signIn('/auth/lecturers/signin', DEAN);
  const caSession = await signIn('/auth/lecturers/signin', advisor.email);

  // ── Acheva appoints the DVC and the head of Exams & Records ────────────
  const adminCtx = await context(browser, adminSeed(adminSession));
  const admin = await adminCtx.newPage();
  await open(admin, `${ADMIN_APP}/management`, 'text=Head of Exams & Records');
  // The university list and its accounts load first; the invite needs both.
  await admin.waitForFunction(
    () => !!document.querySelector('app-management select')?.value && !document.body.innerText.includes('Loading…'),
    null,
    { timeout: 30_000 },
  );
  check('the admin console has a Management page', await admin.locator('nav >> text=Management').isVisible());
  await admin.locator('input[aria-label="DVC email"]').fill(DVC_EMAIL);
  await admin.locator('.mgmt-office').first().locator('button[type=submit]').click();
  await admin.locator('.mgmt-created code').waitFor({ timeout: 30_000 });
  const dvcLink = (await admin.locator('.mgmt-created code').textContent()).trim();
  check('Acheva invites the DVC and gets a link to share', dvcLink.startsWith(`${MGMT}/register?token=`), dvcLink.slice(0, 60));
  await admin.locator('input[aria-label="Head of Exams & Records email"]').fill(HEAD_EMAIL);
  await admin.locator('.mgmt-office').nth(1).locator('button[type=submit]').click();
  await admin.waitForFunction(
    (email) => document.querySelector('.mgmt-created')?.textContent?.includes(email),
    HEAD_EMAIL,
    { timeout: 30_000 },
  );
  const headLink = (await admin.locator('.mgmt-created code').textContent()).trim();
  check('…and the head of Exams & Records', headLink.includes(encodeURIComponent(HEAD_EMAIL)));
  await admin.screenshot({ path: `${OUT}/01-admin-management.png`, fullPage: true });
  check('the admin page keeps to the house rules', (await houseRules(admin, 'app-management')).length === 0, (await houseRules(admin, 'app-management')).join('; '));

  // ── They accept their invites ──────────────────────────────────────────
  async function accept(link, firstname, lastname) {
    const ctx = await context(browser);
    const page = await ctx.newPage();
    await open(page, link, 'text=You are invited as');
    const heading = await page.locator('h1').textContent();
    await page.locator('input[formcontrolname=firstname]').fill(firstname);
    await page.locator('input[formcontrolname=lastname]').fill(lastname);
    await page.locator('input[formcontrolname=password]').fill(NEW_PASSWORD);
    await page.locator('input[formcontrolname=confirmPassword]').fill(NEW_PASSWORD);
    await page.locator('button[type=submit]').click();
    await page.waitForURL(/\/dashboard/, { timeout: 30_000 });
    await page.locator('h1').first().waitFor();
    return { ctx, page, heading };
  }
  const dvc = await accept(dvcLink, 'Harness', 'Vice');
  check('the DVC\'s sign-up page says what the invite is for', /invited as DVC/.test(dvc.heading), dvc.heading);
  check('…and lands them on their dashboard', await dvc.page.locator('text=To review').first().isVisible());
  await dvc.page.screenshot({ path: `${OUT}/02-dvc-dashboard-empty.png`, fullPage: true });
  const records = await accept(headLink, 'Records', 'Head');
  check('the head of Exams & Records signs up', /Head, Exams & Records/.test(records.heading), records.heading);
  check('…sees a Team page in their menu', await records.page.locator('nav >> text=Team').isVisible());
  check('the DVC does not', !(await dvc.page.locator('nav >> text=Team').isVisible()));

  // ── The HOD prepares and sends the 100 Level Harmattan sheet ───────────
  const hodCtx = await context(browser, staffSeed(hodSession));
  const hod = await hodCtx.newPage();
  await open(hod, `${STAFF}/dvc-results`, '.dvc-class');
  check('the HOD has DVC Results in their menu', (await hod.locator('text=DVC Results').count()) > 0);
  const level100 = hod.locator('.dvc-class', { hasText: '100 Level' });
  check('…with each class and how many are ready', await level100.isVisible(), (await level100.innerText()).replace(/\s+/g, ' ').slice(0, 120));
  await hod.screenshot({ path: `${OUT}/03-hod-classes.png`, fullPage: true });
  check('the HOD page keeps to the house rules', (await houseRules(hod, 'app-dvc-results')).length === 0, (await houseRules(hod, 'app-dvc-results')).join('; '));
  await level100.locator('text=Prepare Semester Result').click();
  await hod.locator('app-sheet-view .paper').waitFor({ timeout: 60_000 });
  const paper = await hod.locator('app-sheet-view .paper').innerText();
  check('the preview is the paper\'s sheet', /SEMESTER RESULT/.test(paper) && /DEPT: MATHEMATICS/.test(paper) && /CUMMULATIVE/.test(paper) && /YEAR: ONE/.test(paper), paper.slice(0, 80).replace(/\s+/g, ' '));
  await hod.screenshot({ path: `${OUT}/04-hod-prepare.png`, fullPage: true });
  await hod.locator('button', { hasText: 'Send to the Dean' }).click();
  await hod.waitForURL(/\/dvc-results\/[a-f0-9]{24}$/, { timeout: 30_000 });
  sheetId = hod.url().split('/').pop();
  await hod.locator('app-status-badge', { hasText: 'With the Dean' }).waitFor({ timeout: 30_000 });
  check('the HOD sends it to the Dean', true, sheetId);

  // ── The Dean sends it to the DVC ───────────────────────────────────────
  const deanCtx = await context(browser, staffSeed(deanSession));
  const dean = await deanCtx.newPage();
  await open(dean, `${STAFF}/dvc-results`, '.dvc-tab');
  const row = dean.locator('.dvc-table tbody tr', { hasText: 'Semester Result' }).first();
  await row.waitFor({ timeout: 30_000 });
  check('the Dean finds it waiting to go to the DVC', await row.isVisible());
  await row.locator('input[type=checkbox]').check();
  await dean.locator('.dvc-bulk button').click();
  await dean.locator('.dvc-tab--on', { hasText: 'To send to the DVC' }).waitFor();
  await dean.waitForFunction(() => !document.querySelector('.dvc-bulk'), null, { timeout: 30_000 });
  await dean.locator('.dvc-tab', { hasText: 'With the DVC' }).click();
  await dean.locator('.dvc-table tbody tr', { hasText: 'IG 1' }).waitFor({ timeout: 30_000 });
  check('…and it goes to the DVC, numbered IG 1', true);
  await dean.screenshot({ path: `${OUT}/05-dean-with-dvc.png`, fullPage: true });

  // ── The DVC vets and approves ──────────────────────────────────────────
  await open(dvc.page, `${MGMT}/dashboard`, '.stat');
  await dvc.page.waitForFunction(() => document.querySelector('.stat__value')?.textContent?.trim() === '1', null, { timeout: 30_000 });
  check('the DVC\'s dashboard counts one to review', true);
  await dvc.page.screenshot({ path: `${OUT}/06-dvc-dashboard.png`, fullPage: true });
  await open(dvc.page, `${MGMT}/results`, '.mg-table tbody tr');
  await dvc.page.screenshot({ path: `${OUT}/07-dvc-results.png`, fullPage: true });
  check('the results page keeps to the house rules', (await houseRules(dvc.page, 'app-results')).length === 0, (await houseRules(dvc.page, 'app-results')).join('; '));
  await dvc.page.locator('.mg-table tbody tr').first().click();
  await dvc.page.locator('app-sheet-view .paper').waitFor({ timeout: 30_000 });
  const dvcPaper = await dvc.page.locator('app-sheet-view .paper').innerText();
  check('the DVC reads the sheet, IG 1 and the HOD\'s and Dean\'s sign-off', /IG 1/.test(dvcPaper) && /HOD: HOD MTH/.test(dvcPaper) && /DEAN, SOPS: DEAN SOPS/.test(dvcPaper), dvcPaper.slice(-160).replace(/\s+/g, ' '));
  const [download] = await Promise.all([
    dvc.page.waitForEvent('download', { timeout: 60_000 }),
    dvc.page.locator('button', { hasText: 'Download PDF' }).click(),
  ]);
  const pdfPath = `${OUT}/sheet.pdf`;
  await download.saveAs(pdfPath);
  const bytes = statSync(pdfPath).size;
  check('…downloads it as a PDF', bytes > 5000 && download.suggestedFilename().startsWith('IG 1 MATHEMATICS SEMESTER RESULT'), `${download.suggestedFilename()} ${bytes} bytes`);
  check('…the PDF is a PDF', readFileSync(pdfPath).subarray(0, 4).toString() === '%PDF');
  await dvc.page.screenshot({ path: `${OUT}/08-dvc-sheet.png`, fullPage: true });
  await dvc.page.locator('.actions button', { hasText: 'Approve' }).click();
  await dvc.page.locator('mat-dialog-container button[type=submit]', { hasText: 'Approve' }).click();
  await dvc.page.locator('.mg-chip', { hasText: 'Approved' }).waitFor({ timeout: 30_000 });
  check('the DVC approves it', true);
  check('…and the sheet now carries the DVC\'s approval', /APPROVED, DVC: Harness Vice/.test(await dvc.page.locator('app-sheet-view').innerText()));

  // ── Exams & Records file it; the head adds a teammate ─────────────────
  await open(records.page, `${MGMT}/results`, '.mg-table tbody tr');
  check('Exams & Records have it to file', await records.page.locator('.mg-tab--on', { hasText: 'To file' }).isVisible());
  await records.page.locator('.mg-table tbody tr').first().click();
  await records.page.locator('button', { hasText: 'Mark as filed' }).click();
  await records.page.locator('mat-dialog-container textarea').fill('Senate file 12');
  await records.page.locator('mat-dialog-container button[type=submit]').click();
  await records.page.locator('.mg-banner', { hasText: 'Filed by Records Head' }).waitFor({ timeout: 30_000 });
  check('…and file it, with where it is kept', await records.page.locator('.mg-banner', { hasText: 'Senate file 12' }).isVisible());
  await records.page.screenshot({ path: `${OUT}/09-records-filed.png`, fullPage: true });
  await open(records.page, `${MGMT}/team`, 'text=Add a member');
  await records.page.locator('input[type=email]').fill(MEMBER_EMAIL);
  await records.page.locator('button', { hasText: 'Send invite' }).click();
  await records.page.locator('.invite__done input').waitFor({ timeout: 30_000 });
  check('the head invites a teammate and gets their link', (await records.page.locator('.invite__done input').inputValue()).includes('/register?token='));
  await records.page.screenshot({ path: `${OUT}/10-records-team.png`, fullPage: true });
  check('the team page keeps to the house rules', (await houseRules(records.page, 'app-team')).length === 0, (await houseRules(records.page, 'app-team')).join('; '));

  // ── The Dean sends it out; the advisor reads it ───────────────────────
  await open(dean, `${STAFF}/dvc-results`, '.dvc-tab');
  await dean.locator('.dvc-tab', { hasText: 'Approved — send out' }).click();
  const approvedRow = dean.locator('.dvc-table tbody tr', { hasText: 'Semester Result' }).first();
  await approvedRow.waitFor({ timeout: 30_000 });
  await approvedRow.locator('input[type=checkbox]').check();
  await dean.locator('.dvc-bulk button', { hasText: 'Send out' }).click();
  await dean.waitForFunction(() => !document.querySelector('.dvc-bulk'), null, { timeout: 30_000 });
  await dean.locator('.dvc-tab', { hasText: 'Sent out' }).click();
  await dean.locator('.dvc-table tbody tr', { hasText: 'Semester Result' }).waitFor({ timeout: 30_000 });
  check('the Dean sends the approved sheet out', true);

  const caCtx = await context(browser, staffSeed(caSession));
  const ca = await caCtx.newPage();
  await open(ca, `${STAFF}/dvc-results`, '.dvc-table tbody tr');
  await ca.locator('.dvc-table tbody tr').first().click();
  await ca.locator('text=official record of these results').waitFor({ timeout: 30_000 });
  check('the Course Advisor opens it as the official record', true);
  await ca.screenshot({ path: `${OUT}/11-advisor-sheet.png`, fullPage: true });
  check('the staff sheet page keeps to the house rules', (await houseRules(ca, 'app-dvc-result-detail')).length === 0, (await houseRules(ca, 'app-dvc-result-detail')).join('; '));
} catch (error) {
  check('the run finished', false, error.message.split('\n')[0]);
} finally {
  await browser.close();
  await db.collection('resultsubmissions').deleteMany({ createdAt: { $gte: startedAt } });
  const emails = [DVC_EMAIL, HEAD_EMAIL, MEMBER_EMAIL];
  const users = await db.collection('managementusers').find({ email: { $in: emails } }).toArray();
  await db.collection('managementusers').deleteMany({ email: { $in: emails } });
  await db.collection('managementinvites').deleteMany({ email: { $in: emails } });
  await db.collection('notifications').deleteMany({ 'meta.type': 'dvc-result', createdAt: { $gte: startedAt } });
  await db.collection('notifications').deleteMany({ recipient: { $in: users.map((u) => u._id) } });
  await db.collection('lecturers').updateOne({ _id: advisor._id }, { $set: { role: advisorRole } });
  await mongoose.disconnect();
}

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
