import { Injectable, computed, inject, isDevMode, signal } from '@angular/core';
import { StorageService } from './storage.service';
import { AuthService } from './auth.service';
import {
  NOTIFICATION_INBOX_STORAGE_KEY,
  NotificationInboxItem,
  NotificationInboxStatus,
} from '../models/notification-inbox.model';
import { ExpenseEntry } from '../models/expense-entry.model';
import {
  findAutoMatches,
  inboxItemMatchesUser,
  parseInbox,
  PastedCandidate,
  unloggedWithin24h,
  pendingTotal,
} from '../utils/notification-inbox.util';

/**
 * Reads and mutates the device-local notification inbox written by the
 * Android spend-notification listener.
 *
 * PRIVACY: inbox items contain SMS-derived text and stay in Capacitor
 * Preferences only — never persisted to Drive or family Firestore sync.
 * On web the inbox is simply empty (the listener is Android-only).
 */
@Injectable({ providedIn: 'root' })
export class NotificationInboxService {
  private readonly storage = inject(StorageService);
  private readonly auth = inject(AuthService);

  /** All inbox items belonging to the signed-in user, newest first. */
  readonly items = signal<NotificationInboxItem[]>([]);
  readonly loaded = signal(false);

  readonly pendingItems = computed(() =>
    this.items().filter((item) => item.status === 'pending'),
  );
  /** Pending alerts from the last 24h (reminder summary). */
  readonly unlogged24h = computed(() => unloggedWithin24h(this.items()));
  readonly pendingCount = computed(() => this.pendingItems().length);
  readonly handledItems = computed(() =>
    this.items().filter((item) => item.status !== 'pending'),
  );

  /** Serializes read-modify-write cycles so concurrent mutations can't clobber. */
  #writeQueue: Promise<void> = Promise.resolve();

  pendingExpenseTotal(currency: string): number {
    return pendingTotal(this.items(), currency);
  }

  /** Reloads the inbox from Preferences (call on screen open / app resume). */
  async load(): Promise<void> {
    try {
      const raw = await this.storage.get(NOTIFICATION_INBOX_STORAGE_KEY);
      const email = this.auth.userEmail();
      const all = parseInbox(raw);
      const mine = all
        .filter((item) => inboxItemMatchesUser(item, email))
        .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt));
      this.items.set(mine);
    } catch (error) {
      if (isDevMode()) { console.warn('[NotificationInbox] Failed to load inbox:', error); }
      this.items.set([]);
    } finally {
      this.loaded.set(true);
    }
  }

  /**
   * Adds a detection from a user-pasted message (already deduped by the caller)
   * as a pending item, in the same raw store/format the native listener writes.
   */
  async addPasted(candidate: PastedCandidate): Promise<void> {
    const item: NotificationInboxItem = {
      id: crypto.randomUUID(),
      userEmail: this.auth.userEmail() ?? null,
      detectedAt: new Date().toISOString(),
      kind: candidate.kind,
      amount: candidate.amount,
      currency: candidate.currency,
      comment: candidate.comment,
      sourceApp: candidate.sourceApp,
      cardLast4: candidate.cardLast4,
      status: 'pending',
    };
    this.items.update((items) => [item, ...items]);
    const task = this.#writeQueue.then(async () => {
      const raw = await this.storage.get(NOTIFICATION_INBOX_STORAGE_KEY);
      let all: unknown[] = [];
      try {
        const parsed = raw ? JSON.parse(raw) : [];
        all = Array.isArray(parsed) ? parsed : [];
      } catch { /* start fresh */ }
      all.push(item);
      await this.storage.set(NOTIFICATION_INBOX_STORAGE_KEY, JSON.stringify(all));
    });
    this.#writeQueue = task.catch(() => undefined);
    return task;
  }

  async markLogged(itemId: string, linkedEntryId?: string): Promise<void> {
    await this.#setStatus(itemId, 'logged', linkedEntryId);
  }

  async dismiss(itemId: string): Promise<void> {
    await this.#setStatus(itemId, 'dismissed');
  }

  /**
   * Restores an item's earlier status/link — used when a save that already
   * claimed the item (status flipped synchronously) fails validation.
   */
  async restore(previous: NotificationInboxItem): Promise<void> {
    await this.#setStatus(previous.id, previous.status, previous.linkedEntryId, !previous.linkedEntryId);
  }

  /**
   * Marks pending expense-like detections whose amount matches an expense
   * already logged on the same local day as auto-handled. Returns the number
   * of items matched.
   */
  async autoMatch(entries: readonly ExpenseEntry[]): Promise<number> {
    const matches = findAutoMatches(this.items(), entries);
    for (const [itemId, entryId] of matches) {
      // Re-check: an explicit log/dismiss may have landed while we awaited.
      const current = this.items().find((item) => item.id === itemId);
      if (current?.status !== 'pending') continue;
      await this.#setStatus(itemId, 'auto-handled', entryId);
    }
    return matches.length;
  }

  async #setStatus(
    itemId: string,
    status: NotificationInboxStatus,
    linkedEntryId?: string,
    clearLink = false,
  ): Promise<void> {
    const statusChangedAt = new Date().toISOString();
    const apply = <T extends object>(record: T): T => {
      const next: Record<string, unknown> = { ...record, status, statusChangedAt };
      if (linkedEntryId) next['linkedEntryId'] = linkedEntryId;
      else if (clearLink) delete next['linkedEntryId'];
      return next as T;
    };

    // Reflect in memory SYNCHRONOUSLY: the auto-match effect reads items(), and
    // a deferred update let it re-label a just-saved detection "Already logged"
    // (auto-handled) before the explicit logged status landed.
    this.items.update((items) =>
      items.map((item) => (item.id === itemId ? apply(item) : item)),
    );

    const task = this.#writeQueue.then(async () => {
      // Re-read raw storage so items of other accounts (or ones added by the
      // native listener since our last load) are preserved on write.
      const raw = await this.storage.get(NOTIFICATION_INBOX_STORAGE_KEY);
      let all: unknown[];
      try {
        const parsed = raw ? JSON.parse(raw) : [];
        all = Array.isArray(parsed) ? parsed : [];
      } catch {
        all = [];
      }

      let changed = false;
      const next = all.map((rawItem) => {
        if (!rawItem || typeof rawItem !== 'object') return rawItem;
        const record = rawItem as Record<string, unknown>;
        if (record['id'] !== itemId) return rawItem;
        changed = true;
        return apply(record);
      });

      if (changed) {
        await this.storage.set(NOTIFICATION_INBOX_STORAGE_KEY, JSON.stringify(next));
      }
    });

    // Keep the queue alive even when a task fails.
    this.#writeQueue = task.catch((error) => {
      if (isDevMode()) { console.warn('[NotificationInbox] Failed to update item:', error); }
    });
    return task;
  }
}
