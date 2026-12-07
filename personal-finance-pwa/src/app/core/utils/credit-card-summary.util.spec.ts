import { describe, expect, it } from 'vitest';
import { buildCardUpdateChips } from './credit-card-summary.util';
import { CardStatement, DebtAccount, DebtPayment } from '../models';

function card(overrides: Partial<DebtAccount> = {}): DebtAccount {
  return {
    id: 'cc-1',
    name: 'HDFC Card',
    type: 'credit-card',
    principalAmount: 100000,
    remainingBalance: 5000,
    startDate: '2026-01-01',
    status: 'active',
    billGenerationDay: 25,
    paymentDueDay: 15,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

// Latest bill 2026-08-25 (5000 confirmed), due 2026-09-15.
const statement: CardStatement = {
  billDateStr: '2026-08-25',
  amount: 5000,
  source: 'user',
  updatedAt: '2026-08-26T00:00:00Z',
};
const withStatement = (overrides: Partial<DebtAccount> = {}) => card({ statement, ...overrides });

const pay = (amount: number, date: string): DebtPayment => ({
  id: `p-${date}`,
  debtId: 'cc-1',
  expenseId: `e-${date}`,
  accountId: 'bank',
  amount,
  date,
  createdAt: `${date}T10:00:00Z`,
});

const records = (payments: DebtPayment[] = []) => ({ entries: [], adjustments: [], payments });
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 10, 0, 0);

describe('buildCardUpdateChips', () => {
  it('shows days remaining and bill due for an unpaid bill', () => {
    const [chip] = buildCardUpdateChips([withStatement()], records(), at(2026, 9, 10));
    expect(chip).toMatchObject({ kind: 'due', daysRemaining: 5, amount: 5000, name: 'HDFC Card' });
  });

  it('flags due today', () => {
    const [chip] = buildCardUpdateChips([withStatement()], records(), at(2026, 9, 15));
    expect(chip).toMatchObject({ kind: 'dueToday', daysRemaining: 0, amount: 5000 });
  });

  it('flags overdue with negative days', () => {
    const [chip] = buildCardUpdateChips([withStatement()], records(), at(2026, 9, 18));
    expect(chip).toMatchObject({ kind: 'overdue', daysRemaining: -3, amount: 5000 });
  });

  it('uses the remaining bill after a part payment', () => {
    const [chip] = buildCardUpdateChips(
      [withStatement({ remainingBalance: 3000 })],
      records([pay(2000, '2026-09-01')]),
      at(2026, 9, 10)
    );
    expect(chip).toMatchObject({ kind: 'due', amount: 3000 });
  });

  it('shows current outstanding once the bill is paid', () => {
    const [chip] = buildCardUpdateChips(
      [withStatement({ remainingBalance: 1200 })],
      records([pay(5000, '2026-09-01')]),
      at(2026, 9, 10)
    );
    expect(chip).toMatchObject({ kind: 'paid', daysRemaining: null, amount: 1200 });
  });

  it('reports unpaid without a date when no due day is known', () => {
    const [chip] = buildCardUpdateChips(
      [withStatement({ paymentDueDay: undefined })],
      records(),
      at(2026, 9, 10)
    );
    expect(chip).toMatchObject({ kind: 'unpaid', daysRemaining: null, amount: 5000 });
  });

  it('ignores non credit-card and inactive debts', () => {
    const chips = buildCardUpdateChips(
      [card({ type: 'personal-loan', id: 'l' }), card({ status: 'paid', id: 'x' }), card({ status: 'archived', id: 'y' })],
      records(),
      at(2026, 9, 10)
    );
    expect(chips).toEqual([]);
  });

  it('orders overdue, then soonest due, then paid', () => {
    const chips = buildCardUpdateChips(
      [
        card({ id: 'paid', name: 'Paid', remainingBalance: 0 }),
        withStatement({ id: 'later', name: 'Later', paymentDueDay: 18 }),
        withStatement({ id: 'soon', name: 'Soon' }),
        withStatement({ id: 'late', name: 'Late', paymentDueDay: 5 }),
      ],
      records(),
      at(2026, 9, 10)
    );
    expect(chips.map((c) => c.debtId)).toEqual(['late', 'soon', 'later', 'paid']);
  });
});
