import { describe, expect, it } from 'vitest';
import {
  PastedCandidate,
  UNLOGGED_WINDOW_MS,
  evaluatePastedDetection,
  unloggedWithin24h,
} from './notification-inbox.util';
import { NotificationInboxItem } from '../models/notification-inbox.model';
import { ExpenseEntry } from '../models/expense-entry.model';
import { toLocalDateString } from './local-date';

const NOW = new Date(2026, 5, 10, 15, 0, 0).getTime();

function item(over: Partial<NotificationInboxItem>): NotificationInboxItem {
  return {
    id: 'i1', userEmail: null, detectedAt: new Date(NOW - 3600_000).toISOString(),
    kind: 'expense', amount: 250, currency: 'INR', comment: 'x', sourceApp: 'sms',
    status: 'pending', ...over,
  };
}
const candidate: PastedCandidate = {
  kind: 'expense', amount: 250, currency: 'INR', comment: 'Rs 250 spent at ABC', sourceApp: 'sms',
};
const entry = (over: Partial<ExpenseEntry>) =>
  ({ id: 'e1', date: toLocalDateString(new Date(NOW)), amount: 250, ...over }) as ExpenseEntry;

describe('unloggedWithin24h', () => {
  it('keeps only pending items inside the 24h window', () => {
    const items = [
      item({ id: 'in' }),
      item({ id: 'edge', detectedAt: new Date(NOW - UNLOGGED_WINDOW_MS).toISOString() }),
      item({ id: 'old', detectedAt: new Date(NOW - UNLOGGED_WINDOW_MS - 1000).toISOString() }),
      item({ id: 'logged', status: 'logged' }),
      item({ id: 'future', detectedAt: new Date(NOW + 60_000).toISOString() }),
      item({ id: 'bad', detectedAt: 'nope' }),
    ];
    expect(unloggedWithin24h(items, NOW).map((i) => i.id)).toEqual(['in', 'edge']);
  });
});

describe('evaluatePastedDetection', () => {
  it('is new when nothing matches', () => {
    expect(evaluatePastedDetection(candidate, [], [], NOW)).toBe('new');
  });
  it('flags identical comment text already in the inbox, any status', () => {
    const items = [item({ comment: candidate.comment, amount: 1, status: 'dismissed' })];
    expect(evaluatePastedDetection(candidate, items, [], NOW)).toBe('duplicate-inbox');
  });
  it('flags same kind/amount/currency inside 24h but not outside', () => {
    expect(evaluatePastedDetection(candidate, [item({})], [], NOW)).toBe('duplicate-inbox');
    const old = item({ detectedAt: new Date(NOW - UNLOGGED_WINDOW_MS - 1000).toISOString() });
    expect(evaluatePastedDetection(candidate, [old], [], NOW)).toBe('new');
  });
  it('flags an expense already logged today within tolerance', () => {
    expect(evaluatePastedDetection(candidate, [], [entry({ amount: 250.5 })], NOW)).toBe('duplicate-logged');
    expect(evaluatePastedDetection(candidate, [], [entry({ amount: 400 })], NOW)).toBe('new');
  });
  it('ignores a logged entry already linked to another inbox item', () => {
    const items = [item({ id: 'z', amount: 9, comment: 'other', linkedEntryId: 'e1', status: 'logged' })];
    expect(evaluatePastedDetection(candidate, items, [entry({})], NOW)).toBe('new');
  });
  it('does not match income against expenses', () => {
    const income = { ...candidate, kind: 'income' as const };
    expect(evaluatePastedDetection(income, [], [entry({})], NOW)).toBe('new');
  });
});
