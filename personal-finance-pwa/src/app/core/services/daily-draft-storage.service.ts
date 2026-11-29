import { Injectable, inject } from '@angular/core';
import { AuthService } from './auth.service';

/** Dedicated database (P-08); separate from the frozen storage keys in ai/AI_RULES.md. */
const DB_NAME = 'spenza-daily-draft';
const STORE_NAME = 'entries';
/** A stuck IndexedDB must never block the Daily route. */
const READ_TIMEOUT_MS = 1500;

export type DailyDraftKey = 'draft' | 'receipt';

interface OwnedRecord<T> {
  owner: string;
  value: T;
}

/**
 * Best-effort disk storage for the unsaved Daily draft and receipt.
 * Records are tied to the signed-in account. Operations run one at a time in call
 * order, so a slow earlier write cannot bring back a cleared draft.
 * Failures are swallowed: the in-memory state keeps working.
 */
@Injectable({ providedIn: 'root' })
export class DailyDraftStorageService {
  private readonly authService = inject(AuthService);
  private queue: Promise<unknown> = Promise.resolve();

  write(key: DailyDraftKey, value: unknown): void {
    const owner = this.authService.userEmail();
    if (!owner) return;
    void this.enqueue('readwrite', (store) => store.put({ owner, value }, key));
  }

  remove(key: DailyDraftKey): void {
    void this.enqueue('readwrite', (store) => store.delete(key));
  }

  /** Returns the current account's record. Another account's record is deleted. */
  async read<T>(key: DailyDraftKey): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const record = await Promise.race([
      this.enqueue<OwnedRecord<T>>('readonly', (store) => store.get(key)),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), READ_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timer);

    const owner = this.authService.userEmail();
    if (!record || !owner) return null;
    if (record.owner !== owner) {
      this.remove(key);
      return null;
    }
    return record.value;
  }

  private enqueue<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest
  ): Promise<T | undefined> {
    const result = this.queue
      .then(() => this.run<T>(mode, operation))
      .catch(() => undefined);
    this.queue = result;
    return result;
  }

  private async run<T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest
  ): Promise<T | undefined> {
    if (typeof indexedDB === 'undefined') return undefined;
    const db = await this.open();
    try {
      return await new Promise<T | undefined>((resolve, reject) => {
        const transaction = db.transaction(STORE_NAME, mode);
        const request = operation(transaction.objectStore(STORE_NAME));
        transaction.oncomplete = () => resolve(request.result as T | undefined);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      db.close();
    }
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
}
