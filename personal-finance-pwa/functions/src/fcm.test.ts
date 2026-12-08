import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { nextLocalOccurrence } from './scheduler-utils';

// S-08: registerToken keeps `nextReminderAt` in step with the daily-reminder prefs so
// the scheduler can query only due devices. Only web devices ever get a due time.

const state = vi.hoisted(() => ({
  existing: undefined as Record<string, unknown> | undefined,
  sets: [] as { id: string; payload: Record<string, unknown>; options: unknown }[],
}));

vi.mock('firebase-admin', async () => {
  const { FieldValue: RealFieldValue } = await vi.importActual<typeof import('firebase-admin/firestore')>(
    'firebase-admin/firestore',
  );
  const firestore: any = () => ({
    collection: () => ({
      doc: (id: string) => ({
        get: async () => ({ exists: state.existing !== undefined, data: () => state.existing }),
        set: async (payload: Record<string, unknown>, options: unknown) => {
          state.sets.push({ id, payload, options });
        },
        delete: async () => {},
      }),
    }),
  });
  firestore.FieldValue = RealFieldValue;
  return { firestore, default: { firestore } };
});

vi.mock('./auth', () => ({
  requireFirebaseUid: async () => 'owner-1',
}));

import { registerToken } from './fcm';

const NOW = Date.parse('2026-12-08T10:00:00Z'); // 15:30 IST
const invoke = registerToken as unknown as (req: unknown, res: unknown) => unknown;

function fakeResponse() {
  const emitter = new EventEmitter();
  let finished!: () => void;
  const res: any = Object.assign(emitter, {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, unknown>,
    done: new Promise<void>((resolve) => {
      finished = resolve;
    }),
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      emitter.emit('finish');
      finished();
      return res;
    },
    setHeader(name: string, value: unknown) {
      res.headers[name.toLowerCase()] = value;
      return res;
    },
    getHeader(name: string) {
      return res.headers[name.toLowerCase()];
    },
    end() {
      emitter.emit('finish');
      finished();
      return res;
    },
  });
  return res;
}

async function register(body: Record<string, unknown>) {
  const res = fakeResponse();
  await invoke(
    { method: 'POST', headers: { authorization: 'Bearer t' }, body: { userId: 'dev-1', fcmToken: 'tok', ...body }, query: {} },
    res,
  );
  await res.done;
  return res;
}

const lastPayload = () => state.sets[state.sets.length - 1].payload;
const isDelete = (value: unknown) =>
  value !== null && typeof value === 'object' && FieldValue.delete().isEqual(value as FieldValue);
const ms = (value: unknown) => (value as Timestamp).toMillis();

const dailyOn = { platform: 'web', timezone: 'Asia/Kolkata', dailyReminderEnabled: true, reminderHour: 21, reminderMinute: 0 };

beforeEach(() => {
  state.existing = undefined;
  state.sets.length = 0;
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('registerToken sets and clears nextReminderAt (S-08)', () => {
  it('web + daily on: stores the next local 21:00 as a Timestamp', async () => {
    const res = await register(dailyOn);

    expect(res.statusCode).toBe(200);
    expect(ms(lastPayload().nextReminderAt)).toBe(Date.parse('2026-12-08T15:30:00Z'));
    expect(isDelete(lastPayload().reminderFailDays)).toBe(true);
  });

  it('web + daily off: deletes the due time', async () => {
    await register({ ...dailyOn, dailyReminderEnabled: false });
    expect(isDelete(lastPayload().nextReminderAt)).toBe(true);
  });

  it('web + invalid time: deletes the due time', async () => {
    await register({ ...dailyOn, reminderHour: 25 });
    expect(isDelete(lastPayload().nextReminderAt)).toBe(true);
  });

  it('native: always deletes the due time, even with the daily reminder on', async () => {
    await register({ ...dailyOn, platform: 'native' });
    expect(isDelete(lastPayload().nextReminderAt)).toBe(true);
  });

  it('no platform (old client): leaves nextReminderAt alone (D-17)', async () => {
    const { platform: _platform, ...withoutPlatform } = dailyOn;
    await register(withoutPlatform);
    expect('nextReminderAt' in lastPayload()).toBe(false);
  });

  it('invalid timezone falls back to UTC for the due time', async () => {
    await register({ ...dailyOn, timezone: 'Not/AZone' });
    expect(ms(lastPayload().nextReminderAt)).toBe(Date.parse('2026-12-08T21:00:00Z'));
  });

  it('changing the time after today was already sent moves the next push to tomorrow (AC-7)', async () => {
    state.existing = { ownerUid: 'owner-1', lastSentLocalDate: '2026-12-08' };
    await register({ ...dailyOn, reminderHour: 23 }); // 23:00 IST is still ahead of 15:30 IST today
    expect(ms(lastPayload().nextReminderAt)).toBe(Date.parse('2026-12-09T17:30:00Z'));
  });

  it('turning the reminder on when not yet sent today keeps today', async () => {
    state.existing = { ownerUid: 'owner-1', lastSentLocalDate: '2026-12-07' };
    await register({ ...dailyOn, reminderHour: 23 });
    expect(ms(lastPayload().nextReminderAt)).toBe(Date.parse('2026-12-08T17:30:00Z'));
  });
});

describe('tokenOnly registrations', () => {
  it('do not touch the daily fields or the due time', async () => {
    state.existing = { ownerUid: 'owner-1', enabled: true, dailyReminderEnabled: true, reminderHour: 21, reminderMinute: 0, timezone: 'Asia/Kolkata' };
    await register({ platform: 'web', tokenOnly: true, timezone: 'Asia/Kolkata' });

    const payload = lastPayload();
    expect('nextReminderAt' in payload).toBe(false);
    expect('enabled' in payload).toBe(false);
    expect('dailyReminderEnabled' in payload).toBe(false);
  });

  it('recompute the due time when the timezone changed (web, daily on) (AC-17)', async () => {
    state.existing = { ownerUid: 'owner-1', enabled: true, dailyReminderEnabled: true, reminderHour: 21, reminderMinute: 0, timezone: 'Asia/Kolkata' };
    await register({ platform: 'web', tokenOnly: true, timezone: 'America/New_York' });

    expect(ms(lastPayload().nextReminderAt)).toBe(nextLocalOccurrence(NOW, 'America/New_York', 21, 0));
    expect('dailyReminderEnabled' in lastPayload()).toBe(false);
  });

  it('do not opt in a device whose daily reminder is off, even if the timezone changed', async () => {
    state.existing = { ownerUid: 'owner-1', enabled: true, dailyReminderEnabled: false, timezone: 'Asia/Kolkata' };
    await register({ platform: 'web', tokenOnly: true, timezone: 'America/New_York' });
    expect('nextReminderAt' in lastPayload()).toBe(false);
  });

  it('do not opt in a device that was never enabled', async () => {
    await register({ platform: 'web', tokenOnly: true, timezone: 'America/New_York' });
    expect('nextReminderAt' in lastPayload()).toBe(false);
  });
});

describe('unchanged behaviour', () => {
  it('still refuses a registration owned by another account', async () => {
    state.existing = { ownerUid: 'someone-else' };
    const res = await register(dailyOn);
    expect(res.statusCode).toBe(403);
    expect(state.sets).toHaveLength(0);
  });

  it('still requires userId and fcmToken', async () => {
    const res = await register({ userId: '' });
    expect(res.statusCode).toBe(400);
  });
});
