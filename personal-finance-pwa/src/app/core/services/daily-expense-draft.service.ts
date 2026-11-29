import { Injectable, inject } from '@angular/core';
import { DailyDraftStorageService } from './daily-draft-storage.service';

export interface DailyExpenseDraft {
  expenseType: string;
  amount: number | null;
  date: string;
  accountId: string;
  comment: string;
  splitBillMode: boolean;
  splitRows: Array<{
    id: string;
    type: string;
    amount: number | null;
    comment: string;
  }>;
}

@Injectable({ providedIn: 'root' })
export class DailyExpenseDraftService {
  private readonly storage = inject(DailyDraftStorageService);
  private draft: DailyExpenseDraft | null = null;
  /** Bumped on every save/clear so a late disk read never overrides newer state. */
  private revision = 0;

  /** Loads the persisted draft after a full reload. */
  async restore(): Promise<void> {
    if (this.draft) return;
    const revision = this.revision;
    const stored = await this.storage.read<DailyExpenseDraft>('draft');
    if (stored && revision === this.revision) {
      this.draft = this.clone(stored);
    }
  }

  getDraft(): DailyExpenseDraft | null {
    return this.draft ? this.clone(this.draft) : null;
  }

  saveDraft(draft: DailyExpenseDraft): void {
    this.revision += 1;
    this.draft = this.clone(draft);
    this.persist();
  }

  /** Deletes only the disk copy; the draft stays in memory. */
  removePersisted(): void {
    this.storage.remove('draft');
  }

  /** Writes the in-memory draft to disk. */
  persist(): void {
    if (!this.draft) return;
    // A date and the default account alone are not user work. Persisting them would
    // reopen a later launch on an old date.
    if (this.hasContent(this.draft)) {
      this.storage.write('draft', this.clone(this.draft));
    } else {
      this.removePersisted();
    }
  }

  private hasContent(draft: DailyExpenseDraft): boolean {
    return !!(draft.expenseType || draft.amount || draft.comment.trim()
      || draft.splitBillMode || draft.splitRows.length);
  }

  clearDraft(): void {
    this.revision += 1;
    this.draft = null;
    this.storage.remove('draft');
  }

  private clone(draft: DailyExpenseDraft): DailyExpenseDraft {
    return {
      ...draft,
      splitRows: draft.splitRows.map((row) => ({ ...row })),
    };
  }
}
