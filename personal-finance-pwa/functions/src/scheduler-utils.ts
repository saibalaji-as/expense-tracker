/**
 * Pure utility functions for the reminder scheduler (S-08).
 * No side effects, no I/O — safe to unit-test in isolation.
 *
 * Reminder times are stored as the next UTC instant a device's local wall clock
 * hits its chosen hour:minute. These helpers compute that instant from the
 * device's IANA timezone using `Intl` only (no new packages). They never add a
 * flat 24 h, so DST changes land on the right wall-clock time.
 */

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export function resolveTimezone(tz: unknown): string {
  if (typeof tz !== 'string' || tz.trim() === '') {
    return 'UTC';
  }
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/** True when hour (0-23) and minute (0-59) are both integers in range. */
export function isValidReminderTime(hour: unknown, minute: unknown): hour is number {
  return (
    typeof hour === 'number' &&
    typeof minute === 'number' &&
    Number.isInteger(hour) &&
    Number.isInteger(minute) &&
    hour >= 0 &&
    hour <= 23 &&
    minute >= 0 &&
    minute <= 59
  );
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timezone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timezone, formatter);
  }
  return formatter;
}

interface Wall {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

function wallParts(utc: number, timezone: string): Wall {
  const parts: Record<string, string> = {};
  for (const part of formatterFor(timezone).formatToParts(new Date(utc))) {
    parts[part.type] = part.value;
  }
  return {
    y: parseInt(parts['year'], 10),
    mo: parseInt(parts['month'], 10),
    d: parseInt(parts['day'], 10),
    h: parseInt(parts['hour'], 10) % 24,
    mi: parseInt(parts['minute'], 10),
    s: parseInt(parts['second'], 10),
  };
}

/** The wall clock read as if it were UTC. Comparable across instants. */
function wallAsUtc(wall: Wall): number {
  return Date.UTC(wall.y, wall.mo - 1, wall.d, wall.h, wall.mi, wall.s);
}

/** UTC offset (ms, east positive) of `timezone` at instant `utc`. */
function offsetMs(utc: number, timezone: string): number {
  const wholeSecond = utc - (((utc % 1000) + 1000) % 1000);
  return wallAsUtc(wallParts(utc, timezone)) - wholeSecond;
}

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

/** Local calendar date `YYYY-MM-DD` of instant `utc` in `timezone`. */
export function localDateKey(utc: number, timezone: string): string {
  const wall = wallParts(utc, resolveTimezone(timezone));
  return `${pad(wall.y, 4)}-${pad(wall.mo)}-${pad(wall.d)}`;
}

function addDays(dateKey: string, days: number): string {
  const [y, mo, d] = dateKey.split('-').map(Number);
  const moved = new Date(Date.UTC(y, mo - 1, d) + days * DAY_MS);
  return `${pad(moved.getUTCFullYear(), 4)}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
}

/**
 * The UTC instant of local date `dateKey` at `hour:minute` in `timezone`.
 * - Normal day: the one matching instant.
 * - Repeated local time (clocks go back): the earlier instant, so it fires once.
 * - Non-existent local time (clocks go forward): the first valid minute after it.
 */
function localInstant(dateKey: string, hour: number, minute: number, timezone: string): number {
  const [y, mo, d] = dateKey.split('-').map(Number);
  const guess = Date.UTC(y, mo - 1, d, hour, minute);
  const candidates = [
    ...new Set([
      guess - offsetMs(guess - 12 * HOUR_MS, timezone),
      guess - offsetMs(guess + 12 * HOUR_MS, timezone),
    ]),
  ];
  const matching = candidates.filter((c) => wallAsUtc(wallParts(c, timezone)) === guess);
  if (matching.length > 0) {
    return Math.min(...matching);
  }

  // Gap: find the first minute whose wall clock has reached hour:minute.
  let lo = Math.min(...candidates);
  let hi = Math.max(...candidates);
  while (hi - lo > MINUTE_MS) {
    const mid = lo + Math.floor((hi - lo) / (2 * MINUTE_MS)) * MINUTE_MS;
    if (wallAsUtc(wallParts(mid, timezone)) >= guess) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return hi;
}

/**
 * Next instant (ms since epoch, strictly after `nowUtc`) at which the local wall
 * clock in `timezone` reads `hour:minute`.
 *
 * `afterLocalDate` ("YYYY-MM-DD", the device's local date): when the reminder for
 * that local date was already sent, the answer is on a later local date — at most
 * one push per local calendar day.
 */
export function nextLocalOccurrence(
  nowUtc: number,
  timezone: string,
  hour: number,
  minute: number,
  afterLocalDate?: string,
): number {
  if (!isValidReminderTime(hour, minute)) {
    throw new RangeError(`Invalid reminder time ${hour}:${minute}`);
  }
  const tz = resolveTimezone(timezone);
  let start = localDateKey(nowUtc, tz);
  if (afterLocalDate && afterLocalDate >= start) {
    start = addDays(afterLocalDate, 1);
  }
  // A real day always has an occurrence within two days; a third is a safety net.
  for (let i = 0; i < 4; i++) {
    const candidate = localInstant(addDays(start, i), hour, minute, tz);
    if (candidate > nowUtc) {
      return candidate;
    }
  }
  return localInstant(addDays(start, 4), hour, minute, tz);
}
