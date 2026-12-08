import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { runReminderTick } from './send-reminders';
import { FakeFirestore, FakeMessaging } from './test-utils/fake-firestore';

vi.mock('firebase-functions', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

// 21:00 IST on 2026-12-08 is 15:30Z.
const DUE = Date.parse('2026-12-08T15:30:00Z');
const MIN = 60_000;
const iso = (ts: unknown) => new Date((ts as Timestamp).toMillis()).toISOString();

let fs: FakeFirestore;
let msg: FakeMessaging;

function webDevice(id: string, overrides: Record<string, unknown> = {}, dueMs = DUE) {
  fs.seed(`users/${id}`, {
    platform: 'web',
    enabled: true,
    dailyReminderEnabled: true,
    reminderHour: 21,
    reminderMinute: 0,
    timezone: 'Asia/Kolkata',
    fcmToken: `tok-${id}`,
    ownerUid: `owner-${id}`,
    nextReminderAt: Timestamp.fromMillis(dueMs),
    ...overrides,
  });
}

function tick(nowMs: number) {
  fs.nowMs = nowMs;
  return runReminderTick({ db: fs.asFirestore(), messaging: msg, nowMs });
}

beforeEach(() => {
  fs = new FakeFirestore(DUE);
  msg = new FakeMessaging();
});

describe('daily reminder', () => {
  it('pushes once at the due minute, moves to tomorrow, and costs one write', async () => {
    webDevice('a');
    const summary = await tick(DUE);

    expect(msg.count('daily')).toBe(1);
    expect(summary.dailySent).toBe(1);
    expect(fs.writes).toBe(1); // AC-8: one claim write per push
    const doc = fs.dataAt('users/a')!;
    expect(iso(doc.nextReminderAt)).toBe('2026-12-09T15:30:00.000Z');
    expect(doc.lastSentLocalDate).toBe('2026-12-08');
  });

  it('does nothing before the due minute, and sends nothing on later runs of the same minute', async () => {
    webDevice('a');
    await tick(DUE - MIN);
    expect(msg.count('daily')).toBe(0);
    await tick(DUE);
    await tick(DUE + MIN);
    expect(msg.count('daily')).toBe(1);
  });

  it('two overlapping runs on the same doc send one push (AC-6)', async () => {
    webDevice('a');
    const [first, second] = await Promise.all([tick(DUE), tick(DUE)]);

    expect(msg.count('daily')).toBe(1);
    expect(first.lostClaims + second.lostClaims).toBe(1);
  });

  it('a duplicate fcmToken is claimed for both docs but pushed once (AC-18)', async () => {
    webDevice('a', { fcmToken: 'same' });
    webDevice('b', { fcmToken: 'same' });
    await tick(DUE);

    expect(msg.count('daily')).toBe(1);
    for (const id of ['a', 'b']) {
      expect(iso(fs.dataAt(`users/${id}`)!.nextReminderAt)).toBe('2026-12-09T15:30:00.000Z');
    }
  });

  it('skips a doc already sent for that local day and moves it forward (AC-6, AC-7)', async () => {
    webDevice('a', { lastSentLocalDate: '2026-12-08' });
    await tick(DUE);

    expect(msg.count('daily')).toBe(0);
    expect(iso(fs.dataAt('users/a')!.nextReminderAt)).toBe('2026-12-09T15:30:00.000Z');
  });

  it('a doc more than 60 minutes late is not pushed; it moves to the next occurrence (AC-16)', async () => {
    webDevice('a');
    const summary = await tick(DUE + 61 * MIN);

    expect(msg.count('daily')).toBe(0);
    expect(summary.dailyMoved).toBe(1);
    expect(iso(fs.dataAt('users/a')!.nextReminderAt)).toBe('2026-12-09T15:30:00.000Z');
  });

  it('a doc exactly 60 minutes late is still pushed', async () => {
    webDevice('a');
    await tick(DUE + 60 * MIN);
    expect(msg.count('daily')).toBe(1);
  });

  describe('docs that must never be pushed leave the query with their due time cleared (AC-5, AC-15)', () => {
    const cases: [string, Record<string, unknown>][] = [
      ['native', { platform: 'native' }],
      ['no platform', { platform: undefined }],
      ['daily reminder off (legacy hourly)', { dailyReminderEnabled: false }],
      ['bad hour', { reminderHour: 25 }],
      ['missing minute', { reminderMinute: undefined }],
      ['non-integer hour', { reminderHour: 9.5 }],
      ['missing token', { fcmToken: undefined }],
    ];
    it.each(cases)('%s', async (_name, overrides) => {
      webDevice('a', overrides);
      const summary = await tick(DUE);

      expect(msg.count('daily')).toBe(0);
      expect(summary.dailyCleared).toBe(1);
      expect('nextReminderAt' in fs.dataAt('users/a')!).toBe(false);

      // Gone from the query: a second run reads nothing but the empty-query floor.
      fs.resetCounters();
      await tick(DUE + MIN);
      expect(fs.reads).toBe(2); // daily (empty) + datetime (empty)
    });
  });

  it('a stale-token error deletes the device doc (R1)', async () => {
    webDevice('a');
    msg.failures.set('tok-a', 'messaging/registration-token-not-registered');
    const summary = await tick(DUE);

    expect(summary.pruned).toBe(1);
    expect(fs.dataAt('users/a')).toBeUndefined();
  });

  it('another FCM error keeps the doc, moves it forward and counts the failed day (AC-15)', async () => {
    webDevice('a');
    msg.failures.set('tok-a', 'messaging/internal-error');
    const summary = await tick(DUE);

    expect(summary.failed).toBe(1);
    const doc = fs.dataAt('users/a')!;
    expect(doc.reminderFailDays).toBe(1);
    expect(iso(doc.nextReminderAt)).toBe('2026-12-09T15:30:00.000Z');
  });

  it('a successful push after failures resets the failure count', async () => {
    webDevice('a', { reminderFailDays: 3 });
    await tick(DUE);
    expect('reminderFailDays' in fs.dataAt('users/a')!).toBe(false);
  });

  it('never pushes a disabled device even with a due time', async () => {
    webDevice('a', { enabled: false });
    await tick(DUE);
    expect(msg.count('daily')).toBe(0);
  });
});

describe('datetime reminders', () => {
  function reminder(uid: string, id: string, overrides: Record<string, unknown> = {}) {
    fs.seed(`users/${uid}/reminders/${id}`, {
      type: 'datetime',
      status: 'active',
      notifiedAt: null,
      remindAt: Timestamp.fromMillis(DUE),
      title: 'Pay rent',
      ...overrides,
    });
  }
  function webToken(deviceId: string, uid: string, token: string) {
    // No `enabled`/`nextReminderAt`: a tokenOnly web registration.
    fs.seed(`users/${deviceId}`, { ownerUid: uid, platform: 'web', fcmToken: token });
  }

  it('pushes to the owner’s web tokens and never twice', async () => {
    reminder('u1', 'r1');
    webToken('dev1', 'u1', 'web-1');
    webToken('dev2', 'u1', 'web-2');

    const summary = await tick(DUE);
    expect(msg.count('datetime')).toBe(2);
    expect(summary.datetimeSent).toBe(2);
    expect(fs.dataAt('users/u1/reminders/r1')!.notifiedAt).toBeDefined();

    await tick(DUE + MIN);
    expect(msg.count('datetime')).toBe(2);
  });

  it('two overlapping runs send one push per token (AC-10)', async () => {
    reminder('u1', 'r1');
    webToken('dev1', 'u1', 'web-1');

    await Promise.all([tick(DUE), tick(DUE)]);
    expect(msg.count('datetime')).toBe(1);
  });

  it('a reminder whose owner has no web device is marked handled once and not read again (R3)', async () => {
    reminder('u2', 'r2');

    const summary = await tick(DUE);
    expect(msg.count('datetime')).toBe(0);
    const stored = fs.dataAt('users/u2/reminders/r2')!;
    expect(stored.serverNoWebTarget).toBe(true);
    expect(stored.notifiedAt).toBeDefined();
    expect(summary.errors).toBe(0);

    fs.resetCounters();
    await tick(DUE + MIN);
    expect(fs.reads).toBe(2); // two empty queries, nothing re-read
  });

  it('dead web tokens are pruned, live ones still get the push', async () => {
    reminder('u1', 'r1');
    webToken('dev1', 'u1', 'dead');
    webToken('dev2', 'u1', 'live');
    msg.failures.set('dead', 'messaging/invalid-registration-token');

    const summary = await tick(DUE);
    expect(summary.pruned).toBe(1);
    expect(fs.dataAt('users/dev1')).toBeUndefined();
    expect(fs.dataAt('users/dev2')).toBeDefined();
  });

  it('ignores reminders that are not due, not active, or already notified', async () => {
    reminder('u1', 'future', { remindAt: Timestamp.fromMillis(DUE + 5 * MIN) });
    reminder('u1', 'done', { status: 'completed' });
    reminder('u1', 'sent', { notifiedAt: Timestamp.fromMillis(DUE - MIN) });
    reminder('u1', 'location', { type: 'location' });
    webToken('dev1', 'u1', 'web-1');

    await tick(DUE);
    expect(msg.count('datetime')).toBe(0);
  });
});

describe('isolation between the two parts (AC-12)', () => {
  it('a failing daily query does not stop datetime reminders', async () => {
    fs.seed('users/u1/reminders/r1', {
      type: 'datetime',
      status: 'active',
      notifiedAt: null,
      remindAt: Timestamp.fromMillis(DUE),
      title: 'x',
    });
    fs.seed('users/dev1', { ownerUid: 'u1', platform: 'web', fcmToken: 'web-1' });
    fs.queryHook = (q) => {
      if (q.scope === 'col:users' && q.orderField === 'nextReminderAt') throw new Error('outage');
    };

    const summary = await tick(DUE);
    expect(summary.errors).toBe(1);
    expect(msg.count('datetime')).toBe(1);
  });

  it('a failing datetime query does not stop daily reminders', async () => {
    webDevice('a');
    fs.queryHook = (q) => {
      if (q.scope === 'group:reminders') throw new Error('outage');
    };

    const summary = await tick(DUE);
    expect(summary.errors).toBe(1);
    expect(msg.count('daily')).toBe(1);
  });
});

describe('paging', () => {
  it('handles more than one page of due devices', async () => {
    for (let i = 0; i < 1203; i++) webDevice(`d${i}`);
    const summary = await tick(DUE);

    expect(summary.dailySent).toBe(1203);
    expect(msg.count('daily')).toBe(1203);
  });
});
