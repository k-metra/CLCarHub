import { useState } from "react";
import {
  payoutPresetRange,
  type DeveloperPayoutDateRange,
  type DeveloperPayoutRangePreset,
} from "../lib/developerPayoutRange";

export function DeveloperPayoutRangeFilter({
  value,
  onChange,
}: {
  value: DeveloperPayoutDateRange;
  onChange: (range: DeveloperPayoutDateRange) => void;
}) {
  const [preset, setPreset] =
    useState<DeveloperPayoutRangePreset>("current_month");
  const [weeks, setWeeks] = useState("4");
  const [months, setMonths] = useState("3");
  const weeksValid =
    Number.isInteger(Number(weeks)) && Number(weeks) >= 1 && Number(weeks) <= 520;
  const monthsValid =
    Number.isInteger(Number(months)) && Number(months) >= 1 && Number(months) <= 120;

  const selectPreset = (next: DeveloperPayoutRangePreset) => {
    setPreset(next);
    if (next !== "custom_dates") {
      const amount =
        next === "custom_weeks"
          ? Number(weeks)
          : next === "custom_months"
            ? Number(months)
            : 1;
      const valid =
        next === "custom_weeks"
          ? weeksValid
          : next === "custom_months"
            ? monthsValid
            : true;
      if (valid) {
        onChange(payoutPresetRange(next, amount));
      }
    }
  };

  const updateWeeks = (next: string) => {
    setWeeks(next);
    const amount = Number(next);
    if (Number.isInteger(amount) && amount >= 1 && amount <= 520) {
      onChange(payoutPresetRange("custom_weeks", amount));
    }
  };

  const updateMonths = (next: string) => {
    setMonths(next);
    const amount = Number(next);
    if (Number.isInteger(amount) && amount >= 1 && amount <= 120) {
      onChange(payoutPresetRange("custom_months", amount));
    }
  };

  return (
    <section className="rounded border border-black/10 bg-white p-4">
      <div className="grid gap-3 md:grid-cols-[minmax(220px,1fr)_minmax(160px,0.7fr)_minmax(160px,0.7fr)]">
        <label className="text-xs font-semibold text-[#555]">
          Reporting period
          <select
            className="mt-2 w-full border border-black/10 bg-white px-3 py-2.5 text-sm"
            value={preset}
            onChange={(event) =>
              selectPreset(event.target.value as DeveloperPayoutRangePreset)
            }
          >
            <option value="current_month">Current month to date</option>
            <option value="week">Past week</option>
            <option value="two_weeks">Past 2 weeks</option>
            <option value="custom_weeks">Past custom number of weeks</option>
            <option value="rolling_month">Past 1 month (rolling)</option>
            <option value="custom_months">Past custom number of months</option>
            <option value="year">Past year</option>
            <option value="custom_dates">Custom date range</option>
          </select>
        </label>

        {preset === "custom_weeks" && (
          <label className="text-xs font-semibold text-[#555]">
            Number of weeks
            <input
              className="mt-2 w-full border border-black/10 bg-white px-3 py-2.5 text-sm"
              type="number"
              min={1}
              max={520}
              aria-invalid={!weeksValid}
              aria-describedby={!weeksValid ? "payout-weeks-error" : undefined}
              value={weeks}
              onChange={(event) => updateWeeks(event.target.value)}
            />
          </label>
        )}

        {preset === "custom_months" && (
          <label className="text-xs font-semibold text-[#555]">
            Number of months
            <input
              className="mt-2 w-full border border-black/10 bg-white px-3 py-2.5 text-sm"
              type="number"
              min={1}
              max={120}
              aria-invalid={!monthsValid}
              aria-describedby={!monthsValid ? "payout-months-error" : undefined}
              value={months}
              onChange={(event) => updateMonths(event.target.value)}
            />
          </label>
        )}

        {(preset === "custom_dates" ||
          preset === "custom_weeks" ||
          preset === "custom_months") && (
          <>
            <label className="text-xs font-semibold text-[#555]">
              From
              <input
                className="mt-2 w-full border border-black/10 bg-white px-3 py-2.5 text-sm"
                type="date"
                value={value.from}
                max={value.to}
                onChange={(event) => {
                  setPreset("custom_dates");
                  onChange({ ...value, from: event.target.value });
                }}
              />
            </label>
            <label className="text-xs font-semibold text-[#555]">
              To
              <input
                className="mt-2 w-full border border-black/10 bg-white px-3 py-2.5 text-sm"
                type="date"
                value={value.to}
                min={value.from}
                onChange={(event) => {
                  setPreset("custom_dates");
                  onChange({ ...value, to: event.target.value });
                }}
              />
            </label>
          </>
        )}
      </div>
      {(preset === "custom_weeks" || preset === "custom_months") && (
        <p className="mt-2 text-xs text-[#777]">
          You can adjust the calculated dates below.
        </p>
      )}
      {preset === "custom_weeks" && !weeksValid && (
        <p
          className="mt-2 text-sm text-red-700"
          id="payout-weeks-error"
          role="alert"
        >
          Enter a whole number from 1 to 520.
        </p>
      )}
      {preset === "custom_months" && !monthsValid && (
        <p
          className="mt-2 text-sm text-red-700"
          id="payout-months-error"
          role="alert"
        >
          Enter a whole number from 1 to 120.
        </p>
      )}
    </section>
  );
}
