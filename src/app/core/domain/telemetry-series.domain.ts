/**
 * Formats a `Date` into `YYYY-MM-DD` in UTC.
 */
export function formatUtcDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildUtcDateRange(days: number): {
  startDateStr: string;
  endDateStr: string;
  dates: string[];
} {
  const safeDays = Math.max(1, Math.min(365, Math.floor(Number(days) || 30)));
  const now = new Date();
  const endUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const startUtc = new Date(endUtc.getTime() - (safeDays - 1) * 86400000);
  const dates: string[] = [];
  for (let i = 0; i < safeDays; i++) {
    const dt = new Date(startUtc.getTime() + i * 86400000);
    dates.push(formatUtcDate(dt));
  }
  return {
    startDateStr: formatUtcDate(startUtc),
    endDateStr: formatUtcDate(endUtc),
    dates
  };
}

export function buildDualPeriodDateRange(days: number): {
  dates: string[];
  prevDates: string[];
  allDates: string[];
  startDate: string;
  endDate: string;
  prevStartDate: string;
} {
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const totalDays = Math.min(365, Math.max(1, Math.round(days) || 30));

  const allDates: string[] = [];
  for (let i = totalDays * 2 - 1; i >= 0; i--) {
    const dt = new Date(todayUtc.getTime() - i * 86400000);
    allDates.push(formatUtcDate(dt));
  }

  const prevDates = allDates.slice(0, totalDays);
  const dates = allDates.slice(totalDays);
  return {
    dates,
    prevDates,
    allDates,
    startDate: dates[0],
    endDate: dates[dates.length - 1],
    prevStartDate: prevDates[0]
  };
}
