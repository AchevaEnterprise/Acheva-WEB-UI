/**
 * Department Office in browsers (the user, 2026-12-13): the Head invites
 * someone from the staff portal, and that person, once they have joined,
 * sees only their own work on the management portal.
 *
 *   DO_API=http://localhost:3100 DO_STAFF=http://localhost:4200 \
 *   DO_MGMT=http://localhost:4400 npm run test:department-office-ui
 *
 * The apps' :3000 calls are rerouted to the test API. Refuses any database
 * whose name lacks "e2e" or "test"; removes every account and invite it made.
 */
import { chromium } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';

const API = process.env.DO_API ?? 'http://localhost:3100';
const STAFF = process.env.DO_STAFF ?? 'http://localhost:4200';
const MGMT = process.env.DO_MGMT ?? 'http://localhost:4400';
const DB = process.env.DO_DB ?? 'AchevaDB_e2e';
const PASSWORD = process.env.DO_PASSWORD ?? 'Password8@';
const OUT = process.env.DO_OUT ?? 'screenshots/department-office';
const STAMP = Date.now();
const INVITED = `office.ui.${STAMP}@e2e.acheva.test`;
const JOINED = `office.ui.joined.${STAMP}@e2e.acheva.test`;
const MEMBER_PASSWORD = 'Office8@pass';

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

async function context(browser, seed, viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({ viewport });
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
    localStorage.setItem('token', t);
    localStorage.setItem('refresh_token', r);
    localStorage.setItem('active_account', a);
  },
  args: [s.accessToken, s.refreshToken, JSON.stringify(s.account)],
});

const mgmtSeed = (s) => ({
  script: ([t, r, a]) => {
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

mkdirSync(OUT, { recursive: true });
await mongoose.connect(uri);
const db = mongoose.connection;
const browser = await chromium.launch();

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
  const held = await db.collection('managementusers').countDocuments({
    office: 'DEPARTMENT_OFFICE',
    department: hod.department,
  });
  if (held) throw new Error('This department already has office accounts; clear them first.');

  // ── The Head's page ─────────────────────────────────────────────────────
  const hodSession = await signIn('/auth/lecturers/signin', hod.email, PASSWORD);
  const staff = await context(browser, staffSeed(hodSession));
  const page = await staff.newPage();
  await open(page, `${STAFF}/dashboard`, 'nav, app-sidebar, .sidebar');
  const menuItem = page.getByRole('link', { name: /Department Office/ }).first();
  await menuItem.waitFor({ timeout: 30_000 }).catch(() => null);
  check('the Head has a Department Office menu item', await menuItem.isVisible().catch(() => false));
  await menuItem.click();
  await page.locator('[data-testid="office-seats"]').waitFor({ timeout: 60_000 });
  const heading = (await page.locator('h3.page-title').first().textContent())?.trim() ?? '';
  check('the page is named after the department', /Office$/.test(heading), heading);
  check(
    'it starts with seven free seats',
    /7 of 7 seats free/.test((await page.locator('[data-testid="office-seats"]').textContent()) ?? ''),
  );
  check('empty office says who to invite', await page.getByText('Nobody has joined yet').isVisible());

  await page.locator('#office-email').fill(INVITED);
  await page.getByRole('button', { name: 'Send invite' }).click();
  await page.locator('[data-testid="office-invite-link"]').waitFor({ timeout: 60_000 });
  const linkText = (await page.locator('.sent__link').textContent())?.trim() ?? '';
  check('the invite link is shown to pass on', linkText.includes('token='), linkText.slice(0, 60));
  await page.locator('[data-testid="office-invites"]').waitFor({ timeout: 30_000 });
  check('the invite is listed', await page.locator('[data-testid="office-invites"]').getByText(INVITED).isVisible());
  check(
    'the seat count includes the invite',
    /6 of 7 seats free/.test((await page.locator('[data-testid="office-seats"]').textContent()) ?? ''),
  );
  const rules = await houseRules(page, 'app-department-office');
  check('brand rules on the Head\'s page (no green, weight ≤ 500)', rules.length === 0, rules.join('; '));
  await page.screenshot({ path: `${OUT}/head-desktop.png`, fullPage: true });

  // Withdraw it through the confirmation dialog.
  await page.locator('[data-testid="office-invites"]').getByRole('button', { name: 'Withdraw' }).click();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await page.locator('[data-testid="office-invites"]').waitFor({ state: 'detached', timeout: 30_000 });
  check('a withdrawn invite leaves the list', true);

  // A second invite, accepted through the API, so the Head sees a member.
  const invite = await post('/department-office/invites', { email: JOINED }, hodSession.accessToken);
  const token = new URL(invite.data?.inviteLink ?? 'http://x').searchParams.get('token');
  const joined = await post('/auth/management/register', {
    token,
    email: JOINED,
    titles: ['Mr.'],
    firstname: 'Emeka',
    lastname: 'Officeworker',
    password: MEMBER_PASSWORD,
    confirmPassword: MEMBER_PASSWORD,
  });
  check('the invitee joins', joined.status < 300, `${joined.status} ${joined.message}`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('[data-testid="office-members"]').waitFor({ timeout: 60_000 });
  check(
    'the Head sees the new member by name',
    await page.locator('[data-testid="office-members"]').getByText(/Emeka Officeworker/).isVisible(),
  );

  // A phone: the tables become cards and nothing scrolls sideways.
  const phone = await context(browser, staffSeed(hodSession), { width: 390, height: 844 });
  const phonePage = await phone.newPage();
  await open(phonePage, `${STAFF}/department-office`, '[data-testid="office-seats"]');
  const sideways = await phonePage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('no sideways scroll on a phone', !sideways);
  await phonePage.screenshot({ path: `${OUT}/head-phone.png`, fullPage: true });
  await phone.close();

  // ── The member's portal ─────────────────────────────────────────────────
  const memberSession = await signIn('/auth/management/login', JOINED, MEMBER_PASSWORD);
  const mgmt = await context(browser, mgmtSeed(memberSession));
  const mpage = await mgmt.newPage();
  await open(mpage, `${MGMT}/`, 'h1.page-title');
  check('the member lands on Old Results', mpage.url().includes('/old-results'), mpage.url());
  const nav = (await mpage.locator('nav a').allTextContents()).map((t) => t.trim()).filter(Boolean);
  check(
    'their menu holds Old Results and no DVC sheets',
    nav.some((t) => /Old Results/.test(t)) && !nav.some((t) => /^Results|Messages/.test(t)),
    nav.join(' | '),
  );
  await open(mpage, `${MGMT}/dashboard`, 'h1.page-title');
  check('the DVC dashboard sends them back', mpage.url().includes('/old-results'), mpage.url());
  await open(mpage, `${MGMT}/results`, 'h1.page-title');
  check('the DVC sheets send them back', mpage.url().includes('/old-results'), mpage.url());
  const mrules = await houseRules(mpage, 'main');
  check('brand rules on their portal', mrules.length === 0, mrules.join('; '));
  await mpage.screenshot({ path: `${OUT}/member-portal.png` });
  await mgmt.close();
  await staff.close();
} catch (error) {
  check('the run finished', false, error instanceof Error ? error.message : String(error));
} finally {
  await db.collection('managementusers').deleteMany({ email: { $in: [INVITED, JOINED] } });
  await db.collection('managementinvites').deleteMany({ email: { $in: [INVITED, JOINED] } });
  await browser.close();
  await mongoose.disconnect();
}

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
