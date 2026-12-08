import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { runBackfill } from './backfill-next-reminder';
import { FakeFirestore } from '../test-utils/fake-firestore';

const NOW = Date.parse('2026-12-08T10:00:00Z'); // 15:30 IST
const iso = (ts: unknown) => new Date((ts as Timestamp).toMillis()).toISOString();

function web(overrides: Record<string, unknown> = {}) {
  return {
    platform: 'web',
    enabled: true,
    dailyReminderEnabled: true,
    reminderHour: 21,
    reminderMinute: 0,
    timezone: 'Asia/Kolkata',
    fcmToken: 'tok',
    ...overrides,
  };
}

function seedMixed(fs: FakeFirestore) {
  fs.seed('users/good', web());
  fs.seed('users/good2', web({ timezone: 'America/New_York', reminderHour: 8 }));
  fs.seed('users/native', web({ platform: 'native' }));
  fs.seed('users/noplat', web({ platform: undefined }));
  fs.seed('users/disabled', web({ enabled: false }));
  fs.seed('users/dailyoff', web({ dailyReminderEnabled: false }));
  fs.seed('users/badprefs', web({ reminderHour: 40 }));
  fs.seed('users/notoken', web({ fcmToken: undefined }));
  fs.seed('users/already', web({ nextReminderAt: Timestamp.fromMillis(NOW + 1000) }));
}

describe('runBackfill', () => {
  it('dry run (the default) counts but writes nothing', async () => {
    const fs = new FakeFirestore(NOW);
    seedMixed(fs);

    const report = await runBackfill({ db: fs.asFirestore(), nowMs: NOW });

    expect(report.dryRun).toBe(true);
    expect(report.scanned).toBe(9);
    expect(report.wouldSet).toBe(2);
    expect(report.set).toBe(0);
    expect(fs.writes).toBe(0);
    expect('nextReminderAt' in fs.dataAt('users/good')!).toBe(false);
  });

  it('counts every skip reason', async () => {
    const fs = new FakeFirestore(NOW);
    seedMixed(fs);

    const { skipped } = await runBackfill({ db: fs.asFirestore(), nowMs: NOW });

    expect(skipped).toEqual({ native: 1, noPlatform: 1, disabled: 1, dailyOff: 1, badPrefs: 2, alreadySet: 1 });
  });

  it('--apply sets only web + enabled + daily-on docs, with a buffer after now', async () => {
    const fs = new FakeFirestore(NOW);
    seedMixed(fs);

    const report = await runBackfill({ db: fs.asFirestore(), nowMs: NOW, dryRun: false });

    expect(report.set).toBe(2);
    expect(fs.writes).toBe(2);
    expect(iso(fs.dataAt('users/good')!.nextReminderAt)).toBe('2026-12-08T15:30:00.000Z');
    expect(iso(fs.dataAt('users/good2')!.nextReminderAt)).toBe('2026-12-08T13:00:00.000Z');
    for (const id of ['native', 'noplat', 'disabled', 'dailyoff', 'badprefs', 'notoken']) {
      expect('nextReminderAt' in fs.dataAt(`users/${id}`)!).toBe(false);
    }
    // A value that was already set is left exactly as it was.
    expect((fs.dataAt('users/already')!.nextReminderAt as Timestamp).toMillis()).toBe(NOW + 1000);
  });

  it('the buffer: a reminder 5 minutes away is pushed to the next day, not fired at once', async () => {
    const fs = new FakeFirestore(NOW);
    fs.seed('users/soon', web({ reminderHour: 15, reminderMinute: 35 })); // 15:35 IST, 5 min from now
    await runBackfill({ db: fs.asFirestore(), nowMs: NOW, dryRun: false });

    expect(iso(fs.dataAt('users/soon')!.nextReminderAt)).toBe('2026-12-09T10:05:00.000Z');
  });

  it('a second run changes nothing (idempotent)', async () => {
    const fs = new FakeFirestore(NOW);
    seedMixed(fs);
    await runBackfill({ db: fs.asFirestore(), nowMs: NOW, dryRun: false });
    fs.resetCounters();

    const again = await runBackfill({ db: fs.asFirestore(), nowMs: NOW + 60_000, dryRun: false });

    expect(again.set).toBe(0);
    expect(again.wouldSet).toBe(0);
    expect(fs.writes).toBe(0);
    expect(again.skipped.alreadySet).toBe(3);
  });

  it('does not overwrite a doc that changed between the read and the write', async () => {
    const fs = new FakeFirestore(NOW);
    fs.seed('users/a', web());
    fs.seed('users/b', web({ fcmToken: 'tok-b' }));

    // Simulate registerToken updating `a` right after the backfill reads it.
    let injected = false;
    const realBatch = fs.batch.bind(fs);
    fs.batch = () => {
      if (!injected) {
        injected = true;
        void fs.ref('users/a').update({ nextReminderAt: Timestamp.fromMillis(NOW + 99_000) });
      }
      return realBatch();
    };

    const report = await runBackfill({ db: fs.asFirestore(), nowMs: NOW, dryRun: false });

    expect(report.raceSkipped).toBe(1);
    expect(report.set).toBe(1);
    expect((fs.dataAt('users/a')!.nextReminderAt as Timestamp).toMillis()).toBe(NOW + 99_000);
    expect('nextReminderAt' in fs.dataAt('users/b')!).toBe(true);
  });

  it('pages through more than 500 docs', async () => {
    const fs = new FakeFirestore(NOW);
    for (let i = 0; i < 1203; i++) fs.seed(`users/d${String(i).padStart(5, '0')}`, web({ fcmToken: `t${i}` }));

    const report = await runBackfill({ db: fs.asFirestore(), nowMs: NOW, dryRun: false });

    expect(report.scanned).toBe(1203);
    expect(report.set).toBe(1203);
  });
});
