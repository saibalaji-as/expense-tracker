// GENERATED from src/app/core/utils/local-date.ts by functions/scripts/sync-spenza-core.mjs — do not edit.
/* eslint-disable */
export function toLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseLocalDate(value: string): Date {
  return new Date(`${value}T00:00:00`);
}

export function formatLocalTime(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleTimeString(locale, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

/** Move a YYYY-MM-DD date by whole days (local time). */
export function shiftLocalDate(value: string, deltaDays: number): string {
  const d = parseLocalDate(value);
  d.setDate(d.getDate() + deltaDays);
  return toLocalDateString(d);
}

/**
 * Jump to another month (YYYY-MM) keeping the day-of-month of `current` where
 * possible, never past the month's last day nor past `max`. Returns null for
 * an invalid month string.
 */
export function moveToMonth(month: string, current: string, max: string): string | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  const [y, m] = month.split('-').map(Number);
  const day = Number(current.slice(8, 10)) || 1;
  const lastDay = new Date(y, m, 0).getDate();
  const next = `${month}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
  return next > max ? max : next;
}
