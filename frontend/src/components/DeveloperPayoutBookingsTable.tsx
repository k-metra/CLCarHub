import { Link } from "react-router-dom";
import type { DeveloperPayoutBooking } from "../types";

const money = new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP",
  minimumFractionDigits: 2,
});

function dateLabel(value: string): string {
  return new Date(value).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function statusLabel(status: string): string {
  return status.replaceAll("_", " ");
}

export function DeveloperPayoutBookingsTable({
  bookings,
  rate,
}: {
  bookings: DeveloperPayoutBooking[];
  rate: number;
}) {
  if (!bookings.length) {
    return (
      <div className="rounded border border-black/10 bg-white p-10 text-center">
        <h2 className="font-semibold">No eligible bookings in this period</h2>
        <p className="mt-2 text-sm text-[#777]">
          Try another date range to review other customer bookings.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded border border-black/10 bg-white">
      <table className="w-full min-w-[980px] text-left text-sm">
        <thead className="border-b border-black/10 text-[10px] uppercase tracking-widest text-[#888]">
          <tr>
            <th className="p-4">Booking date</th>
            <th className="p-4">Reference</th>
            <th className="p-4">Customer</th>
            <th className="p-4">Vehicle</th>
            <th className="p-4">Status</th>
            <th className="p-4">Creator</th>
            <th className="p-4 text-right">Payout</th>
            <th className="p-4">Details</th>
          </tr>
        </thead>
        <tbody>
          {bookings.map((booking) => (
            <tr
              className="border-b border-black/[.06] last:border-0"
              key={booking.id}
            >
              <td className="whitespace-nowrap p-4 text-[#666]">
                {dateLabel(booking.created_at)}
              </td>
              <td className="p-4 font-semibold">{booking.reference}</td>
              <td className="p-4">{booking.customer?.name ?? "Customer"}</td>
              <td className="p-4">
                {booking.vehicle?.name ||
                  [booking.vehicle?.brand, booking.vehicle?.model]
                    .filter(Boolean)
                    .join(" ") ||
                  "—"}
              </td>
              <td className="p-4 capitalize">{statusLabel(booking.status)}</td>
              <td className="p-4">
                {booking.creator?.name ?? "Not recorded"}
                {booking.creator?.role && (
                  <span className="mt-1 block text-xs capitalize text-[#777]">
                    {booking.creator.role}
                  </span>
                )}
              </td>
              <td className="whitespace-nowrap p-4 text-right font-semibold">
                {money.format(rate)}
              </td>
              <td className="p-4">
                <Link
                  className="font-semibold text-[#b74410] underline decoration-[#b74410]/40 underline-offset-2 hover:text-[#842e08] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff641f]"
                  to={`/admin/bookings?booking=${booking.id}`}
                >
                  Open booking
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
