import { describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { runReminderTick } from './send-reminders';
import { nextLocalOccurrence } from './scheduler-utils';
import { FakeFirestore, FakeMessaging } from './test-utils/fake-firestore';

/**
 * S-08 AC-1: Firestore reads over a simulated 24 hours at 10,000 devices must stay
 * under 20,000. Reads are COUNTED by the fake (each returned doc is 1 read, an empty
 * query is 1 read), not calculated. Before S-08 the same 10,000 devices cost
 * 1,440 x 10,000 = 14.4 million reads a day.
 */

vi.mock('firebase-functions', () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

const MIN = 60_000;
const SIM_START = Date.parse('2026-12-08T00:00:00Z');
const BUDGET = 20_000;
const DEVICES = 10_000;
const ZONES = ['Asia/Kolkata', 'America/New_York', 'UTC', 'Europe/London', 'Asia/Tokyo'];

function dueIn(tz: string, hour: number, minute: number, from = SIM_START) {
  return Timestamp.fromMillis(nextLocalOccurrence(from, tz, hour, minute));
}

function seedNormalDevices(fs: FakeFirestore) {
  for (let i = 0; i < DEVICES; i++) {
    const tz = ZONES[i % ZONES.length];
    const hour = i % 24;
    const minute = (i * 7) % 60;
    fs.seed(`users/dev-${i}`, {
      platform: 'web',
      enabled: true,
      dailyReminderEnabled: true,
      reminderHour: hour,
      reminderMinute: minute,
      timezone: tz,
      fcmToken: `tok-${i}`,
      ownerUid: `owner-${i}`,
      nextReminderAt: dueIn(tz, hour, minute),
    });
  }
}

/** Runs 1,440 one-minute ticks covering (SIM_START, SIM_START + 24h]. */
async function simulateDay(fs: FakeFirestore, msg: FakeMessaging) {
  for (let k = 1; k <= 1440; k++) {
    const nowMs = SIM_START + k * MIN;
    fs.nowMs = nowMs;
    await runReminderTick({ db: fs.asFirestore(), messaging: msg, nowMs });
  }
}

function pushesPerToken(msg: FakeMessaging, kind: 'daily' | 'datetime') {
  const counts = new Map<string, number>();
  for (const s of msg.sent) {
    if (s.kind === kind) counts.set(s.token, (counts.get(s.token) ?? 0) + 1);
  }
  return counts;
}

describe('read budget at 10,000 devices over 24 hours', () => {
  it('case A: 10,000 web devices, daily reminder on', async () => {
    const fs = new FakeFirestore(SIM_START);
    const msg = new FakeMessaging();
    seedNormalDevices(fs);

    await simulateDay(fs, msg);

    const perToken = pushesPerToken(msg, 'daily');
    console.log(`case A: ${fs.reads} reads, ${fs.writes} writes, ${msg.sent.length} pushes`);

    expect(fs.reads).toBeLessThan(BUDGET);
    // Floor is 2 empty queries x 1,440 runs; each device is then read about once.
    expect(fs.reads).toBeGreaterThanOrEqual(2 * 1440);
    expect(perToken.size).toBe(DEVICES);
    expect([...perToken.values()].every((n) => n === 1)).toBe(true); // exactly one push each
    expect(fs.writes).toBe(DEVICES); // one claim write per push (AC-8)
    expect(fs.deletes).toBe(0);
  }, 300_000);

  it('case B: case A plus poison docs and 500 datetime reminders', async () => {
    const fs = new FakeFirestore(SIM_START);
    const msg = new FakeMessaging();
    seedNormalDevices(fs);

    const poison = (prefix: string, count: number, make: (i: number) => Record<string, unknown>) => {
      const paths: string[] = [];
      for (let i = 0; i < count; i++) {
        const path = `users/${prefix}-${i}`;
        fs.seed(path, make(i));
        paths.push(path);
      }
      return paths;
    };
    const base = (i: number, extra: Record<string, unknown>) => ({
      platform: 'web',
      enabled: true,
      dailyReminderEnabled: true,
      reminderHour: 3,
      reminderMinute: 0,
      timezone: 'UTC',
      fcmToken: `p-${i}-${extra.kind ?? ''}`,
      ownerUid: `p-owner-${i}`,
      nextReminderAt: dueIn('UTC', 3, 0),
      ...extra,
    });

    // Seeded one-off docs: each must be read once and then leave the query.
    const native = poison('native', 1000, (i) => base(i, { kind: 'n', platform: 'native', nextReminderAt: Timestamp.fromMillis(SIM_START - 3 * 60 * MIN) }));
    const noPlatform = poison('noplat', 500, (i) => base(i, { kind: 'np', platform: undefined, nextReminderAt: Timestamp.fromMillis(SIM_START - 5 * MIN) }));
    const badPrefs = poison('bad', 500, (i) => base(i, { kind: 'b', reminderHour: 99 }));
    const dailyOff = poison('off', 500, (i) => base(i, { kind: 'o', dailyReminderEnabled: false }));
    // Repeaters: due on more than one day, but at most once per day.
    const overdue = poison('late', 500, (i) => base(i, { kind: 'l', nextReminderAt: Timestamp.fromMillis(SIM_START - 120 * MIN) }));
    const dupes = poison('dup', 500, (i) => base(i, { fcmToken: `dup-${i % 250}` }));
    const erroring = poison('err', 500, (i) => base(i, { fcmToken: `err-${i}` }));
    for (let i = 0; i < 500; i++) msg.failures.set(`err-${i}`, 'messaging/internal-error');
    // Never due: no nextReminderAt, so the query never returns them.
    poison('tokenonly', 300, (i) => ({ platform: 'web', fcmToken: `to-${i}`, ownerUid: `to-owner-${i}` }));
    poison('hourly', 300, (i) => ({ platform: 'web', enabled: true, dailyReminderEnabled: false, fcmToken: `h-${i}`, ownerUid: `h-owner-${i}` }));
    poison('disabled', 300, (i) => ({ platform: 'web', enabled: false, fcmToken: `d-${i}`, ownerUid: `d-owner-${i}` }));

    // 500 datetime reminders spread over the day; 50 owners have no web device (R3).
    const reminders: string[] = [];
    for (let i = 0; i < 500; i++) {
      const path = `users/r-owner-${i}/reminders/r-${i}`;
      fs.seed(path, {
        type: 'datetime',
        status: 'active',
        notifiedAt: null,
        remindAt: Timestamp.fromMillis(SIM_START + (i * 2.8 + 1) * MIN),
        title: `reminder ${i}`,
      });
      reminders.push(path);
      if (i >= 50) fs.seed(`users/r-web-${i}`, { ownerUid: `r-owner-${i}`, platform: 'web', fcmToken: `rw-${i}` });
    }

    await simulateDay(fs, msg);
    console.log(`case B: ${fs.reads} reads, ${fs.writes} writes, ${fs.deletes} deletes, ${msg.sent.length} pushes`);

    expect(fs.reads).toBeLessThan(BUDGET);

    const readsOf = (paths: string[]) => Math.max(...paths.map((p) => fs.docReads.get(p) ?? 0));
    // Each of these leaves the query on first read: read once, never again (AC-15).
    for (const group of [native, noPlatform, badPrefs, dailyOff, dupes, erroring, reminders]) {
      expect(readsOf(group)).toBe(1);
    }
    // Overdue docs are skipped, then become normal: due again within the day, so up to 2 reads.
    expect(readsOf(overdue)).toBeLessThanOrEqual(2);

    // Native, no-platform, bad-prefs and daily-off docs never get a push.
    const dailyPush = pushesPerToken(msg, 'daily');
    for (const prefix of ['n', 'np', 'b', 'o']) {
      expect([...dailyPush.keys()].some((t) => t.endsWith(`-${prefix}`))).toBe(false);
    }
    // A duplicate token is pushed once, not twice.
    expect([...dailyPush.entries()].filter(([t]) => t.startsWith('dup-')).every(([, n]) => n === 1)).toBe(true);
    // All 450 reminders with a web device got a push; the other 50 were handled without one (R3).
    expect(msg.count('datetime')).toBe(450);
    expect(Math.max(...pushesPerToken(msg, 'datetime').values())).toBe(1);
    expect(fs.dataAt('users/r-owner-0/reminders/r-0')!.serverNoWebTarget).toBe(true);
  }, 300_000);
});

describe('a device whose token always fails', () => {
  it('stops being tried after 7 failed days (AC-15)', async () => {
    const fs = new FakeFirestore(SIM_START);
    const msg = new FakeMessaging();
    msg.failures.set('bad-token', 'messaging/internal-error');
    fs.seed('users/flaky', {
      platform: 'web',
      enabled: true,
      dailyReminderEnabled: true,
      reminderHour: 9,
      reminderMinute: 0,
      timezone: 'UTC',
      fcmToken: 'bad-token',
      ownerUid: 'o',
      nextReminderAt: dueIn('UTC', 9, 0),
    });

    for (let k = 1; k <= 8 * 1440; k++) {
      const nowMs = SIM_START + k * MIN;
      fs.nowMs = nowMs;
      await runReminderTick({ db: fs.asFirestore(), messaging: msg, nowMs });
    }

    expect(msg.sent.filter((s) => s.token === 'bad-token')).toHaveLength(7);
    expect(fs.docReads.get('users/flaky')).toBe(7); // read once a day, then never
    const doc = fs.dataAt('users/flaky')!;
    expect('nextReminderAt' in doc).toBe(false);
    expect(doc.reminderFailDays).toBe(7);
  }, 300_000);
});
