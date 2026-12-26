/**
 * "Forgot password?" on the management portal (the user, 2026-12-24: the
 * DVC, Exams & Records and Department Offices), in browsers.
 *
 *   MRU_API=http://localhost:3100 MRU_API_LOG=<that API's log> \
 *   MRU_MGMT=http://localhost:4400 npm run test:management-reset-ui
 *
 * The API needs EMAIL_DELIVERY=log (the links are read from its log) and
 * DEVICE_CHECK=off. The portal's :3000 calls are rerouted to it.
 *
 * Covers: the sign-in page's link; the forgot page (an empty box sends
 * nothing; the same sentence for an address with no account; "Use another
 * address"); the emailed link (the token leaves the address bar at once, is
 * stored nowhere and sent in no request's address); the reset page (weak
 * and mismatched passwords caught before any request, the current password
 * refused by the API, the new one saved, sign-in with it); a used link, a
 * made-up one and an incomplete one; phones; a LIVE partner's address
 * (its colours, no "Acheva" anywhere on the pages); and a new holder of the
 * DVC's office, whose held sign-in asks for a password until they reset it
 * from the emailed link and only for their name after. House rules on
 * every page: nothing heavier than 500, no green, every button bordered.
 *
 * Refuses :3000 and any database whose name lacks "e2e" or "test". Stages
 * its own universities, partner and accounts, and removes them all.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';

const API = process.env.MRU_API ?? 'http://localhost:3100';
const LOG = process.env.MRU_API_LOG;
const MGMT = (process.env.MRU_MGMT ?? 'http://localhost:4400').replace(/\/+$/, '');
const DB = process.env.MRU_DB ?? 'AchevaDB_e2e';
const OUT = process.env.MRU_OUT ?? 'screenshots/management-reset';
const STAMP = Date.now().toString(36);

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}
if (/:3000\b/.test(API)) {
  console.error('Refusing to run against the dev API on :3000.');
  process.exit(2);
}
if (!LOG) {
  console.error('Set MRU_API_LOG to the log of the API at MRU_API (EMAIL_DELIVERY=log).');
  process.exit(2);
}

const nest = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url));
const { MongoClient, ObjectId } = nest('mongodb');
const bcrypt = nest('bcryptjs');
const jwt = nest('jsonwebtoken');
const env = nest('dotenv').parse(readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url)));
const uri = env.DATABASE_URI.replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);

let failures = 0;
let passes = 0;
const check = (name, pass, detail = '') => {
  if (pass) passes += 1;
  else failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${!pass && detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const address = () => `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}`;
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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
  return { status: res.status, data: json.data, message: String(json.message ?? '') };
}

const plain = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');
// Bytes, never characters (a ₦ earlier in the log would shift a text offset).
const logSize = () => statSync(LOG).size;
const logSince = (offset) => plain(readFileSync(LOG).subarray(offset).toString('utf8'));
async function resetLink(email, offset, { wait = 40 } = {}) {
  const pattern = new RegExp(`management password reset for ${escapeRe(email)}: (\\S+)`, 'gi');
  for (let i = 0; i < wait; i += 1) {
    const found = [...logSince(offset).matchAll(pattern)];
    if (found.length) return found.at(-1)[1];
    await sleep(250);
  }
  return null;
}
const tokenOf = (link) => (link ? new URLSearchParams(new URL(link).hash.slice(1)).get('token') : null);

// ── Browsers ────────────────────────────────────────────────────────────────

/** A context whose :3000 calls reach the test API, each from its own address (the credential limit). */
async function context(browser, options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ...options });
  await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
    route.continue({
      url: route.request().url().replace('http://localhost:3000', API),
      headers: { ...route.request().headers(), 'x-forwarded-for': address() },
    }),
  );
  return ctx;
}

/** Every request the page makes, to check where a token went. */
function watch(page) {
  const seen = [];
  page.on('request', (request) => seen.push({ url: request.url(), method: request.method() }));
  return seen;
}

/** Never `networkidle`: wait for what proves the page is ready. */
async function open(page, url, locator) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await locator.first().waitFor({ timeout: 90_000 });
}

async function within(locator, timeout = 15_000) {
  try {
    await locator.first().waitFor({ timeout });
    return true;
  } catch {
    return false;
  }
}

/** The newest toast's words. */
async function toastText(page, timeout = 15_000) {
  const label = page.locator('.mat-mdc-snack-bar-label').last();
  if (!(await within(label, timeout))) return '';
  for (let i = 0; i < 20; i += 1) {
    const text = ((await label.textContent()) ?? '').trim();
    if (text) return text;
    await sleep(100);
  }
  return '';
}

/** Weight above 500, any green, a text button with no border. */
async function houseRules(page) {
  return page.evaluate(() => {
    const problems = [];
    const green = (value) => {
      const m = value.match(/rgba?\((\d+), (\d+), (\d+)/);
      if (!m) return false;
      const [r, g, b] = m.slice(1).map(Number);
      return g > 120 && g > r + 40 && g > b + 40;
    };
    for (const el of document.querySelectorAll('body *')) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') continue;
      const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (ownText && Number(style.fontWeight) > 500) {
        problems.push(`weight ${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
      }
      if (green(style.color) || green(style.backgroundColor)) {
        problems.push(`green on <${el.tagName.toLowerCase()} class="${el.className}">`);
      }
      const iconOnly = !el.textContent.trim() && !!el.getAttribute('aria-label');
      if (el.tagName === 'BUTTON' && !iconOnly) {
        if (!(parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none')) {
          problems.push(`button without a border: "${el.textContent.trim().slice(0, 30)}"`);
        }
        if (Number(style.fontWeight) > 400 || style.fontSize !== '14px') {
          problems.push(`button label ${style.fontSize}/${style.fontWeight}: "${el.textContent.trim().slice(0, 30)}"`);
        }
      }
    }
    return [...new Set(problems)].slice(0, 6);
  });
}

/** Sideways scroll, a tap target under 44 px, an input under 16 px (iOS zooms). */
async function phoneProblems(page) {
  return page.evaluate(() => {
    const problems = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      problems.push(`scrolls sideways: ${document.documentElement.scrollWidth} > ${window.innerWidth}`);
    }
    for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden])')) {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      if (el.tagName !== 'INPUT' && (rect.height < 44 || rect.width < 44)) {
        problems.push(`small target ${Math.round(rect.width)}×${Math.round(rect.height)}: "${(el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 24)}"`);
      }
      if (el.tagName === 'INPUT' && parseFloat(style.fontSize) < 16) {
        problems.push(`input text ${style.fontSize}: ${el.getAttribute('formcontrolname') ?? el.type}`);
      }
    }
    return [...new Set(problems)].slice(0, 6);
  });
}

const stored = (page) => page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
const shot = (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true }).catch(() => undefined);

// ── Staging ─────────────────────────────────────────────────────────────────

mkdirSync(OUT, { recursive: true });
const client = new MongoClient(uri);
await client.connect();
const db = client.db(DB);
const made = { schools: [], faculties: [], departments: [], partners: [], users: [] };
const DOMAIN = 'e2e.acheva.test';
const PASSWORD = 'Records-Portal-4k!';
const NEW_PASSWORD = 'Records-Fresh-7m#';
const PARTNER_PRIMARY = '#7A3EF0';
const emailOf = (who) => `${who}.ui.${STAMP}@${DOMAIN}`;

async function stageSchool(label, partner = null) {
  const now = new Date();
  const schoolId = new ObjectId();
  const facultyId = new ObjectId();
  const departmentId = new ObjectId();
  await db.collection('schools').insertOne({
    _id: schoolId,
    name: `E2E Reset UI ${label} ${STAMP}`,
    acronym: `RU${label.slice(0, 2).toUpperCase()}${STAMP.slice(-3).toUpperCase()}`,
    isActive: true,
    ...(partner ? { partner } : {}),
    createdAt: now,
    updatedAt: now,
  });
  made.schools.push(schoolId);
  await db.collection('faculties').insertOne({ _id: facultyId, name: `Faculty of UI ${label} ${STAMP}`, school: schoolId, createdAt: now, updatedAt: now });
  made.faculties.push(facultyId);
  await db.collection('departments').insertOne({
    _id: departmentId, name: `Department of UI ${label} ${STAMP}`, faculty: facultyId, levelCount: 4, createdAt: now, updatedAt: now,
  });
  made.departments.push(departmentId);
  return schoolId;
}

async function stageAccount(who, school, office, { titles = ['Mrs.'], firstname = 'Ngozi' } = {}) {
  const now = new Date();
  const id = new ObjectId();
  await db.collection('managementusers').insertOne({
    _id: id,
    titles,
    firstname,
    lastname: 'Resetter',
    email: emailOf(who),
    password: await bcrypt.hash(PASSWORD, 10),
    school,
    office,
    isTeamHead: false,
    isActive: true,
    accountType: 'MANAGEMENT',
    refreshTokens: [],
    holderSince: now,
    createdAt: now,
    updatedAt: now,
  });
  made.users.push(id);
  return { id, email: emailOf(who) };
}

let browser;
try {
  const everyFeature = (await db.collection('partners').findOne({ isDefault: true }))?.features?.allowed ?? [];
  if (!everyFeature.length) throw new Error("Acheva's own partner has no feature list on the test database.");
  const admin = await db.collection('admins').findOne({ isActive: { $ne: false } });

  const school = await stageSchool('Acheva');
  const partnerId = new ObjectId();
  let prefix;
  for (;;) {
    prefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
    if (prefix !== 'ACV' && !(await db.collection('partners').findOne({ serialPrefix: prefix }))) break;
  }
  const slug = `e2e-resetui-${STAMP}`;
  const brandName = `Lumen ${STAMP}`;
  const now = new Date();
  await db.collection('partners').insertOne({
    _id: partnerId,
    name: `Lumen Holdings ${STAMP} Ltd`,
    slug,
    serialPrefix: prefix,
    status: 'LIVE',
    isDefault: false,
    teamEmailDomains: [],
    domains: [],
    branding: {
      name: brandName, shortName: 'Lumen', primary: PARTNER_PRIMARY, secondary: '#B48CFF',
      logo: null, logoOnDark: null, icon: null, supportEmail: null, version: 1,
    },
    showPoweredBy: false,
    features: { allowed: everyFeature, required: [] },
    createdAt: now,
    updatedAt: now,
  });
  made.partners.push(partnerId);
  const partnerSchool = await stageSchool('Partner', partnerId);

  const records = await stageAccount('records', school, 'EXAMS_RECORDS');
  const atPartner = await stageAccount('partner', partnerSchool, 'EXAMS_RECORDS');
  const dvc = await stageAccount('dvc', school, 'DVC', { titles: ['Prof.'], firstname: 'Outgoing' });

  browser = await chromium.launch();

  // ── Sign-in → Forgot password? ──────────────────────────────────────────
  const ctx = await context(browser);
  const page = await ctx.newPage();
  const seen = watch(page);
  const forgotPosts = () => seen.filter((r) => r.method === 'POST' && r.url.includes('/auth/management/forgot-password')).length;
  const resetPosts = () => seen.filter((r) => r.method === 'POST' && /\/auth\/management\/reset-password$/.test(new URL(r.url).pathname)).length;

  await open(page, `${MGMT}/login`, page.locator('input[formcontrolname="email"]'));
  const forgotLink = page.getByRole('link', { name: 'Forgot password?' });
  check('sign-in offers "Forgot password?"', await within(forgotLink, 10_000));
  const linkStyle = await forgotLink.evaluate((el) => {
    const s = getComputedStyle(el);
    return { border: parseFloat(s.borderTopWidth), size: s.fontSize, weight: s.fontWeight };
  });
  check('…as a bordered button with a 14 px, weight-400 label', linkStyle.border >= 1 && linkStyle.size === '14px' && linkStyle.weight === '400', JSON.stringify(linkStyle));
  await forgotLink.click();
  await page.waitForURL(/\/forgot-password$/, { timeout: 30_000 });
  await page.getByRole('heading', { name: 'Forgot your password?' }).waitFor({ timeout: 30_000 });
  check('it opens "Forgot your password?"', true);
  let rules = await houseRules(page);
  check('forgot password: house rules', rules.length === 0, rules.join('; '));
  await shot(page, 'forgot-password');

  const email = page.locator('input[formcontrolname="email"]');
  const send = page.getByRole('button', { name: 'Email me a link' });
  await send.click();
  check('an empty box is caught on the page', await within(page.getByText('Enter the email you sign in with.'), 5_000));
  check('…and sends nothing', forgotPosts() === 0, `${forgotPosts()} requests`);

  const offset1 = logSize();
  const requested = page.locator('[data-testid="reset-requested"]');
  await email.fill(emailOf('nobody'));
  await send.click();
  await requested.waitFor({ timeout: 30_000 });
  const unknownAnswer = (await requested.locator('.login-notice').innerText()).trim();
  check(
    'an address with no account is told a link is on its way',
    unknownAnswer === 'If that address has a management account, a link to reset its password is on its way. It works for 30 minutes.',
    unknownAnswer,
  );
  await page.getByRole('button', { name: 'Use another address' }).click();
  await email.waitFor({ timeout: 10_000 });
  check('"Use another address" brings the form back', true);
  // Typed in capitals: the page sends the address as the account stores it.
  await email.fill(records.email.toUpperCase());
  await send.click();
  await requested.waitFor({ timeout: 30_000 });
  const knownAnswer = (await requested.locator('.login-notice').innerText()).trim();
  check('…and Exams & Records read exactly the same, so the page confirms no account', knownAnswer === unknownAnswer, knownAnswer);
  rules = await houseRules(page);
  check('"Check your inbox": house rules', rules.length === 0, rules.join('; '));
  const link = await resetLink(records.email, offset1);
  check('Exams & Records are emailed a link', Boolean(link));
  if (!link) throw new Error('The reset link is not in the API log (EMAIL_DELIVERY=log?).');
  check('…and the address with no account is emailed nothing', !(await resetLink(emailOf('nobody'), offset1, { wait: 2 })));
  const token = tokenOf(link);
  check('the token rides after the #, never in the path or the query', /^[A-Za-z0-9_-]{43}$/.test(token ?? '') && !new URL(link).search && !new URL(link).pathname.includes(token));

  // ── The reset page ──────────────────────────────────────────────────────
  await open(page, link, page.getByRole('heading', { name: 'Choose a new password' }));
  check('the link opens "Choose a new password" for the account', (await page.locator('.register-email').innerText()).trim() === records.email);
  check('…and the token leaves the address bar at once', !page.url().includes(token) && new URL(page.url()).hash === '');
  check('…is kept in no storage', !(await stored(page)).includes(token));
  check('…and is in no request’s address', !seen.some((r) => r.url.includes(token)));
  rules = await houseRules(page);
  check('reset password: house rules', rules.length === 0, rules.join('; '));
  await shot(page, 'reset-password');

  const chosen = page.locator('input[formcontrolname="password"]');
  const chosenAgain = page.locator('input[formcontrolname="confirmPassword"]');
  const change = page.getByRole('button', { name: 'Change my password' });
  await chosen.fill('short1!');
  await chosenAgain.fill('short1!');
  await change.click();
  check('a weak password shows the rules it misses', (await page.locator('#password-rules li:not(.pw-rules__met)').count()) > 0);
  await chosen.fill(NEW_PASSWORD);
  await chosenAgain.fill(`${NEW_PASSWORD}x`);
  await change.click();
  check('two different passwords are caught on the page', await within(page.getByText('The two passwords are not the same.'), 5_000));
  check('…and neither try sent anything', resetPosts() === 0, `${resetPosts()} requests`);
  const eye = page.locator('.login-field__eye');
  check('Show password is the sign-in page’s eye, named for a screen reader', (await eye.getAttribute('aria-label')) === 'Show password');
  await eye.click();
  // Zoneless: the box is redrawn a frame after the click.
  const shown = await page
    .waitForFunction(() => document.querySelector('input[formcontrolname="password"]')?.getAttribute('type') === 'text', null, { timeout: 5_000 })
    .then(() => true, () => false);
  check('…and shows what was typed', shown);
  await eye.click();

  await chosen.fill(PASSWORD);
  await chosenAgain.fill(PASSWORD);
  await change.click();
  const sameToast = await toastText(page);
  check('the password the account has now is refused, in the API’s words', /password this account has now/.test(sameToast), sameToast);
  check('…and the form stays, the link still good', await within(page.getByRole('heading', { name: 'Choose a new password' }), 5_000));
  await page.locator('.mat-mdc-snack-bar-action, .mat-mdc-snack-bar-container button').first().click().catch(() => undefined);

  await chosen.fill(NEW_PASSWORD);
  await chosenAgain.fill(NEW_PASSWORD);
  const answer = page.waitForResponse(
    (res) => res.request().method() === 'POST' && /\/auth\/management\/reset-password$/.test(new URL(res.url()).pathname),
    { timeout: 60_000 },
  );
  answer.catch(() => undefined);
  await change.click();
  check('the new password is saved', (await answer).status() === 200);
  await page.waitForURL(/\/login$/, { timeout: 30_000 });
  const doneToast = await toastText(page);
  check(
    '…and sign-in says what happened',
    doneToast === 'Your password has been changed. Sign in with it now. Every browser that was signed in has been signed out.',
    doneToast,
  );
  const old = await call('POST', '/auth/management/login', { body: { email: records.email, password: PASSWORD } });
  check('the old password no longer signs in', old.status === 400, `${old.status}`);
  await page.locator('input[formcontrolname="email"]').fill(records.email);
  await page.locator('input[formcontrolname="password"]').fill(NEW_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/dashboard/, { timeout: 60_000 });
  check('the password chosen from the link signs in', true);
  await ctx.close();

  // ── Links that cannot be used ───────────────────────────────────────────
  const other = await context(browser);
  const op = await other.newPage();
  const problem = op.locator('[data-testid="reset-problem"]');
  await open(op, link, problem);
  const usedText = await problem.innerText();
  check('a used link says so, and offers another', /This link cannot be used/.test(usedText) && /already been used/.test(usedText) && (await op.getByRole('link', { name: 'Ask for another link' }).count()) === 1, usedText.slice(0, 160));
  await open(op, `${MGMT}/reset-password#token=${'A'.repeat(43)}`, problem);
  check('a made-up link is refused', /cannot be used/.test(await problem.innerText()));
  await open(op, `${MGMT}/reset-password`, problem);
  check('a page with no link says the link is not complete', /not complete/.test(await problem.innerText()));
  rules = await houseRules(op);
  check('a refused link: house rules', rules.length === 0, rules.join('; '));
  await other.close();

  // ── A phone ─────────────────────────────────────────────────────────────
  const small = await context(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const sp = await small.newPage();
  await open(sp, `${MGMT}/login`, sp.getByRole('link', { name: 'Forgot password?' }));
  let tiny = await phoneProblems(sp);
  check('sign-in fits a phone, "Forgot password?" a whole fingertip', tiny.length === 0, tiny.join('; '));
  await sp.getByRole('link', { name: 'Forgot password?' }).tap();
  await sp.getByRole('heading', { name: 'Forgot your password?' }).waitFor({ timeout: 30_000 });
  tiny = await phoneProblems(sp);
  check('forgot password fits a phone', tiny.length === 0, tiny.join('; '));
  await shot(sp, 'phone-forgot-password');
  const offsetP = logSize();
  await sp.locator('input[formcontrolname="email"]').fill(records.email);
  await sp.getByRole('button', { name: 'Email me a link' }).tap();
  await sp.locator('[data-testid="reset-requested"]').waitFor({ timeout: 30_000 });
  tiny = await phoneProblems(sp);
  check('"Check your inbox" fits a phone', tiny.length === 0, tiny.join('; '));
  const phoneLink = await resetLink(records.email, offsetP);
  await open(sp, phoneLink, sp.getByRole('heading', { name: 'Choose a new password' }));
  tiny = await phoneProblems(sp);
  check('the reset page fits a phone', tiny.length === 0, tiny.join('; '));
  await shot(sp, 'phone-reset-password');
  await small.close();

  // ── A partner's address ─────────────────────────────────────────────────
  const partnerOrigin = MGMT.replace('//localhost', `//${slug}.localhost`);
  const pctx = await context(browser);
  const pp = await pctx.newPage();
  await open(pp, `${partnerOrigin}/forgot-password`, pp.getByRole('heading', { name: 'Forgot your password?' }));
  await pp.waitForFunction(
    (hex) => getComputedStyle(document.documentElement).getPropertyValue('--brand-primary').trim().toUpperCase() === hex,
    PARTNER_PRIMARY,
    { timeout: 30_000 },
  ).catch(() => undefined);
  const submitColour = await pp.locator('button.login-form__submit').evaluate((el) => getComputedStyle(el).backgroundColor);
  check("on the partner's address the page wears the partner's colour", submitColour === 'rgb(122, 62, 240)', submitColour);
  check('…and names Acheva nowhere', !/Acheva/.test(await pp.locator('body').innerText()));
  rules = await houseRules(pp);
  check("the partner's forgot page: house rules (no green, weight ≤ 500, bordered buttons)", rules.length === 0, rules.join('; '));
  await shot(pp, 'partner-forgot-password');
  const offsetB = logSize();
  await pp.locator('input[formcontrolname="email"]').fill(atPartner.email);
  await pp.getByRole('button', { name: 'Email me a link' }).click();
  await pp.locator('[data-testid="reset-requested"]').waitFor({ timeout: 30_000 });
  check('…and "Check your inbox" names Acheva nowhere either', !/Acheva/.test(await pp.locator('body').innerText()));
  const partnerLink = await resetLink(atPartner.email, offsetB);
  check("the partner university's account is emailed a link", Boolean(partnerLink));
  // The partner has no verified management address in this run, so the link
  // names Acheva's; its path and token open on the partner's address too.
  const onPartner = `${partnerOrigin}${new URL(partnerLink).pathname}${new URL(partnerLink).hash}`;
  await open(pp, onPartner, pp.getByRole('heading', { name: 'Choose a new password' }));
  check("the reset page wears the partner's brand and names Acheva nowhere", !/Acheva/.test(await pp.locator('body').innerText()));
  await pp.locator('input[formcontrolname="password"]').fill(NEW_PASSWORD);
  await pp.locator('input[formcontrolname="confirmPassword"]').fill(NEW_PASSWORD);
  await pp.getByRole('button', { name: 'Change my password' }).click();
  await pp.waitForURL(/\/login$/, { timeout: 30_000 });
  const partnerToast = await toastText(pp);
  check("…and the partner's people read the same success, with no Acheva in it", /Your password has been changed/.test(partnerToast) && !/Acheva/.test(partnerToast), partnerToast);
  await pctx.close();

  // ── A new holder of the DVC's office ────────────────────────────────────
  if (!admin) throw new Error('No Acheva admin on the test database (needed to record a new DVC).');
  const adminToken = jwt.sign({ id: String(admin._id), email: admin.email, accountType: 'ADMIN' }, env.ACCESS_TOKEN_SECRET, { expiresIn: '1h' });
  const recorded = await call('POST', `/management/admin/accounts/${dvc.id}/new-holder`, { token: adminToken, body: { note: 'Harness: the term ended.' } });
  check('Acheva records a new DVC (Acad)', recorded.status === 200 || recorded.status === 201, `${recorded.status} ${recorded.message}`);

  const dctx = await context(browser);
  const dp = await dctx.newPage();
  const signInAs = async (password) => {
    await open(dp, `${MGMT}/login`, dp.locator('input[formcontrolname="email"]'));
    await dp.locator('input[formcontrolname="email"]').fill(dvc.email);
    await dp.locator('input[formcontrolname="password"]').fill(password);
    await dp.locator('button[type="submit"]').click();
  };
  await signInAs(PASSWORD);
  await dp.waitForURL(/\/complete-profile/, { timeout: 60_000 });
  await dp.locator('app-name-fields').waitFor({ timeout: 30_000 });
  check('the new holder’s first sign-in asks for their name and a new password', (await dp.locator('input[formcontrolname="password"]').count()) === 1);
  rules = await houseRules(dp);
  check('the held sign-in: house rules', rules.length === 0, rules.join('; '));
  await shot(dp, 'held-new-password');
  await dp.getByRole('button', { name: 'Not you? Back to sign in' }).click();
  await dp.waitForURL(/\/login$/, { timeout: 30_000 });

  const offsetD = logSize();
  await dp.getByRole('link', { name: 'Forgot password?' }).click();
  await dp.locator('input[formcontrolname="email"]').waitFor({ timeout: 30_000 });
  await dp.locator('input[formcontrolname="email"]').fill(dvc.email);
  await dp.getByRole('button', { name: 'Email me a link' }).click();
  await dp.locator('[data-testid="reset-requested"]').waitFor({ timeout: 30_000 });
  const dvcLink = await resetLink(dvc.email, offsetD);
  check("the office's mailbox is emailed a link", Boolean(dvcLink));
  const DVC_PASSWORD = 'Office-Incoming-5t&';
  await open(dp, dvcLink, dp.getByRole('heading', { name: 'Choose a new password' }));
  await dp.locator('input[formcontrolname="password"]').fill(DVC_PASSWORD);
  await dp.locator('input[formcontrolname="confirmPassword"]').fill(DVC_PASSWORD);
  await dp.getByRole('button', { name: 'Change my password' }).click();
  await dp.waitForURL(/\/login$/, { timeout: 30_000 });
  check('the new holder chooses the office’s password from the link', true);

  await signInAs(DVC_PASSWORD);
  await dp.waitForURL(/\/complete-profile/, { timeout: 60_000 });
  await dp.locator('app-name-fields').waitFor({ timeout: 30_000 });
  check('the held sign-in now asks only for their titles and name', (await dp.locator('input[formcontrolname="password"]').count()) === 0);
  const intro = (await dp.locator('.login-form__head').innerText()).replace(/\s+/g, ' ');
  check('…and says why', /You chose its new password from the emailed link/.test(intro), intro.slice(0, 200));
  rules = await houseRules(dp);
  check('the held sign-in without passwords: house rules', rules.length === 0, rules.join('; '));
  await shot(dp, 'held-name-only');
  const titles = dp.locator('app-name-fields input[list=nf-title-list]');
  await titles.fill('Prof.');
  await titles.press('Enter');
  await dp.locator('input[formcontrolname=firstname]').fill('Incoming');
  await dp.locator('input[formcontrolname=lastname]').fill('Holder');
  await dp.getByRole('button', { name: 'Save and continue' }).click();
  await dp.waitForURL(/\/dashboard/, { timeout: 60_000 });
  check('their name alone opens the portal', true);
  const holder = await db.collection('managementusers').findOne({ _id: dvc.id });
  check('the office now carries the new holder’s name', holder?.firstname === 'Incoming' && holder?.mustUpdateProfile === false, `${holder?.firstname} ${holder?.mustUpdateProfile}`);
  await dctx.close();
} catch (error) {
  check('the run finished', false, error instanceof Error ? error.stack ?? error.message : String(error));
} finally {
  await browser?.close();
  await db.collection('managementpasswordresets').deleteMany({ user: { $in: made.users } });
  await db.collection('accountdevices').deleteMany({ kind: 'MANAGEMENT', account: { $in: made.users } });
  await db.collection('signinchallenges').deleteMany({ account: { $in: made.users } });
  await db.collection('managementusers').deleteMany({ _id: { $in: made.users } });
  await db.collection('departments').deleteMany({ _id: { $in: made.departments } });
  await db.collection('faculties').deleteMany({ _id: { $in: made.faculties } });
  await db.collection('schools').deleteMany({ _id: { $in: made.schools } });
  await db.collection('partners').deleteMany({ _id: { $in: made.partners } });
  await client.close();
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
