// P-08: the unsaved Daily draft and the selected receipt must survive a full app reload.
// A "reload" is modelled as a fresh Angular injector (new service instances) over the
// same on-disk IndexedDB, which is faked here because jsdom ships none.
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DailyExpenseComponent } from '../../features/daily-expense/daily-expense.component';
import { AiReceiptExtractionService } from './ai-receipt-extraction.service';
import { AuthService } from './auth.service';
import { CurrencyService } from './currency.service';
import { DailyExpenseDraft, DailyExpenseDraftService } from './daily-expense-draft.service';
import { I18nService } from './i18n.service';
import { ReceiptExtractionSessionService } from './receipt-extraction-session.service';
import { ReceiptExtractionService } from './receipt-extraction.service';

/** Minimal in-memory IndexedDB: only what the draft store uses. Requests settle in call order. */
function createFakeIndexedDb() {
  const disk = new Map<string, unknown>();
  const later = (fn: () => void) => setTimeout(fn, 0);
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => undefined,
    close: () => undefined,
    transaction: () => {
      const tx: any = {};
      const run = (op: () => unknown) => {
        const request: any = {};
        later(() => {
          request.result = op();
          tx.oncomplete?.();
        });
        return request;
      };
      tx.objectStore = () => ({
        get: (key: string) => run(() => disk.get(key)),
        put: (value: unknown, key: string) => run(() => void disk.set(key, value)),
        delete: (key: string) => run(() => void disk.delete(key)),
      });
      return tx;
    },
  };
  return {
    disk,
    open: () => {
      const request: any = { result: db };
      later(() => request.onsuccess?.());
      return request;
    },
  };
}

const userEmail = signal<string | null>('a@example.com');
const extractWithStatus = vi.fn();

/** Fresh injector = fresh service instances, as after a full reload. */
function boot() {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: AuthService, useValue: { userEmail, firebaseUid: signal(null), isAuthenticated: signal(true) } },
      { provide: AiReceiptExtractionService, useValue: { extractWithStatus } },
      { provide: ReceiptExtractionService, useValue: {} },
      { provide: I18nService, useValue: { locale: () => 'en', t: (k: string) => k } },
      { provide: CurrencyService, useValue: { currency: () => 'INR' } },
    ],
  });
  return {
    drafts: TestBed.inject(DailyExpenseDraftService) as any,
    receipts: TestBed.inject(ReceiptExtractionSessionService) as any,
  };
}

/** Let fire-and-forget disk writes land. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const draft: DailyExpenseDraft = {
  expenseType: 'Food & Groceries',
  amount: 450,
  date: '2026-11-20',
  accountId: 'acc-1',
  comment: 'weekly veg',
  splitBillMode: true,
  splitRows: [{ id: 'r1', type: 'Miscellaneous', amount: 450, comment: 'bag' }],
};
const receiptFile = () => new File(['receipt-bytes'], 'bill.jpg', { type: 'image/jpeg', lastModified: 1000 });

describe('Daily draft persistence across reload (P-08)', () => {
  let idb: ReturnType<typeof createFakeIndexedDb>;

  beforeEach(() => {
    idb = createFakeIndexedDb();
    vi.stubGlobal('indexedDB', idb);
    userEmail.set('a@example.com');
    extractWithStatus.mockReset();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('keeps the form draft after a fresh service instance', async () => {
    boot().drafts.saveDraft(draft);
    await settle();

    const { drafts } = boot();
    await drafts.restore?.();

    expect(drafts.getDraft()).toEqual(draft);
  });

  it('keeps the selected receipt after a fresh service instance, without re-running AI', async () => {
    boot().receipts.setSelectedFile(receiptFile());
    await settle();

    const { receipts } = boot();
    await receipts.restore?.();

    const restored: File | null = receipts.selectedFile();
    expect(restored?.name).toBe('bill.jpg');
    expect(restored?.type).toBe('image/jpeg');
    expect(restored?.size).toBe(receiptFile().size);
    expect(extractWithStatus).not.toHaveBeenCalled();
  });

  it('does not bring back a cleared draft or receipt', async () => {
    const first = boot();
    first.drafts.saveDraft(draft);
    first.receipts.setSelectedFile(receiptFile());
    first.drafts.clearDraft();
    first.receipts.clear();
    await settle();

    const { drafts, receipts } = boot();
    await Promise.all([drafts.restore(), receipts.restore()]);

    expect(drafts.getDraft()).toBeNull();
    expect(receipts.selectedFile()).toBeNull();
    expect(idb.disk.size).toBe(0);
  });

  it("never restores another account's draft or receipt, and deletes it", async () => {
    const first = boot();
    first.drafts.saveDraft(draft);
    first.receipts.setSelectedFile(receiptFile());
    await settle();

    userEmail.set('b@example.com');
    const { drafts, receipts } = boot();
    await Promise.all([drafts.restore(), receipts.restore()]);
    await settle();

    expect(drafts.getDraft()).toBeNull();
    expect(receipts.selectedFile()).toBeNull();
    expect(idb.disk.size).toBe(0);
  });

  it('does not persist a receipt picked in edit mode', async () => {
    const { receipts } = boot();
    receipts.persistSelection = false;
    receipts.setSelectedFile(receiptFile());
    await settle();

    expect(idb.disk.size).toBe(0);
  });

  it('does not persist a draft that only holds a date and the default account', async () => {
    const first = boot();
    first.drafts.saveDraft(draft);
    first.drafts.saveDraft({
      ...draft, expenseType: '', amount: null, comment: '', splitBillMode: false, splitRows: [],
    });
    await settle();

    const { drafts } = boot();
    await drafts.restore();

    expect(drafts.getDraft()).toBeNull();
  });

  it('keeps newer state when a disk read finishes late', async () => {
    boot().drafts.saveDraft(draft);
    await settle();

    const { drafts } = boot();
    const restoring = drafts.restore();
    drafts.saveDraft({ ...draft, amount: 999 });
    await restoring;

    expect(drafts.getDraft()?.amount).toBe(999);
  });

  /** Runs the component's real commit wrapper against real draft services. */
  const commit = (services: ReturnType<typeof boot>, store: () => Promise<void>): Promise<void> =>
    (DailyExpenseComponent.prototype as any).commitWithoutStoredDraft.call(
      { draftService: services.drafts, receiptExtractionSession: services.receipts },
      store
    );

  it('drops the disk copy while the expense is still saving, so it cannot be saved twice', async () => {
    const first = boot();
    first.drafts.saveDraft(draft);
    first.receipts.setSelectedFile(receiptFile());
    void commit(first, () => new Promise<void>(() => undefined)); // Drive write never returns
    await settle();

    expect(first.drafts.getDraft()).toEqual(draft); // still on screen
    expect(idb.disk.size).toBe(0);
  });

  it('writes the draft and receipt back when the save is rejected', async () => {
    const first = boot();
    first.drafts.saveDraft(draft);
    first.receipts.setSelectedFile(receiptFile());

    await expect(commit(first, () => Promise.reject(new Error('overdraft')))).rejects.toThrow('overdraft');
    await settle();

    expect([...idb.disk.keys()].sort()).toEqual(['draft', 'receipt']);
  });
});
