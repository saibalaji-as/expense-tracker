import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import type { Message } from 'firebase-admin/messaging';
import { getDailyReminderMessage } from './reminder-messages';
import { isValidReminderTime, localDateKey, nextLocalOccurrence, resolveTimezone } from './scheduler-utils';
import { runDatetimePart } from './send-due-reminders';
import {
  PAGE_SIZE,
  isLostClaim,
  isStaleTokenError,
  newTickSummary,
  type TickDeps,
  type TickSummary,
} from './reminder-types';

/**
 * The one reminder scheduler (S-08). Replaces `sendReminders` + `sendDueReminders`.
 *
 * Daily part: web devices with the daily reminder on carry `nextReminderAt` (the
 * next UTC instant their local clock hits their chosen time). Each run reads ONLY
 * devices due now, so a free user costs about one read a day instead of 1,440.
 *
 * Datetime part: user-created date/time reminders (see send-due-reminders.ts).
 *
 * Daily delivery is at-most-once: the claim write (which moves `nextReminderAt`
 * forward) happens before the push, and carries a `lastUpdateTime` precondition
 * from the query snapshot, so no re-read is needed and two overlapping runs send
 * one push. A missed nudge is minor; a duplicate is annoying.
 *
 * Android never gets a server push for the daily reminder: it uses a local
 * notification, and `registerToken` clears `nextReminderAt` for native devices.
 */

/** A doc more than this late is not pushed; its due time just moves forward. */
const MAX_LATE_MS = 60 * 60_000;
/** Consecutive days of non-stale FCM errors before the due time is cleared. */
const MAX_FAIL_DAYS = 7;

type ClaimKind = 'send' | 'move' | 'clear';

interface Claim {
  doc: QueryDocumentSnapshot;
  kind: ClaimKind;
  fields: Record<string, unknown>;
  /** Set only for kind 'send'. */
  token?: string;
  localDate?: string;
}

function dueMillis(value: unknown): number {
  const toMillis = (value as { toMillis?: () => number } | null)?.toMillis;
  return typeof toMillis === 'function' ? (value as { toMillis: () => number }).toMillis() : NaN;
}

/** Decide what happens to one due device doc. Pure: no I/O. */
function planDoc(doc: QueryDocumentSnapshot, nowMs: number, sentTokens: Set<string>): Claim {
  const data = doc.data();
  const clear = (): Claim => ({ doc, kind: 'clear', fields: { nextReminderAt: FieldValue.delete() } });

  // Only web devices with the daily reminder on are ever pushed.
  if (data.platform !== 'web' || data.dailyReminderEnabled !== true) return clear();

  const { reminderHour, reminderMinute } = data;
  const token = typeof data.fcmToken === 'string' ? data.fcmToken : '';
  const dueMs = dueMillis(data.nextReminderAt);
  if (!isValidReminderTime(reminderHour, reminderMinute) || !token || Number.isNaN(dueMs)) {
    return clear();
  }

  const tz = resolveTimezone(data.timezone);
  const occurrenceDate = localDateKey(dueMs, tz);
  const lastSent = typeof data.lastSentLocalDate === 'string' ? data.lastSentLocalDate : undefined;
  const moveTo = (afterLocalDate?: string): Record<string, unknown> => ({
    nextReminderAt: Timestamp.fromMillis(
      nextLocalOccurrence(nowMs, tz, reminderHour, reminderMinute as number, afterLocalDate),
    ),
  });

  // Overdue (outage, long backlog): skip this occurrence, don't send a stale nudge.
  if (nowMs - dueMs > MAX_LATE_MS) {
    return { doc, kind: 'move', fields: moveTo(lastSent) };
  }
  // Already sent for this local day (e.g. the time was re-registered): no second push.
  if (lastSent === occurrenceDate) {
    return { doc, kind: 'move', fields: moveTo(occurrenceDate) };
  }

  const fields: Record<string, unknown> = {
    ...moveTo(occurrenceDate),
    lastSentLocalDate: occurrenceDate,
    reminderFailDays: FieldValue.delete(),
  };
  // Same token on two docs in one run: claim both, push once.
  if (sentTokens.has(token)) {
    return { doc, kind: 'move', fields };
  }
  sentTokens.add(token);
  return { doc, kind: 'send', fields: { ...fields, lastReminderSentAt: FieldValue.serverTimestamp() }, token, localDate: occurrenceDate };
}

async function runDailyPart(deps: TickDeps, summary: TickSummary): Promise<void> {
  const { db, messaging, nowMs } = deps;
  const now = Timestamp.fromMillis(nowMs);
  const sentTokens = new Set<string>();

  let last: QueryDocumentSnapshot | undefined;
  for (;;) {
    let query = db
      .collection('users')
      .where('enabled', '==', true)
      .where('nextReminderAt', '<=', now)
      .orderBy('nextReminderAt')
      .limit(PAGE_SIZE);
    if (last) query = query.startAfter(last);

    const snap = await query.get();
    summary.dailyRead += snap.size;
    if (snap.empty) break;
    last = snap.docs[snap.size - 1];

    // One claim write per doc, no re-read. Moving/clearing nextReminderAt takes the
    // doc out of this query, so nothing is read twice in a day.
    const claims = snap.docs.map((doc) => planDoc(doc, nowMs, sentTokens));
    const results = await Promise.allSettled(
      claims.map((c) => c.doc.ref.update(c.fields, { lastUpdateTime: c.doc.updateTime })),
    );

    const winners: { claim: Claim; writeTime: Timestamp }[] = [];
    results.forEach((result, i) => {
      const claim = claims[i];
      if (result.status === 'rejected') {
        if (isLostClaim(result.reason)) summary.lostClaims++;
        else summary.errors++;
        return;
      }
      if (claim.kind === 'clear') summary.dailyCleared++;
      else if (claim.kind === 'move') summary.dailyMoved++;
      else winners.push({ claim, writeTime: result.value.writeTime });
    });

    for (let start = 0; start < winners.length; start += PAGE_SIZE) {
      await sendChunk(winners.slice(start, start + PAGE_SIZE), messaging, summary);
    }

    if (snap.size < PAGE_SIZE) break;
  }
}

async function sendChunk(
  chunk: { claim: Claim; writeTime: Timestamp }[],
  messaging: TickDeps['messaging'],
  summary: TickSummary,
): Promise<void> {
  const messages: Message[] = chunk.map(({ claim }) => {
    const text = getDailyReminderMessage(claim.localDate as string);
    return {
      token: claim.token as string,
      notification: { title: text.title, body: text.body },
      webpush: {
        fcmOptions: { link: '/daily' },
        notification: {
          icon: '/icons/icon-192x192.png',
          badge: '/icons/icon-96x96.png',
          tag: 'spenza-reminder',
          requireInteraction: false,
          vibrate: [200, 100, 200],
        },
      },
    };
  });

  let responses;
  try {
    responses = (await messaging.sendEach(messages)).responses;
  } catch (err) {
    summary.errors += chunk.length;
    logger.error('daily reminder sendEach failed', { err: String(err) });
    return;
  }

  const followUps: Promise<unknown>[] = [];
  responses.forEach((response, i) => {
    if (response.success) {
      summary.dailySent++;
      return;
    }
    summary.failed++;
    const { claim, writeTime } = chunk[i];
    if (isStaleTokenError(response.error?.code)) {
      // Dead token: remove the device doc (S-08 R1), as the datetime part also does.
      summary.pruned++;
      followUps.push(claim.doc.ref.delete());
      return;
    }
    // Other FCM error: the claim already moved the due time forward (at-most-once).
    // Count the failed day; after MAX_FAIL_DAYS in a row stop trying this device.
    const failDays = (Number(claim.doc.data().reminderFailDays) || 0) + 1;
    const fields: Record<string, unknown> = { reminderFailDays: failDays };
    if (failDays >= MAX_FAIL_DAYS) fields.nextReminderAt = FieldValue.delete();
    followUps.push(
      claim.doc.ref.update(fields, { lastUpdateTime: writeTime }).catch(() => {
        summary.errors++;
      }),
    );
  });
  await Promise.allSettled(followUps);
}

/**
 * One scheduler tick: the daily part and the datetime part run independently, so
 * one failing never stops the other. Returns counts; the caller logs one line.
 */
export async function runReminderTick(deps: TickDeps): Promise<TickSummary> {
  const summary = newTickSummary();
  const started = Date.now();
  try {
    await runDailyPart(deps, summary);
  } catch (err) {
    summary.errors++;
    logger.error('daily reminder part failed', { err: String(err) });
  }
  try {
    await runDatetimePart(deps, summary);
  } catch (err) {
    summary.errors++;
    logger.error('datetime reminder part failed', { err: String(err) });
  }
  summary.ms = Date.now() - started;
  return summary;
}

// Runs every minute so per-user reminder minutes are respected even when the app is closed.
export const sendScheduledReminders = onSchedule(
  { schedule: 'every 1 minutes', timeoutSeconds: 300 },
  async () => {
    const summary = await runReminderTick({
      db: getFirestore(),
      messaging: getMessaging(),
      nowMs: Date.now(),
    });
    logger.info('reminder-tick', { ...summary });
  },
);
