import { describe, it, expect } from 'vitest';
import { LogExpenseSheetService } from './log-expense-sheet.service';

describe('LogExpenseSheetService', () => {
  it('starts closed, opens on show() and closes on hide()', () => {
    const svc = new LogExpenseSheetService();
    expect(svc.isOpen()).toBe(false);
    svc.show();
    expect(svc.isOpen()).toBe(true);
    svc.hide();
    expect(svc.isOpen()).toBe(false);
  });
});
