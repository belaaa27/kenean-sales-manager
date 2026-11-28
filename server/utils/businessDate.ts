const BUSINESS_TIMEZONE = "Africa/Addis_Ababa";

/**
 * Formats an instant into YYYY-MM-DD in the Africa/Addis_Ababa timezone
 * without relying on UTC ISO string slicing.
 */
export function getBusinessDateString(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  const parts = formatter.formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    throw new Error("Failed to format business date in Africa/Addis_Ababa");
  }

  return `${year}-${month}-${day}`;
}

/**
 * Validates a strict YYYY-MM-DD calendar date string.
 */
export function assertValidDateString(dateStr: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new Error(
      `Invalid business date format: "${dateStr}". Expected YYYY-MM-DD.`,
    );
  }
  const [y, m, d] = dateStr.split("-").map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    throw new Error(`Invalid calendar date: "${dateStr}".`);
  }
}

/**
 * Subtracts a whole number of calendar days from a YYYY-MM-DD business date string
 * deterministically using calendar arithmetic (no DST drift in Africa/Addis_Ababa).
 */
export function subtractCalendarDays(
  baseDateStr: string,
  days: number,
): string {
  assertValidDateString(baseDateStr);
  if (!Number.isInteger(days) || days < 0) {
    throw new Error("days must be a non-negative integer");
  }

  const [year, month, day] = baseDateStr.split("-").map(Number);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  utcDate.setUTCDate(utcDate.getUTCDate() - days);

  const y = String(utcDate.getUTCFullYear()).padStart(4, "0");
  const m = String(utcDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utcDate.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Computes the inclusive cutoff work_date (today in Africa/Addis_Ababa minus 10 calendar days)
 * for stock movement history cleanup.
 */
export function getCleanupCutoffDate(now: Date = new Date()): string {
  const todayBusinessDate = getBusinessDateString(now);
  return subtractCalendarDays(todayBusinessDate, 10);
}
