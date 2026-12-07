import { describe, it, expect } from 'vitest';
import { moveToMonth, shiftLocalDate } from './local-date';

describe('shiftLocalDate', () => {
  it('moves across month and year boundaries', () => {
    expect(shiftLocalDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftLocalDate('2025-12-31', 1)).toBe('2026-01-01');
  });
});

describe('moveToMonth', () => {
  it('keeps the day-of-month, clamped to the month length', () => {
    expect(moveToMonth('2026-02', '2026-03-31', '2026-12-31')).toBe('2026-02-28');
    expect(moveToMonth('2026-04', '2026-03-15', '2026-12-31')).toBe('2026-04-15');
  });
  it('never goes past max (today)', () => {
    expect(moveToMonth('2026-12', '2026-03-20', '2026-12-06')).toBe('2026-12-06');
  });
  it('rejects invalid month strings', () => {
    expect(moveToMonth('', '2026-03-20', '2026-12-06')).toBeNull();
    expect(moveToMonth('2026-13', '2026-03-20', '2026-12-06')).toBeNull();
  });
});
