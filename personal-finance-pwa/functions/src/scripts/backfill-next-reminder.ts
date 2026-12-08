/**
 * One-time backfill for S-08: give every existing WEB device that has the daily
 * reminder on a `nextReminderAt`, so the new scheduler (which reads only due
 * devices) picks it up. Firestore cannot query for a missing field, so this cannot
 * be a scheduler fallback — it has to be run once, by the owner.
 *
 * Rules (all must hold for a doc to be set):
 *   platform == 'web', enabled == true, dailyReminderEnabled == true,
 *   valid reminderHour/reminderMinute, an fcmToken, and no nextReminderAt yet.
 * Native docs, docs with no `platform`, disabled and daily-off docs are skipped.
 *
 * Safe to re-run: it only fills missing values, so a second run sets 0.
 * Value: the next local reminder time after (now + buffer), so nobody gets a
 * nudge the moment it runs. Each write carries a `lastUpdateTime` precondition, so
 * a doc that `registerToken` changed meanwhile is never overwritten.
 *
 * Usage (from personal-finance-pwa/functions, after `npm run build`):
 *   GCLOUD_PROJECT=spenza-notifications node lib/scripts/backfill-next-reminder.js           # dry run (default)
 *   GCLOUD_PROJECT=spenza-notifications node lib/scripts/backfill-next-reminder.js --apply   # writes
 * Needs Application Default Credentials with Firestore access. Read cost: one read
 * per `users` doc, once. It is not part of the daily read budget.
 */
import * as admin from 'firebase-admin';
import { FieldPath, Timestamp } from 'firebase-admin/firestore';
import type { Firestore, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { isValidReminderTime, nextLocalOccurrence, resolveTimezone } from '../scheduler-utils';
import { PAGE_SIZE, isLostClaim } from '../reminder-types';

export interface BackfillReport {
  dryRun: boolean;
  scanned: number;
  /** Dry run: docs that would be set. Real run: same number, before writing. */
  wouldSet: number;
  /** Docs actually written (always 0 on a dry run). */
  set: number;
  /** Docs that changed between the read and the write and were left alone. */
  raceSkipped: number;
  skipped: {
    native: number;
    noPlatform: number;
    disabled: number;
    dailyOff: number;
    badPrefs: number;
    alreadySet: number;
  };
}

export interface BackfillOptions {
  db: Firestore;
  nowMs: number;
  /** Default true: count only, write nothing. */
  dryRun?: boolean;
  /** Minutes added to "now" before finding the next occurrence. Default 15. */
  bufferMin?: number;
}

export async function runBackfill(options: BackfillOptions): Promise<BackfillReport> {
  const { db, nowMs, dryRun = true, bufferMin = 15 } = options;
  const report: BackfillReport = {
    dryRun,
    scanned: 0,
    wouldSet: 0,
    set: 0,
    raceSkipped: 0,
    skipped: { native: 0, noPlatform: 0, disabled: 0, dailyOff: 0, badPrefs: 0, alreadySet: 0 },
  };

  let last: QueryDocumentSnapshot | undefined;
  for (;;) {
    let query = db.collection('users').orderBy(FieldPath.documentId()).limit(PAGE_SIZE);
    if (last) query = query.startAfter(last);
    const snap = await query.get();
    if (snap.empty) break;
    last = snap.docs[snap.size - 1];
    report.scanned += snap.size;

    const targets: { doc: QueryDocumentSnapshot; value: Timestamp }[] = [];
    for (const doc of snap.docs) {
      const data = doc.data();
      if (data.nextReminderAt != null) {
        report.skipped.alreadySet++;
      } else if (data.platform === 'native') {
        report.skipped.native++;
      } else if (data.platform !== 'web') {
        report.skipped.noPlatform++;
      } else if (data.enabled !== true) {
        report.skipped.disabled++;
      } else if (data.dailyReminderEnabled !== true) {
        report.skipped.dailyOff++;
      } else if (
        !isValidReminderTime(data.reminderHour, data.reminderMinute) ||
        typeof data.fcmToken !== 'string' ||
        !data.fcmToken
      ) {
        report.skipped.badPrefs++;
      } else {
        const next = nextLocalOccurrence(
          nowMs + bufferMin * 60_000,
          resolveTimezone(data.timezone),
          data.reminderHour,
          data.reminderMinute as number,
        );
        targets.push({ doc, value: Timestamp.fromMillis(next) });
      }
    }
    report.wouldSet += targets.length;

    if (!dryRun && targets.length > 0) {
      report.set += await writePage(db, targets, report);
    }

    if (snap.size < PAGE_SIZE) break;
  }
  return report;
}

/** Writes one page in a batch; on a precondition failure retries doc by doc. */
async function writePage(
  db: Firestore,
  targets: { doc: QueryDocumentSnapshot; value: Timestamp }[],
  report: BackfillReport,
): Promise<number> {
  try {
    const batch = db.batch();
    for (const { doc, value } of targets) {
      batch.update(doc.ref, { nextReminderAt: value }, { lastUpdateTime: doc.updateTime });
    }
    await batch.commit();
    return targets.length;
  } catch (err) {
    if (!isLostClaim(err)) throw err;
  }

  let written = 0;
  for (const { doc, value } of targets) {
    try {
      await doc.ref.update({ nextReminderAt: value }, { lastUpdateTime: doc.updateTime });
      written++;
    } catch (err) {
      if (!isLostClaim(err)) throw err;
      report.raceSkipped++;
    }
  }
  return written;
}

async function main(): Promise<void> {
  const apply = process.argv.slice(2).includes('--apply');
  admin.initializeApp();
  const report = await runBackfill({ db: admin.firestore(), nowMs: Date.now(), dryRun: !apply });
  console.log(JSON.stringify(report, null, 2));
  if (report.dryRun) {
    console.log('Dry run: nothing was written. Re-run with --apply to write.');
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
