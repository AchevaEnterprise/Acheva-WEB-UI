/**
 * The DVC chain in real browsers, across three apps (the user, 2026-12-08):
 *
 *   admin console  — Acheva invites a university's DVC and head of Exams & Records
 *   management app — each accepts the invite and lands on their dashboard
 *   staff portal   — the Course Advisor generates the class's Semester Result
 *                    (a warning names who is still waiting on results) and
 *                    sends it to the HOD; the HOD approves it to the Dean;
 *                    the Dean returns it, the HOD approves it again, the Dean
 *                    approves it to the DVC (IG 1)
 *   management app — the DVC finds it in In progress, opens it, downloads the
 *                    PDF and approves it — the official record, watermarked
 *                    APPROVED and signed CA / HOD / Dean / DVC; Exams &
 *                    Records file it; the head invites a teammate
 *   staff portal   — the Course Advisor reads the official sheet
 *
 * At each step the office the sheet reaches gets a badge on its Semester Results /
 * Results menu item — on the staff portal live, without a reload (the
 * user: "add an indicator so that the involved staff will know to open it
 * immediately"). Plus the house rules on every new page: brand blue only,
 * nothing heavier than weight 500.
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
import { createDecipheriv, createHash } from 'node:crypto';

const API = process.env.DC_API ?? 'http://localhost:3100';
/** What verify.acheva.app shows for a serial (the public API it reads). */
const verifiedSheet = async (serial) =>
  serial ? ((await (await fetch(`${API}/verify/${encodeURIComponent(serial)}`)).json().catch(() => null))?.data ?? null) : null;
/**
 * The apps seal every API body (2026-12-13): `{iv, encryptedData}`, AES-256-GCM
 * under SHA-256 of ACHEVA_PAYLOAD_KEY (from the environment or this app's .env).
 * A response read off the network must be opened before its fields are read.
 */
const PAYLOAD_SECRET =
  process.env.ACHEVA_PAYLOAD_KEY ??
  (() => {
    try {
      return readFileSync('.env', 'utf8').match(/^ACHEVA_PAYLOAD_KEY=(.*)$/m)?.[1]?.trim();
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
/** Click a Download PDF button; resolve with the download and the serial its issue call returned. */
const downloadIssued = async (page, pathPart, click) => {
  const [download, response] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.waitForResponse((res) => res.url().includes(pathPart) && res.request().method() === 'POST', { timeout: 60_000 }),
    click(),
  ]);
  const body = openBody(await response.json().catch(() => null));
  return { download, serial: body?.data?.verification?.serial ?? null };
};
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
// Management screenshots capture the viewport: its shell renders a router
// outlet per layout, and a full-page capture resizes the window mid-shot.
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
    () =>
      !!document.querySelector('app-management .mat-mdc-select-value-text')?.textContent?.trim() &&
      !document.body.innerText.includes('Loading…'),
    null,
    { timeout: 30_000 },
  );
  check('the admin console has a Management page', await admin.locator('nav >> text=Management').isVisible());
  await admin.locator('input[aria-label="DVC (Acad) email"]').fill(DVC_EMAIL);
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
    // Zoneless: the inputs land a frame before their form controls bind, and
    // a value typed in between is wiped. `ng-pristine` appears on binding.
    await page.waitForFunction(
      () => document.querySelector('input[formcontrolname=password]')?.classList.contains('ng-pristine'),
      null,
      { timeout: 15_000 },
    );
    const heading = await page.locator('h1').textContent();
    // Titles are chips (2026-12-08); the DVC must give one.
    const titles = page.locator('app-name-fields input[list=nf-title-list]');
    await titles.fill('Prof.');
    await titles.press('Enter');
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
  const dvcErrors = [];
  dvc.page.on('pageerror', (error) => dvcErrors.push(error.message));
  dvc.page.on('console', (message) => message.type() === 'error' && dvcErrors.push(message.text()));
  check('the DVC\'s sign-up page says what the invite is for', /invited as DVC/.test(dvc.heading), dvc.heading);
  check('…and lands them on their dashboard', await dvc.page.locator('text=Waiting on you').first().isVisible());
  await dvc.page.screenshot({ path: `${OUT}/02-dvc-dashboard-empty.png` });
  const records = await accept(headLink, 'Records', 'Head');
  check('the head of Exams & Records signs up', /Head, Exams & Records/.test(records.heading), records.heading);
  check('…sees a Team page in their menu', await records.page.locator('nav >> text=Team').isVisible());
  check('the DVC does not', !(await dvc.page.locator('nav >> text=Team').isVisible()));

  // ── The Course Advisor generates and sends the 100 Level sheet ────────
  const caCtx = await context(browser, staffSeed(caSession));
  const ca = await caCtx.newPage();
  await open(ca, `${STAFF}/dvc-results`, '.dvc-class');
  const level100 = ca.locator('.dvc-class', { hasText: '100 Level' });
  check('the Course Advisor sees their class, with who is still waiting on results', await level100.isVisible(), (await level100.innerText()).replace(/\s+/g, ' ').slice(0, 120));
  await ca.screenshot({ path: `${OUT}/03-advisor-classes.png`, fullPage: true });
  check('the advisor\'s page keeps to the house rules', (await houseRules(ca, 'app-dvc-results')).length === 0, (await houseRules(ca, 'app-dvc-results')).join('; '));
  await level100.locator('button', { hasText: 'Generate Semester Result' }).click();
  await ca.locator('app-sheet-view .paper').waitFor({ timeout: 60_000 });
  const paper = await ca.locator('app-sheet-view .paper').innerText();
  check('Generate shows the paper\'s sheet', /SEMESTER RESULT/.test(paper) && /DEPT: MATHEMATICS/.test(paper) && /CUMMULATIVE/.test(paper) && /YEAR: ONE/.test(paper), paper.slice(0, 80).replace(/\s+/g, ' '));
  check('…three sign lines (HOD, Dean, DVC), dotted until signed — no Course Advisor line', !/COURSE ADVISOR/.test(paper) && /HOD:/.test(paper) && /DEAN, SOPS:/.test(paper) && /DVC \(Acad\):/.test(paper));
  const warning = ca.locator('.prep-warning');
  check('…and a warning that names whose results are not out', (await warning.count()) === 1 && /do not have all their results/.test(await warning.innerText()), (await warning.innerText().catch(() => '')).slice(0, 100));
  await ca.screenshot({ path: `${OUT}/04-advisor-generate.png`, fullPage: true });
  check('the generate page keeps to the house rules', (await houseRules(ca, 'app-dvc-prepare')).length === 0, (await houseRules(ca, 'app-dvc-prepare')).join('; '));
  {
    const { download, serial } = await downloadIssued(ca, '/result-submissions/preview/issue', () =>
      ca.locator('.prep-actions button, button', { hasText: 'Download PDF' }).first().click(),
    );
    const path = `${OUT}/sheet-draft.pdf`;
    await download.saveAs(path);
    check('the advisor downloads the generated sheet as a PDF before sending it', readFileSync(path).subarray(0, 4).toString() === '%PDF' && /MATHEMATICS SEMESTER RESULT/.test(download.suggestedFilename()), download.suggestedFilename());
    const seen = await verifiedSheet(serial);
    check('…its QR serial verifies as a DRAFT, not the official result', seen?.status === 'GENUINE' && seen?.document?.stage === 'DRAFT', `${serial} ${seen?.document?.stage}`);
  }

  // The HOD's tab is open BEFORE the sheet is sent: its badge must arrive live.
  const hodCtx = await context(browser, staffSeed(hodSession));
  const hod = await hodCtx.newPage();
  await open(hod, `${STAFF}/dashboard`, 'a[href="/dvc-results"]');
  await ca.locator('button', { hasText: 'Send to the HOD' }).click();
  await ca.waitForURL(/\/dvc-results\/[a-f0-9]{24}$/, { timeout: 30_000 });
  sheetId = ca.url().split('/').pop();
  await ca.locator('app-status-badge', { hasText: 'With the HOD' }).waitFor({ timeout: 30_000 });
  check('the advisor sends it to the HOD', true, sheetId);

  const badge = (page) => page.locator('a[href="/dvc-results"] .side-nav__menu-badge, [aria-label*="Semester Results"] .side-nav__menu-badge').first();
  await badge(hod).waitFor({ timeout: 30_000 });
  check('the HOD\'s Semester Results menu shows a badge at once, without a reload', (await badge(hod).innerText()).trim() === '1', await badge(hod).innerText());
  await hod.screenshot({ path: `${OUT}/05-hod-badge.png`, fullPage: true });

  // ── The HOD approves it to the Dean ────────────────────────────────────
  const deanCtx = await context(browser, staffSeed(deanSession));
  const dean = await deanCtx.newPage();
  await open(dean, `${STAFF}/dashboard`, 'a[href="/dvc-results"]');
  await open(hod, `${STAFF}/dvc-results`, '.dvc-tab');
  const hodRow = hod.locator('.dvc-table tbody tr.dvc-row--mine', { hasText: 'Semester Result' }).first();
  await hodRow.waitFor({ timeout: 30_000 });
  check('in the HOD\'s list it is marked as waiting on them', /Waiting on you/.test(await hodRow.innerText()));
  check('…and the In progress tab says how many', /1 waiting on you/.test(await hod.locator('.dvc-tab--on').innerText()));
  await hod.screenshot({ path: `${OUT}/06-hod-list.png`, fullPage: true });
  check('the HOD\'s list keeps to the house rules', (await houseRules(hod, 'app-dvc-results')).length === 0, (await houseRules(hod, 'app-dvc-results')).join('; '));
  await hodRow.locator('input[type=checkbox]').check();
  await hod.locator('.dvc-bulk button', { hasText: 'Approve and send to the Dean' }).click();
  await hod.waitForFunction(() => !document.querySelector('.dvc-bulk'), null, { timeout: 30_000 });
  await hod.locator('.dvc-table tbody tr', { hasText: 'With the Dean' }).first().waitFor({ timeout: 30_000 });
  check('the HOD approves it to the Dean', true);
  await badge(dean).waitFor({ timeout: 30_000 });
  check('…and the Dean\'s badge appears without a reload', (await badge(dean).innerText()).trim() === '1');

  // ── The Dean returns it; the HOD approves again; the Dean approves ─────
  await open(dean, `${STAFF}/dvc-results/${sheetId}`, 'app-sheet-view .paper');
  check('the Dean\'s sheet page says it is waiting on them', await dean.locator('.det-banner--mine').isVisible());
  await dean.locator('.det-actions button', { hasText: 'Return to the HOD' }).click();
  await dean.locator('app-dvc-note-dialog textarea').fill('Sign the cover page first');
  await dean.locator('app-dvc-note-dialog button[type=submit]').click();
  await dean.locator('app-status-badge', { hasText: 'Returned to the HOD' }).waitFor({ timeout: 30_000 });
  check('the Dean returns it to the HOD with a reason', true);
  await badge(hod).waitFor({ timeout: 30_000 });
  await open(hod, `${STAFF}/dvc-results/${sheetId}`, 'app-sheet-view .paper');
  check('the HOD sees why it came back', /Sign the cover page first/.test(await hod.locator('.det-banner--mine').innerText()));
  {
    const { download, serial } = await downloadIssued(hod, `/result-submissions/${sheetId}/issue`, () =>
      hod.locator('.det-actions button', { hasText: 'Download PDF' }).click(),
    );
    await download.saveAs(`${OUT}/sheet-hod.pdf`);
    const seen = await verifiedSheet(serial);
    check('the HOD downloads it too, and its serial says it was returned by the Dean', readFileSync(`${OUT}/sheet-hod.pdf`).subarray(0, 4).toString() === '%PDF' && seen?.document?.stage === 'RETURNED', `${serial} ${seen?.document?.stageText}`);
  }
  await hod.locator('.det-actions button', { hasText: 'Approve and send to the Dean' }).click();
  await hod.locator('app-status-badge', { hasText: 'With the Dean' }).waitFor({ timeout: 30_000 });
  check('…and approves it again from the sheet', true);

  await open(dean, `${STAFF}/dvc-results`, '.dvc-tab');
  const deanRow = dean.locator('.dvc-table tbody tr.dvc-row--mine', { hasText: 'Semester Result' }).first();
  await deanRow.waitFor({ timeout: 30_000 });
  await deanRow.locator('input[type=checkbox]').check();
  await dean.locator('.dvc-bulk button', { hasText: 'Approve and send to the DVC' }).click();
  await dean.waitForFunction(() => !document.querySelector('.dvc-bulk'), null, { timeout: 30_000 });
  await dean.locator('.dvc-table tbody tr', { hasText: 'IG 1' }).waitFor({ timeout: 30_000 });
  check('the Dean approves it to the DVC, numbered IG 1', true);
  await dean.screenshot({ path: `${OUT}/07-dean-sent.png`, fullPage: true });

  // ── The DVC vets and approves ──────────────────────────────────────────
  await open(dvc.page, `${MGMT}/dashboard`, '.stat');
  await dvc.page.locator('.nav-badge').first().waitFor({ timeout: 30_000 });
  check('the DVC\'s Results menu shows a badge', (await dvc.page.locator('.nav-badge').first().innerText()).trim() === '1');
  await dvc.page.screenshot({ path: `${OUT}/08-dvc-dashboard.png` });
  await open(dvc.page, `${MGMT}/results`, '.mg-table tbody tr');
  check('the DVC\'s list has two sections, In progress and Approved', /In progress/.test(await dvc.page.locator('.mg-tabs').innerText()) && /Approved/.test(await dvc.page.locator('.mg-tabs').innerText()) && (await dvc.page.locator('.mg-tab').count()) === 2);
  const dvcRow = dvc.page.locator('.mg-table tbody tr.row--mine').first();
  check('…the sheet is in In progress, marked as waiting on them', await dvcRow.isVisible() && /Waiting on you/.test(await dvcRow.innerText()));
  await dvc.page.screenshot({ path: `${OUT}/09-dvc-results.png` });
  check('the results page keeps to the house rules', (await houseRules(dvc.page, 'app-results')).length === 0, (await houseRules(dvc.page, 'app-results')).join('; '));
  await dvcRow.click();
  await dvc.page.locator('app-sheet-view .paper').waitFor({ timeout: 30_000 });
  const dvcPaper = await dvc.page.locator('app-sheet-view .paper').innerText();
  check('the DVC reads the sheet, IG 1, signed by the HOD and the Dean (no Course Advisor line)', /IG 1/.test(dvcPaper) && !/COURSE ADVISOR/.test(dvcPaper) && /HOD: \S/.test(dvcPaper) && /DEAN, SOPS: \S/.test(dvcPaper), `${(await dvc.page.locator('.paper__signs').innerHTML()).replace(/<!--[^>]*-->/g, '').replace(/\s+/g, ' ').slice(0, 400)} | errors: ${dvcErrors.join(' / ').slice(0, 300)}`);
  const { download, serial: dvcSerial } = await downloadIssued(dvc.page, `/management/submissions/${sheetId}/issue`, () =>
    dvc.page.locator('button', { hasText: 'Download PDF' }).click(),
  );
  const pdfPath = `${OUT}/sheet.pdf`;
  await download.saveAs(pdfPath);
  const bytes = statSync(pdfPath).size;
  check('…downloads it as a PDF', bytes > 5000 && download.suggestedFilename().startsWith('IG 1 MATHEMATICS SEMESTER RESULT'), `${download.suggestedFilename()} ${bytes} bytes`);
  check('…the PDF is a PDF', readFileSync(pdfPath).subarray(0, 4).toString() === '%PDF');
  {
    const seen = await verifiedSheet(dvcSerial);
    check('…whose serial verifies as waiting on the DVC, IG 1', seen?.document?.stage === 'IN_PROGRESS' && seen?.document?.pageCode === 'IG 1', `${dvcSerial} ${seen?.document?.stage} ${seen?.document?.pageCode}`);
  }
  await dvc.page.locator('.actions button', { hasText: 'Approve' }).click();
  await dvc.page.locator('mat-dialog-container button[type=submit]', { hasText: 'Approve' }).click();
  await dvc.page.locator('.mg-chip', { hasText: 'Approved' }).waitFor({ timeout: 30_000 });
  check('the DVC approves it', true);
  const approvedView = await dvc.page.locator('app-sheet-view').innerText();
  check('…it is the official record: watermarked APPROVED, signed by the DVC', (await dvc.page.locator('app-sheet-view .paper__watermark').count()) === 1 && /DVC \(Acad\): Prof\. Harness Vice/.test(approvedView), approvedView.slice(-200).replace(/\s+/g, ' '));
  await dvc.page.screenshot({ path: `${OUT}/10-dvc-approved.png` });
  const { download: approvedDownload, serial: approvedSerial } = await downloadIssued(dvc.page, `/management/submissions/${sheetId}/issue`, () =>
    dvc.page.locator('button', { hasText: 'Download PDF' }).click(),
  );
  await approvedDownload.saveAs(`${OUT}/sheet-approved.pdf`);
  check('…and the approved sheet downloads as a PDF too', readFileSync(`${OUT}/sheet-approved.pdf`).subarray(0, 4).toString() === '%PDF');
  {
    const seen = await verifiedSheet(approvedSerial);
    const names = (seen?.document?.signOff ?? []).map((line) => `${line.office}: ${line.name ?? '—'}`).join(' | ');
    check('…its serial verifies as APPROVED, signed by the HOD, the Dean and the DVC', seen?.document?.stage === 'APPROVED' && (seen?.document?.signOff ?? []).length === 3 && seen.document.signOff.every((line) => !!line.name) && /DVC \(Acad\): Prof\. Harness Vice/.test(names), names);
    const earlier = await verifiedSheet(dvcSerial);
    check('…and the copy downloaded before approval now says a newer one exists', earlier?.supersededByNewerRecord === true, `${earlier?.supersededByNewerRecord}`);
  }
  await open(dvc.page, `${MGMT}/results?box=approved`, '.mg-table tbody tr');
  check('…and moves to the DVC\'s Approved section', (await dvc.page.locator('.mg-table tbody tr').count()) >= 1 && (await dvc.page.locator('.nav-badge').count()) === 0);

  // ── Exams & Records file it; the head adds a teammate ─────────────────
  await open(records.page, `${MGMT}/results`, '.mg-table tbody tr');
  check('Exams & Records have it to file, with a badge on Results', await records.page.locator('.mg-tab--on', { hasText: 'To file' }).isVisible() && (await records.page.locator('.nav-badge').first().innerText()).trim() === '1');
  await records.page.locator('.mg-table tbody tr').first().click();
  await records.page.locator('button', { hasText: 'Mark as filed' }).click();
  await records.page.locator('mat-dialog-container textarea').fill('Senate file 12');
  await records.page.locator('mat-dialog-container button[type=submit]').click();
  // Names show with every title (2026-12-08); `accept` gave each one "Prof.".
  await records.page.locator('.mg-banner', { hasText: 'Filed by Prof. Records Head' }).waitFor({ timeout: 30_000 });
  check('…and file it, with where it is kept', await records.page.locator('.mg-banner', { hasText: 'Senate file 12' }).isVisible());
  await records.page.waitForFunction(() => !document.querySelector('.nav-badge'), null, { timeout: 30_000 }).catch(() => undefined);
  check('…and the badge on Results goes', (await records.page.locator('.nav-badge').count()) === 0);
  await records.page.screenshot({ path: `${OUT}/11-records-filed.png` });
  await open(records.page, `${MGMT}/team`, 'text=Add a member');
  await records.page.locator('input[type=email]').fill(MEMBER_EMAIL);
  await records.page.locator('button', { hasText: 'Send invite' }).click();
  await records.page.locator('.invite__done input').waitFor({ timeout: 30_000 });
  check('the head invites a teammate and gets their link', (await records.page.locator('.invite__done input').inputValue()).includes('/register?token='));
  await records.page.screenshot({ path: `${OUT}/12-records-team.png` });
  check('the team page keeps to the house rules', (await houseRules(records.page, 'app-team')).length === 0, (await houseRules(records.page, 'app-team')).join('; '));

  // ── The advisor reads the official sheet ──────────────────────────────
  await open(ca, `${STAFF}/dvc-results`, '.dvc-tab');
  await ca.locator('.dvc-tab', { hasText: 'Approved' }).click();
  await ca.locator('.dvc-table tbody tr', { hasText: 'Semester Result' }).first().click();
  await ca.locator('text=official record of these results').first().waitFor({ timeout: 30_000 });
  check('the Course Advisor opens it as the official record, watermarked', (await ca.locator('app-sheet-view .paper__watermark').count()) === 1);
  await ca.screenshot({ path: `${OUT}/13-advisor-official.png`, fullPage: true });
  check('the staff sheet page keeps to the house rules', (await houseRules(ca, 'app-dvc-result-detail')).length === 0, (await houseRules(ca, 'app-dvc-result-detail')).join('; '));
} catch (error) {
  check('the run finished', false, error.message.split('\n')[0]);
  // Every open page as it stood, so a failure says where it stopped.
  let n = 0;
  for (const ctx of browser.contexts()) {
    for (const page of ctx.pages()) {
      n += 1;
      await page.screenshot({ path: `${OUT}/failed-${n}.png` }).catch(() => undefined);
      console.log(`  page ${n}: ${page.url()} → ${OUT}/failed-${n}.png`);
    }
  }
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
