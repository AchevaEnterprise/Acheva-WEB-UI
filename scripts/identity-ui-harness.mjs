/**
 * The ID check at sign-up, in browsers (the user, 2026-12-21: "let's get the
 * text reading software"; any identity document, Nigerian or foreign; Acheva
 * admins check the ones it cannot read).
 *
 * Every ID here is drawn by this script, marked TEST SPECIMEN, with fictional
 * names. Three fictional students, each signed up through the API so they
 * start held:
 *   A (desktop): signs in and lands on /identity; a result slip is refused
 *     with its reason and the tries left; the dashboard sends them back; their
 *     own NIN slip, photographed sideways, confirms them and opens the portal.
 *   B (phone): a school ID card is refused; they ask a person instead and
 *     wait; Acheva approves in the console (badge, queue, the photo itself,
 *     the bell); B's next look opens the portal.
 *   C: a refused photo and a request (through the API); Acheva rejects with a
 *     reason in the console; C's page shows the reason and three new tries.
 * Brand rules (weights ≤ 500, no green) and no sideways scroll on every page.
 *
 *   IU_API=http://localhost:3102 npm run test:identity-ui
 *
 * IU_API runs with IDENTITY_CHECK=on, DEVICE_CHECK=off, EMAIL_DELIVERY=log and
 * STORAGE_DRIVER=local. The portals' :3000 calls are rerouted to it (student
 * IU_STUDENT_APP :4201, admin IU_ADMIN_APP :4300). Refuses any database whose
 * name lacks "e2e" or "test"; removes everything it made.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

const API = process.env.IU_API ?? 'http://localhost:3102';
const STUDENT_APP = process.env.IU_STUDENT_APP ?? 'http://localhost:4201';
const ADMIN_APP = process.env.IU_ADMIN_APP ?? 'http://localhost:4300';
const DB = process.env.IU_DB ?? 'AchevaDB_e2e';
const ADMIN = process.env.IU_ADMIN ?? 'members@acheva.app';
const ADMIN_PASSWORD = process.env.IU_ADMIN_PASSWORD ?? 'Password8@';
const OUT = process.env.IU_OUT ?? 'screenshots/identity';
const STAMP = Date.now();
const PASSWORD = 'Identity#2026x';
const DESKTOP = { width: 1440, height: 1000 };
const PHONE = { width: 390, height: 844 };

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}

const nest = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url));
const mongoose = nest('mongoose');
const sharp = nest('sharp');
const STORAGE_DIR = resolve(new URL('../../acheva-nestjs/.storage-local', import.meta.url).pathname);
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
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const address = () => `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}`;

async function call(method, path, { token, body, form } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(form ? {} : { 'Content-Type': 'application/json' }),
      'X-Forwarded-For': address(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: form ?? (body ? JSON.stringify(body) : undefined),
  });
  const json = await response.json().catch(() => ({}));
  const message = Array.isArray(json.message) ? json.message.join(' ') : String(json.message ?? '');
  return { status: response.status, data: json.data, message, code: json.code ?? json.data?.code };
}

// ── The specimens (same drawings as the API harness) ────────────────────

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
async function card(lines, { width = 1000, height = 620, background = '#eef3ea', photo = true } = {}) {
  const text = lines
    .map(([x, y, size, value]) => `<text x="${x}" y="${y}" font-family="Arial" font-size="${size}">${esc(value)}</text>`)
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="${width}" height="${height}" fill="${background}"/>
    ${photo ? `<rect x="40" y="170" width="200" height="240" fill="#bbbbbb"/>` : ''}
    ${text}
    <text x="40" y="${height - 50}" font-family="Arial" font-size="30" fill="#c00000" transform="rotate(-6 ${width / 2} ${height - 50})">TEST SPECIMEN - NOT A REAL DOCUMENT</text>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
const part = (name, index) => name.split(' ')[index] ?? '';
const ninSlip = (name) =>
  card([
    [40, 60, 30, 'FEDERAL REPUBLIC OF NIGERIA'],
    [40, 100, 22, 'NATIONAL IDENTITY MANAGEMENT COMMISSION'],
    [40, 135, 22, 'NATIONAL IDENTIFICATION NUMBER SLIP (NINS)'],
    [280, 200, 20, 'Surname'],
    [280, 232, 28, part(name, 0)],
    [280, 280, 20, 'First Name'],
    [280, 312, 28, part(name, 1)],
    [280, 360, 20, 'Middle Name'],
    [280, 392, 28, part(name, 2)],
    [600, 200, 20, 'NIN'],
    [600, 232, 28, '1234 567 8901'],
  ]);
const schoolCard = (name) =>
  card([
    [40, 60, 28, 'FEDERAL UNIVERSITY OF TECHNOLOGY'],
    [40, 100, 26, 'STUDENT IDENTITY CARD'],
    [280, 220, 28, `${part(name, 0)} ${part(name, 1)}`],
    [280, 270, 22, 'Department of Mathematics'],
  ]);
const resultSlip = (name) =>
  card(
    [
      [40, 60, 28, 'STATEMENT OF RESULT'],
      [40, 120, 24, `Name: ${name}`],
      [40, 170, 24, 'MTH 101 A   PHY 101 B   CHM 101 C'],
      [40, 220, 24, 'Grade point average 4.12'],
    ],
    { photo: false, background: '#ffffff' },
  );

// ── Browser helpers ─────────────────────────────────────────────────────

async function newContext(browser, { viewport = DESKTOP, seed } = {}) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  ctx.on('page', (page) => page.on('pageerror', (error) => console.log(`  page error: ${error.message.slice(0, 300)}`)));
  await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
    route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
  );
  if (seed) await ctx.addInitScript(seed.script, seed.args);
  return ctx;
}
const text = async (locator) => ((await locator.first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

/** Weight above 500, a green, or a button without a border, inside `root`. */
async function houseRules(page, root = 'body') {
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
      if (el.tagName === 'BUTTON' && el.textContent.trim() && style.borderStyle === 'none' && style.backgroundColor === 'rgba(0, 0, 0, 0)') {
        problems.push(`no border: "${el.textContent.trim().slice(0, 30)}"`);
      }
    }
    return [...new Set(problems)].slice(0, 5);
  }, root);
}

async function signInStudent(page, email) {
  await page.goto(`${STUDENT_APP}/auth/login`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.locator('input[formcontrolname="email"]').waitFor({ timeout: 60_000 });
  await page.locator('input[formcontrolname="email"]').fill(email);
  await page.locator('input[formcontrolname="password"]').fill(PASSWORD);
  await page.locator('app-button button').first().click();
}

/** Picks a photo through the page's file input, then presses Send. */
async function sendPhoto(page, bytes, name = 'my-id.png') {
  await page.getByTestId('identity-file').setInputFiles({ name, mimeType: 'image/png', buffer: bytes });
  await page.getByTestId('identity-send').waitFor({ timeout: 15_000 });
  const answered = page.waitForResponse((r) => /\/identity\/me$/.test(r.url()) && r.request().method() === 'POST', { timeout: 90_000 });
  await page.getByTestId('identity-send').click();
  return answered.catch(() => null);
}

// ── Accounts ────────────────────────────────────────────────────────────

mkdirSync(OUT, { recursive: true });
await mongoose.connect(uri);
const db = mongoose.connection.db;
const browser = await chromium.launch();
const made = { students: [] };

async function freeNumber() {
  for (;;) {
    const candidate = `2025${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    const taken =
      (await db.collection('students').countDocuments({ registrationNumber: candidate })) +
      (await db.collection('alumni').countDocuments({ registrationNumber: candidate }));
    if (!taken) return candidate;
  }
}

/** On the roll, signed up through the API (so held), email proved, details given. */
async function makeStudent(place, fullName) {
  const registrationNumber = await freeNumber();
  const inserted = await db.collection('students').insertOne({
    school: place.school._id,
    faculty: place.faculty._id,
    department: place.department._id,
    registrationNumber,
    fullName,
    level: '200',
    admissionYear: '2025',
    accountType: 'STUDENT',
    emailVerified: false,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  made.students.push(inserted.insertedId);
  const email = `${part(fullName, 1).toLowerCase()}.${STAMP}@e2e.acheva.test`;
  const registered = await call('POST', '/auth/students/register', {
    body: {
      fullName,
      registrationNumber,
      faculty: String(place.faculty._id),
      department: String(place.department._id),
      school: String(place.school._id),
      email,
      level: '200',
      password: PASSWORD,
      confirmPassword: PASSWORD,
    },
  });
  const verification = await db.collection('verifications').findOne({ userId: inserted.insertedId, type: 'EMAIL_VERIFICATION' });
  const proved = await call('PATCH', `/auth/verify-email/${inserted.insertedId}`, {
    body: { token: verification?.token, deviceKey: randomBytes(32).toString('base64url') },
  });
  // The transcript details, so the details gate does not stand in front of the ID page.
  await db.collection('students').updateOne(
    { _id: inserted.insertedId },
    { $set: { sex: 'FEMALE', dateOfBirth: new Date('2005-03-14'), nationality: 'Nigerian', stateOfOrigin: 'Imo', modeOfEntry: 'UTME' } },
  );
  return { id: inserted.insertedId, email, fullName, registered, proved };
}

const roundOf = (id) => db.collection('identitychecks').findOne({ account: id }, { sort: { createdAt: -1 } });

try {
  // A department with no options, so the details gate asks nothing more.
  const department = await db.collection('departments').findOne({
    faculty: { $ne: null },
    isActive: { $ne: false },
    $or: [{ options: { $exists: false } }, { options: { $size: 0 } }],
  });
  const faculty = await db.collection('faculties').findOne({ _id: department.faculty });
  const school = await db.collection('schools').findOne({ _id: faculty.school });
  const place = { department, faculty, school };

  const nameA = 'OBI NNEKA CHIAMAKA';
  const nameB = 'OKAFOR TOCHUKWU EBUKA';
  const nameC = 'ADEYEMI FOLAKE ABIMBOLA';
  const A = await makeStudent(place, nameA);
  const B = await makeStudent(place, nameB);
  const C = await makeStudent(place, nameC);
  check(
    'three students sign up and prove their email (held from the start)',
    [A, B, C].every((s) => s.registered.status === 201 && s.proved.status === 200),
    [A, B, C].map((s) => `${s.registered.status}/${s.proved.status} ${s.registered.message}`).join('; '),
  );

  // ── A, desktop: refused, kept on the page, then confirmed ──────────────
  const ctxA = await newContext(browser);
  const pageA = await ctxA.newPage();
  await signInStudent(pageA, A.email);
  const heldA = await pageA.waitForURL(/\/identity(\?|$)/, { timeout: 30_000 }).then(() => true, () => false);
  check('A: sign-in lands on /identity, not the dashboard', heldA, pageA.url());
  await pageA.getByTestId('identity-name').waitFor({ timeout: 30_000 }).catch(() => undefined);
  check('A: the page names them as the record does', (await text(pageA.getByTestId('identity-name'))) === nameA, await text(pageA.getByTestId('identity-name')));
  check('A: a photo can be taken or chosen', (await pageA.getByTestId('identity-camera').count()) === 1 && (await pageA.getByTestId('identity-file').count()) === 1);
  check('A: house rules on the ID page', (await houseRules(pageA, '[data-testid="identity-page"]')).length === 0, (await houseRules(pageA, '[data-testid="identity-page"]')).join('; '));
  await pageA.screenshot({ path: `${OUT}/a-held.png`, fullPage: true });

  await sendPhoto(pageA, await resultSlip(nameA), 'result.png');
  const reasonsA = pageA.getByTestId('identity-reasons');
  await reasonsA.waitFor({ timeout: 60_000 }).catch(() => undefined);
  const saidA = await text(reasonsA);
  check('A: a result slip is refused with the reason', /doesn't look like an identity document/.test(saidA), saidA);
  check('A: the tries left are said', /2 tries left/.test(saidA), saidA);
  check('A: asking a person is offered after a refused photo', await pageA.getByTestId('identity-ask').isVisible());
  await pageA.screenshot({ path: `${OUT}/a-refused.png`, fullPage: true });

  await pageA.goto(`${STUDENT_APP}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const backA = await pageA.waitForURL(/\/identity(\?|$)/, { timeout: 20_000 }).then(() => true, () => false);
  check('A: the dashboard sends them back to /identity', backA, pageA.url());
  await pageA.getByTestId('identity-file').waitFor({ state: 'attached', timeout: 30_000 });

  const sidewaysSlip = await sharp(await ninSlip(nameA)).rotate(90).png().toBuffer();
  await sendPhoto(pageA, sidewaysSlip, 'nin-slip.png');
  const confirmedA = await pageA.getByTestId('identity-confirmed').waitFor({ timeout: 90_000 }).then(() => true, () => false);
  check('A: their own NIN slip, sideways, confirms them', confirmedA, await text(pageA.locator('[data-testid="identity-page"]')));
  const confirmLine = await text(pageA.locator('[data-testid="identity-page"]'));
  check('A: the confirmation names the document, acronym kept', /your NIN slip or card/.test(confirmLine), confirmLine);
  const storedA = await db.collection('students').findOne({ _id: A.id });
  check('A: VERIFIED, by the photo check', storedA.identity?.status === 'VERIFIED' && storedA.identity?.method === 'AUTOMATIC', JSON.stringify(storedA.identity));
  check('A: house rules on the confirmation', (await houseRules(pageA, '[data-testid="identity-page"]')).length === 0, (await houseRules(pageA, '[data-testid="identity-page"]')).join('; '));
  await pageA.screenshot({ path: `${OUT}/a-confirmed.png`, fullPage: true });
  await pageA.getByRole('button', { name: 'Continue' }).click();
  const homeA = await pageA.waitForURL(/\/dashboard/, { timeout: 30_000 }).then(() => true, () => false);
  check('A: Continue opens the dashboard', homeA, pageA.url());
  await pageA.goto(`${STUDENT_APP}/results`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await sleep(1500);
  check('A: the portal stays open (no way back to /identity)', !/\/identity(\?|$)/.test(pageA.url()), pageA.url());
  const keptA = (await roundOf(A.id))?.attempts ?? [];
  check('A: no photo is kept once confirmed', keptA.length === 2 && keptA.every((attempt) => !attempt.fileKey), JSON.stringify(keptA.map((a) => a.fileKey)));
  await ctxA.close();

  // ── B, phone: refused, asks a person ───────────────────────────────────
  const ctxB = await newContext(browser, { viewport: PHONE });
  const pageB = await ctxB.newPage();
  await signInStudent(pageB, B.email);
  const heldB = await pageB.waitForURL(/\/identity(\?|$)/, { timeout: 30_000 }).then(() => true, () => false);
  check('B (phone): sign-in lands on /identity', heldB, pageB.url());
  await pageB.getByTestId('identity-file').waitFor({ state: 'attached', timeout: 30_000 });
  check('B (phone): no sideways scroll', !(await sideways(pageB)));
  await sendPhoto(pageB, await schoolCard(nameB), 'school-card.png');
  await pageB.getByTestId('identity-reasons').waitFor({ timeout: 60_000 }).catch(() => undefined);
  const saidB = await text(pageB.getByTestId('identity-reasons'));
  check('B (phone): a school ID card is refused as one', /school or staff ID card/.test(saidB), saidB);
  await pageB.screenshot({ path: `${OUT}/b-refused-phone.png`, fullPage: true });
  await pageB.getByTestId('identity-ask').click();
  const reviewB = await pageB.getByTestId('identity-review').waitFor({ timeout: 30_000 }).then(() => true, () => false);
  check('B (phone): asking a person shows the waiting page', reviewB);
  check('B (phone): house rules on the waiting page', (await houseRules(pageB, '[data-testid="identity-page"]')).length === 0, (await houseRules(pageB, '[data-testid="identity-page"]')).join('; '));
  check('B (phone): no sideways scroll while waiting', !(await sideways(pageB)));
  await pageB.screenshot({ path: `${OUT}/b-waiting-phone.png`, fullPage: true });
  await pageB.goto(`${STUDENT_APP}/results`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const backB = await pageB.waitForURL(/\/identity(\?|$)/, { timeout: 20_000 }).then(() => true, () => false);
  check('B (phone): results wait while Acheva checks', backB, pageB.url());
  const roundB = await roundOf(B.id);
  check('B: the round waits on Acheva, the photo kept for them', roundB?.status === 'PENDING_REVIEW' && !!roundB.attempts[0]?.fileKey);

  // ── C, through the API: a refused photo and a request ──────────────────
  const sessionC = await call('POST', '/auth/students/signin', { body: { email: C.email, password: PASSWORD, deviceKey: randomBytes(32).toString('base64url') } });
  const form = new FormData();
  form.append('document', new Blob([await resultSlip(nameC)], { type: 'image/png' }), 'slip.png');
  await call('POST', '/identity/me', { token: sessionC.data?.accessToken, form });
  const askedC = await call('POST', '/identity/me/review', { token: sessionC.data?.accessToken, body: {} });
  check('C: one refused photo, then a person asked for', askedC.status === 201 || askedC.status === 200, `${askedC.status} ${askedC.message}`);
  const roundC = await roundOf(C.id);

  // ── The admin console ───────────────────────────────────────────────────
  const admin = await call('POST', '/auth/admins/login', { body: { email: ADMIN, password: ADMIN_PASSWORD, deviceKey: randomBytes(32).toString('base64url') } });
  check('admin: signs in to the test API', admin.status === 201 && !!admin.data?.accessToken, `${admin.status} ${admin.message}`);
  const { accessToken: adminToken, refreshToken: adminRefresh, ...adminAccount } = admin.data ?? {};
  const adminSeed = {
    script: ([t, r, a]) => {
      try {
        if (!localStorage.getItem('acheva-admin-token')) {
          localStorage.setItem('acheva-admin-token', t);
          if (r) localStorage.setItem('acheva-admin-refresh', r);
          localStorage.setItem('acheva-admin-account', a);
        }
      } catch {
        // A frame with no storage of its own (about:blank); the app's frame has it.
      }
    },
    args: [adminToken, adminRefresh ?? '', JSON.stringify(adminAccount)],
  };
  const waitingBefore = (await call('GET', '/identity/admin/reviews/waiting', { token: adminToken })).data?.count ?? 0;
  const ctxAdmin = await newContext(browser, { seed: adminSeed });
  const adminPage = await ctxAdmin.newPage();
  await adminPage.goto(`${ADMIN_APP}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const menuItem = adminPage.locator('a.shell__item', { hasText: 'ID checks' });
  await menuItem.waitFor({ timeout: 60_000 }).catch(() => undefined);
  check('admin: the menu has ID checks', await menuItem.isVisible());
  await adminPage.waitForFunction(
    () => /\d/.test(document.querySelector('a.shell__item[href="/identity-checks"] .shell__badge')?.textContent ?? ''),
    null,
    { timeout: 30_000 },
  ).catch(() => undefined);
  const badge = Number(await text(menuItem.locator('.shell__badge')));
  check('admin: its badge counts the IDs waiting', badge === waitingBefore && badge >= 2, `badge ${badge}, API ${waitingBefore}`);

  // The bell's notice for B opens B's check.
  await adminPage.locator('app-notification-bell button.bell').first().click();
  const notice = adminPage.locator('.item', { hasText: nameB }).first();
  const hasNotice = await notice.waitFor({ timeout: 20_000 }).then(() => true, () => false);
  check('admin: the bell has "An ID to check" for B', hasNotice && /An ID to check/.test(await text(notice)), await text(notice));
  if (hasNotice) await notice.click();
  const openedB = await adminPage.waitForURL(new RegExp(`/identity-checks/${roundB._id}`), { timeout: 20_000 }).then(() => true, () => false);
  check('admin: the notice opens B’s check', openedB, adminPage.url());

  await adminPage.goto(`${ADMIN_APP}/identity-checks`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const rowB = adminPage.getByTestId(`identity-row-${roundB._id}`);
  await rowB.waitFor({ timeout: 30_000 }).catch(() => undefined);
  check('admin: B is in the Waiting queue', await rowB.isVisible());
  check('admin: the row says B asked for a person', /Asked for a person/.test(await text(rowB)), await text(rowB));
  check('admin: house rules on the queue', (await houseRules(adminPage, 'main')).length === 0, (await houseRules(adminPage, 'main')).join('; '));
  await adminPage.screenshot({ path: `${OUT}/admin-queue.png`, fullPage: true });

  await rowB.click();
  await adminPage.getByTestId('identity-detail-name').waitFor({ timeout: 30_000 }).catch(() => undefined);
  check('admin: the check names B', (await text(adminPage.getByTestId('identity-detail-name'))) === nameB);
  const photo = adminPage.getByTestId('identity-photo').first();
  await photo.waitFor({ timeout: 30_000 }).catch(() => undefined);
  const loaded = await photo.evaluate((img) => img.complete && img.naturalWidth > 0).catch(() => false);
  check('admin: B’s photo is shown (read through the API)', loaded);
  check('admin: the photo’s reason is shown', /school or staff ID card/.test(await text(adminPage.getByTestId('identity-attempt-0'))), await text(adminPage.getByTestId('identity-attempt-0')));
  check('admin: no OCR text is shown (none is kept)', !/1234 567 8901/.test(await text(adminPage.locator('main'))));
  check('admin: house rules on the check', (await houseRules(adminPage, 'main')).length === 0, (await houseRules(adminPage, 'main')).join('; '));
  check('admin: no sideways scroll at 1440 px', !(await sideways(adminPage)));
  await adminPage.screenshot({ path: `${OUT}/admin-check.png`, fullPage: true });

  await adminPage.getByTestId('identity-approve').click();
  await adminPage.locator('app-confirm-dialog').waitFor({ timeout: 10_000 });
  await adminPage.locator('app-confirm-dialog button', { hasText: "Confirm it's them" }).click();
  await adminPage.waitForFunction(
    () => /Confirmed by Acheva/.test(document.querySelector('[data-testid="identity-detail-status"]')?.textContent ?? ''),
    null,
    { timeout: 20_000 },
  ).catch(() => undefined);
  check('admin: Confirm marks B confirmed by Acheva', /Confirmed by Acheva/.test(await text(adminPage.getByTestId('identity-detail-status'))), await text(adminPage.getByTestId('identity-detail-status')));
  const storedB = await db.collection('students').findOne({ _id: B.id });
  check('B: VERIFIED by an admin', storedB.identity?.status === 'VERIFIED' && storedB.identity?.method === 'ADMIN', JSON.stringify(storedB.identity));
  check('B: the photo is forgotten once decided', ((await roundOf(B.id))?.attempts ?? []).every((attempt) => !attempt.fileKey));
  await adminPage.waitForFunction(
    (before) => Number(document.querySelector('a.shell__item[href="/identity-checks"] .shell__badge')?.textContent ?? '0') === before - 1,
    waitingBefore,
    { timeout: 20_000 },
  ).catch(() => undefined);
  check('admin: the badge drops by one', Number((await text(menuItem.locator('.shell__badge'))) || 0) === waitingBefore - 1, await text(menuItem.locator('.shell__badge')));

  // C: rejected with a reason.
  await adminPage.goto(`${ADMIN_APP}/identity-checks/${roundC._id}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await adminPage.getByTestId('identity-reject').waitFor({ timeout: 30_000 });
  await adminPage.getByTestId('identity-reject').click();
  const reasonBox = adminPage.getByTestId('identity-reject-reason');
  await reasonBox.waitFor({ timeout: 10_000 });
  await sleep(300);
  await reasonBox.fill('ok');
  check('admin: Reject waits for a reason of 5+ characters', await adminPage.getByTestId('identity-reject-confirm').isDisabled());
  const REASON = 'That is a result slip, not an ID. Send your NIN slip or passport.';
  await reasonBox.fill(REASON);
  await adminPage.getByTestId('identity-reject-confirm').click();
  await adminPage.getByTestId('identity-detail-reason').waitFor({ timeout: 20_000 }).catch(() => undefined);
  check('admin: the rejection and its reason are shown', (await text(adminPage.getByTestId('identity-detail-reason'))) === REASON, await text(adminPage.getByTestId('identity-detail-reason')));
  await adminPage.screenshot({ path: `${OUT}/admin-rejected.png`, fullPage: true });

  await adminPage.goto(`${ADMIN_APP}/identity-checks?status=REJECTED`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await adminPage.getByTestId(`identity-row-${roundC._id}`).waitFor({ timeout: 30_000 }).catch(() => undefined);
  check('admin: C is listed under Rejected', await adminPage.getByTestId(`identity-row-${roundC._id}`).isVisible());
  await ctxAdmin.close();

  // ── The admin console on a phone ────────────────────────────────────────
  const ctxAdminPhone = await newContext(browser, { viewport: PHONE, seed: adminSeed });
  const adminPhone = await ctxAdminPhone.newPage();
  await adminPhone.goto(`${ADMIN_APP}/identity-checks?status=VERIFIED`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await adminPhone.getByTestId(`identity-row-${roundB._id}`).waitFor({ timeout: 30_000 }).catch(() => undefined);
  check('admin (phone): B is under Confirmed', await adminPhone.getByTestId(`identity-row-${roundB._id}`).isVisible());
  check('admin (phone): the top bar says ID checks', (await text(adminPhone.locator('.mbar__title'))) === 'ID checks', await text(adminPhone.locator('.mbar__title')));
  check('admin (phone): no sideways scroll on the queue', !(await sideways(adminPhone)));
  await adminPhone.screenshot({ path: `${OUT}/admin-queue-phone.png`, fullPage: true });
  await adminPhone.getByTestId(`identity-row-${roundB._id}`).click();
  await adminPhone.getByTestId('identity-detail-name').waitFor({ timeout: 30_000 }).catch(() => undefined);
  check('admin (phone): a check has a back arrow and its title', (await adminPhone.locator('.mbar__back').count()) === 1 && (await text(adminPhone.locator('.mbar__title'))) === 'ID check');
  check('admin (phone): no sideways scroll on a check', !(await sideways(adminPhone)));
  await adminPhone.screenshot({ path: `${OUT}/admin-check-phone.png`, fullPage: true });
  await adminPhone.locator('nav.tabs button', { hasText: 'More' }).click();
  check('admin (phone): ID checks is in More', await adminPhone.locator('.more__item', { hasText: 'ID checks' }).isVisible().catch(() => false));
  await ctxAdminPhone.close();

  // ── Back in the students' portals ───────────────────────────────────────
  await pageB.goto(`${STUDENT_APP}/identity`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const confirmedB = await pageB.getByTestId('identity-confirmed').waitFor({ timeout: 30_000 }).then(() => true, () => false);
  check('B (phone): their next look says they are confirmed', confirmedB);
  if (confirmedB) await pageB.getByRole('button', { name: 'Continue' }).click();
  const homeB = await pageB.waitForURL(/\/dashboard/, { timeout: 30_000 }).then(() => true, () => false);
  check('B (phone): and opens the portal', homeB, pageB.url());
  await ctxB.close();

  const ctxC = await newContext(browser);
  const pageC = await ctxC.newPage();
  await signInStudent(pageC, C.email);
  await pageC.waitForURL(/\/identity(\?|$)/, { timeout: 30_000 }).catch(() => undefined);
  const rejected = pageC.getByTestId('identity-rejected');
  await rejected.waitFor({ timeout: 30_000 }).catch(() => undefined);
  check('C: the page shows Acheva’s reason', (await text(rejected)).includes(REASON), await text(rejected));
  check('C: three new tries, nothing left over', !(await pageC.getByTestId('identity-reasons').isVisible()) && (await db.collection('students').findOne({ _id: C.id })).identity?.attempts === 0);
  await pageC.screenshot({ path: `${OUT}/c-rejected.png`, fullPage: true });
  await ctxC.close();
} catch (error) {
  failures += 1;
  console.log(`FAIL  the run stopped — ${error.stack ?? error}`);
} finally {
  const rounds = await db.collection('identitychecks').find({ account: { $in: made.students } }).toArray();
  for (const key of rounds.flatMap((round) => round.attempts.map((attempt) => attempt.fileKey)).filter(Boolean)) {
    const file = resolve(STORAGE_DIR, key);
    if (existsSync(file)) unlinkSync(file);
  }
  await db.collection('notifications').deleteMany({
    $or: [{ recipient: { $in: made.students } }, { 'meta.checkId': { $in: rounds.map((round) => String(round._id)) } }],
  });
  await db.collection('identitychecks').deleteMany({ account: { $in: made.students } });
  await db.collection('verifications').deleteMany({ userId: { $in: made.students } });
  await db.collection('accountdevices').deleteMany({ account: { $in: made.students } });
  await db.collection('students').deleteMany({ _id: { $in: made.students } });
  await browser.close();
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
