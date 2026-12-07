import { DebtAccount } from '../models';
import { CardRecords, cardCycleState, daysBetweenStr } from './credit-card-cycle';
import { toLocalDateString } from './local-date';

/**
 * Compact per-card summary for the Expenses screen's "important updates" strip.
 * Pure view-model over the cycle engine (credit-card-cycle.ts): no amounts or
 * dates are recomputed here, only classified.
 *
 *  - 'overdue'  : bill unpaid, due date passed        (daysRemaining < 0)
 *  - 'dueToday' : bill unpaid, due today              (daysRemaining = 0)
 *  - 'due'      : bill unpaid, due in the future      (daysRemaining > 0)
 *  - 'unpaid'   : bill unpaid but no due date known   (daysRemaining = null)
 *  - 'paid'     : nothing due on the latest bill; amount = current outstanding
 */
export type CardUpdateKind = 'overdue' | 'dueToday' | 'due' | 'unpaid' | 'paid';

export interface CardUpdateChip {
  debtId: string;
  name: string;
  kind: CardUpdateKind;
  /** Whole days until the due date; negative when overdue; null when unknown. */
  daysRemaining: number | null;
  /** Bill due for unpaid kinds, total outstanding for 'paid'. */
  amount: number;
}

const KIND_ORDER: Record<CardUpdateKind, number> = {
  overdue: 0,
  dueToday: 1,
  due: 2,
  unpaid: 3,
  paid: 4,
};

export function buildCardUpdateChips(
  debts: readonly DebtAccount[],
  records: CardRecords,
  now: Date = new Date()
): CardUpdateChip[] {
  const todayStr = toLocalDateString(now);
  const chips: CardUpdateChip[] = [];

  for (const card of debts) {
    if (card.type !== 'credit-card' || card.status !== 'active') continue;
    const state = cardCycleState(card, records, now);

    if (state.billDue > 0) {
      const daysRemaining = state.dueDateStr ? daysBetweenStr(todayStr, state.dueDateStr) : null;
      const kind: CardUpdateKind =
        daysRemaining === null ? 'unpaid' : daysRemaining < 0 ? 'overdue' : daysRemaining === 0 ? 'dueToday' : 'due';
      chips.push({ debtId: card.id, name: card.name, kind, daysRemaining, amount: state.billDue });
    } else {
      chips.push({ debtId: card.id, name: card.name, kind: 'paid', daysRemaining: null, amount: state.totalOutstanding });
    }
  }

  // Most urgent first (overdue, then soonest due); stable for equal urgency.
  return chips
    .map((chip, index) => ({ chip, index }))
    .sort(
      (a, b) =>
        KIND_ORDER[a.chip.kind] - KIND_ORDER[b.chip.kind] ||
        (a.chip.daysRemaining ?? 0) - (b.chip.daysRemaining ?? 0) ||
        a.index - b.index
    )
    .map(({ chip }) => chip);
}
