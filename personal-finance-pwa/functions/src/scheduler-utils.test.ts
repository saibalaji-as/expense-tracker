import { describe, expect, it } from 'vitest';
import {
  isValidReminderTime,
  localDateKey,
  nextLocalOccurrence,
  resolveTimezone,
} from './scheduler-utils';

const utc = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();

describe('resolveTimezone', () => {
  it('falls back to UTC for missing or invalid zones', () => {
    expect(resolveTimezone(undefined)).toBe('UTC');
    expect(resolveTimezone('')).toBe('UTC');
    expect(resolveTimezone('Not/AZone')).toBe('UTC');
    expect(resolveTimezone('Asia/Kolkata')).toBe('Asia/Kolkata');
  });
});

describe('isValidReminderTime', () => {
  it('accepts in-range integers only', () => {
    expect(isValidReminderTime(0, 0)).toBe(true);
    expect(isValidReminderTime(23, 59)).toBe(true);
    expect(isValidReminderTime(24, 0)).toBe(false);
    expect(isValidReminderTime(9, 60)).toBe(false);
    expect(isValidReminderTime(9.5, 0)).toBe(false);
    expect(isValidReminderTime(null, 0)).toBe(false);
    expect(isValidReminderTime('9', '0')).toBe(false);
  });
});

describe('localDateKey', () => {
  it('returns the local calendar date', () => {
    expect(localDateKey(utc('2026-12-08T20:00:00Z'), 'Asia/Kolkata')).toBe('2026-12-09');
    expect(localDateKey(utc('2026-12-08T20:00:00Z'), 'UTC')).toBe('2026-12-08');
  });
});

describe('nextLocalOccurrence', () => {
  it('Asia/Kolkata (no DST): 21:00 IST is 15:30Z', () => {
    const next = nextLocalOccurrence(utc('2026-12-08T10:00:00Z'), 'Asia/Kolkata', 21, 0);
    expect(iso(next)).toBe('2026-12-08T15:30:00.000Z');
  });

  it('is strictly after now: at the exact minute it moves to tomorrow', () => {
    const next = nextLocalOccurrence(utc('2026-12-08T15:30:00Z'), 'Asia/Kolkata', 21, 0);
    expect(iso(next)).toBe('2026-12-09T15:30:00.000Z');
  });

  it('afterLocalDate: already sent today means tomorrow, even if the new time is later today', () => {
    const now = utc('2026-12-08T10:00:00Z'); // 15:30 IST on 2026-12-08
    const next = nextLocalOccurrence(now, 'Asia/Kolkata', 23, 0, '2026-12-08');
    expect(iso(next)).toBe('2026-12-09T17:30:00.000Z');
  });

  it('afterLocalDate in the past is ignored', () => {
    const now = utc('2026-12-08T10:00:00Z');
    const next = nextLocalOccurrence(now, 'Asia/Kolkata', 21, 0, '2026-12-01');
    expect(iso(next)).toBe('2026-12-08T15:30:00.000Z');
  });

  it('invalid timezone behaves as UTC', () => {
    const next = nextLocalOccurrence(utc('2026-12-08T10:00:00Z'), 'Bad/Zone', 21, 0);
    expect(iso(next)).toBe('2026-12-08T21:00:00.000Z');
  });

  it('rejects an invalid time', () => {
    expect(() => nextLocalOccurrence(Date.now(), 'UTC', 24, 0)).toThrow(RangeError);
  });

  it('America/New_York spring forward: non-existent 02:30 fires at 03:00 EDT', () => {
    const next = nextLocalOccurrence(utc('2027-03-13T12:00:00Z'), 'America/New_York', 2, 30);
    expect(iso(next)).toBe('2027-03-14T07:00:00.000Z');
  });

  it('America/New_York fall back: repeated 01:30 fires once, at the first instant', () => {
    const first = nextLocalOccurrence(utc('2026-11-01T00:00:00Z'), 'America/New_York', 1, 30);
    expect(iso(first)).toBe('2026-11-01T05:30:00.000Z');
    // After it fired, the next one is the following local day, not the repeated hour.
    const after = nextLocalOccurrence(first, 'America/New_York', 1, 30, '2026-11-01');
    expect(iso(after)).toBe('2026-11-02T06:30:00.000Z');
  });

  it('America/New_York: a normal day keeps the wall clock across the DST change (not +24h)', () => {
    // 09:00 local on both sides of the 2027-03-14 change.
    const before = nextLocalOccurrence(utc('2027-03-13T00:00:00Z'), 'America/New_York', 9, 0);
    expect(iso(before)).toBe('2027-03-13T14:00:00.000Z'); // EST, UTC-5
    const after = nextLocalOccurrence(before, 'America/New_York', 9, 0, '2027-03-13');
    expect(iso(after)).toBe('2027-03-14T13:00:00.000Z'); // EDT, UTC-4 (23h later, not 24h)
  });

  it('Australia/Lord_Howe 30-minute DST gap: 02:15 fires at the transition instant', () => {
    const next = nextLocalOccurrence(utc('2026-10-03T00:00:00Z'), 'Australia/Lord_Howe', 2, 15);
    expect(iso(next)).toBe('2026-10-03T15:30:00.000Z');
  });

  it('midnight and 23:59 resolve on the right local date', () => {
    const midnight = nextLocalOccurrence(utc('2026-12-08T10:00:00Z'), 'Asia/Tokyo', 0, 0);
    expect(iso(midnight)).toBe('2026-12-08T15:00:00.000Z');
    const late = nextLocalOccurrence(utc('2026-12-08T10:00:00Z'), 'Asia/Tokyo', 23, 59);
    expect(iso(late)).toBe('2026-12-08T14:59:00.000Z');
  });
});
