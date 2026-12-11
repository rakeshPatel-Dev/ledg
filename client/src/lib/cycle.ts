import { cycleStartFor, nextCycleStartFor, type Ymd } from "@ledg/shared";

/**
 * Client-side helpers for the user's budget cycle (the "month" that starts on
 * their chosen day). Uses device-local dates; the cycle maths itself is shared
 * with the server so both sides agree on which cycle a date falls in.
 */

function parts(date: Date): Ymd {
  return { y: date.getFullYear(), m: date.getMonth(), d: date.getDate() };
}

function toDate(p: Ymd): Date {
  return new Date(p.y, p.m, p.d);
}

/** The start of the cycle containing `now`. */
export function cycleStart(now: Date, startDay: number): Date {
  return toDate(cycleStartFor(parts(now), startDay));
}

/** True when `date` falls in the same cycle as `now`. */
export function isInCurrentCycle(
  date: string | Date,
  startDay: number,
  now: Date = new Date()
): boolean {
  const a = cycleStartFor(parts(new Date(date)), startDay);
  const b = cycleStartFor(parts(now), startDay);
  return a.y === b.y && a.m === b.m && a.d === b.d;
}

/** Inclusive start and end dates of the cycle containing `now`. */
export function currentCycleRange(
  startDay: number,
  now: Date = new Date()
): { start: Date; end: Date } {
  const start = cycleStart(now, startDay);
  const next = toDate(nextCycleStartFor(parts(now), startDay));
  const end = new Date(next);
  end.setDate(end.getDate() - 1);
  return { start, end };
}

/** e.g. "5 Nov – 4 Dec" for the current cycle. */
export function formatCycleRange(startDay: number, now: Date = new Date()): string {
  const { start, end } = currentCycleRange(startDay, now);
  const withYear = start.getFullYear() !== end.getFullYear();
  const fmt = (d: Date, includeYear: boolean) =>
    d.toLocaleDateString("en-NP", {
      day: "numeric",
      month: "short",
      ...(includeYear ? { year: "numeric" } : {}),
    });
  return `${fmt(start, withYear)} – ${fmt(end, false)}`;
}
