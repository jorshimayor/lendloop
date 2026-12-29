import { ConvexError } from "convex/values";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Today's calendar date in UTC, as "YYYY-MM-DD". */
export function today(now: number = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** Rejects anything that is not a real calendar date in "YYYY-MM-DD" form. */
export function assertIsoDate(value: string, field: string): void {
  const parsed = ISO_DATE.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || today(parsed.getTime()) !== value) {
    throw new ConvexError({ code: "INVALID", message: `${field} must be a date like 2026-01-31.` });
  }
}

/** Whole days from `from` to `to`. Both are "YYYY-MM-DD". */
export function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/** True when two inclusive date ranges share at least one day. */
export function rangesOverlap(
  a: { startDate: string; endDate: string },
  b: { startDate: string; endDate: string },
): boolean {
  // ISO dates sort the same as strings and as dates.
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

/**
 * Queries take "today" from the browser instead of reading the clock.
 * A Convex query is cached and re-run only when its data changes, so a clock
 * read inside one would go stale at midnight. The value only drives display
 * (the "available" and "overdue" labels). Anything that grants or changes
 * something uses the server clock in a mutation or HTTP action.
 */
export function displayDate(value: string): string {
  assertIsoDate(value, "today");
  return value;
}
