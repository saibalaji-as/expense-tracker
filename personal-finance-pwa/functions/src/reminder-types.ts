import type { Firestore } from 'firebase-admin/firestore';
import type { BatchResponse, Message, MulticastMessage } from 'firebase-admin/messaging';

/** The slice of Firebase Messaging the reminder scheduler uses (lets tests inject a fake). */
export interface ReminderMessaging {
  sendEach(messages: Message[]): Promise<BatchResponse>;
  sendEachForMulticast(message: MulticastMessage): Promise<BatchResponse>;
}

export interface TickDeps {
  db: Firestore;
  messaging: ReminderMessaging;
  /** Current time in ms since epoch (injected so tests control the clock). */
  nowMs: number;
}

/** Counts for the one log line per run. */
export interface TickSummary {
  dailyRead: number;
  dailySent: number;
  /** Due time moved forward without a push (overdue, duplicate token, already sent today). */
  dailyMoved: number;
  /** Due time cleared without a push (native, daily off, bad prefs, failed 7 days). */
  dailyCleared: number;
  /** Another run claimed the doc first. */
  lostClaims: number;
  /** Push attempts FCM rejected. */
  failed: number;
  datetimeRead: number;
  datetimeSent: number;
  /** Dead-token docs removed. */
  pruned: number;
  errors: number;
  ms: number;
}

export function newTickSummary(): TickSummary {
  return {
    dailyRead: 0,
    dailySent: 0,
    dailyMoved: 0,
    dailyCleared: 0,
    lostClaims: 0,
    failed: 0,
    datetimeRead: 0,
    datetimeSent: 0,
    pruned: 0,
    errors: 0,
    ms: 0,
  };
}

/** Max docs per query page. */
export const PAGE_SIZE = 500;

/** FCM error codes that mean the token is dead and the device doc should go. */
export function isStaleTokenError(code: string | undefined): boolean {
  return (
    code === 'messaging/registration-token-not-registered' ||
    code === 'messaging/invalid-registration-token'
  );
}

/** Firestore / gRPC FAILED_PRECONDITION: the doc changed since we read it. */
export function isLostClaim(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 9 || code === 'failed-precondition';
}
