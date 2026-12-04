#!/usr/bin/env node
/**
 * Messaging realtime harness — does a message actually arrive without a reload?
 *
 * This exists because it once did not, and nothing caught it. The transport
 * (SSE) was researched and correct, the server published every event, and the
 * browser held an open stream — but the app's GLOBAL RESPONSE INTERCEPTOR
 * wrapped each emission in the `{status, statusCode, data}` envelope. That
 * wrapper has no `type`, so Nest wrote no `event:` line, and the client's frame
 * parser required one and dropped every frame in silence. Nothing logged, no
 * request failed, the connection stayed up: the only symptom was that you had
 * to refresh to see a message.
 *
 * A unit test could not have found that — it needed the real server, the real
 * interceptor and a real browser. So this asserts the behaviour a user cares
 * about, end to end:
 *
 *   1. the sidebar badge moves while parked on ANOTHER page (the dashboard)
 *   2. a bubble lands in an open thread with no reload
 *   3. reading the thread clears the badge
 *   4. the SSE wire format still carries its `event:` line and an unwrapped body
 *   5. the stream says it is alive (a `ping` on connect) — the heartbeat that
 *      lets a tab notice a dead line and reconnect
 *   6. the open thread's ROW follows its bubbles — a reply you receive and a
 *      reply you send both become its preview at once (it used to sit at
 *      "No messages yet" beside the message, 2026-12-04)
 *   7. what the stream never carried is caught up by itself: a message
 *      written on another device is on screen, bubble and preview, once the
 *      network comes back (the stream reconnects and the page refetches)
 *   8. Send is as tall as the box you type in
 *
 *   RT_PASSWORD=Password8@ npm run test:realtime
 *   RT_API=http://localhost:3999 RT_RECEIVER=a@x.com RT_SENDER=b@x.com ...
 *
 * Both dev servers must be running (ng serve + nest start:dev).
 */

import { chromium } from '@playwright/test';
import { mkdirSync } from 'fs';

const API = process.env.RT_API ?? 'http://localhost:3000';
const APP = process.env.RT_APP ?? 'http://localhost:4200';
const PASSWORD = process.env.RT_PASSWORD ?? 'Password8@';
const RECEIVER = process.env.RT_RECEIVER ?? 'danielchinemerem302+1@gmail.com';
const SENDER = process.env.RT_SENDER ?? 'danielchinemerem302+2@gmail.com';

let failures = 0;
const check = (ok, msg, detail = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${msg}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

const signIn = async (email) => {
  const res = await fetch(`${API}/auth/lecturers/signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  if (!res.ok) {
    throw new Error(
      `signin ${email} → ${res.status}` +
        (res.status === 429 ? ' (auth throttle — wait a minute and retry)' : '')
    );
  }
  const { data } = await res.json();
  const { accessToken, refreshToken, ...account } = data;
  return { accessToken, refreshToken, account };
};

/** Find-or-create the thread between the two, so the run needs no fixture id. */
const openThread = async (token, targetId) => {
  const res = await fetch(`${API}/messaging/conversations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ targetId }),
  });
  if (!res.ok) throw new Error(`open conversation → ${res.status}`);
  const { data } = await res.json();
  return String(data._id ?? data.id);
};

const send = (token, conversationId, body) =>
  fetch(`${API}/messaging/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ body }),
  });

/**
 * Read one frame straight off the wire.
 *
 * The regression was invisible from inside the app, so this checks the bytes:
 * an `event:` line must be present and the body must NOT be wrapped in the
 * response envelope.
 */
async function assertWireFormat(receiverToken, senderToken, conversationId) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  const res = await fetch(`${API}/messaging/stream`, {
    headers: { Authorization: `Bearer ${receiverToken}`, Accept: 'text/event-stream' },
    signal: controller.signal,
  });
  check(res.ok, 'SSE stream accepts an authenticated request', `HTTP ${res.status}`);
  if (!res.ok || !res.body) { clearTimeout(timer); return; }

  setTimeout(() => send(senderToken, conversationId, `wire probe ${Date.now()}`), 500);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let frame = null;

  let ping = null;
  try {
    while (!frame) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';
      // The heartbeat is a frame too; the message is the one with a payload.
      ping ??= parts.find((p) => p.includes('"ping"')) ?? null;
      frame = parts.find((p) => p.includes('data:') && !p.includes('"ping"')) ?? null;
    }
  } catch {
    // Aborted on timeout; `frame` stays null and the checks below report it.
  }
  clearTimeout(timer);
  controller.abort();

  check(Boolean(ping), 'the stream says it is alive at once (a `ping` frame)');
  check(Boolean(frame), 'a frame arrived on the stream');
  if (!frame) return;

  check(/^event: .+$/m.test(frame), 'frame carries an `event:` line', frame.split('\n')[0]);

  const dataLine = frame.split('\n').find((l) => l.startsWith('data:'));
  const body = JSON.parse(dataLine.slice(5).trim());
  check(
    !('statusCode' in body),
    'frame body is NOT wrapped in the response envelope',
    Object.keys(body).join(', ')
  );
  check(
    Boolean(body.payload?.conversationId),
    'frame body carries the payload where the client looks for it'
  );
}

(async () => {
  mkdirSync('screenshots', { recursive: true });

  const receiver = await signIn(RECEIVER);
  const sender = await signIn(SENDER);
  const conversationId = await openThread(sender.accessToken, receiver.account.id);
  console.log(`\n══ ${RECEIVER} ← ${SENDER} · thread ${conversationId} ══`);

  console.log('\n── the wire ──');
  await assertWireFormat(receiver.accessToken, sender.accessToken, conversationId);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: 'light',
  });
  await context.addInitScript(
    ([t, r, a]) => {
      localStorage.setItem('token', t);
      localStorage.setItem('refresh_token', r);
      localStorage.setItem('active_account', a);
    },
    [receiver.accessToken, receiver.refreshToken, JSON.stringify(receiver.account)]
  );
  // The app calls localhost:3000; point it at RT_API when that is elsewhere
  // (the test API on :3100).
  if (API !== 'http://localhost:3000') {
    await context.route(/^http:\/\/localhost:3000\//, (route) =>
      route.continue({ url: route.request().url().replace('http://localhost:3000', API) }),
    );
  }

  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && console.log('  ! console:', m.text().slice(0, 140)));

  // ── The badge moves from somewhere that is not the chat ──────────────────
  console.log('\n── the badge, from the dashboard ──');
  // `networkidle` never fires: the SSE stream is a request that stays open.
  await page.goto(`${APP}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForSelector('a[href="/messages"]', { timeout: 20_000 });
  await page.waitForTimeout(3000);

  const badge = page.locator('a[href="/messages"] .side-nav__menu-badge');
  const readBadge = async () =>
    (await badge.count()) ? (await badge.first().innerText()).trim() : '';

  const before = await readBadge();
  await send(sender.accessToken, conversationId, `badge probe ${Date.now()}`);
  await page.waitForTimeout(2500);
  const after = await readBadge();

  check(
    after !== before && after !== '',
    'sidebar badge moves with NO reload, while on another page',
    `${before || '(none)'} → ${after || '(none)'}`
  );
  await page.screenshot({ path: 'screenshots/realtime-badge.png' });

  // ── A bubble lands in an open thread ─────────────────────────────────────
  console.log('\n── the open thread ──');
  await page.goto(`${APP}/messages`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForSelector('.chat', { timeout: 20_000 });
  await page.waitForTimeout(2000);
  await page.locator('button.thread').first().click();
  await page.waitForTimeout(2000);

  const bubblesBefore = await page.locator('.bubble').count();
  const marker = `bubble probe ${Date.now()}`;
  await send(sender.accessToken, conversationId, marker);
  await page.waitForTimeout(2500);

  check(
    (await page.locator('.bubble').count()) === bubblesBefore + 1,
    'a bubble appears live in the open thread',
    `${bubblesBefore} → ${await page.locator('.bubble').count()}`
  );
  check(
    (await page.getByText(marker).count()) > 0,
    'the new message text is on screen without a reload'
  );
  const openRow = page.locator('button.thread.thread--active .thread__preview');
  const rowText = async () => ((await openRow.count()) ? (await openRow.innerText()).trim() : '');
  check(
    (await rowText()).includes(marker),
    "the open thread's row shows the message it just received",
    await rowText()
  );
  await page.screenshot({ path: 'screenshots/realtime-bubble.png' });

  // ── My own reply moves the row with the bubble ───────────────────────────
  console.log('\n── replying ──');
  const input = page.locator('.composer__input');
  const sendButton = page.locator('.composer__send');
  const [inputBox, sendBox] = [await input.boundingBox(), await sendButton.boundingBox()];
  check(
    inputBox && sendBox && Math.abs(inputBox.height - sendBox.height) <= 1,
    'Send is as tall as the box you type in',
    `${inputBox?.height} vs ${sendBox?.height}`
  );
  const reply = `reply probe ${Date.now()}`;
  await input.fill(reply);
  await sendButton.click();
  await page.waitForFunction(
    (text) => document.querySelector('button.thread.thread--active .thread__preview')?.textContent?.includes(text),
    reply,
    { timeout: 5000 }
  ).catch(() => undefined);
  check((await rowText()).includes(reply), 'my reply becomes the preview at once', await rowText());
  check(
    (await page.locator('.bubble--mine', { hasText: reply }).count()) === 1,
    'my reply shows once, not twice'
  );
  await page.waitForTimeout(1500);
  check(page.url().includes('/messages'), 'sending did not reload or leave the page');

  // ── What the stream never carried, caught up by itself ───────────────────
  // The receiver writes from their OTHER device. Their own message never comes
  // down their own stream — exactly like anything published while a stream
  // was down — so only a refetch can put it on this screen. Chromium's
  // offline emulation does not cut an open stream, so the network coming
  // back is simulated by the event the browser fires when it does.
  console.log('\n── written elsewhere, then the network returns ──');
  const elsewhere = `other-device probe ${Date.now()}`;
  await send(receiver.accessToken, conversationId, elsewhere);
  await page.waitForTimeout(2000);
  check(
    (await page.getByText(elsewhere).count()) === 0,
    '(not on screen yet — the stream does not carry my own messages)'
  );
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page
    .waitForFunction(
      (text) =>
        [...document.querySelectorAll('.bubble')].some((b) => b.textContent?.includes(text)) &&
        document.querySelector('button.thread.thread--active .thread__preview')?.textContent?.includes(text),
      elsewhere,
      { timeout: 15_000 }
    )
    .catch(() => undefined);
  check(
    (await page.locator('.bubble--mine', { hasText: elsewhere }).count()) === 1,
    'network back: the stream reconnects and the thread catches up, once'
  );
  check((await rowText()).includes(elsewhere), 'network back: and it is the preview', await rowText());
  const live = `after-reconnect probe ${Date.now()}`;
  await send(sender.accessToken, conversationId, live);
  await page.locator('.bubble', { hasText: live }).waitFor({ timeout: 8000 }).catch(() => undefined);
  check(
    (await page.locator('.bubble', { hasText: live }).count()) === 1,
    'and the new stream delivers live again'
  );
  await page.screenshot({ path: 'screenshots/realtime-resync.png' });

  // ── Reading it puts the badge away ───────────────────────────────────────
  await page.waitForTimeout(2000);
  check((await readBadge()) === '', 'badge clears once the thread is read');

  await browser.close();

  console.log(
    failures === 0
      ? '\nAll realtime checks passed.'
      : `\n${failures} realtime check(s) FAILED.`
  );
  process.exit(failures === 0 ? 0 : 1);
})();
