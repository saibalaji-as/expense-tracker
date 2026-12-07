import { Injectable, signal } from '@angular/core';

/**
 * Open/closed state of the mobile "Log expense" bottom sheet.
 *
 * The form itself lives in DailyExpenseComponent (single implementation of the
 * save/receipt/voice/split logic); this service only lets the app-shell's
 * floating + button ask that component to show it from any page. On desktop the
 * form stays inline and the flag is ignored.
 */
@Injectable({ providedIn: 'root' })
export class LogExpenseSheetService {
  private readonly open = signal(false);

  readonly isOpen = this.open.asReadonly();

  show(): void {
    this.open.set(true);
  }

  hide(): void {
    this.open.set(false);
  }
}
