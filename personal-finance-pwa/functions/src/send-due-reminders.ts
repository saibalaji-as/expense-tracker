import { logger } from 'firebase-functions';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { DocumentReference, QueryDocumentSnapshot } from 'firebase-admin/firestore';
import {
  PAGE_SIZE,
  isLostClaim,
  isStaleTokenError,
  type TickDeps,
  type TickSummary,
} from './reminder-types';

/**
 * Server-side delivery for user-created date/time reminders (the "datetime" part
 * of the merged scheduler in send-reminders.ts).
 *
 * Why this exists: on the web the client could only fire a reminder while a tab
 * was open (and native scheduled a local OS notification only on the device that
 * created it). This is the single source of truth for delivering
 * `users/{uid}/reminders` of type `datetime` across every web device the user has
 * registered — independent of any tab being open.
 *
 * Native devices keep their own local notifications, so we deliberately push
 * ONLY to web tokens here to avoid double-notifying native users.
 *
 * A reminder is delivered on the first run where `remindAt <= now`. Delivery is
 * claimed by stamping `notifiedAt` with a `lastUpdateTime` precondition taken from
 * the query snapshot, so overlapping runs never double-send and no re-read is
 * needed (S-08).
 *
 * A reminder whose owner has no web device is also stamped (`serverNoWebTarget`),
 * without a push. Otherwise it would stay due and be read again every minute until
 * the client expired it (S-08 R3). Native devices still fire their own local
 * notification.
 */

interface WebToken {
  token: string;
  ref: DocumentReference;
}

export async function runDatetimePart(deps: TickDeps, summary: TickSummary): Promise<void> {
  const { db, messaging, nowMs } = deps;
  const now = Timestamp.fromMillis(nowMs);

  // Resolve a user's web FCM tokens once per run (a user may own several).
  const tokenCache = new Map<string, WebToken[]>();
  const resolveWebTokens = async (uid: string): Promise<WebToken[]> => {
    const cached = tokenCache.get(uid);
    if (cached) return cached;
    const snap = await db
      .collection('users')
      .where('ownerUid', '==', uid)
      .where('platform', '==', 'web')
      .get();
    summary.datetimeRead += snap.size;
    const tokens = snap.docs
      .map((d) => ({ token: d.data().fcmToken as string | undefined, ref: d.ref }))
      .filter((t): t is WebToken => !!t.token);
    tokenCache.set(uid, tokens);
    return tokens;
  };

  let last: QueryDocumentSnapshot | undefined;
  for (;;) {
    let query = db
      .collectionGroup('reminders')
      .where('type', '==', 'datetime')
      .where('status', '==', 'active')
      .where('notifiedAt', '==', null)
      .where('remindAt', '<=', now)
      .orderBy('remindAt')
      .limit(PAGE_SIZE);
    if (last) query = query.startAfter(last);

    const dueSnap = await query.get();
    summary.datetimeRead += dueSnap.size;
    if (dueSnap.empty) break;
    last = dueSnap.docs[dueSnap.size - 1];

    for (const doc of dueSnap.docs) {
      const userRef = doc.ref.parent.parent; // users/{uid}
      if (!userRef) continue;
      const reminder = doc.data();

      const targets = await resolveWebTokens(userRef.id);

      if (!targets.length) {
        // Nobody to push to: mark it handled so it leaves the query (S-08 R3).
        try {
          await doc.ref.update(
            { notifiedAt: FieldValue.serverTimestamp(), serverNoWebTarget: true },
            { lastUpdateTime: doc.updateTime },
          );
        } catch (err) {
          if (isLostClaim(err)) summary.lostClaims++;
          else summary.errors++;
        }
        continue;
      }

      // Claim delivery; a changed doc means another run (or the client) got there first.
      try {
        await doc.ref.update(
          { notifiedAt: FieldValue.serverTimestamp() },
          { lastUpdateTime: doc.updateTime },
        );
      } catch (err) {
        if (isLostClaim(err)) summary.lostClaims++;
        else summary.errors++;
        continue;
      }

      const title = (reminder.title as string)?.trim() || 'You have a reminder';
      try {
        const resp = await messaging.sendEachForMulticast({
          tokens: targets.map((t) => t.token),
          notification: {
            title: 'Spenza Reminder',
            body: title,
          },
          webpush: {
            fcmOptions: { link: '/reminders' },
            notification: {
              icon: '/icons/icon-192x192.png',
              badge: '/icons/icon-96x96.png',
              tag: `spenza-reminder-${doc.id}`,
              requireInteraction: true,
              vibrate: [200, 100, 200],
            },
          },
          data: { type: 'reminder', reminderId: doc.id, url: '/reminders' },
        });

        summary.datetimeSent += resp.successCount;
        summary.failed += resp.failureCount;

        // Prune tokens FCM tells us are dead so future runs stay clean.
        const deletions: Promise<unknown>[] = [];
        resp.responses.forEach((r, i) => {
          if (r.success) return;
          if (isStaleTokenError(r.error?.code)) {
            deletions.push(targets[i].ref.delete());
            summary.pruned++;
          }
        });
        await Promise.allSettled(deletions);
      } catch (err) {
        summary.errors++;
        logger.error('datetime reminder send failed', { reminderId: doc.id, err: String(err) });
      }
    }

    if (dueSnap.size < PAGE_SIZE) break;
  }
}
