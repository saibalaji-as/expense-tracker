import { inject } from '@angular/core';
import { ResolveFn } from '@angular/router';
import { DailyExpenseDraftService } from '../services/daily-expense-draft.service';
import { ReceiptExtractionSessionService } from '../services/receipt-extraction-session.service';

/** Loads the persisted draft and receipt before the Daily component is created. */
export const dailyDraftResolver: ResolveFn<boolean> = async () => {
  const drafts = inject(DailyExpenseDraftService);
  const receipts = inject(ReceiptExtractionSessionService);
  await Promise.all([drafts.restore(), receipts.restore()]);
  return true;
};
