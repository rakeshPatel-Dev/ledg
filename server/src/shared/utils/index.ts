function normalizePhone(phone?: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (!digits) return null;
  return digits.slice(-10);
}

/**
 * Stable key for grouping dues by person. A linked account wins because it
 * survives a name or phone correction; a phone beats a name because it can
 * separate two contacts with the same display name.
 */
export function getCounterpartyKey(person: {
  name: string;
  phone?: string | null;
  linkedUserId?: string | null;
}): string {
  if (person.linkedUserId) return `user:${person.linkedUserId}`;

  const phone = normalizePhone(person.phone);
  if (phone) return `phone:${phone}`;

  const name = person.name.trim().replace(/\s+/g, " ").toLowerCase();
  return `name:${name}`;
}

/** A short, readable phone suffix used to tell same-name people apart. */
export function getCounterpartyDisambiguator(phone?: string | null): string | null {
  const digits = normalizePhone(phone);
  if (!digits || digits.length < 4) return null;
  return `…${digits.slice(-4)}`;
}

export function formatCurrency(amount: number, currency = "NPR"): string {
  if (currency === "NPR") {
    const formattedNum = new Intl.NumberFormat("en-NP", {
      maximumFractionDigits: amount % 1 === 0 ? 0 : 2,
    }).format(amount);
    return `Rs. ${formattedNum}`;
  }
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
  }).format(amount);
}

// ─── Budget cycle ─────────────────────────────────────────────────────────────
// A user picks the day of month their "month" starts on (1–31). Boundaries are
// clamped to the month's real last day (31 in February → 28/29) and clamp
// independently each month, so the cycle never drifts and the timeline is fully
// tiled: every date falls in exactly one cycle. Choosing 31 is therefore
// equivalent to "last day of month".
//
// These helpers work on plain calendar parts (year, 0-based month, day) so both
// the client (device-local dates) and the server (fixed app timezone) can share
// them.

export const DEFAULT_MONTH_START_DAY = 1;

export interface Ymd {
  y: number;
  m: number;
  d: number;
}

/** The real last day of a month (month is 0-based). */
export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** A chosen start day clamped to the given month's length. */
export function clampToMonth(year: number, month: number, day: number): number {
  return Math.min(day, lastDayOfMonth(year, month));
}

/** The start (as calendar parts) of the cycle containing the given day. */
export function cycleStartFor({ y, m, d }: Ymd, startDay: number): Ymd {
  const clamped = clampToMonth(y, m, startDay);
  if (d >= clamped) return { y, m, d: clamped };
  const pm = m === 0 ? 11 : m - 1;
  const py = m === 0 ? y - 1 : y;
  return { y: py, m: pm, d: clampToMonth(py, pm, startDay) };
}

/** Walk `offset` cycles back from the cycle containing the given day. */
export function cycleStartForOffset(
  { y, m, d }: Ymd,
  startDay: number,
  offset: number
): Ymd {
  let start = cycleStartFor({ y, m, d }, startDay);
  for (let i = 0; i < offset; i++) {
    const pm = start.m === 0 ? 11 : start.m - 1;
    const py = start.m === 0 ? start.y - 1 : start.y;
    start = { y: py, m: pm, d: clampToMonth(py, pm, startDay) };
  }
  return start;
}

/** The start of the cycle immediately after the one containing the given day. */
export function nextCycleStartFor({ y, m, d }: Ymd, startDay: number): Ymd {
  const start = cycleStartFor({ y, m, d }, startDay);
  const nm = start.m === 11 ? 0 : start.m + 1;
  const ny = start.m === 11 ? start.y + 1 : start.y;
  return { y: ny, m: nm, d: clampToMonth(ny, nm, startDay) };
}
