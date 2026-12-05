const BUSINESS_TIMEZONE = "Africa/Addis_Ababa";
const STRICT_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const businessDatePartsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: BUSINESS_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Returns today's business date in YYYY-MM-DD in Africa/Addis_Ababa.
 */
export function getAddisAbabaTodayString(now: Date = new Date()): string {
  const parts = businessDatePartsFormatter.formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;

  if (!year || !month || !day) {
    return now.toISOString().slice(0, 10);
  }
  return `${year}-${month}-${day}`;
}

/**
 * Validates strict YYYY-MM-DD syntax and verifies the calendar day exists
 * (rejecting invalid dates such as 2026-02-30).
 */
export function validateStrictWorkDate(dateStr: string): string | null {
  const trimmed = dateStr.trim();
  if (!trimmed) {
    return "Workday date is required in YYYY-MM-DD format.";
  }
  if (!STRICT_DATE_REGEX.test(trimmed)) {
    return "Workday date must be in strict YYYY-MM-DD format (for example, 2026-12-05).";
  }

  const [yearStr, monthStr, dayStr] = trimmed.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return `"${trimmed}" is not a valid calendar date.`;
  }

  return null;
}
