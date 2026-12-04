import {
  IConversationSummary,
  IMessage,
  IStreamEvent,
} from '../models/messaging.model';
import {
  appendMessage,
  lastMessageFrom,
  mergeInbox,
  mergeThread,
  messageFrom,
  settleLastMessage,
  settleMessage,
  withLastMessage,
} from './inbox-sync';

const row = (
  id: string,
  at: string | null,
  extra: Partial<IConversationSummary> = {}
): IConversationSummary => ({
  id,
  kind: 'DIRECT',
  title: id.toUpperCase(),
  subtitle: null,
  subject: null,
  audienceLabel: null,
  repliesDisabled: false,
  lastMessage: at
    ? { preview: `${id} said`, at, sender: 'x', mine: false, read: false }
    : null,
  unread: 0,
  mutedUntil: null,
  updatedAt: at ?? '2026-12-01T08:00:00.000Z',
  ...extra,
});

const bubble = (
  id: string,
  createdAt: string,
  extra: Partial<IMessage> = {}
): IMessage => ({
  id,
  body: id,
  kind: 'TEXT',
  sender: 'x',
  mine: false,
  createdAt,
  ...extra,
});

const arrived: IStreamEvent = {
  type: 'message:new',
  payload: {
    conversationId: 'hod',
    messageId: 'm9',
    body: 'Hello sir, are you available to come to the office asap?',
    sender: 'hod-id',
    createdAt: '2026-12-04T08:46:00.000Z',
  },
};

describe('inbox-sync — the list and the open thread agree', () => {
  it('a message in the OPEN thread replaces its "No messages yet" preview', () => {
    // The 2026-12-04 screenshot: the bubble arrived, the row did not move.
    const rows = [row('other', '2026-12-03T10:00:00.000Z'), row('hod', null)];

    const next = withLastMessage(rows, 'hod', lastMessageFrom(arrived), 'clear');

    expect(next[0].id).toBe('hod');
    expect(next[0].lastMessage?.preview).toBe(arrived.payload.body ?? null);
    expect(next[0].unread).toBe(0);
    expect(messageFrom(arrived).body).toBe(next[0].lastMessage?.preview ?? '');
  });

  it('a message in another thread raises its unread and moves it up', () => {
    const rows = [row('other', '2026-12-03T10:00:00.000Z'), row('hod', null)];

    const next = withLastMessage(rows, 'hod', lastMessageFrom(arrived), 'add');

    expect(next.map((r) => r.id)).toEqual(['hod', 'other']);
    expect(next[0].unread).toBe(1);
    expect(next[0].updatedAt).toBe('2026-12-04T08:46:00.000Z');
  });

  it('settles my row only while it still shows the message I sent', () => {
    const sending = withLastMessage(
      [row('hod', null)],
      'hod',
      {
        preview: 'on my way',
        at: '2026-12-04T09:00:00.000Z',
        sender: null,
        mine: true,
        read: false,
        pending: true,
        localId: 'pending-1',
      },
      'keep'
    );
    const saved = bubble('m10', '2026-12-04T09:00:01.000Z', {
      body: 'on my way',
      mine: true,
    });

    const settled = settleLastMessage(sending, 'hod', 'pending-1', saved);
    expect(settled[0].lastMessage?.pending).toBeFalsy();
    expect(settled[0].lastMessage?.at).toBe('2026-12-04T09:00:01.000Z');

    // A reply landed before my send came back: the row is the reply's.
    const replied = withLastMessage(
      sending,
      'hod',
      lastMessageFrom(arrived),
      'clear'
    );
    expect(
      settleLastMessage(replied, 'hod', 'pending-1', saved)[0].lastMessage
    ).toEqual(replied[0].lastMessage);

    const failed = settleLastMessage(sending, 'hod', 'pending-1', null);
    expect(failed[0].lastMessage?.failed).toBeTrue();
    expect(failed[0].lastMessage?.preview).toBe('on my way');
  });

  it('a stale inbox response does not put an old preview back', () => {
    const live = withLastMessage(
      [row('hod', null)],
      'hod',
      lastMessageFrom(arrived),
      'add'
    );
    // Read from the server a moment BEFORE the message was written.
    const snapshot = [row('hod', null, { title: 'HOD NUR' })];

    const merged = mergeInbox(live, snapshot, null);

    expect(merged[0].lastMessage?.preview).toBe(arrived.payload.body ?? null);
    expect(merged[0].unread).toBe(1);
    expect(merged[0].title).toBe('HOD NUR');
  });

  it('a fresh inbox response wins, newest first, and the open thread has nothing unread', () => {
    const onScreen = [row('a', '2026-12-04T08:00:00.000Z')];
    const snapshot = [
      row('a', '2026-12-04T08:30:00.000Z', { unread: 2 }),
      row('b', '2026-12-04T09:00:00.000Z', { unread: 1 }),
    ];

    const merged = mergeInbox(onScreen, snapshot, 'a');

    expect(merged.map((r) => r.id)).toEqual(['b', 'a']);
    expect(merged[1].lastMessage?.at).toBe('2026-12-04T08:30:00.000Z');
    expect(merged[1].unread).toBe(0);
    expect(merged[0].unread).toBe(1);
  });

  it('a refetched thread keeps what is sending, what failed and what just arrived', () => {
    const onScreen = [
      bubble('m1', '2026-12-04T08:00:00.000Z'),
      bubble('m2', '2026-12-04T08:10:00.000Z'),
      bubble('pending-1', '2026-12-04T08:11:00.000Z', { pending: true }),
      bubble('pending-0', '2026-12-04T07:00:00.000Z', { failed: true }),
    ];
    const fresh = [
      bubble('m1', '2026-12-04T08:00:00.000Z'),
      bubble('m2', '2026-12-04T08:10:00.000Z', { read: true }),
    ];

    const merged = mergeThread(onScreen, fresh);

    expect(merged.map((m) => m.id)).toEqual([
      'm1',
      'm2',
      'pending-1',
      'pending-0',
    ]);
    expect(merged[1].read).toBeTrue();

    // Something the stream delivered after the page was read is kept…
    const later = [...fresh, bubble('m3', '2026-12-04T08:20:00.000Z')];
    expect(mergeThread(later, fresh).map((m) => m.id)).toEqual([
      'm1',
      'm2',
      'm3',
    ]);
    // …and something the server no longer has, from before, is not.
    expect(
      mergeThread([bubble('gone', '2026-12-04T07:59:00.000Z')], fresh).map(
        (m) => m.id
      )
    ).toEqual(['m1', 'm2']);
  });

  it('never shows one message twice', () => {
    const rows = [bubble('m9', '2026-12-04T08:46:00.000Z')];
    expect(appendMessage(rows, messageFrom(arrived))).toBe(rows);

    // A refetch brought my message in before my send came back.
    const withBoth = [
      bubble('m10', '2026-12-04T09:00:01.000Z', { mine: true }),
      bubble('pending-1', '2026-12-04T09:00:00.000Z', { pending: true }),
    ];
    const saved = bubble('m10', '2026-12-04T09:00:01.000Z', { mine: true });
    expect(settleMessage(withBoth, 'pending-1', saved).map((m) => m.id)).toEqual(
      ['m10']
    );
    expect(
      settleMessage([withBoth[1]], 'pending-1', saved).map((m) => m.id)
    ).toEqual(['m10']);
  });
});
