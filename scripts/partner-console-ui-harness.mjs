/**
 * The partner console in browsers (the user, 2026-12-21: white-label for
 * resellers). A partner's owner joins from an invite, sets the brand,
 * chooses a university's features, runs the team, reads the activity and
 * resets a forgotten password from an emailed link.
 * A member sees all of it read-only. Nothing a browser holds can widen what
 * the API lets it do.
 *
 *   PC_API=http://localhost:3100 PC_API_LOG=<that server's log> \
 *   PC_APP=http://localhost:4500 npm run test:partner-console-ui
 *
 * PC_CSP_APP (optional) names the production build served with the headers
 * Vercel sends. In acheva-partner-WEB-UI run `npm run build`, then
 * `npm run serve:dist -- --port 4501 --api http://localhost:3000`. Every page
 * is then opened under the Content-Security-Policy and Trusted Types, and
 * any violation fails the run.
 *
 * The server needs EMAIL_DELIVERY=log (invite and reset links are read from
 * its log), STORAGE_DRIVER=local and DEVICE_CHECK=off. The console's :3000
 * calls are rerouted to the test API, each browser from its own address.
 * The run refuses any database whose name lacks "e2e" or "test". The
 * university it gives the partner is one it stages itself (the partner's
 * feature switches change what its people may use), and it removes
 * everything it made.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';

const API = (process.env.PC_API ?? 'http://localhost:3100').replace(/\/+$/, '');
const LOG = process.env.PC_API_LOG;
const APP = (process.env.PC_APP ?? 'http://localhost:4500').replace(/\/+$/, '');
const CSP_APP = process.env.PC_CSP_APP?.replace(/\/+$/, '') ?? null;
const DB = process.env.PC_DB ?? 'AchevaDB_e2e';
const ADMIN = process.env.PC_ADMIN ?? 'members@acheva.app';
const ADMIN_PASSWORD = process.env.PC_ADMIN_PASSWORD ?? 'Password8@';
const OUT = process.env.PC_OUT ?? 'screenshots/partner-console';
const STAMP = Date.now().toString(36);
const DOMAIN = 'e2e.acheva.test';
const OWNER = `pc.owner.${STAMP}@${DOMAIN}`;
const MEMBER = `pc.member.${STAMP}@${DOMAIN}`;
const SPARE = `pc.spare.${STAMP}@${DOMAIN}`;
const PASSWORD = 'Partner-Console-7q!';
const NEW_PASSWORD = 'Partner-Console-9z#';
const RESET_PASSWORD = 'Partner-Console-5w&';
const MEMBER_PASSWORD = 'Member-Console-4k$';
const DEV_API = 'http://localhost:3000';

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}". Use a test database.`);
  process.exit(2);
}
if (API === DEV_API) {
  console.error('Refusing to run against :3000, the dev API on the dev database. Start a test API (PC_API).');
  process.exit(2);
}
if (!LOG) {
  console.error('Set PC_API_LOG to the log of the server at PC_API (EMAIL_DELIVERY=log).');
  process.exit(2);
}

const nest = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url));
const mongoose = nest('mongoose');
const sharp = nest('sharp');
const env = readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url), 'utf8');
const uri = env
  .match(/^DATABASE_URI=(.*)$/m)[1]
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);
const STORAGE = new URL('../../acheva-nestjs/.storage-local/partner-brands/', import.meta.url);

let failures = 0;
let passes = 0;
const check = (name, pass, detail = '') => {
  if (pass) passes += 1;
  else failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${!pass && detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const octet = () => (Math.random() * 250 + 1) | 0;
const address = () => `10.${octet()}.${octet()}.${octet()}`;

async function call(method, path, { token, body } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': address(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  const message = Array.isArray(json.message) ? json.message.join(' ') : String(json.message ?? '');
  return { status: res.status, data: json.data, message, code: json.code ?? json.data?.code };
}

const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');
const logSize = () => statSync(LOG).size;
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The invite link the server wrote to its log for this address, after `offset`. */
async function inviteLink(email, offset) {
  const pattern = new RegExp(`partner invite for ${escapeRe(email)}: (\\S+)`, 'gi');
  for (let i = 0; i < 60; i += 1) {
    const found = [...plain(readFileSync(LOG).subarray(offset).toString('utf8')).matchAll(pattern)];
    if (found.length) return found.at(-1)[1];
    await sleep(250);
  }
  return null;
}

/** The link as the console serves it here, and the token it carries. */
function forApp(link) {
  const url = new URL(link);
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  return { url: `${APP}${url.pathname}${url.search}${url.hash}`, token };
}

// ── Browsers ────────────────────────────────────────────────────────────────

/** Every request each page made, for the checks on where tokens go. */
const seen = [];
const pageErrors = [];
const consoleErrors = [];

/**
 * A browser of its own: the console's API calls go to the test API from
 * one address per browser, as separate devices would.
 */
async function newBrowser(browser, viewport = { width: 1440, height: 1000 }, phone = false) {
  const ctx = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1 });
  const ip = address();
  await ctx.route(/^http:\/\/localhost:3000\//, (route) => {
    const request = route.request();
    return route.continue({
      url: request.url().replace(DEV_API, API),
      headers: { ...request.headers(), 'x-forwarded-for': ip },
    });
  });
  return ctx;
}

async function newPage(ctx, label) {
  const page = await ctx.newPage();
  page.on('request', (req) => {
    const headers = req.headers();
    seen.push({ label, url: req.url(), method: req.method(), auth: headers.authorization ?? null, referer: headers.referer ?? null });
  });
  page.on('pageerror', (err) => pageErrors.push(`${label}: ${err.message}`));
  page.on('console', (msg) => {
    // A refused request is logged by the browser; the steps check those.
    if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) consoleErrors.push(`${label}: ${msg.text()}`);
  });
  return page;
}

async function open(page, path, ready) {
  await page.goto(`${APP}${path}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  if (ready) await ready.waitFor({ timeout: 60_000 });
}

/**
 * Waits for the next answer from the API to `method path` (path matched as a
 * prefix). If a step fails before it is awaited, it rejects when the browser
 * closes: handled here, or Node ends the run before it has cleaned up.
 */
const answer = (page, method, path) => {
  const waiting = page.waitForResponse((res) => res.request().method() === method && new URL(res.url()).pathname.startsWith(path), {
    timeout: 60_000,
  });
  waiting.catch(() => undefined);
  return waiting;
};

/** The reset link the server wrote to its log for this address, after `offset`. */
async function resetLink(email, offset, { wait = true } = {}) {
  const pattern = new RegExp(`partner password reset for ${escapeRe(email)}: (\\S+)`, 'gi');
  for (let i = 0; i < (wait ? 60 : 1); i += 1) {
    const found = [...plain(readFileSync(LOG).subarray(offset).toString('utf8')).matchAll(pattern)];
    if (found.length) return found.at(-1)[1];
    if (wait) await sleep(250);
  }
  return null;
}

const shot = async (page, name) => {
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
};

/** True once `locator` is visible within `ms`: waits for the condition, never a fixed sleep. */
const within = (locator, ms = 10_000) =>
  locator
    .first()
    .waitFor({ timeout: ms })
    .then(() => true)
    .catch(() => false);
const gone = (locator, ms = 10_000) =>
  locator
    .first()
    .waitFor({ state: 'detached', timeout: ms })
    .then(() => true)
    .catch(() => false);

const toastText = async (page) => {
  const toast = page.locator('mat-snack-bar-container').last();
  await toast.waitFor({ timeout: 15_000 });
  return (await toast.innerText()).trim();
};

const dismissToasts = async (page) => {
  for (const button of await page.locator('mat-snack-bar-container button').all()) await button.click().catch(() => undefined);
  await page.locator('mat-snack-bar-container').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
};

/**
 * The house rules on what is visible: no text heavier than 500, no green,
 * every button bordered. Tabs, menu rows, icon buttons (no words, named by
 * their aria-label) and Material's own switch and checkbox are not buttons
 * for the border rule. The brand
 * preview draws the partner's own colours, so it is left out of the colour
 * check.
 */
async function houseRules(page) {
  return page.evaluate(() => {
    const problems = [];
    const green = (value) => {
      const m = value.match(/rgba?\((\d+), (\d+), (\d+)/);
      if (!m) return false;
      const [r, g, b] = m.slice(1).map(Number);
      return g > 120 && g > r + 40 && g > b + 40;
    };
    const notButtons = /tabs__tab|more__row|mbar__back|mdc-switch|pt-tab\b/;
    for (const el of document.querySelectorAll('body *')) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') continue;
      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (ownText && Number(style.fontWeight) > 500) {
        problems.push(`weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
      }
      if (!el.closest('app-brand-preview') && (green(style.color) || green(style.backgroundColor))) {
        problems.push(`green on <${el.tagName.toLowerCase()} class="${el.className}">`);
      }
      const iconOnly = !el.textContent.trim() && !!el.getAttribute('aria-label');
      if (el.tagName === 'BUTTON' && !iconOnly && !notButtons.test(String(el.className))) {
        if (!(parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none')) {
          problems.push(`button without a border: "${el.textContent.trim().slice(0, 30)}"`);
        }
      }
    }
    return [...new Set(problems)].slice(0, 6);
  });
}

/** On a phone: no sideways scrolling, and nothing to tap under 32 px. */
async function phoneProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`scrolls sideways: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), [role=switch]')) {
      if (el.closest('.mat-mdc-slide-toggle, .mat-mdc-checkbox')) continue; // Material's own touch targets
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      if (rect.height < 32 || rect.width < 32) {
        problems.push(`small target ${Math.round(rect.width)}×${Math.round(rect.height)}: "${(el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 24)}"`);
      }
    }
    return [...new Set(problems)].slice(0, 6);
  });
}

const stored = (page) =>
  page.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
  }));

// ── The run ─────────────────────────────────────────────────────────────────

await mongoose.connect(uri);
const db = mongoose.connection.db;
const { ObjectId } = mongoose.Types;
const made = { partners: [], users: [] };
/** The university this run gives the partner: staged, never a real one. */
const staged = { schools: [], faculties: [], departments: [], students: [], lecturers: [] };
let browser;

/** A university with a faculty, a department, one student and one member of staff. */
async function stageUniversity(name, partnerId) {
  const now = new Date();
  const tag = `${STAMP}${staged.schools.length + 1}`.toUpperCase();
  const school = { _id: new ObjectId(), name, acronym: `PC${tag.slice(-4)}`, isActive: true, partner: partnerId, createdAt: now, updatedAt: now };
  await db.collection('schools').insertOne(school);
  staged.schools.push(school._id);
  const facultyId = new ObjectId();
  await db.collection('faculties').insertOne({ _id: facultyId, name: `Faculty of Staging ${tag}`, school: school._id, createdAt: now, updatedAt: now });
  staged.faculties.push(facultyId);
  const departmentId = new ObjectId();
  await db.collection('departments').insertOne({ _id: departmentId, name: `Department of Staging ${tag}`, faculty: facultyId, levelCount: 4, createdAt: now, updatedAt: now });
  staged.departments.push(departmentId);
  const studentId = new ObjectId();
  await db.collection('students').insertOne({
    _id: studentId, firstname: 'Ada', lastname: 'Staged', email: `pc.student.${tag.toLowerCase()}@${DOMAIN}`, registrationNumber: `PC${tag}`,
    school: school._id, faculty: facultyId, department: departmentId, level: '100', admissionYear: 2025, accountType: 'STUDENT',
    emailVerified: true, isActive: true, refreshTokens: [], createdAt: now, updatedAt: now,
  });
  staged.students.push(studentId);
  const lecturerId = new ObjectId();
  await db.collection('lecturers').insertOne({
    _id: lecturerId, firstname: 'Obi', lastname: 'Staged', email: `pc.staff.${tag.toLowerCase()}@${DOMAIN}`, school: school._id,
    faculty: facultyId, department: departmentId, role: 'LECTURER', otherRoles: [], accessLevel: 'LECTURER', accountType: 'LECTURER',
    emailVerified: true, isActive: true, refreshTokens: [], createdAt: now, updatedAt: now,
  });
  staged.lecturers.push(lecturerId);
  return school;
}

try {
  const adminSession = await call('POST', '/auth/admins/login', { body: { email: ADMIN, password: ADMIN_PASSWORD } });
  if (adminSession.status >= 300) throw new Error(`admin sign-in → ${adminSession.status} ${adminSession.message}`);
  const admin = adminSession.data.accessToken;

  const acheva = await db.collection('partners').findOne({ isDefault: true });
  if (!acheva) throw new Error("Acheva's own partner is missing: start the API once so its migration runs.");
  // Another partner's university is any of Acheva's own (only read).
  const other = await db.collection('schools').findOne({ partner: acheva._id, closure: null });
  const school = await stageUniversity(`Console Harness University ${STAMP}`, acheva._id);

  // A partner, as Acheva makes one; its owner's invite comes from the log.
  let prefix;
  do {
    prefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
  } while (prefix === 'ACV' || (await db.collection('partners').findOne({ serialPrefix: prefix })));
  let offset = logSize();
  const created = await call('POST', '/partners/admin', {
    token: admin,
    body: {
      name: `Console Partner ${STAMP}`,
      brandName: 'Brightpath',
      slug: `pc-${STAMP}`,
      serialPrefix: prefix,
      teamEmailDomains: [DOMAIN],
      ownerEmail: OWNER,
      achevaNote: 'partner-console-ui harness',
    },
  });
  if (created.status >= 300) throw new Error(`create partner → ${created.status} ${created.message}`);
  const partnerId = created.data.id;
  made.partners.push(new ObjectId(partnerId));
  const ownerLink = await inviteLink(OWNER, offset);
  if (!ownerLink) throw new Error("The owner's invite link is not in the API log (EMAIL_DELIVERY=log?).");

  const ceiling = await call('PUT', `/partners/admin/${partnerId}/features`, {
    token: admin,
    body: { allowed: ['messaging', 'transcripts', 'dues', 'school-fees', 'results-hold', 'payment-deadlines'], required: ['messaging'] },
  });
  if (ceiling.status >= 300) throw new Error(`features ceiling → ${ceiling.status} ${ceiling.message}`);
  const assigned = await call('POST', `/partners/admin/${partnerId}/universities`, { token: admin, body: { schoolId: String(school._id) } });
  if (assigned.status >= 300) throw new Error(`lend a university → ${assigned.status} ${assigned.message}`);

  browser = await chromium.launch();

  // ── An invite that cannot be used ─────────────────────────────────────────
  const stranger = await newBrowser(browser);
  const sp = await newPage(stranger, 'stranger');
  await open(sp, '/dashboard', sp.getByRole('heading', { name: 'Partner sign in' }));
  check('signed out, the console opens on sign-in', new URL(sp.url()).pathname === '/login');
  const signInRules = await houseRules(sp);
  check('sign-in: house rules', signInRules.length === 0, signInRules.join('; '));
  const lookupsBefore = seen.filter((r) => r.url.includes('/auth/partners/invite')).length;
  await open(sp, `/register#token=short&email=${encodeURIComponent(OWNER)}`, sp.getByRole('heading', { name: 'This invite cannot be used' }));
  check(
    'a malformed invite token is refused without asking the API',
    seen.filter((r) => r.url.includes('/auth/partners/invite')).length === lookupsBefore,
  );
  // A link differing only after the # would not reload the page: start a fresh document.
  await sp.goto('about:blank');
  const unknownLookups = seen.filter((r) => r.url.includes('/auth/partners/invite')).length;
  await open(sp, `/register#token=${'A'.repeat(43)}&email=${encodeURIComponent(OWNER)}`, sp.getByRole('heading', { name: 'This invite cannot be used' }));
  check(
    'a well-formed token the API does not know is refused, and leaves the address',
    seen.filter((r) => r.url.includes('/auth/partners/invite')).length === unknownLookups + 1 && !sp.url().includes('token='),
    sp.url(),
  );
  await stranger.close();

  // ── The owner joins ───────────────────────────────────────────────────────
  const desk = await newBrowser(browser);
  const page = await newPage(desk, 'owner');
  const invite = forApp(ownerLink);
  await page.goto(invite.url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByRole('heading', { name: 'Brightpath' }).waitFor({ timeout: 60_000 });
  check('the invite opens on the partner’s name', true);
  check('the token leaves the address bar at once', !page.url().includes('token=') && !page.url().includes(invite.token));
  const kept = await stored(page);
  check('the token is not kept in the browser', !JSON.stringify(kept).includes(invite.token));
  const lookup = seen.find((r) => r.url.includes('/auth/partners/invite'));
  check('the invite is looked up by POST, never in an address', lookup?.method === 'POST' && !lookup.url.includes(invite.token));
  check('the page names the email the invite is for', (await page.locator('.register-email').innerText()).trim() === OWNER);
  const inviteRules = await houseRules(page);
  check('joining: house rules', inviteRules.length === 0, inviteRules.join('; '));

  await page.locator('input[formcontrolname="firstname"]').fill('Ada');
  await page.locator('input[formcontrolname="lastname"]').fill('Okafor');
  await page.locator('input[formcontrolname="password"]').fill('weakpass');
  await page.locator('input[formcontrolname="confirmPassword"]').fill('weakpass');
  const registersBefore = seen.filter((r) => r.url.includes('/auth/partners/register')).length;
  await page.getByRole('button', { name: /^Join Brightpath/ }).click();
  await sleep(600);
  check(
    'a weak password is not sent',
    seen.filter((r) => r.url.includes('/auth/partners/register')).length === registersBefore && page.url().includes('/register'),
  );
  check('the list says what the password still needs', (await page.locator('.pw-rules li:not(.pw-rules__met)').count()) >= 2);
  await page.locator('input[formcontrolname="password"]').fill(PASSWORD);
  check('a strong password meets every rule', (await page.locator('.pw-rules li:not(.pw-rules__met)').count()) === 0);
  await page.locator('input[formcontrolname="confirmPassword"]').fill(`${PASSWORD}x`);
  await page.getByRole('button', { name: /^Join Brightpath/ }).click();
  await page.getByText('The two passwords are not the same.').waitFor({ timeout: 10_000 });
  check('two different passwords are caught', true);
  await page.locator('input[formcontrolname="confirmPassword"]').fill(PASSWORD);
  await page.getByRole('button', { name: /^Join Brightpath/ }).click();
  await page.waitForURL(/\/dashboard$/, { timeout: 60_000 });
  check('joining signs the owner in, with no code on the browser that proved the email', true);
  const ownerUser = await db.collection('partnerusers').findOne({ email: OWNER });
  if (ownerUser) made.users.push(ownerUser._id);

  // ── Dashboard ─────────────────────────────────────────────────────────────
  await page.getByRole('heading', { name: /Ada/ }).waitFor({ timeout: 60_000 });
  check('the shell names the partner', (await page.locator('.shell__partner').innerText()).trim() === 'Brightpath');
  check('the status says it is being set up', /Setting up/.test(await page.locator('.shell__where .pt-chip').innerText()));
  check('the owner is shown as an owner', /Owner/.test(await page.locator('.shell__role').innerText()));
  await page.getByRole('heading', { name: 'Getting ready' }).waitFor();
  const steps = await page.locator('.db__step').count();
  check('Getting ready lists the steps', steps >= 6, `${steps} steps`);
  check('steps that are yours link to where they are done', (await page.getByRole('link', { name: 'Do it' }).count()) >= 1);
  check('one university is counted', /^1$/.test((await page.locator('.db__total .db__value').first().innerText()).trim()));
  let rules = await houseRules(page);
  check('dashboard: house rules (weight, colour, borders)', rules.length === 0, rules.join('; '));
  await shot(page, 'desktop-dashboard');

  // ── Branding ──────────────────────────────────────────────────────────────
  await page.getByRole('link', { name: 'Branding', exact: true }).click();
  await page.getByRole('heading', { name: 'Branding' }).waitFor();
  const nameBox = page.locator('input[formcontrolname="name"]');
  await nameBox.waitFor();
  await nameBox.fill('');
  await nameBox.pressSequentially('Brightpath <Learning>');
  check('markup characters are dropped as they are typed', (await nameBox.inputValue()) === 'Brightpath Learning', await nameBox.inputValue());
  check('a hint says why', await page.locator('.acv-input-hint').first().isVisible().catch(() => false));
  await page.locator('input[formcontrolname="shortName"]').fill('Brightpath');
  // The colour boxes bind formControlName as a property, so they carry no attribute.
  const primary = page.locator('input.br__hex').first();
  await primary.fill('#ffff00');
  await page.getByText('Cannot be used').first().waitFor({ timeout: 10_000 });
  const save = page.getByRole('button', { name: 'Save brand' });
  check('a main colour white text cannot be read on is refused', await save.isDisabled());
  const use = page.getByRole('button', { name: /^Use #/ }).first();
  const suggestion = ((await use.innerText()).match(/#[0-9a-fA-F]{6}/) ?? [''])[0].toLowerCase();
  await use.click();
  check('"Use" puts the suggested colour in', (await primary.inputValue()).toLowerCase() === suggestion, `${await primary.inputValue()} vs ${suggestion}`);
  check('the refusal goes', await gone(page.getByText('Cannot be used')));
  const terms = page.locator('input[formcontrolname="termsUrl"]');
  await terms.fill('http://brightpath.example/terms');
  await terms.blur();
  await page.getByText('Use a full https:// address, or leave it empty.').first().waitFor({ timeout: 10_000 });
  check('a terms link that is not https is refused', true);
  await terms.fill('https://brightpath.example/terms');
  await page.locator('input[formcontrolname="supportEmail"]').fill(`help@${DOMAIN}`);
  const patched = answer(page, 'PATCH', '/partners/me/branding');
  await save.click();
  const patchedRes = await patched;
  check('the brand saves', patchedRes.status() === 200, `${patchedRes.status()}`);
  await page.getByText(/Last saved/).waitFor({ timeout: 15_000 });
  const ownerToken = (await stored(page)).local['acheva-partner-token'];
  const brand = await call('GET', '/partners/me/branding', { token: ownerToken });
  check(
    'the API holds what was saved',
    brand.data?.name === 'Brightpath Learning' && brand.data?.primary?.toLowerCase() === suggestion && brand.data?.termsUrl === 'https://brightpath.example/terms',
    JSON.stringify({ name: brand.data?.name, primary: brand.data?.primary, terms: brand.data?.termsUrl }),
  );

  // Pictures: a logo, then what is refused.
  const logoPng = await sharp({ create: { width: 640, height: 160, channels: 4, background: '#1b5fa8' } }).png().toBuffer();
  const widePng = await sharp({ create: { width: 600, height: 300, channels: 4, background: '#1b5fa8' } }).png().toBuffer();
  const logoSlot = page.locator('.br__image').nth(0);
  const iconSlot = page.locator('.br__image').nth(2);
  const uploaded = answer(page, 'POST', '/partners/me/branding/logo');
  await logoSlot.locator('input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logoPng });
  check('a logo uploads', (await uploaded).status() === 201);
  const thumb = logoSlot.locator('.br__thumb img');
  await thumb.waitFor({ timeout: 15_000 });
  await page.waitForFunction((el) => el.complete && el.naturalWidth > 0, await thumb.elementHandle(), { timeout: 15_000 });
  check('the logo is shown from the API', (await thumb.getAttribute('src'))?.startsWith(`${DEV_API}/branding/assets/`));
  check('the size it was stored at is shown', /640 × 160/.test(await logoSlot.innerText()));
  await dismissToasts(page);
  const iconRefused = answer(page, 'POST', '/partners/me/branding/icon');
  await iconSlot.locator('input[type=file]').setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: widePng });
  check('an icon that is not square is refused', (await iconRefused).status() === 400);
  check('…saying why', /square/i.test(await toastText(page)));
  await dismissToasts(page);
  const fakeRefused = answer(page, 'POST', '/partners/me/branding/icon');
  await iconSlot.locator('input[type=file]').setInputFiles({ name: 'icon.png', mimeType: 'image/png', buffer: Buffer.from('<svg onload=alert(1)>not a picture</svg>') });
  check('a file that only claims to be a picture is refused', (await fakeRefused).status() === 400);
  await dismissToasts(page);
  const uploadsBefore = seen.filter((r) => r.method === 'POST' && r.url.includes('/partners/me/branding/')).length;
  await iconSlot.locator('input[type=file]').setInputFiles({ name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(2.5 * 1024 * 1024, 1) });
  check('a picture over 2 MB is refused before it is sent', /2 MB/.test(await toastText(page)));
  check(
    '…and never sent',
    seen.filter((r) => r.method === 'POST' && r.url.includes('/partners/me/branding/')).length === uploadsBefore,
  );
  await dismissToasts(page);
  rules = await houseRules(page);
  check('branding: house rules', rules.length === 0, rules.join('; '));
  await shot(page, 'desktop-branding');

  // Two tabs: the second save meets the first.
  const tab2 = await newPage(desk, 'owner-tab-2');
  await open(tab2, '/branding', tab2.locator('input[formcontrolname="shortName"]'));
  await page.locator('input[formcontrolname="shortName"]').fill('BP One');
  const first = answer(page, 'PATCH', '/partners/me/branding');
  await save.click();
  check('the first tab saves', (await first).status() === 200);
  await tab2.locator('input[formcontrolname="shortName"]').fill('BP Two');
  const second = answer(tab2, 'PATCH', '/partners/me/branding');
  await tab2.getByRole('button', { name: 'Save brand' }).click();
  const secondRes = await second;
  check('the second tab’s save is refused: the brand changed under it', secondRes.status() === 409);
  await tab2.getByText('Someone changed the brand after you opened this page.').waitFor({ timeout: 10_000 });
  check('…and it says so, and Save waits', await tab2.getByRole('button', { name: 'Save brand' }).isDisabled());
  await tab2.getByRole('button', { name: 'Reload' }).click();
  await tab2.waitForFunction(() => document.querySelector('input[formcontrolname="shortName"]')?.value === 'BP One', null, { timeout: 15_000 });
  check('Reload shows the other tab’s change', true);
  await tab2.close();

  // ── Universities and features ─────────────────────────────────────────────
  await page.getByRole('link', { name: 'Universities', exact: true }).click();
  await page.getByRole('heading', { name: 'Universities' }).waitFor();
  await page.getByRole('link', { name: school.name }).first().click();
  await page.waitForURL(new RegExp(`/universities/${school._id}$`), { timeout: 30_000 });
  await page.getByRole('heading', { name: school.name }).waitFor();
  const messages = page.getByRole('switch', { name: 'Messages' });
  const fees = page.getByRole('switch', { name: 'School fees' });
  const held = page.getByRole('switch', { name: 'Results held until fees are paid' });
  check('each switch is named for its feature', (await fees.count()) === 1 && (await held.count()) === 1);
  check('a feature Acheva requires is locked on', (await messages.isDisabled()) && (await messages.getAttribute('aria-checked')) === 'true');
  check('everything Acheva allows starts on', (await fees.getAttribute('aria-checked')) === 'true' && (await held.getAttribute('aria-checked')) === 'true');
  check('what is not in the plan is listed apart', /Not in your plan/.test(await page.locator('.uv__more summary').innerText()));
  await fees.click();
  await page.locator('.pt-dialog').waitFor();
  check(
    'switching off what another needs asks first, naming it',
    await within(page.locator('.pt-dialog', { hasText: 'Results held until fees are paid needs it' })),
    (await page.locator('.pt-dialog').innerText()).replace(/\s+/g, ' '),
  );
  await page.locator('.pt-dialog').getByRole('button', { name: 'Cancel' }).click();
  await page.locator('.pt-dialog').waitFor({ state: 'detached' });
  check('Cancel leaves the switch on', (await fees.getAttribute('aria-checked')) === 'true');
  await fees.click();
  await page.locator('.pt-dialog').getByRole('button', { name: 'Switch off' }).click();
  await page.locator('.pt-dialog').waitFor({ state: 'detached' });
  check('confirming switches off both', (await fees.getAttribute('aria-checked')) === 'false' && (await held.getAttribute('aria-checked')) === 'false');
  check('what needs it cannot come back on alone', (await held.isDisabled()) && /School fees/.test(await page.locator('.uv__row', { has: held }).innerText()));
  const putFeatures = answer(page, 'PUT', `/partners/me/universities/${school._id}/features`);
  await page.getByRole('button', { name: 'Save features' }).click();
  check('the features save', (await putFeatures).status() === 200);
  const afterSave = await db.collection('schools').findOne({ _id: school._id });
  check(
    'the university holds the choice',
    JSON.stringify(afterSave.features) === JSON.stringify(['messaging', 'transcripts', 'dues', 'payment-deadlines']),
    JSON.stringify(afterSave.features),
  );
  rules = await houseRules(page);
  check('university: house rules', rules.length === 0, rules.join('; '));
  await shot(page, 'desktop-university');
  const idRequestsBefore = seen.length;
  await open(page, '/universities/not-an-id', page.getByText('This university could not be opened'));
  check(
    'an id that is not one is refused without asking the API',
    !seen.slice(idRequestsBefore).some((r) => r.url.startsWith(`${DEV_API}/`) && r.url.includes('not-an-id')),
  );
  if (other) {
    await open(page, `/universities/${other._id}`, page.getByText('This university could not be opened'));
    check('another partner’s university does not open', true);
  }

  // ── Team ──────────────────────────────────────────────────────────────────
  await open(page, '/team', page.getByRole('heading', { name: 'Invite someone' }));
  check('1 place of the team’s used', /1 of 25 places used/.test(await page.locator('.tm__invite').innerText()));
  const emailBox = page.locator('.tm__invite input[formcontrolname="email"]');
  await emailBox.fill(`outsider.${STAMP}@gmail.com`);
  await page.getByRole('button', { name: 'Send invite' }).click();
  check('an address outside the team’s domains is refused, naming them', new RegExp(`@${escapeRe(DOMAIN)}`).test(await toastText(page)));
  await dismissToasts(page);
  offset = logSize();
  await emailBox.fill(MEMBER);
  const invited = answer(page, 'POST', '/partners/me/team/invites');
  await page.getByRole('button', { name: 'Send invite' }).click();
  check('a member is invited', (await invited).status() === 201);
  const memberLink = await inviteLink(MEMBER, offset);
  check('…and their link is sent', !!memberLink);
  await page.locator('tr', { hasText: MEMBER }).waitFor();
  await emailBox.fill(SPARE);
  await page.getByRole('checkbox', { name: 'As an owner' }).check();
  await page.getByRole('button', { name: 'Send invite' }).click();
  await page.locator('tr', { hasText: SPARE }).waitFor();
  check('an owner’s invite says Owner', /Owner/.test(await page.locator('tr', { hasText: SPARE }).innerText()));
  check('invites count against the places', /3 of 25 places used/.test(await page.locator('.tm__invite').innerText()));
  await dismissToasts(page);
  await page.locator('tr', { hasText: SPARE }).getByRole('button', { name: /Withdraw/ }).click();
  await page.locator('.pt-dialog').getByRole('button', { name: /Withdraw/ }).click();
  await page.locator('tr', { hasText: SPARE }).waitFor({ state: 'detached', timeout: 15_000 });
  check('a withdrawn invite goes', (await db.collection('partnerinvites').countDocuments({ email: SPARE, usedAt: null, withdrawnAt: null })) === 0);
  rules = await houseRules(page);
  check('team: house rules', rules.length === 0, rules.join('; '));
  await shot(page, 'desktop-team');

  // ── A member: everything read-only ────────────────────────────────────────
  const memberCtx = await newBrowser(browser);
  const mp = await newPage(memberCtx, 'member');
  if (memberLink) {
    await mp.goto(forApp(memberLink).url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
    await mp.getByRole('heading', { name: 'Brightpath' }).waitFor({ timeout: 60_000 });
    await mp.locator('input[formcontrolname="firstname"]').fill('Bayo');
    await mp.locator('input[formcontrolname="lastname"]').fill('Eze');
    await mp.locator('input[formcontrolname="password"]').fill(MEMBER_PASSWORD);
    await mp.locator('input[formcontrolname="confirmPassword"]').fill(MEMBER_PASSWORD);
    await mp.getByRole('button', { name: /^Join Brightpath/ }).click();
    await mp.waitForURL(/\/dashboard$/, { timeout: 60_000 });
    const memberUser = await db.collection('partnerusers').findOne({ email: MEMBER });
    if (memberUser) made.users.push(memberUser._id);
    check('the member joins', !!memberUser);
    check('the shell says Member', /Member/.test(await mp.locator('.shell__role').innerText()));
    await open(mp, '/branding', mp.getByText('Only an owner of your organisation can change the brand.'));
    check('a member’s brand form is read-only', (await mp.locator('input[formcontrolname="name"]').isDisabled()) && (await mp.getByRole('button', { name: 'Save brand' }).count()) === 0);
    check('a member cannot upload', (await mp.getByRole('button', { name: /Upload|Replace/ }).count()) === 0);
    await open(mp, `/universities/${school._id}`, mp.getByText('Only an owner of your organisation can switch features.'));
    check('a member’s switches are read-only', await mp.getByRole('switch', { name: 'Departmental dues' }).isDisabled());
    await open(mp, '/team', mp.getByRole('heading', { name: 'Team' }));
    await mp.locator('tr', { hasText: OWNER }).waitFor();
    check('a member has no invite form and no team actions', (await mp.getByRole('heading', { name: 'Invite someone' }).count()) === 0 && (await mp.getByRole('button', { name: /Switch off|Make owner/ }).count()) === 0);

    // A member who edits what the browser holds gets nothing more.
    await mp.evaluate(() => {
      const account = JSON.parse(localStorage.getItem('acheva-partner-account'));
      localStorage.setItem('acheva-partner-account', JSON.stringify({ ...account, isOwner: true }));
    });
    const reread = answer(mp, 'GET', '/auth/partners/me');
    await open(mp, '/branding', mp.getByRole('heading', { name: 'Branding' }));
    await reread;
    await mp.getByText('Only an owner of your organisation can change the brand.').waitFor({ timeout: 15_000 });
    check('a forged owner flag is put right from the API', JSON.parse((await stored(mp)).local['acheva-partner-account']).isOwner === false);
    check('…and the form locks again', await mp.locator('input[formcontrolname="name"]').isDisabled());
    const memberToken = (await stored(mp)).local['acheva-partner-token'];
    const forged = await call('PATCH', '/partners/me/branding', { token: memberToken, body: { version: brand.data?.version ?? 0, name: 'Hijacked' } });
    check('the API refuses the member’s change anyway', forged.status === 403, `${forged.status}`);
    check('…and the brand is untouched', (await call('GET', '/partners/me/branding', { token: ownerToken })).data?.name === 'Brightpath Learning');
  }

  // The owner switches the member off: their open console ends.
  await open(page, '/team', page.locator('tr', { hasText: MEMBER }));
  await page.locator('tr', { hasText: MEMBER }).getByRole('button', { name: 'Switch off' }).click();
  await page.locator('.pt-dialog').getByRole('button', { name: 'Switch off' }).click();
  await page.locator('tr', { hasText: MEMBER }).getByText('Switched off').waitFor({ timeout: 15_000 });
  check('the owner switches the member off', true);
  if (memberLink) {
    await mp.getByRole('link', { name: 'Universities', exact: true }).click();
    await mp.waitForURL(/\/login$/, { timeout: 30_000 });
    check('the member’s open console signs out on its next request', /Your session ended/.test(await mp.locator('.login-notice').innerText()));
    check('…and keeps no session', !(await stored(mp)).local['acheva-partner-token']);
    check('…but keeps the device key', !!(await stored(mp)).local['acheva-device-key']);
    await mp.locator('input[formcontrolname="email"]').fill(MEMBER);
    await mp.locator('input[formcontrolname="password"]').fill(MEMBER_PASSWORD);
    await mp.getByRole('button', { name: /Sign in/ }).click();
    check('a switched-off member cannot sign back in', /switched off/i.test(await toastText(mp)));
  }
  await memberCtx.close();

  // ── Activity ──────────────────────────────────────────────────────────────
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await page.getByRole('heading', { name: 'Activity' }).waitFor();
  await page.locator('.al__who').first().waitFor({ timeout: 30_000 });
  const everyone = await page.locator('.al__who').allInnerTexts();
  check('the log shows the team’s work', everyone.some((who) => /Ada Okafor/.test(who)));
  check('…and Acheva’s, marked as Acheva', everyone.some((who) => who.trim() === 'Acheva'));
  const rowsAre = (wanted) =>
    page
      .waitForFunction(
        (who) => {
          const rows = [...document.querySelectorAll('.al__who')].map((el) => el.textContent.trim());
          return rows.length > 0 && rows.every((name) => (who === 'Acheva' ? name === 'Acheva' : name !== 'Acheva'));
        },
        wanted,
        { timeout: 15_000 },
      )
      .then(() => true)
      .catch(() => false);
  await page.getByRole('button', { name: 'Acheva', exact: true }).click();
  check('the Acheva filter shows only Acheva', await rowsAre('Acheva'), (await page.locator('.al__who').allInnerTexts()).join(', '));
  await page.getByRole('button', { name: 'Your team', exact: true }).click();
  check('the team filter leaves Acheva out', await rowsAre('team'), (await page.locator('.al__who').allInnerTexts()).join(', '));
  rules = await houseRules(page);
  check('activity: house rules', rules.length === 0, rules.join('; '));

  // ── A phone, signed in before the password changes ────────────────────────
  const phone = await newBrowser(browser, { width: 390, height: 844 }, true);
  const pp = await newPage(phone, 'owner-phone');
  await open(pp, '/login', pp.locator('input[formcontrolname="email"]'));
  await pp.locator('input[formcontrolname="email"]').fill(OWNER);
  await pp.locator('input[formcontrolname="password"]').fill(PASSWORD);
  await pp.getByRole('button', { name: /Sign in/ }).click();
  await pp.waitForURL(/\/dashboard$/, { timeout: 60_000 });
  check('the phone has tabs', (await pp.locator('.tabs__tab').count()) === 5);
  for (const [path, name, ready] of [
    ['/dashboard', 'phone-dashboard', pp.getByRole('heading', { name: 'Getting ready' })],
    ['/branding', 'phone-branding', pp.locator('input[formcontrolname="name"]')],
    ['/universities', 'phone-universities', pp.getByText(school.name).first()],
    [`/universities/${school._id}`, 'phone-university', pp.getByRole('switch', { name: 'Messages' })],
    ['/team', 'phone-team', pp.getByText(OWNER).first()],
    ['/activity', 'phone-activity', pp.locator('.al__who').first()],
    ['/account', 'phone-account', pp.getByRole('button', { name: 'Change password' })],
  ]) {
    await open(pp, path, ready);
    await pp.waitForTimeout(300);
    const problems = await phoneProblems(pp);
    check(`phone ${path}: no sideways scroll, nothing too small to tap`, problems.length === 0, problems.join('; '));
    await shot(pp, name);
  }
  await open(pp, `/universities/${school._id}`, pp.getByRole('button', { name: 'Back to universities' }));
  await pp.getByRole('button', { name: 'Back to universities' }).click();
  await pp.waitForURL(/\/universities$/);
  check('the phone’s back arrow goes back to the list', true);
  await pp.locator('.tabs__tab', { hasText: 'More' }).click();
  await pp.getByRole('button', { name: 'My account' }).waitFor();
  check('More holds Activity, My account and Sign out', (await pp.getByRole('button', { name: 'Activity' }).count()) === 1 && (await pp.getByRole('button', { name: 'Sign out' }).count()) === 1);
  await pp.getByRole('button', { name: 'Activity' }).click();
  await pp.waitForURL(/\/activity$/);
  check('a row in More opens its page', true);

  // ── My account ────────────────────────────────────────────────────────────
  await open(page, '/account', page.getByRole('heading', { name: 'My account' }));
  check('the account names who is signed in', (await page.locator('.pt-dl').innerText()).includes(OWNER));
  await page.locator('.dv-row').first().waitFor({ timeout: 15_000 });
  check('the devices list marks this browser', (await page.locator('.dv-row--current').count()) === 1);
  check('…and lists the phone', (await page.locator('.dv-row').count()) >= 2);
  const current = page.locator('input[formcontrolname="currentPassword"]');
  const fresh = page.locator('input[formcontrolname="password"]');
  const again = page.locator('input[formcontrolname="confirmPassword"]');
  await current.fill('Not-The-Password-1!');
  await fresh.fill(NEW_PASSWORD);
  await again.fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Change password' }).click();
  check('a wrong current password is refused', /password/i.test(await toastText(page)));
  await dismissToasts(page);
  await current.fill(PASSWORD);
  const changed = answer(page, 'PATCH', '/auth/partners/password');
  await page.getByRole('button', { name: 'Change password' }).click();
  check('the password changes', (await changed).status() === 200);
  check('…saying the other browsers are signed out', /signed out/.test(await toastText(page)));
  await dismissToasts(page);
  const oldRefused = await call('POST', '/auth/partners/login', { body: { email: OWNER, password: PASSWORD, deviceKey: 'k'.repeat(43) } });
  check('the old password no longer signs in', oldRefused.status === 400 || oldRefused.status === 401, `${oldRefused.status}`);
  await open(page, '/dashboard', page.getByRole('heading', { name: /Ada/ }));
  check('this browser stays signed in', new URL(page.url()).pathname === '/dashboard');
  await pp.getByRole('link', { name: 'Universities', exact: true }).click().catch(async () => pp.goto(`${APP}/universities`));
  await pp.waitForURL(/\/login$/, { timeout: 30_000 });
  check('the phone, signed in before, is signed out', true);
  await phone.close();
  rules = await houseRules(page);
  check('account: house rules', rules.length === 0, rules.join('; '));

  // ── Signing out, idling ───────────────────────────────────────────────────
  const tab3 = await newPage(desk, 'owner-tab-3');
  await open(tab3, '/team', tab3.getByRole('heading', { name: 'Team' }));
  await page.locator('.shell__logout').click();
  await page.waitForURL(/\/login$/);
  await tab3.waitForURL(/\/login$/, { timeout: 15_000 });
  check('signing out in one tab signs out the others', true);
  const afterOut = await stored(page);
  check('signing out clears the session but keeps the device key', !afterOut.local['acheva-partner-token'] && !afterOut.local['acheva-partner-refresh'] && !!afterOut.local['acheva-device-key']);
  await tab3.close();

  await page.locator('input[formcontrolname="email"]').fill(OWNER);
  await page.locator('input[formcontrolname="password"]').fill('Wrong-Password-1!');
  await page.getByRole('button', { name: /Sign in/ }).click();
  check('a wrong password says so, and no more', (await toastText(page)) .startsWith('Incorrect email or password.'));
  check('…and the password box is emptied', (await page.locator('input[formcontrolname="password"]').inputValue()) === '');
  await dismissToasts(page);
  await page.locator('input[formcontrolname="password"]').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: /Sign in/ }).click();
  await page.waitForURL(/\/dashboard$/, { timeout: 60_000 });
  check('the new password signs in', true);
  await page.evaluate(() => localStorage.setItem('acheva-partner-active-at', String(Date.now() - 31 * 60 * 1000)));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForURL(/\/login$/, { timeout: 30_000 });
  check('30 idle minutes sign the console out', /30 minutes/.test(await page.locator('.login-notice').innerText()));

  // ── Forgot password: a link by email ──────────────────────────────────────
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await page.waitForURL(/\/forgot-password$/, { timeout: 30_000 });
  await page.getByRole('heading', { name: 'Forgot your password?' }).waitFor({ timeout: 30_000 });
  check('sign-in links to "Forgot password?"', true);
  rules = await houseRules(page);
  check('forgot password: house rules', rules.length === 0, rules.join('; '));
  await shot(page, 'forgot-password');
  const resetOffset = logSize();
  const unknownEmail = `nobody.${STAMP}@example.com`;
  const requested = page.locator('[data-testid="reset-requested"]');
  await page.locator('input[formcontrolname="email"]').fill(unknownEmail);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await requested.waitFor({ timeout: 30_000 });
  const unknownAnswer = (await requested.locator('.login-notice').innerText()).trim();
  check(
    'an address with no account is told a link is on its way',
    unknownAnswer === 'If that address has a partner account, a link to reset its password is on its way. It works for 30 minutes.',
    unknownAnswer,
  );
  await page.getByRole('button', { name: 'Use another address' }).click();
  await page.locator('input[formcontrolname="email"]').waitFor({ timeout: 10_000 });
  check('"Use another address" brings the form back', true);
  // Typed in capitals: the page sends the address as the account stores it.
  await page.locator('input[formcontrolname="email"]').fill(OWNER.toUpperCase());
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await requested.waitFor({ timeout: 30_000 });
  const ownerAnswer = (await requested.locator('.login-notice').innerText()).trim();
  check('…and the owner reads exactly the same, so the page confirms no account', ownerAnswer === unknownAnswer, ownerAnswer);
  const resetUrl = await resetLink(OWNER, resetOffset);
  check('the owner is emailed a link', !!resetUrl);
  if (!resetUrl) throw new Error("The owner's reset link is not in the API log (EMAIL_DELIVERY=log?).");
  check('…and the address with no account is emailed nothing', !(await resetLink(unknownEmail, resetOffset, { wait: false })));
  const reset = forApp(resetUrl);
  const emailed = new URL(resetUrl);
  check(
    'the token rides after the #, never in the path or the query',
    /^[A-Za-z0-9_-]{43}$/.test(reset.token ?? '') && emailed.search === '' && !emailed.pathname.includes(reset.token),
  );
  await page.goto(reset.url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByRole('heading', { name: 'Choose a new password' }).waitFor({ timeout: 60_000 });
  check('the link opens "Choose a new password" for the owner', (await page.locator('.register-email').innerText()).trim() === OWNER);
  check('…and the token leaves the address bar at once', !page.url().includes(reset.token) && new URL(page.url()).hash === '');
  check('…is kept in no storage', !JSON.stringify(await stored(page)).includes(reset.token));
  check('…and is in no request’s address', !seen.some((r) => r.url.startsWith(`${DEV_API}/`) && r.url.includes(reset.token)));
  rules = await houseRules(page);
  check('reset password: house rules', rules.length === 0, rules.join('; '));
  await shot(page, 'reset-password');
  const resetPosts = () => seen.filter((r) => r.method === 'POST' && new URL(r.url).pathname === '/auth/partners/reset-password').length;
  const chosen = page.locator('input[formcontrolname="password"]');
  const chosenAgain = page.locator('input[formcontrolname="confirmPassword"]');
  await chosen.fill('short1!');
  await chosenAgain.fill('short1!');
  await page.getByRole('button', { name: 'Change my password' }).click();
  check('a weak password shows the rules it misses', (await page.locator('#password-rules li:not(.pw-rules__met)').count()) > 0);
  await chosen.fill(RESET_PASSWORD);
  await chosenAgain.fill(`${RESET_PASSWORD}x`);
  await page.getByRole('button', { name: 'Change my password' }).click();
  check('two different passwords are caught on the page', await within(page.getByText('The two passwords are not the same.'), 5_000));
  await chosenAgain.fill(RESET_PASSWORD);
  const resetAnswer = page.waitForResponse(
    (res) => res.request().method() === 'POST' && new URL(res.url()).pathname === '/auth/partners/reset-password',
    { timeout: 60_000 },
  );
  resetAnswer.catch(() => undefined);
  await page.getByRole('button', { name: 'Change my password' }).click();
  check('the new password is saved', (await resetAnswer).status() === 200);
  check('…in one request: the weak and the mismatched tries sent nothing', resetPosts() === 1, `${resetPosts()} requests`);
  await page.waitForURL(/\/login$/, { timeout: 30_000 });
  const resetNotice = (await page.locator('.login-notice').innerText()).trim();
  check(
    '…and sign-in says what happened',
    resetNotice === 'Your password has been changed. Sign in with it now. Every browser that was signed in has been signed out.',
    resetNotice,
  );
  const beforeReset = await call('POST', '/auth/partners/login', { body: { email: OWNER, password: NEW_PASSWORD, deviceKey: 'k'.repeat(43) } });
  check('the password before the reset no longer signs in', beforeReset.status === 400 || beforeReset.status === 401, `${beforeReset.status}`);
  await page.locator('input[formcontrolname="email"]').fill(OWNER);
  await page.locator('input[formcontrolname="password"]').fill(RESET_PASSWORD);
  await page.getByRole('button', { name: /Sign in/ }).click();
  await page.waitForURL(/\/dashboard$/, { timeout: 60_000 });
  check('the password chosen from the link signs in', true);
  await open(page, '/activity', page.locator('.al__row').first());
  check(
    'the reset is on the activity page',
    await within(page.locator('.al__what', { hasText: 'reset their password from an emailed link' }), 15_000),
  );
  await page.locator('.shell__logout').click();
  await page.waitForURL(/\/login$/);

  const again2 = await newBrowser(browser);
  const ap = await newPage(again2, 'reset-again');
  await ap.goto(reset.url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const spent = ap.locator('[data-testid="reset-problem"]');
  await spent.waitFor({ timeout: 60_000 });
  const spentText = await spent.innerText();
  check(
    'a used link cannot be used again, and says so',
    /This link cannot be used/.test(spentText) && /already been used/.test(spentText),
    spentText.slice(0, 200),
  );
  await again2.close();

  const small = await newBrowser(browser, { width: 390, height: 844 }, true);
  const sm = await newPage(small, 'reset-phone');
  await open(sm, '/forgot-password', sm.getByRole('heading', { name: 'Forgot your password?' }));
  let tiny = await phoneProblems(sm);
  check('forgot password fits a phone', tiny.length === 0, tiny.join('; '));
  await shot(sm, 'phone-forgot-password');
  await open(sm, '/reset-password', sm.locator('[data-testid="reset-problem"]'));
  check('the reset page with no link says the link is not complete', /not complete/.test(await sm.locator('[data-testid="reset-problem"]').innerText()));
  tiny = await phoneProblems(sm);
  check('…and fits a phone', tiny.length === 0, tiny.join('; '));
  await small.close();

  // ── Under the production policy (CSP and Trusted Types) ───────────────────
  if (CSP_APP) {
    const head = await fetch(`${CSP_APP}/dashboard`);
    const policy = head.headers.get('content-security-policy') ?? '';
    check('the served build sends the policy', /require-trusted-types-for 'script'/.test(policy) && /frame-ancestors 'none'/.test(policy));
    const cspCtx = await newBrowser(browser);
    await cspCtx.addInitScript(() => {
      window.__violations = [];
      document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const cp = await newPage(cspCtx, 'csp');
    const cspConsole = [];
    cp.on('console', (msg) => {
      if (/Content Security Policy|Trusted Type|TrustedHTML|TrustedScript/i.test(msg.text())) cspConsole.push(msg.text());
    });
    // Each full load starts a new document whose `__violations` is empty:
    // keep what the last one saw before leaving it.
    const violations = [];
    const keepViolations = async () => {
      violations.push(...(await cp.evaluate(() => window.__violations ?? []).catch(() => [])));
    };
    const visit = async (path, ready) => {
      await keepViolations();
      await cp.goto(`${CSP_APP}${path}`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
      await ready.waitFor({ timeout: 60_000 });
      await cp.waitForTimeout(400);
    };
    await visit('/login', cp.locator('input[formcontrolname="email"]'));
    await cp.locator('input[formcontrolname="email"]').fill(OWNER);
    await cp.locator('input[formcontrolname="password"]').fill('Wrong-Password-1!');
    await cp.getByRole('button', { name: /Sign in/ }).click();
    await toastText(cp);
    await cp.locator('input[formcontrolname="password"]').fill(RESET_PASSWORD);
    await cp.getByRole('button', { name: /Sign in/ }).click();
    await cp.waitForURL(/\/dashboard$/, { timeout: 60_000 });
    await cp.getByRole('heading', { name: 'Getting ready' }).waitFor();
    await cp.getByRole('link', { name: 'Branding', exact: true }).click();
    const cspLogo = cp.locator('.br__image').nth(0).locator('.br__thumb img');
    await cspLogo.waitFor({ timeout: 30_000 });
    await cp.waitForFunction((el) => el.complete && el.naturalWidth > 0, await cspLogo.elementHandle(), { timeout: 15_000 });
    check('under the policy, the brand picture loads from the API', true);
    await cp.getByRole('link', { name: 'Universities', exact: true }).click();
    await cp.getByRole('link', { name: school.name }).first().click();
    await cp.getByRole('switch', { name: 'Departmental dues' }).click();
    await cp.locator('.pt-dialog').waitFor({ timeout: 10_000 }).catch(() => undefined);
    if (await cp.locator('.pt-dialog').count()) await cp.locator('.pt-dialog').getByRole('button', { name: 'Cancel' }).click();
    await cp.getByRole('link', { name: 'Team', exact: true }).click();
    await cp.getByRole('heading', { name: 'Invite someone' }).waitFor();
    await cp.getByRole('link', { name: 'Activity', exact: true }).click();
    await cp.locator('.al__who').first().waitFor();
    await visit('/account', cp.locator('.dv-row').first());
    await cp.locator('.shell__logout').click();
    await cp.waitForURL(/\/login$/);
    // The password pages (2026-12-22), signed out: the forgot form, and a
    // reset link of the right shape that no one issued, so the page asks
    // the API and shows why it cannot be used.
    await visit('/forgot-password', cp.locator('input[formcontrolname="email"]'));
    await visit(`/reset-password#token=${'A'.repeat(43)}`, cp.locator('[data-testid="reset-problem"]'));
    await keepViolations();
    check('no page breaks the Content-Security-Policy or Trusted Types', violations.length === 0 && cspConsole.length === 0, [...violations, ...cspConsole].slice(0, 4).join(' | '));
    await cspCtx.close();
  }

  // ── Acheva pauses the partner: the team is out at once ────────────────────
  const live = await newBrowser(browser);
  const lp = await newPage(live, 'owner-paused');
  await open(lp, '/login', lp.locator('input[formcontrolname="email"]'));
  await lp.locator('input[formcontrolname="email"]').fill(OWNER);
  await lp.locator('input[formcontrolname="password"]').fill(RESET_PASSWORD);
  await lp.getByRole('button', { name: /Sign in/ }).click();
  await lp.waitForURL(/\/dashboard$/, { timeout: 60_000 });
  await lp.getByRole('heading', { name: 'Getting ready' }).waitFor({ timeout: 60_000 });
  const paused = await call('PATCH', `/partners/admin/${partnerId}/status`, { token: admin, body: { status: 'SUSPENDED', reason: 'Harness: paused to check the console.', universities: [{ schoolId: String(school._id), outcome: 'MOVE_TO_ACHEVA' }] } });
  check('Acheva pauses the partner', paused.status === 200, `${paused.status} ${paused.message}`);
  const movedBack = await db.collection('schools').findOne({ _id: school._id });
  check(
    'its university, moved to Acheva on the suspension, stays open',
    String(movedBack?.partner) === String(acheva._id) && movedBack?.isActive !== false && !movedBack?.closure,
    `${movedBack?.partner} ${movedBack?.isActive}`,
  );
  await lp.getByRole('link', { name: 'Team', exact: true }).click();
  await lp.waitForURL(/\/login$/, { timeout: 30_000 });
  const pausedNotice = await lp.locator('.login-notice').innerText();
  check('the open console ends on its next request, saying why', /paused/.test(pausedNotice), pausedNotice.slice(0, 200));
  check("…and the team reads Acheva's reason", pausedNotice.includes("Acheva's reason: Harness: paused to check the console."), pausedNotice.slice(0, 200));
  await lp.locator('input[formcontrolname="email"]').fill(OWNER);
  await lp.locator('input[formcontrolname="password"]').fill(RESET_PASSWORD);
  await lp.getByRole('button', { name: /Sign in/ }).click();
  const pausedToast = await toastText(lp);
  check('a paused partner cannot sign in', /paused/.test(pausedToast), pausedToast.slice(0, 200));
  check("…and the refusal carries Acheva's reason", pausedToast.includes('Harness: paused to check the console.'), pausedToast.slice(0, 200));
  await live.close();

  // ── Where requests went ───────────────────────────────────────────────────
  const consoleOrigins = new Set([new URL(APP).origin, ...(CSP_APP ? [new URL(CSP_APP).origin] : [])]);
  const elsewhere = seen.filter((r) => !/^(data|blob):/.test(r.url) && !consoleOrigins.has(new URL(r.url).origin) && !r.url.startsWith(`${DEV_API}/`));
  check('the console talks to nothing but itself and the API', elsewhere.length === 0, [...new Set(elsewhere.map((r) => new URL(r.url).origin))].join(', '));
  const leaked = seen.filter((r) => r.auth && !r.url.startsWith(`${DEV_API}/`));
  check('a token is only ever sent to the API', leaked.length === 0, leaked.map((r) => r.url).slice(0, 3).join(', '));
  const referred = seen.filter((r) => r.referer && r.url.startsWith(`${DEV_API}/`));
  check('no request to the API carries the page’s address', referred.length === 0, referred.map((r) => r.referer).slice(0, 2).join(', '));
  check('no page threw', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('nothing was logged as an error', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (error) {
  failures += 1;
  console.log(`FAIL  harness error — ${error.stack ?? error}`);
} finally {
  await browser?.close().catch(() => undefined);
  if (staged.schools.length) {
    await db.collection('universityexports').deleteMany({ school: { $in: staged.schools } });
    await db.collection('students').deleteMany({ _id: { $in: staged.students } });
    await db.collection('lecturers').deleteMany({ _id: { $in: staged.lecturers } });
    await db.collection('departments').deleteMany({ _id: { $in: staged.departments } });
    await db.collection('faculties').deleteMany({ _id: { $in: staged.faculties } });
    await db.collection('schools').deleteMany({ _id: { $in: staged.schools } });
  }
  const users = await db.collection('partnerusers').find({ partner: { $in: made.partners } }).project({ _id: 1 }).toArray();
  const userIds = [...new Set([...users.map((u) => String(u._id)), ...made.users.map(String)])].map((id) => new ObjectId(id));
  await db.collection('accountdevices').deleteMany({ kind: 'PARTNER', account: { $in: userIds } });
  await db.collection('signinchallenges').deleteMany({ kind: 'PARTNER', account: { $in: userIds } });
  await db.collection('partnerusers').deleteMany({ _id: { $in: userIds } });
  await db.collection('partnerinvites').deleteMany({ partner: { $in: made.partners } });
  await db.collection('partnerpasswordresets').deleteMany({ partner: { $in: made.partners } });
  await db.collection('partnerauditevents').deleteMany({ partner: { $in: made.partners } });
  await db.collection('partners').deleteMany({ _id: { $in: made.partners }, isDefault: { $ne: true } });
  for (const id of made.partners) rmSync(new URL(`${id}`, STORAGE), { recursive: true, force: true });
  const left = await db.collection('partners').countDocuments({ _id: { $in: made.partners } });
  const schoolsLeft = await db.collection('schools').countDocuments({ _id: { $in: staged.schools } });
  check('cleaned up: the partner, its team and the staged university', left === 0 && schoolsLeft === 0);
  await mongoose.disconnect();
  console.log(`\n${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
