/**
 * Mobile audit (the user, 2026-11-30: "make the whole apps mobile"). Every
 * page of every app, as every role, on an iPhone-sized touch screen. For
 * each page it records what a person on a phone would trip over:
 *
 *  - sideways scrolling (the page wider than the screen),
 *  - tap targets smaller than 32 px (44 px is the goal; under 32 is broken),
 *  - text smaller than 11 px (Apple's floor),
 *  - whether the navigation can be reached without scrolling,
 *
 * and saves a screenshot of the first screen and of the whole page.
 * A report lands in MA_OUT/report.json and report.md.
 *
 *   MA_API=http://localhost:3100 node scripts/mobile-audit.mjs
 *   MA_ONLY=student,management node scripts/mobile-audit.mjs   # some apps only
 *   MA_DVC=dvc@x:pass MA_RECORDS=head@x:pass …   # reuse management accounts
 *
 * Signs in through the real API on the TEST database (name must contain
 * "e2e" or "test"); the DVC / Exams & Records accounts it creates are
 * removed at the end.
 */
import { chromium, devices } from 'playwright';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const API = process.env.MA_API ?? 'http://localhost:3100';
const APPS = {
  staff: process.env.MA_STAFF ?? 'http://localhost:4210',
  student: process.env.MA_STUDENT ?? 'http://localhost:4201',
  admin: process.env.MA_ADMIN ?? 'http://localhost:4310',
  management: process.env.MA_MGMT ?? 'http://localhost:4410',
  verify: process.env.MA_VERIFY ?? 'http://localhost:4510',
  landing: process.env.MA_LANDING ?? 'http://localhost:5173',
};
const DB = process.env.MA_DB ?? 'AchevaDB_e2e';
const OUT = process.env.MA_OUT ?? 'screenshots/mobile-audit';
const ONLY = process.env.MA_ONLY ? process.env.MA_ONLY.split(',') : null;
const WIDTH = Number(process.env.MA_WIDTH ?? 390);
const PASSWORD = 'Password8@';
const MGMT_PASSWORD = 'Harness8@pass';
const WAIT_MS = Number(process.env.MA_WAIT_MS ?? 2500);

if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}" — use a test database.`);
  process.exit(2);
}

const STAFF_EVERYONE = ['dashboard', 'result-management', 'messages', 'history', 'notifications', 'support'];
const STAFF = {
  LECTURER: { email: 'danielchinemerem302+2@gmail.com', routes: [...STAFF_EVERYONE, 'courses', 'my-result', 'moderation', 'user-settings'] },
  COURSE_COORDINATOR: { email: 'danielchinemerem302+23@gmail.com', routes: [...STAFF_EVERYONE] },
  COURSE_ADVISOR: {
    email: 'danielchinemerem302+21@gmail.com',
    routes: [...STAFF_EVERYONE, 'students', 'extra-year', 'advised-sets', 'school-fees', 'registration', 'moderation', 'transfers', 'dvc-results'],
  },
  HOD: {
    email: 'danielchinemerem302+1@gmail.com',
    routes: [...STAFF_EVERYONE, 'school-fees', 'moderation', 'transfers', 'dues-management', 'user-settings', 'dvc-results'],
  },
  DEAN: { email: 'danielchinemerem302@gmail.com', routes: [...STAFF_EVERYONE, 'moderation', 'transfers', 'dvc-results'] },
};
const STUDENT = {
  email: 'danielchinemerem302+7@gmail.com',
  routes: ['dashboard', 'results', 'registration', 'school-fees', 'school-fees/receipt', 'dues', 'payment-history', 'messages', 'support', 'settings', 'settings/profile'],
};
const ADMIN = {
  email: 'members@acheva.app',
  routes: ['dashboard', 'schools', 'faculty', 'department', 'courses', 'lecturers', 'students', 'management', 'admins', 'logs', 'registration', 'school-fees', 'fees', 'support', 'settings'],
};
const MGMT_ROUTES = { DVC: ['dashboard', 'results'], EXAMS_RECORDS: ['dashboard', 'results', 'team'] };

const mongoose = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url))('mongoose');
const env = readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url), 'utf8');
const uri = env.match(/^DATABASE_URI=(.*)$/m)[1].trim().replace(/^["']|["']$/g, '').replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);

async function post(path, body, token) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const res = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    if (res.status === 429) {
      await new Promise((resolve) => setTimeout(resolve, 15_000 * attempt));
      continue;
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${path} → ${res.status} ${json?.message ?? ''}`);
    return json.data;
  }
  throw new Error(`${path} kept being throttled`);
}

const signIn = async (path, email, password = PASSWORD) => {
  const { accessToken, refreshToken, ...account } = await post(path, { email, password });
  return { accessToken, refreshToken, account };
};

/** What a phone user trips over on the page as it stands. */
async function measure(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const doc = document.documentElement;
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0;
    };
    const label = (el) => {
      const text = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ');
      const cls = typeof el.className === 'string' ? el.className.split(' ').filter(Boolean).slice(0, 2).join('.') : '';
      return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${text ? ` "${text.slice(0, 24)}"` : ''}`;
    };

    const overflow = Math.max(doc.scrollWidth, document.body.scrollWidth) - vw;
    const wide = [];
    if (overflow > 1) {
      for (const el of document.querySelectorAll('body *')) {
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.right > vw + 2 && r.width < 4000) {
          // Report the outermost offender only.
          if (!wide.some((w) => w.el.contains(el))) wide.push({ el, right: Math.round(r.right) });
        }
        if (wide.length > 30) break;
      }
    }

    const targets = [...document.querySelectorAll('a, button, input:not([type=hidden]), select, textarea, [role=button], [role=tab], mat-select')]
      .filter(visible)
      .filter((el) => !el.closest('[aria-hidden=true]'));
    // A text input inside a form field is tapped through the whole field; a
    // checkbox through its label. Measure what the thumb actually hits.
    const hitBox = (el) => el.closest('.mat-mdc-form-field, mat-form-field, label') ?? el;
    const small = targets.filter((el) => {
      const r = hitBox(el).getBoundingClientRect();
      return Math.min(r.width, r.height) < 32 && !(el.tagName === 'A' && getComputedStyle(el).display === 'inline');
    });

    let tinyText = 0;
    const tinyExamples = [];
    for (const el of document.querySelectorAll('body *')) {
      if (!visible(el)) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 11) {
        tinyText += 1;
        if (tinyExamples.length < 3) tinyExamples.push(`${size}px ${label(el)}`);
      }
    }

    // Navigation reachable on the first screen: a visible nav/menu control inside the viewport.
    const navCandidates = [...document.querySelectorAll('nav a, nav button, [aria-label*=menu i], [aria-label*=navigation i], .menu-toggle, .hamburger, [class*=bottom-nav] a, [class*=tab-bar] a')]
      .filter(visible)
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= vh && r.left >= 0 && r.right <= vw;
      });

    return {
      overflow: overflow > 1 ? overflow : 0,
      wide: wide.slice(0, 4).map((w) => `${label(w.el)} → ${w.right}px`),
      smallTargets: small.length,
      smallExamples: small.slice(0, 4).map((el) => {
        const r = el.getBoundingClientRect();
        return `${Math.round(r.width)}×${Math.round(r.height)} ${label(el)}`;
      }),
      tinyText,
      tinyExamples,
      navOnScreen: navCandidates.length,
      height: Math.round(doc.scrollHeight),
    };
  });
}

const report = [];
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const phone = { ...devices['iPhone 13'], viewport: { width: WIDTH, height: 844 } };

async function context(seed) {
  const ctx = await browser.newContext({ ...phone });
  if (API !== 'http://localhost:3000') {
    await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
      route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
    );
  }
  if (seed) await ctx.addInitScript(seed.script, seed.args);
  return ctx;
}

async function audit(app, role, base, routes, seed) {
  const ctx = await context(seed);
  const page = await ctx.newPage();
  for (const route of routes) {
    const name = `${app}-${role}-${route.replace(/[/?=&]+/g, '_') || 'home'}`.toLowerCase();
    const url = `${base}/${route}`;
    let entry = { app, role, route, url };
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page.waitForTimeout(WAIT_MS);
      // Loading placeholders gone — or ten seconds, whichever comes first.
      await page
        .waitForFunction(() => !document.querySelector('app-skeleton, app-skeleton-table, .skeleton, [class*=shimmer]'), null, { timeout: 10_000 })
        .catch(() => undefined);
      await page.waitForTimeout(300);
      entry = { ...entry, landed: new URL(page.url()).pathname, ...(await measure(page)) };
      await page.screenshot({ path: `${OUT}/${name}.png` });
      // The phone shells scroll INSIDE a container, so capture the page the
      // way a person sees it: one screen at a time, scrolling the box that
      // scrolls (up to MA_SCREENS screens).
      const screens = Number(process.env.MA_SCREENS ?? 4);
      for (let screen = 1; screen < screens; screen += 1) {
        const moved = await page.evaluate(() => {
          const boxes = [...document.querySelectorAll('body *')].filter((el) => {
            const style = getComputedStyle(el);
            return (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 4;
          });
          const box = boxes.sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0] ?? document.scrollingElement;
          const before = box.scrollTop;
          box.scrollTop = before + box.clientHeight * 0.9;
          return box.scrollTop > before;
        });
        if (!moved) break;
        await page.waitForTimeout(250);
        await page.screenshot({ path: `${OUT}/${name}-s${screen + 1}.png` });
      }
    } catch (error) {
      entry.error = error.message.split('\n')[0];
    }
    report.push(entry);
    const flags = [
      entry.error ? `ERROR ${entry.error}` : null,
      entry.overflow ? `overflow +${entry.overflow}px` : null,
      entry.smallTargets ? `${entry.smallTargets} small taps` : null,
      entry.tinyText ? `${entry.tinyText} tiny text` : null,
      // Sign-in and public pages have no app navigation by design.
      entry.navOnScreen === 0 && !['SIGNED_OUT', 'PUBLIC'].includes(role) ? 'no nav on screen' : null,
    ].filter(Boolean);
    console.log(`${app.padEnd(10)} ${role.padEnd(18)} /${route.padEnd(22)} ${flags.join(' · ') || 'ok'}`);
  }
  await ctx.close();
}

const staffSeed = (s) => ({
  script: ([t, r, a]) => {
    localStorage.setItem('token', t);
    localStorage.setItem('refresh_token', r);
    localStorage.setItem('active_account', a);
  },
  args: [s.accessToken, s.refreshToken, JSON.stringify(s.account)],
});
const studentSeed = (s) => ({
  script: ([t, r, a]) => {
    localStorage.setItem('token', t);
    localStorage.setItem('refresh_token', r);
    localStorage.setItem('active_account', a);
  },
  args: [s.accessToken, s.refreshToken, JSON.stringify({ ...s.account, detailsRequired: false })],
});
const adminSeed = (s) => ({
  script: ([t, a]) => {
    localStorage.setItem('acheva-admin-token', t);
    localStorage.setItem('acheva-admin-account', a);
  },
  args: [s.accessToken, JSON.stringify(s.account)],
});
const mgmtSeed = (s) => ({
  script: ([t, r, a]) => {
    localStorage.setItem('acheva-mgmt-token', t);
    localStorage.setItem('acheva-mgmt-refresh', r);
    localStorage.setItem('acheva-mgmt-account', a);
  },
  args: [s.accessToken, s.refreshToken, JSON.stringify(s.account)],
});
const want = (app) => !ONLY || ONLY.includes(app);

await mongoose.connect(uri);
const db = mongoose.connection;
const stamp = Date.now();
const mgmtEmails = [`dvc.audit.${stamp}@futo.edu.ng`, `records.audit.${stamp}@futo.edu.ng`];

try {
  if (want('student')) {
    const s = await signIn('/auth/students/signin', STUDENT.email);
    await audit('student', 'STUDENT', APPS.student, STUDENT.routes, studentSeed(s));
    // The signed-out screens too.
    await audit('student', 'SIGNED_OUT', APPS.student, ['auth/login', 'auth/create-account'], null);
  }
  if (want('staff')) {
    for (const [role, { email, routes }] of Object.entries(STAFF)) {
      const s = await signIn('/auth/lecturers/signin', email);
      await audit('staff', role, APPS.staff, routes, staffSeed(s));
    }
    await audit('staff', 'SIGNED_OUT', APPS.staff, ['auth/login'], null);
  }
  if (want('admin')) {
    const s = await signIn('/auth/admins/login', ADMIN.email);
    await audit('admin', 'ADMIN', APPS.admin, ADMIN.routes, adminSeed(s));
    await audit('admin', 'SIGNED_OUT', APPS.admin, ['login'], null);
  }
  if (want('management')) {
    const admin = await signIn('/auth/admins/login', ADMIN.email);
    const school = (await db.collection('schools').findOne({ acronym: 'FUTO' }))._id;
    // A university has one DVC: reuse accounts that already exist
    // (MA_DVC / MA_RECORDS = "email:password") rather than inviting.
    const existing = { DVC: process.env.MA_DVC, EXAMS_RECORDS: process.env.MA_RECORDS };
    for (const [office, email] of [['DVC', mgmtEmails[0]], ['EXAMS_RECORDS', mgmtEmails[1]]]) {
      if (existing[office]) {
        const [given, password] = existing[office].split(':');
        const s = await signIn('/auth/management/login', given, password);
        await audit('management', office, APPS.management, MGMT_ROUTES[office], mgmtSeed(s));
        continue;
      }
      const invite = await post('/management/admin/invites', { school: String(school), office, email }, admin.accessToken);
      const token = new URL(invite.inviteLink).searchParams.get('token');
      await post('/auth/management/register', {
        token, email, title: 'Prof.', firstname: office === 'DVC' ? 'Ada' : 'Ngozi', lastname: 'Audit',
        password: MGMT_PASSWORD, confirmPassword: MGMT_PASSWORD,
      });
      const s = await signIn('/auth/management/login', email, MGMT_PASSWORD);
      await audit('management', office, APPS.management, MGMT_ROUTES[office], mgmtSeed(s));
    }
    await audit('management', 'SIGNED_OUT', APPS.management, ['login'], null);
  }
  if (want('verify')) await audit('verify', 'PUBLIC', APPS.verify, ['', 'ACV-AAAA-BBBB-CCCC'], null);
  if (want('landing')) await audit('landing', 'PUBLIC', APPS.landing, [''], null);
} finally {
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
  await browser.close();
  const users = await db.collection('managementusers').find({ email: { $in: mgmtEmails } }).toArray();
  await db.collection('managementusers').deleteMany({ email: { $in: mgmtEmails } });
  await db.collection('managementinvites').deleteMany({ email: { $in: mgmtEmails } });
  await db.collection('notifications').deleteMany({ recipient: { $in: users.map((u) => u._id) } });
  await mongoose.disconnect();
}

writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 2));
const lines = ['| App | Role | Page | Overflow | Small taps | Tiny text | Nav on screen |', '|---|---|---|---|---|---|---|'];
for (const r of report) {
  lines.push(`| ${r.app} | ${r.role} | /${r.route} | ${r.error ? 'ERROR' : r.overflow ? `+${r.overflow}px` : ''} | ${r.smallTargets || ''} | ${r.tinyText || ''} | ${r.navOnScreen ?? ''} |`);
}
writeFileSync(`${OUT}/report.md`, lines.join('\n'));
const noNav = (r) => r.navOnScreen === 0 && !['SIGNED_OUT', 'PUBLIC'].includes(r.role);
const bad = report.filter((r) => r.error || r.overflow || r.smallTargets || noNav(r));
console.log(`\n${report.length} pages audited · ${report.filter((r) => r.overflow).length} scroll sideways · ${report.filter((r) => r.smallTargets).length} have small tap targets · ${report.filter(noNav).length} have no navigation on screen · ${bad.length} need work`);
process.exitCode = bad.length ? 1 : 0;
