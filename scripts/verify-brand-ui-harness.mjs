#!/usr/bin/env node
/**
 * verify.acheva.app in the issuer's brand (the user, 2026-12-24: "At a
 * partner's university, emails, notices and the verify page still say
 * Acheva. it should bear the Partner's company name").
 *
 *   VB_API=http://localhost:3100 node scripts/verify-brand-ui-harness.mjs
 *
 * It serves `acheva-verify-WEB-UI` itself on VB_PORT (default 4510) unless
 * VB_APP names a running copy, and reroutes the page's :3000 calls to the
 * test API at VB_API. It stages a LIVE partner with a university, one of
 * Acheva's universities, and a payment receipt issued at each (fictional
 * names), then opens each serial as a person scanning the QR code would:
 *
 *  - the partner's receipt: the name at the top, the tab title, every line
 *    that names the issuer, and the page's colour are the partner's, and
 *    "Acheva" appears nowhere but in an address;
 *  - Acheva's receipt: Acheva's name and blue, as before;
 *  - a serial nobody issued: Acheva's own page;
 *  - nothing heavier than weight 500, and no sideways scroll on a phone.
 *
 * A screenshot is saved only for a failure (VB_OUT), unless VB_SHOTS names
 * a folder for every page.
 *
 * Refuses the dev API (:3000) and any database whose name lacks "e2e" or
 * "test". Removes everything it made.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const API = (process.env.VB_API ?? 'http://localhost:3100').replace(/\/+$/, '');
const DB = process.env.VB_DB ?? 'AchevaDB_e2e';
const PORT = Number(process.env.VB_PORT ?? 4510);
const SHOTS = process.env.VB_SHOTS;
const OUT = SHOTS ?? process.env.VB_OUT ?? 'screenshots/verify-brand';
if (/:3000(\/|$)/.test(API)) {
  console.error('Refusing to run against the dev API on :3000.');
  process.exit(2);
}
if (!/e2e|test/i.test(DB)) {
  console.error(`Refusing to run against "${DB}".`);
  process.exit(2);
}

const nestRequire = createRequire(new URL('../../acheva-nestjs/package.json', import.meta.url));
const mongoose = nestRequire('mongoose');
const env = readFileSync(new URL('../../acheva-nestjs/.env', import.meta.url), 'utf8');
const uri = env
  .match(/^DATABASE_URI=(.*)$/m)[1]
  .trim()
  .replace(/^["']|["']$/g, '')
  .replace(/\/AchevaDB(\?|$)/, `/${DB}$1`);

let failures = 0;
let passes = 0;
const check = (name, pass, detail = '') => {
  if (pass) passes += 1;
  else failures += 1;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${!pass && detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** "Acheva" as a word, not inside an address (verify.acheva.app, an email). */
const NAMES_ACHEVA = /(?<![\w@./-])Acheva(?![\w@-]|\.app)/;
const PARTNER_PRIMARY = '#0b6e4f';

// ── The page itself ─────────────────────────────────────────────────────────

let server = null;
let APP = process.env.VB_APP?.replace(/\/+$/, '');
if (!APP) {
  const root = fileURLToPath(new URL('../../acheva-verify-WEB-UI/', import.meta.url));
  server = spawn(process.execPath, ['serve.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
  APP = `http://localhost:${PORT}`;
  for (let i = 0; i < 40; i += 1) {
    const up = await fetch(APP).then((r) => r.ok).catch(() => false);
    if (up) break;
    await sleep(250);
  }
}

await mongoose.connect(uri);
const db = mongoose.connection.db;
const stamp = Date.now().toString(36);
const made = { schools: [], faculties: [], departments: [], partners: [], serials: [] };

const SERIAL_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const newSerial = () => {
  const pick = () => Array.from({ length: 4 }, () => SERIAL_ALPHABET[(Math.random() * SERIAL_ALPHABET.length) | 0]).join('');
  return `ACV-${pick()}-${pick()}-${pick()}`;
};

async function stageSchool(label, partner = null) {
  const now = new Date();
  const school = new mongoose.Types.ObjectId();
  const faculty = new mongoose.Types.ObjectId();
  const department = new mongoose.Types.ObjectId();
  const name = `E2E Verify ${label} University ${stamp}`;
  await db.collection('schools').insertOne({
    _id: school, name, acronym: `VB${label.slice(0, 2).toUpperCase()}${stamp.slice(-3).toUpperCase()}`, isActive: true,
    ...(partner ? { partner } : {}), createdAt: now, updatedAt: now,
  });
  made.schools.push(school);
  await db.collection('faculties').insertOne({ _id: faculty, name: `Faculty of Checks ${stamp}`, school, createdAt: now, updatedAt: now });
  made.faculties.push(faculty);
  await db.collection('departments').insertOne({ _id: department, name: `Department of Receipts ${label} ${stamp}`, faculty, levelCount: 4, createdAt: now, updatedAt: now });
  made.departments.push(department);
  return { school, name, departmentName: `Department of Receipts ${label} ${stamp}` };
}

/** A receipt as the API snapshots one (no payer email: the page is public). */
async function stageReceipt(at) {
  const serial = newSerial();
  const now = new Date();
  await db.collection('documentissuances').insertOne({
    serial,
    kind: 'RECEIPT',
    result: null, student: null, alumnus: null, transaction: null, submission: null,
    school: at.school,
    issuedBy: null,
    snapshot: {
      institution: at.name,
      amountKobo: 1500000,
      processingFeeKobo: 0,
      totalChargedKobo: 1500000,
      reference: `E2E-VB-${stamp}-${randomBytes(3).toString('hex')}`,
      payer: { name: 'Ada Specimen', registrationNumber: `E2EVB${stamp}`.toUpperCase() },
      item: { name: 'Departmental dues', session: '2025/2026' },
      department: { name: at.departmentName },
      paidAt: now.toISOString(),
      paymentMethod: 'CARD',
      standing: null,
    },
    contentHash: randomBytes(16).toString('hex'),
    revokedAt: null,
    revokedReason: null,
    createdAt: now,
    updatedAt: now,
  });
  made.serials.push(serial);
  return serial;
}

let browser;
try {
  const everyFeature = (await db.collection('partners').findOne({ isDefault: true }))?.features?.allowed ?? [];
  const partnerId = new mongoose.Types.ObjectId();
  let prefix;
  for (;;) {
    prefix = Array.from({ length: 3 }, () => String.fromCharCode(65 + ((Math.random() * 26) | 0))).join('');
    if (prefix !== 'ACV' && !(await db.collection('partners').findOne({ serialPrefix: prefix }))) break;
  }
  const brand = `Lumen Verify ${stamp}`;
  const now = new Date();
  await db.collection('partners').insertOne({
    _id: partnerId,
    name: `Lumen Verify Holdings ${stamp} Ltd`,
    slug: `e2e-verify-${stamp}`,
    serialPrefix: prefix,
    status: 'LIVE',
    isDefault: false,
    teamEmailDomains: [],
    domains: [],
    branding: {
      name: brand, shortName: 'Lumen', primary: '#0B6E4F', secondary: '#5FB89A',
      logo: null, logoOnDark: null, icon: null, supportEmail: null, version: 1,
    },
    showPoweredBy: false,
    features: { allowed: everyFeature, required: [] },
    createdAt: now,
    updatedAt: now,
  });
  made.partners.push(partnerId);
  const partnerAt = await stageSchool('Partner', partnerId);
  const achevaAt = await stageSchool('Acheva');
  const partnerSerial = await stageReceipt(partnerAt);
  const achevaSerial = await stageReceipt(achevaAt);

  browser = await chromium.launch({ headless: true });
  const open = async (serial, viewport = { width: 1280, height: 900 }) => {
    const ctx = await browser.newContext({ viewport });
    // Each page from its own address: the verify route allows 10 a minute
    // per address, and back-to-back runs would otherwise read a refusal.
    const forwardedFor = `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}`;
    await ctx.route(/^http:\/\/localhost:3000\//, (route) =>
      route.continue({
        url: route.request().url().replace('http://localhost:3000', API),
        headers: { ...route.request().headers(), 'x-forwarded-for': forwardedFor },
      }),
    );
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(`${APP}/${serial}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.verdict').waitFor({ timeout: 20_000 });
    return { ctx, page, errors };
  };
  const shoot = async (page, name) => {
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  };
  const readPage = (page) =>
    page.evaluate(() => {
      const brandLine = document.getElementById('brand');
      const heavy = [...document.querySelectorAll('body *')]
        .filter((node) => node.textContent.trim() && Number(getComputedStyle(node).fontWeight) > 500)
        .map((node) => `${node.tagName.toLowerCase()}.${node.className}`);
      return {
        title: document.title,
        brand: brandLine?.textContent ?? null,
        brandShown: brandLine ? getComputedStyle(brandLine).visibility !== 'hidden' && !brandLine.hidden : false,
        issuers: [...document.querySelectorAll('[data-issuer]')].map((node) => node.textContent),
        colour: getComputedStyle(document.documentElement).getPropertyValue('--brand').trim().toLowerCase(),
        text: document.body.innerText,
        heavy,
        sideways: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });

  // ── The partner's receipt ───────────────────────────────────────────────
  {
    const { ctx, page, errors } = await open(partnerSerial);
    const seen = await readPage(page);
    check('the partner\'s receipt opens as genuine', /genuine|issued by/i.test(seen.text) && !errors.length, errors.join(' | ') || seen.text.slice(0, 160));
    check(`the name at the top is the partner's ("${brand.toUpperCase()}")`, seen.brand === brand.toUpperCase() && seen.brandShown, `${seen.brand} shown=${seen.brandShown}`);
    check('the tab title names the partner', seen.title === `Verify a document — ${brand}`, seen.title);
    check('every line that names the issuer names the partner', seen.issuers.length >= 2 && seen.issuers.every((name) => name === brand), seen.issuers.join(' | '));
    check(`the page's colour is the partner's (${PARTNER_PRIMARY})`, seen.colour === PARTNER_PRIMARY, seen.colour);
    check('"Acheva" appears nowhere on the page but in an address', !NAMES_ACHEVA.test(seen.text), seen.text.match(new RegExp(`.{0,60}${NAMES_ACHEVA.source}.{0,60}`))?.[0]);
    check('the receipt\'s university and amount are on it', seen.text.includes(partnerAt.name.toUpperCase()) && /15,000\.00/.test(seen.text), seen.text.slice(0, 200));
    check('nothing heavier than weight 500', seen.heavy.length === 0, seen.heavy.slice(0, 5).join(', '));
    if (failures || SHOTS) await shoot(page, 'partner-receipt');
    await ctx.close();
  }

  // ── Acheva's receipt ────────────────────────────────────────────────────
  {
    const { ctx, page } = await open(achevaSerial);
    const seen = await readPage(page);
    check('a receipt from Acheva\'s university reads ACHEVA at the top', seen.brand === 'ACHEVA' && seen.brandShown, String(seen.brand));
    check('its issuer lines and title name Acheva', seen.issuers.every((name) => name === 'Acheva') && seen.title === 'Verify a document — Acheva', `${seen.title} | ${seen.issuers.join(' | ')}`);
    check('its colour is Acheva\'s blue', seen.colour === '#2793ff', seen.colour);
    if (SHOTS) await shoot(page, 'acheva-receipt');
    await ctx.close();
  }

  // ── A serial nobody issued ──────────────────────────────────────────────
  {
    const { ctx, page } = await open(newSerial());
    const seen = await readPage(page);
    check('a serial nobody issued says so', /No document has been issued with that serial\./.test(seen.text), seen.text.slice(0, 200));
    check('and the page is Acheva\'s own', seen.brand === 'ACHEVA' && seen.colour === '#2793ff', `${seen.brand} ${seen.colour}`);
    await ctx.close();
  }

  // ── A phone ─────────────────────────────────────────────────────────────
  {
    const { ctx, page } = await open(partnerSerial, { width: 390, height: 844 });
    const seen = await readPage(page);
    check('on a phone the partner\'s receipt fits the width', !seen.sideways);
    check('and keeps the partner\'s name at the top', seen.brand === brand.toUpperCase());
    if (seen.sideways || SHOTS) await shoot(page, 'partner-receipt-phone');
    await ctx.close();
  }
} catch (error) {
  failures += 1;
  console.error('FAIL  harness —', error?.stack ?? error);
} finally {
  await browser?.close();
  await db.collection('documentissuances').deleteMany({ serial: { $in: made.serials } });
  await db.collection('departments').deleteMany({ _id: { $in: made.departments } });
  await db.collection('faculties').deleteMany({ _id: { $in: made.faculties } });
  await db.collection('schools').deleteMany({ _id: { $in: made.schools } });
  await db.collection('partners').deleteMany({ _id: { $in: made.partners } });
  await mongoose.disconnect();
  server?.kill();
  console.log(`\n${passes} passed, ${failures} failed.`);
  process.exit(failures ? 1 : 0);
}
