import type { DeveloperPayoutResult } from "../types";

const money = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  minimumFractionDigits: 2,
});

const statusLabels: Record<string, string> = {
  pending: "Pending",
  upcoming: "Upcoming",
  for_handover: "For handover",
  for_delivery: "For delivery",
  ongoing: "Ongoing",
  for_completion: "For completion",
  complete: "Complete",
};

function SummaryCard({
  label,
  value,
  detail,
  prominent = false,
}: {
  label: string;
  value: string;
  detail?: string;
  prominent?: boolean;
}) {
  return (
    <section
      className={`rounded border bg-white p-5 ${
        prominent
          ? "border-[#ff641f]/40 shadow-sm"
          : "border-black/10"
      }`}
    >
      <p className="text-xs font-medium text-[#777]">{label}</p>
      <p
        className={`mt-2 font-semibold ${
          prominent ? "text-3xl text-[#ff641f]" : "text-2xl"
        }`}
      >
        {value}
      </p>
      {detail && <p className="mt-1 text-xs text-[#777]">{detail}</p>}
    </section>
  );
}

export function DeveloperPayoutSummary({
  data,
}: {
  data: DeveloperPayoutResult;
}) {
  const pendingAndUpcoming =
    (data.status_counts.pending ?? 0) + (data.status_counts.upcoming ?? 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard
          label="Estimated developer payout"
          value={money.format(data.total_payable)}
          detail={`${money.format(data.rate_per_booking)} per eligible booking`}
          prominent
        />
        <SummaryCard
          label="Eligible bookings"
          value={String(data.eligible_count)}
          detail="Each contributes the agreed fixed rate"
        />
        <SummaryCard
          label="Pending and upcoming"
          value={String(pendingAndUpcoming)}
          detail="Included in the estimate"
        />
        <SummaryCard
          label="Creator not recorded"
          value={String(data.creator_missing_count)}
          detail="Included when a customer is attached"
        />
      </div>

      <div
        className="rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        role="note"
      >
        This estimate includes pending and upcoming bookings. If one later
        becomes canceled or rejected, it is removed from the total.
      </div>

      {data.creator_missing_count > 0 && (
        <div
          className="rounded border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950"
          role="note"
        >
          {data.creator_missing_count} included booking
          {data.creator_missing_count === 1 ? " has" : "s have"} no creator
          recorded. These are included because a customer is attached.
        </div>
      )}

      <section className="rounded border border-black/10 bg-white p-4">
        <h2 className="text-sm font-semibold">Eligible bookings by status</h2>
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
          {Object.entries(statusLabels).map(([status, label]) => (
            <div className="rounded bg-[#f4f3f0] px-3 py-2" key={status}>
              <dt className="text-xs text-[#777]">{label}</dt>
              <dd className="mt-1 font-semibold">
                {data.status_counts[status] ?? 0}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
