export type DeveloperPayoutDateRange = {
  from: string;
  to: string;
};

export type DeveloperPayoutRangePreset =
  | "current_month"
  | "week"
  | "two_weeks"
  | "custom_weeks"
  | "rolling_month"
  | "custom_months"
  | "year"
  | "custom_dates";

function localDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function today(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

function subtractMonths(date: Date, amount: number): Date {
  const result = new Date(date);
  const day = result.getDate();
  result.setDate(1);
  result.setMonth(result.getMonth() - amount);
  const lastDay = new Date(
    result.getFullYear(),
    result.getMonth() + 1,
    0,
  ).getDate();
  result.setDate(Math.min(day, lastDay));
  return result;
}

export function payoutPresetRange(
  preset: DeveloperPayoutRangePreset,
  amount: number,
): DeveloperPayoutDateRange {
  const end = today();
  const start = new Date(end);

  switch (preset) {
    case "current_month":
      start.setDate(1);
      break;
    case "week":
      start.setDate(start.getDate() - 6);
      break;
    case "two_weeks":
      start.setDate(start.getDate() - 13);
      break;
    case "custom_weeks":
      start.setDate(start.getDate() - amount * 7 + 1);
      break;
    case "rolling_month":
      start.setTime(subtractMonths(end, 1).getTime());
      break;
    case "custom_months":
      start.setTime(subtractMonths(end, amount).getTime());
      break;
    case "year":
      start.setTime(subtractMonths(end, 12).getTime());
      break;
    case "custom_dates":
      break;
  }

  return { from: localDateString(start), to: localDateString(end) };
}

export function currentMonthRange(): DeveloperPayoutDateRange {
  return payoutPresetRange("current_month", 1);
}
