import { useEffect, useMemo, useState } from "react";
import { AdminShell } from "../components/AdminShell";
import { DeveloperPayoutBookingsTable } from "../components/DeveloperPayoutBookingsTable";
import {
  DeveloperPayoutRangeFilter,
} from "../components/DeveloperPayoutRangeFilter";
import { DeveloperPayoutSummary } from "../components/DeveloperPayoutSummary";
import { PaginationControls } from "../components/PaginationControls";
import { Skeleton } from "../components/Ui";
import api from "../lib/api";
import {
  currentMonthRange,
  type DeveloperPayoutDateRange,
} from "../lib/developerPayoutRange";
import type { DeveloperPayoutResult } from "../types";

const PER_PAGE = 20;

function rangeLabel(range: DeveloperPayoutDateRange): string {
  const format = (value: string) =>
    new Date(`${value}T00:00:00`).toLocaleDateString([], {
      year: "numeric",
      month: "short",
      day: "numeric",
    });

  return `${format(range.from)} – ${format(range.to)}`;
}

export default function DeveloperPayoutPage() {
  const [range, setRange] = useState<DeveloperPayoutDateRange>(currentMonthRange);
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const [data, setData] = useState<DeveloperPayoutResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const query = useMemo(
    () =>
      new URLSearchParams({
        from: range.from,
        to: range.to,
        page: String(page),
        per_page: String(PER_PAGE),
      }).toString(),
    [page, range.from, range.to],
  );

  useEffect(() => {
    let active = true;
    let redirectingPage = false;
    const timer = window.setTimeout(() => {
      void api
        .get<DeveloperPayoutResult>(`/developer-payouts?${query}`)
        .then((response) => {
          if (active) {
            const result = response.data;
            const requestedPage = result.bookings.current_page ?? 1;
            const lastAvailablePage = result.bookings.last_page ?? 1;
            if (requestedPage > lastAvailablePage) {
              redirectingPage = true;
              setPage(lastAvailablePage);
              setData(null);
              setLoading(true);
              return;
            }
            setData(result);
            setError("");
          }
        })
        .catch((requestError: unknown) => {
          if (active) {
            setData(null);
            setError(
              requestError instanceof Error
                ? requestError.message
                : "Unable to load developer payout details.",
            );
          }
        })
        .finally(() => {
          if (active && !redirectingPage) setLoading(false);
        });
    }, 200);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, refreshKey]);

  const updateRange = (nextRange: DeveloperPayoutDateRange) => {
    setRange(nextRange);
    setPage(1);
    setData(null);
    setError("");
    setLoading(true);
  };

  const changePage = (nextPage: number) => {
    setPage(nextPage);
    setData(null);
    setError("");
    setLoading(true);
  };

  const refresh = () => {
    setData(null);
    setError("");
    setLoading(true);
    setRefreshKey((current) => current + 1);
  };

  return (
    <AdminShell title="Developer Payout Tracker">
      <div className="mt-8 space-y-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
          <div>
            <p className="text-sm text-[#666]">
              Track the estimated amount payable for eligible customer bookings.
            </p>
            <p className="mt-1 text-xs text-[#777]">
              Reporting period: {rangeLabel(range)}. Bookings are grouped by
              when they were created.
            </p>
          </div>
          <button
            className="cursor-pointer self-start border border-black/15 bg-white px-4 py-2.5 text-sm font-semibold transition hover:border-[#ff641f] hover:text-[#b74410] disabled:cursor-not-allowed disabled:opacity-50 sm:self-auto"
            type="button"
            onClick={refresh}
            disabled={loading}
          >
            {loading ? "Updating..." : "Refresh totals"}
          </button>
        </div>

        <DeveloperPayoutRangeFilter value={range} onChange={updateRange} />

        {error && (
          <div
            className="flex flex-col justify-between gap-3 border border-red-200 bg-red-50 p-4 text-sm text-red-800 sm:flex-row sm:items-center"
            role="alert"
          >
            <p>{error}</p>
            <button
              className="cursor-pointer self-start font-semibold underline underline-offset-2 hover:text-red-950 sm:self-auto"
              type="button"
              onClick={refresh}
            >
              Try again
            </button>
          </div>
        )}

        {data && <DeveloperPayoutSummary data={data} />}

        {loading && !data ? (
          <section
            className="space-y-3 rounded border border-black/10 bg-white p-5"
            aria-label="Loading payout details"
          >
            <Skeleton className="h-7 w-1/3" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-4/5" />
            <Skeleton className="h-5 w-2/3" />
          </section>
        ) : data ? (
          <section className="space-y-3">
            <div className="flex flex-col justify-between gap-1 sm:flex-row sm:items-end">
              <div>
                <h2 className="font-semibold">Bookings included in this total</h2>
                <p className="mt-1 text-xs text-[#777]">
                  Open a booking to verify its record. Each listed booking
                  contributes {new Intl.NumberFormat("en-PH", {
                    style: "currency",
                    currency: "PHP",
                    minimumFractionDigits: 2,
                  }).format(data.rate_per_booking)}.
                </p>
              </div>
              {loading && (
                <p className="text-xs text-[#777]" role="status">
                  Updating results…
                </p>
              )}
            </div>
            <DeveloperPayoutBookingsTable
              bookings={data.bookings.data}
              rate={data.rate_per_booking}
            />
            <PaginationControls
              currentPage={data.bookings.current_page ?? page}
              lastPage={data.bookings.last_page ?? 1}
              perPage={data.bookings.per_page ?? PER_PAGE}
              total={data.bookings.total}
              itemLabel="eligible bookings"
              onPageChange={changePage}
            />
          </section>
        ) : null}
      </div>
    </AdminShell>
  );
}
