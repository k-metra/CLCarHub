import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AdminShell } from "../components/AdminShell";
import { DateRangeTimePicker, DateTimePicker, type BookedDateRange } from "../components/DateTimePicker";
import { PaginationControls } from "../components/PaginationControls";
import api, { ApiRequestError } from "../lib/api";
import { useAuth } from "../lib/AuthContext";
import type {
  AddonRecord,
  BookingRecord,
  BookingReturnPhoto,
  CustomerAttachment,
  FleetSettings,
  FundRecord,
  Paginated,
  VehicleRecord,
} from "../types";
import { ConfirmDialog, RowActions, useToast } from "../components/Ui";
import { LocationPicker } from "../components/LocationPicker";
import { discountedRental, discountPercent } from "../lib/discounts";
import { addonPricingLabel } from "../lib/addons";
import { citiesByProvince, luzonProvinces } from "../lib/philippineLocations";

const bookingsPageSize = 20;
type BookingListParam =
  | "page"
  | "search"
  | "filter"
  | "sort"
  | "include_archived";
type BookingListParamUpdates = Partial<
  Record<BookingListParam, string | null>
>;

const pickupGarages = [
  { value: "cabuyao", label: "Cabuyao Garage", mapsUrl: "https://www.google.com/maps/search/?api=1&query=CL+CarHub+Cabuyao" },
  { value: "calamba", label: "Calamba Garage", mapsUrl: "https://www.google.com/maps/search/?api=1&query=CL+CarHub+Calamba" },
] as const;

type Customer = {
  id: number;
  name: string;
  first_name?: string | null;
  middle_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  archived_at?: string | null;
  user?: {
    id: number;
    name: string;
    first_name?: string | null;
    middle_name?: string | null;
    last_name?: string | null;
    email?: string | null;
    phone?: string | null;
  } | null;
};

type CustomerDuplicateCandidate = Customer & {
  match_reasons: string[];
};

type PendingSecurityDeposit = Pick<
  BookingRecord,
  | "id"
  | "reference"
  | "return_at"
  | "actual_return_at"
  | "deposit"
  | "security_deposit_type"
  | "security_deposit_asset"
> & {
  customer?: { name?: string | null } | null;
  vehicle?: Pick<VehicleRecord, "brand" | "model"> & {
    images?: Array<{ url: string }>;
  } | null;
};

function HostContractTab({ booking, onSaved }: { booking: BookingRecord; onSaved: () => void }) {
  const { showToast } = useToast();
  const details = booking.contract?.host_details ?? {};
  const [rate, setRate] = useState(details.rate == null ? "" : String(details.rate));
  const [imageUrls, setImageUrls] = useState(booking.contract?.host_contract_images ?? []);
  const [published, setPublished] = useState(Boolean(booking.contract?.host_view_published));
  const [saving, setSaving] = useState(false);
  const [imageSaving, setImageSaving] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const formData = new FormData();
      formData.append("_method", "PATCH");
      formData.append("host_details[rate]", rate);
      await api.post(`/host-contracts/${booking.id}`, formData);
      showToast("Host rate saved. Submit it when it is ready for the host.", "success");
      onSaved();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to save host contract view", "error");
    } finally {
      setSaving(false);
    }
  };
  const uploadImages = async (files: File[]) => {
    const available = 10 - imageUrls.length;
    if (files.length > available) {
      showToast(`Only ${available} more physical contract image${available === 1 ? "" : "s"} can be uploaded.`, "error");
    }
    const selected = files.slice(0, Math.max(0, available));
    if (!selected.length) return;
    setImageSaving(true);
    try {
      const formData = new FormData();
      formData.append("_method", "PATCH");
      formData.append("host_details[rate]", rate);
      selected.forEach(image => formData.append("host_contract_images[]", image));
      const response = await api.post<{ host_contract_images?: string[] }>(
        `/host-contracts/${booking.id}`,
        formData,
      );
      setImageUrls(response.data.host_contract_images ?? []);
      showToast(`${selected.length} physical contract image${selected.length === 1 ? "" : "s"} uploaded.`, "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to upload physical contract image", "error");
    } finally {
      setImageSaving(false);
    }
  };
  const publish = async () => {
    setSaving(true);
    try {
      await api.post(`/host-contracts/${booking.id}/publish`);
      setPublished(true);
      showToast("Host view submitted and is now visible to the host.", "success");
      onSaved();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to submit host view", "error");
    } finally {
      setSaving(false);
    }
  };
  const revoke = async () => {
    setSaving(true);
    try {
      await api.post(`/host-contracts/${booking.id}/revoke`);
      setPublished(false);
      showToast("Host view revoked. It is no longer visible to the host.", "success");
      onSaved();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to revoke host view", "error");
    } finally {
      setSaving(false);
    }
  };
  const removeImage = async (index: number) => {
    setImageSaving(true);
    try {
      const response = await api.delete<{ host_contract_images?: string[] }>(
        `/host-contracts/${booking.id}/images/${index}`,
      );
      setImageUrls(response.data.host_contract_images ?? []);
      showToast("Physical contract image removed.", "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to remove physical contract image", "error");
    } finally {
      setImageSaving(false);
    }
  };
  return <form className="space-y-6 p-6" onSubmit={save}>
    <div><p className="text-xs font-bold uppercase tracking-widest text-[#ff641f]">Host-only content</p><h2 className="mt-2 text-xl font-semibold">Host Contract View</h2><p className="mt-1 text-sm text-[#777]">Only the submitted host rate and physical contract images are shared with the host. Draft changes remain private until submitted.</p></div>
    <label className="block max-w-md text-sm">Rate shown to host<input className="mt-2 w-full border border-black/10 px-3 py-2.5" type="number" min="0" step="0.01" value={rate} onChange={event => setRate(event.target.value)} /></label>
    <div><label className="block text-sm font-semibold">Physical contract images <span className="font-normal text-[#777]">(up to 10)</span><input className="mt-2 block w-full border border-dashed border-black/20 p-3 text-sm disabled:opacity-50" type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={imageSaving || imageUrls.length >= 10} onChange={event => { void uploadImages(Array.from(event.target.files ?? [])); event.currentTarget.value = ""; }} /></label><p className="mt-1 text-xs text-[#777]">{imageSaving ? "Updating physical contract images..." : "Images upload immediately when selected. You can add them one at a time or select several together."}</p>{imageUrls.length > 0 && <div className="mt-4 flex max-w-full snap-x gap-3 overflow-x-auto pb-2">{imageUrls.map((url, index) => <div className="relative w-32 shrink-0 snap-start" key={url}><a href={url} target="_blank" rel="noreferrer"><img src={url} alt={`Physical contract page ${index + 1}`} className="aspect-square w-32 rounded border border-black/10 object-cover" /></a><button type="button" className="absolute right-1 top-1 rounded bg-red-600 px-2 py-1 text-xs font-bold text-white shadow disabled:opacity-50" disabled={imageSaving} onClick={() => { if (window.confirm("Remove this physical contract image?")) void removeImage(index); }}>Remove</button></div>)}</div>}</div>
    <div className="flex flex-wrap items-center gap-3"><button disabled={saving} className="bg-[#151515] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">{saving ? "Saving..." : "Save draft"}</button>{published ? <button type="button" disabled={saving} onClick={() => void revoke()} className="border border-red-300 px-5 py-3 text-sm font-bold text-red-700 disabled:opacity-50">Revoke from host</button> : <button type="button" disabled={saving} onClick={() => void publish()} className="bg-[#ff641f] px-5 py-3 text-sm font-bold text-white disabled:opacity-50">Submit to host</button>}<span className={`text-sm font-semibold ${published ? "text-emerald-700" : "text-[#777]"}`}>{published ? "Submitted and visible to host" : "Draft; hidden from host"}</span></div>
  </form>;
}
type QuickAddCategory = "license" | "secondary_id" | "ltms";
const peso = String.fromCodePoint(0x20b1);
const maxReturnMediaBytes = 1024 * 1024 * 1024;
const dateTimeRangeValue = (pickupAt: string, returnAt: string) => ({
  pickupDate: pickupAt.slice(0, 10),
  returnDate: returnAt.slice(0, 10),
  pickupTime: pickupAt.slice(11, 16) || "09:00",
  returnTime: returnAt.slice(11, 16) || "09:00",
});
const addonImageUrl = (value?: string | null) =>
  value
    ? value.startsWith("http")
      ? value
      : `${(import.meta.env.VITE_API_URL ?? "http://localhost:8000/api").replace(/\/api\/?$/, "")}${value.startsWith("/") ? "" : "/"}${value}`
    : null;
type Payment = {
  amount: string;
  notes: string;
  paid_at: string;
  fund_id: string;
  provider?: string | null;
  provider_reference?: string | null;
};
type ReturnPhotoDraft = {
  file: File;
  preview: string;
  mediaType: "image" | "video";
  label: string;
};
type BookingForm = {
  vehicle_id: string;
  customer_id: string;
  pickup_at: string;
  return_at: string;
  actual_return_at: string;
  destination: string;
  destination_province: string;
  destination_city: string;
  rental_rate: string;
  delivery_address: string;
  delivery_latitude: string;
  delivery_longitude: string;
  delivery_distance_km: string;
  delivery_rate_override: string;
  delivery_fee: string;
  custom_delivery_fee: string;
  return_location_mode: "garage" | "location";
  return_address: string;
  return_latitude: string;
  return_longitude: string;
  return_distance_km: string;
  return_pickup_fee: string;
  payment_method: string;
  notes: string;
  fuel_charge: string;
  rfid_charge: string;
  damage_fees: string;
  car_wash_fees: string;
  extension_fees: string;
  additional_charges: string;
  discount_percent_override: string;
  discount_code: string;
  security_deposit_type: "cash" | "asset";
  security_deposit_asset: string;
  addons: number[];
  payments: Payment[];
  status: string;
  status_reason: string;
};

const emptyPayment = (): Payment => ({
  amount: "",
  notes: "",
  paid_at: new Date().toISOString().slice(0, 10),
  fund_id: "",
});
const emptyForm: BookingForm = {
  vehicle_id: "",
  customer_id: "",
  pickup_at: "",
  return_at: "",
  actual_return_at: "",
  destination: "",
  destination_province: "",
  destination_city: "",
  rental_rate: "",
  delivery_address: "",
  delivery_latitude: "",
  delivery_longitude: "",
  delivery_distance_km: "",
  delivery_rate_override: "",
  delivery_fee: "",
  custom_delivery_fee: "",
  return_location_mode: "garage",
  return_address: "",
  return_latitude: "",
  return_longitude: "",
  return_distance_km: "",
  return_pickup_fee: "",
  payment_method: "cash_on_pickup",
  notes: "",
  fuel_charge: "",
  rfid_charge: "",
  damage_fees: "",
  car_wash_fees: "",
  extension_fees: "",
  additional_charges: "",
  discount_percent_override: "",
  discount_code: "",
  security_deposit_type: "cash",
  security_deposit_asset: "",
  addons: [],
  payments: [],
  status: "pending",
  status_reason: "",
};
const feeFields: Array<[keyof BookingForm, string]> = [
  ["fuel_charge", "Fuel charge"],
  ["rfid_charge", "RFID charge"],
  ["damage_fees", "Damage fees"],
  ["car_wash_fees", "Car wash fees"],
  ["extension_fees", "Extension fees"],
  ["additional_charges", "Additional charges"],
];
const statusTransitions: Record<string, string[]> = {
  pending: ["upcoming", "cancelled", "rejected"],
  upcoming: ["for_handover", "for_delivery", "cancelled"],
  for_handover: ["ongoing", "cancelled"],
  for_delivery: ["ongoing", "cancelled"],
  ongoing: ["for_completion", "cancelled"],
  for_completion: ["complete", "cancelled"],
  complete: ["for_completion"],
  cancelled: [],
  rejected: [],
};
const statusLabel = (status: string) =>
  status === "for_handover"
    ? "For handover"
    : status === "for_delivery"
      ? "For delivery"
      :
  status === "for_completion"
    ? "For completion"
    : status.charAt(0).toUpperCase() + status.slice(1);
const quickAddRequirements: Array<[QuickAddCategory, string, number]> = [
  ["license", "Driver's license (front & back)", 2],
  ["secondary_id", "Secondary ID", 1],
  ["ltms", "LTMS portal photos", 1],
];

function dateTimeLocalValue(value: string): string {
  const date = new Date(value);
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function calendarDays(start: string, end: string): number {
  const startDate = new Date(start);
  const endDate = new Date(end);
  return Math.max(
    1,
    Math.floor((endDate.getTime() - startDate.getTime()) / 86400000),
  );
}

function bookingExtensionHours(start: string, end: string): number {
  const durationHours =
    (new Date(end).getTime() - new Date(start).getTime()) / 3600000;
  return durationHours <= 24
    ? 0
    : Math.ceil((durationHours % 24 + 24) % 24);
}

function bookingDateTime(value: string): string {
  return new Date(value).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function bookingDatePart(value: string): string {
  return new Date(value).toLocaleDateString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function bookingTimePart(value: string): string {
  return new Date(value).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function latestReturnNote(booking: BookingRecord): string {
  return (
    [...(booking.statusHistory ?? booking.status_history ?? [])]
      .filter(
        (history) =>
          ["for_handover", "for_delivery", "ongoing", "for_completion", "complete"].includes(history.to_status) &&
          history.reason &&
          !history.reason.startsWith("Automatically updated"),
      )
      .sort(
        (left, right) =>
          new Date(right.created_at).getTime() -
          new Date(left.created_at).getTime(),
      )[0]?.reason ?? ""
  );
}

function rentalDurationLabel(start: string, end: string): string {
  const durationHours = Math.max(
    0,
    Math.ceil((new Date(end).getTime() - new Date(start).getTime()) / 3600000),
  );
  const days = Math.floor(durationHours / 24);
  const hours = durationHours % 24;
  const parts = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  return parts.join(" ") || "0 hours";
}

function isToday(value: string): boolean {
  const date = new Date(value);
  const today = new Date();
  return (
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate()
  );
}

const apiOrigin = (
  import.meta.env.VITE_API_URL ?? "http://localhost:8000/api"
).replace(/\/api\/?$/, "");

function vehicleImageUrl(vehicle: { images?: Array<{ url: string }> }): string | null {
  const value = vehicle.images?.[0]?.url;
  if (!value) return null;
  return value.startsWith("http")
    ? value
    : `${apiOrigin}/storage/${value.replace(/^\/+/, "").replace(/^storage\//, "")}`;
}

function returnPhotos(booking: BookingRecord): BookingReturnPhoto[] {
  return booking.returnPhotos ?? booking.return_photos ?? [];
}

function inspectionPhotos(
  booking: BookingRecord,
  stage: "handover" | "return",
): BookingReturnPhoto[] {
  return returnPhotos(booking).filter((photo) => (photo.stage ?? "return") === stage);
}

function vehicleLabel(vehicle: VehicleRecord): string {
  const name = vehicle.name ? `${vehicle.name} - ` : "";
  return `${name}${vehicle.brand} ${vehicle.model} (${vehicle.year})`;
}

function SearchableSelect<T extends { id: number }>({
  value,
  options,
  placeholder,
  onChange,
  renderLabel,
  renderOption,
}: {
  value: string;
  options: T[];
  placeholder: string;
  onChange: (value: string) => void;
  renderLabel: (option: T) => string;
  renderOption?: (option: T, selected: boolean) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const selected = options.find((option) => String(option.id) === value);
  const filtered = options.filter((option) =>
    renderLabel(option).toLowerCase().includes(query.toLowerCase()),
  );

  useEffect(() => {
    if (!open) return;
    const handleOutsidePointer = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
        const activeElement = document.activeElement as HTMLElement | null;
        activeElement?.blur();
      }
    };
    document.addEventListener("pointerdown", handleOutsidePointer);
    return () =>
      document.removeEventListener("pointerdown", handleOutsidePointer);
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        className={`flex min-h-[43px] w-full items-center gap-3 border bg-white px-3 py-2.5 text-left text-sm ${open ? "border-[#ff641f] ring-1 ring-[#ff641f]" : "border-black/10"}`}
        onClick={() => setOpen((current) => !current)}
      >
        {selected && renderOption ? (
          <span className="min-w-0 flex-1">{renderOption(selected, true)}</span>
        ) : (
          <span className={selected ? "text-[#222]" : "text-[#999]"}>
            {selected ? renderLabel(selected) : placeholder}
          </span>
        )}
        <span className="text-[#777]">⌄</span>
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden border border-black/10 bg-white shadow-xl">
          <input
            autoFocus
            className="w-full border-b border-black/10 px-3 py-3 text-sm outline-none"
            placeholder="Start typing to search..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="max-h-64 overflow-y-auto p-1">
            {filtered.length === 0 ? (
              <p className="px-3 py-5 text-sm text-[#777]">No matches found.</p>
            ) : (
              filtered.map((option) => (
                <button
                  type="button"
                  className="flex w-full items-center rounded px-2 py-2 text-left hover:bg-[#f8f7f5]"
                  key={option.id}
                  onClick={() => {
                    onChange(String(option.id));
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  {renderOption
                    ? renderOption(option, String(option.id) === value)
                    : renderLabel(option)}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CustomerSearchSelect({
  value,
  customers,
  onChange,
  onSelect,
}: {
  value: string;
  customers: Customer[];
  onChange: (value: string) => void;
  onSelect: (customer: Customer) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Customer[]>([]);
  const [page, setPage] = useState(0);
  const [lastPage, setLastPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const requestSequence = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const selected = customers.find((customer) => String(customer.id) === value);

  useEffect(() => {
    if (!open) return;
    const requestId = ++requestSequence.current;
    let active = true;
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({
        per_page: "20",
        page: "1",
        include_archived: "1",
      });
      if (query.trim()) params.set("search", query.trim());
      void api
        .get<Paginated<Customer>>(`/customers/search?${params.toString()}`)
        .then((response) => {
          if (!active || requestSequence.current !== requestId) return;
          setResults(response.data.data);
          setPage(response.data.current_page ?? 1);
          setLastPage(response.data.last_page ?? 1);
        })
        .catch((cause) => {
          if (!active || requestSequence.current !== requestId) return;
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to search customers.",
          );
        })
        .finally(() => {
          if (active && requestSequence.current === requestId) setLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, query, retry]);

  useEffect(() => {
    if (!open) return;
    const handleOutsidePointer = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        requestSequence.current++;
        setOpen(false);
        setQuery("");
        const activeElement = document.activeElement as HTMLElement | null;
        activeElement?.blur();
      }
    };
    document.addEventListener("pointerdown", handleOutsidePointer);
    return () =>
      document.removeEventListener("pointerdown", handleOutsidePointer);
  }, [open]);

  const loadMore = async () => {
    if (loading || loadingMore || page >= lastPage) return;
    const requestId = requestSequence.current;
    const nextPage = page + 1;
    const params = new URLSearchParams({
      per_page: "20",
      page: String(nextPage),
      include_archived: "1",
    });
    if (query.trim()) params.set("search", query.trim());
    setLoadingMore(true);
    setError("");
    try {
      const response = await api.get<Paginated<Customer>>(
        `/customers/search?${params.toString()}`,
      );
      if (requestSequence.current !== requestId) return;
      setResults((current) => {
        const existingIds = new Set(current.map((customer) => customer.id));
        return [
          ...current,
          ...response.data.data.filter(
            (customer) => !existingIds.has(customer.id),
          ),
        ];
      });
      setPage(response.data.current_page ?? nextPage);
      setLastPage(response.data.last_page ?? lastPage);
    } catch (cause) {
      if (requestSequence.current === requestId) {
        setError(
          cause instanceof Error
            ? cause.message
            : "Unable to load more customers.",
        );
      }
    } finally {
      if (requestSequence.current === requestId) setLoadingMore(false);
    }
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        aria-expanded={open}
        className={`flex min-h-[43px] w-full cursor-pointer items-center gap-3 border bg-white px-3 py-2.5 text-left text-sm ${open ? "border-[#ff641f] ring-1 ring-[#ff641f]" : "border-black/10"}`}
        onClick={() => {
          if (open) {
            requestSequence.current++;
            setOpen(false);
            return;
          }
          requestSequence.current++;
          setResults([]);
          setPage(0);
          setLastPage(1);
          setLoadingMore(false);
          setError("");
          setLoading(true);
          setOpen(true);
        }}
      >
        {selected ? (
          <span className="min-w-0 flex-1">
            <CustomerOption customer={selected} selected />
          </span>
        ) : (
          <span className="text-[#999]">Search customers</span>
        )}
        <span className="text-[#777]">⌄</span>
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden border border-black/10 bg-white shadow-xl">
          <input
            autoFocus
            className="w-full border-b border-black/10 px-3 py-3 text-sm outline-none"
            placeholder="Name, account name, email, or phone"
            value={query}
            onChange={(event) => {
              requestSequence.current++;
              setQuery(event.target.value);
              setResults([]);
              setPage(0);
              setLastPage(1);
              setLoadingMore(false);
              setError("");
              setLoading(true);
            }}
          />
          <div className="max-h-64 overflow-y-auto p-1">
            {loading ? (
              <p className="px-3 py-5 text-sm text-[#777]" role="status">
                Searching customers...
              </p>
            ) : results.length === 0 && !error ? (
              <p className="px-3 py-5 text-sm text-[#777]">
                No customers found.
              </p>
            ) : (
              results.map((customer) => (
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-center rounded px-2 py-2 text-left hover:bg-[#f8f7f5]"
                  key={customer.id}
                  onClick={() => {
                    onSelect(customer);
                    onChange(String(customer.id));
                    setOpen(false);
                    setQuery("");
                  }}
                >
                  <CustomerOption
                    customer={customer}
                    selected={String(customer.id) === value}
                  />
                </button>
              ))
            )}
            {error && (
              <div className="px-3 py-3 text-sm text-red-700" role="alert">
                <p>{error}</p>
                <button
                  type="button"
                  className="mt-2 cursor-pointer font-semibold underline"
                  onClick={() => {
                    requestSequence.current++;
                    setResults([]);
                    setPage(0);
                    setLastPage(1);
                    setLoadingMore(false);
                    setError("");
                    setLoading(true);
                    setRetry((current) => current + 1);
                  }}
                >
                  Retry search
                </button>
              </div>
            )}
            {!loading && page < lastPage && (
              <button
                type="button"
                disabled={loadingMore}
                className="w-full cursor-pointer px-3 py-2 text-sm font-semibold text-[#ff641f] disabled:cursor-not-allowed disabled:opacity-50"
                onClick={() => void loadMore()}
              >
                {loadingMore ? "Loading customers..." : "Load more customers"}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function VehicleOption({
  vehicle,
  selected,
}: {
  vehicle: VehicleRecord;
  selected: boolean;
}) {
  const image = vehicleImageUrl(vehicle);
  return (
    <span className="flex min-w-0 items-center gap-3">
      {image ? (
        <img
          className="h-10 w-14 shrink-0 rounded object-contain"
          src={image}
          alt=""
        />
      ) : (
        <span className="h-10 w-14 shrink-0 rounded bg-black/5" />
      )}
      <span className="min-w-0">
        <span
          className={`block truncate font-medium ${selected ? "text-[#ff641f]" : "text-[#222]"}`}
        >
          {vehicleLabel(vehicle)}
        </span>
        <span className="block truncate text-xs text-[#888]">
          {vehicle.plate_number}
        </span>
      </span>
    </span>
  );
}

function CustomerOption({
  customer,
  selected,
}: {
  customer: Customer;
  selected: boolean;
}) {
  const accountName = [
    customer.user?.first_name,
    customer.user?.middle_name,
    customer.user?.last_name,
  ]
    .filter((part) => part?.trim())
    .join(" ") || customer.user?.name;
  const displayName = customer.name.trim() || accountName || "Unnamed customer";
  const contact = customer.email || customer.user?.email || customer.phone || customer.user?.phone;

  return (
    <span className={`block min-w-0 flex-1 ${selected ? "text-[#ff641f]" : "text-[#222]"}`}>
      <span className="flex items-center gap-2">
        <span className="block min-w-0 truncate font-medium">{displayName}</span>
        {customer.archived_at && (
          <span className="shrink-0 rounded bg-[#eee] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#666]">
            Archived
          </span>
        )}
      </span>
      {accountName && accountName.toLocaleLowerCase() !== displayName.toLocaleLowerCase() && (
        <span className="block truncate text-xs text-[#777]">
          Account: {accountName}
        </span>
      )}
      {contact && (
        <span className="block truncate text-xs text-[#888]">{contact}</span>
      )}
    </span>
  );
}

function CustomerProfileTab({
  customer,
}: {
  customer: BookingRecord["customer"];
}) {
  if (!customer)
    return (
      <div className="p-6 text-sm text-[#777]">
        No customer profile is attached to this booking.
      </div>
    );
  const account = customer.user ?? customer;
  const field = (label: string, value?: string | null) => (
    <div>
      <p className="text-xs uppercase text-[#888]">{label}</p>
      <p className="mt-1 whitespace-pre-wrap font-medium">{value || "—"}</p>
    </div>
  );
  const groupedAttachments = (customer.attachments ?? []).reduce<
    Record<string, CustomerAttachment[]>
  >((groups, attachment) => {
    (groups[attachment.category] ??= []).push(attachment);
    return groups;
  }, {});
  return (
    <div className="space-y-6 p-6">
      <section>
        <p className="text-xs uppercase tracking-widest text-[#ff641f]">
          Account information
        </p>
        <h2 className="mt-1 text-xl font-semibold">
          {customer.name || account.name}
        </h2>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded border border-black/10 px-3 py-2">
            <p className="text-[10px] uppercase tracking-widest text-[#888]">Email</p>
            <p className="mt-1 break-all font-medium">{customer.email ?? account.email ?? "Not provided"}</p>
            {(customer.email ?? account.email) && <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${customer.user?.email_verified_at ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>{customer.user?.email_verified_at ? "Verified" : "Unverified"}</span>}
          </div>
          <div className="rounded border border-black/10 px-3 py-2">
            <p className="text-[10px] uppercase tracking-widest text-[#888]">Phone</p>
            <p className="mt-1 font-medium">{customer.phone || "Not provided"}</p>
            {customer.phone && <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${customer.phone_verified_at ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>{customer.phone_verified_at ? "Verified" : "Unverified"}</span>}
          </div>
        </div>
        <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {field("First name", account.first_name ?? customer.first_name)}
          {field("Middle name", account.middle_name ?? customer.middle_name)}
          {field("Last name", account.last_name ?? customer.last_name)}
          {field(
            "Date of birth",
            (account.date_of_birth ?? customer.date_of_birth)
              ? new Date(
                  (account.date_of_birth ?? customer.date_of_birth) as string,
                ).toLocaleDateString()
              : null,
          )}
          {field("Username", account.username ?? customer.username)}
          {field("Address", customer.address)}
          {field("License number", customer.license_number)}
          {field(
            "License expiry",
            customer.license_expiry
              ? new Date(customer.license_expiry).toLocaleDateString()
              : null,
          )}
          {field(
            "Identification information",
            customer.identification_information,
          )}
          {field("Notes", customer.notes)}
        </div>
      </section>
      <section className="border-t border-black/10 pt-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-widest text-[#ff641f]">
              Submitted requirements
            </p>
            <h2 className="mt-1 text-xl font-semibold">Identity documents</h2>
          </div>
          <span className="text-sm text-[#777]">
            {customer.attachments?.length ?? 0} file(s)
          </span>
        </div>
        {Object.keys(groupedAttachments).length === 0 ? (
          <p className="mt-5 text-sm text-[#777]">
            No requirements have been submitted.
          </p>
        ) : (
          <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(groupedAttachments).map(
              ([category, attachments]) => (
                <div className="border border-black/10 p-4" key={category}>
                  <p className="text-sm font-semibold">
                    {category.replaceAll("_", " ")}
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    {attachments.map((attachment) => (
                      <a
                        className="group block"
                        href={attachment.url}
                        target="_blank"
                        rel="noreferrer"
                        key={attachment.id}
                      >
                        <img
                          src={attachment.url}
                          alt={`${category.replaceAll("_", " ")} document`}
                          className="h-32 w-full rounded border border-black/10 object-cover transition group-hover:opacity-75"
                        />
                        <span className="mt-2 block text-xs text-[#ff641f] group-hover:underline">
                          Open document ↗
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              ),
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function RejectionNotice({
  status,
  reason,
}: {
  status: string;
  reason?: string | null;
}) {
  const label =
    status === "cancelled" ? "Booking cancelled" : "Booking rejected";
  return (
    <div className="mt-6 border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      <p className="font-semibold">{label}</p>
      <p className="mt-1">{reason || "No reason was recorded."}</p>
    </div>
  );
}

export default function BookingsPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { user } = useAuth();
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [vehicles, setVehicles] = useState<VehicleRecord[]>([]);
  const [addons, setAddons] = useState<AddonRecord[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [funds, setFunds] = useState<FundRecord[]>([]);
  const [staffAccounts, setStaffAccounts] = useState<
    Array<{ id: number; name: string; phone?: string | null; role?: string }>
  >([]);
  const [bookedDates, setBookedDates] = useState<BookedDateRange[]>([]);
  const [assignmentBooking, setAssignmentBooking] =
    useState<BookingRecord | null>(null);
  const [assignmentSaving, setAssignmentSaving] = useState(false);
  const [fleetSettings, setFleetSettings] = useState<FleetSettings>({
    reservation_fee: "0",
    reservation_fee_deductible: true,
    booking_sms_numbers: [],
    default_hour_extension_rate: "200",
    full_day_extension_threshold_hours: 12,
    late_return_grace_period_minutes: 60,
    gps_refresh_interval_seconds: 30,
    default_delivery_rate_per_km: "0",
    garage_location_name: null,
    garage_location_address: null,
    garage_location_latitude: null,
    garage_location_longitude: null,
    cabuyao_garage_location_name: null,
    cabuyao_garage_location_address: null,
    cabuyao_garage_location_latitude: null,
    cabuyao_garage_location_longitude: null,
    terms_and_conditions: null,
    privacy_policy: null,
    discount_structures: [],
    faqs: [],
  });
  const [bookingPagination, setBookingPagination] = useState({
    lastPage: 1,
    total: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [editingBookingRecord, setEditingBookingRecord] =
    useState<BookingRecord | null>(null);
  const [returnProcessing, setReturnProcessing] = useState<{
    booking: BookingRecord;
    stage: "handover" | "return";
    form: {
      actual_return_at: string;
      status_reason: string;
      handover_easytrip: string;
      handover_autosweep: string;
      handover_fuel_bars: string;
      return_easytrip: string;
      return_autosweep: string;
      return_fuel_bars: string;
      fuel_charge: string;
      rfid_charge: string;
      damage_fees: string;
      car_wash_fees: string;
      extension_fees: string;
      additional_charges: string;
      charge_carwash_fee: boolean;
      settlement_fund_id: string;
    };
    photos: ReturnPhotoDraft[];
  } | null>(null);
  const [returnProcessingSaving, setReturnProcessingSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [routeCalculating, setRouteCalculating] = useState(false);
  const [routeError, setRouteError] = useState("");
  const [paymentsTouched, setPaymentsTouched] = useState(false);
  const [addCustomer, setAddCustomer] = useState(false);
  const [newCustomer, setNewCustomer] = useState({
    first_name: "",
    middle_name: "",
    last_name: "",
    email: "",
    phone: "",
    address: "",
  });
  const [newCustomerFiles, setNewCustomerFiles] = useState<
    Record<QuickAddCategory, File[]>
  >({ license: [], secondary_id: [], ltms: [] });
  const [customerDuplicates, setCustomerDuplicates] = useState<
    CustomerDuplicateCandidate[] | null
  >(null);
  const [checkingCustomerDuplicates, setCheckingCustomerDuplicates] =
    useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get("search") ?? "";
  const filter = searchParams.get("filter") ?? "";
  const includeArchived = searchParams.get("include_archived") === "1";
  const requestedSort = searchParams.get("sort");
  const sort: "priority" | "latest" | "oldest" =
    requestedSort === "latest" || requestedSort === "oldest"
      ? requestedSort
      : "priority";
  const requestedPage = Number(searchParams.get("page"));
  const bookingsPage =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
  const bookingRequestSequence = useRef(0);
  const editingBooking =
    editing === null
      ? null
      : editingBookingRecord?.id === editing
        ? editingBookingRecord
        : (bookings.find((booking) => booking.id === editing) ?? null);
  const updateBookingListParams = useCallback(
    (updates: BookingListParamUpdates, replace = false) => {
      setSearchParams(
        (current) => {
          const nextParams = new URLSearchParams(current);
          Object.entries(updates).forEach(([key, value]) => {
            if (value === null) nextParams.delete(key);
            else if (value !== undefined) nextParams.set(key, value);
          });
          return nextParams;
        },
        { replace },
      );
    },
    [setSearchParams],
  );
  const [pendingStatusChange, setPendingStatusChange] = useState<{
    booking: BookingRecord;
    nextStatus: string;
  } | null>(null);
  const [selectedBooking, setSelectedBooking] = useState<BookingRecord | null>(
    null,
  );
  const [focusedInspectionMedia, setFocusedInspectionMedia] = useState<BookingReturnPhoto | null>(null);
  const [inspectionMediaZoom, setInspectionMediaZoom] = useState(1);
  const [showActions, setShowActions] = useState(false);
  const [detailTab, setDetailTab] = useState<
    "details" | "payments" | "extensions" | "customer" | "host-contract"
  >("details");
  const [detailLoading, setDetailLoading] = useState(false);
  const [quickPaymentBooking, setQuickPaymentBooking] =
    useState<BookingRecord | null>(null);
  const [quickPayment, setQuickPayment] = useState({
    amount: "",
    paid_at: new Date().toISOString().slice(0, 10),
    notes: "",
    fund_id: "",
  });
  const [quickPaymentSaving, setQuickPaymentSaving] = useState(false);
  const [refundBooking, setRefundBooking] = useState<BookingRecord | null>(null);
  const [refundForm, setRefundForm] = useState({ amount: "", method: "cash", reason: "", fund_id: "" });
  const [refundSaving, setRefundSaving] = useState(false);
  const [extensionBooking, setExtensionBooking] = useState<BookingRecord | null>(null);
  const [extensionReturnAt, setExtensionReturnAt] = useState("");
  const [extensionPricingMode, setExtensionPricingMode] = useState<"hourly" | "twelve_hour">("hourly");
  const [extensionSaving, setExtensionSaving] = useState(false);
  const [extensionUndoSaving, setExtensionUndoSaving] = useState(false);
  const [outstandingRefunds, setOutstandingRefunds] = useState<Array<{ booking: BookingRecord; outstanding_amount: number; rfid_refund_credit: number }>>([]);
  const [settlingBooking, setSettlingBooking] = useState(false);
  const [settlementFundId, setSettlementFundId] = useState("");
  const [returningSecurityDeposit, setReturningSecurityDeposit] =
    useState(false);
  const [confirmingSecurityDepositReturn, setConfirmingSecurityDepositReturn] =
    useState(false);
  const [confirmingAllSecurityDeposits, setConfirmingAllSecurityDeposits] =
    useState(false);
  const [returningAllSecurityDeposits, setReturningAllSecurityDeposits] =
    useState(false);
  const [pendingSecurityDepositReturns, setPendingSecurityDepositReturns] =
    useState<PendingSecurityDeposit[]>([]);
  const [securityDepositError, setSecurityDepositError] = useState("");
  const [bookingSaving, setBookingSaving] = useState(false);
  const [useLoyaltyReward, setUseLoyaltyReward] = useState(false);
  const [invoiceGenerating, setInvoiceGenerating] = useState(false);

  useEffect(() => {
    if (!focusedInspectionMedia) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFocusedInspectionMedia(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [focusedInspectionMedia]);

  const loadBookings = useCallback(async () => {
    const requestId = ++bookingRequestSequence.current;
    setLoading(true);
    const params = new URLSearchParams({
      per_page: String(bookingsPageSize),
      page: String(bookingsPage),
      sort,
    });
    if (search.trim()) params.set("search", search.trim());
    if (filter) params.set("filter", filter);
    if (includeArchived) params.set("include_archived", "1");
    try {
      const result = await api.get<Paginated<BookingRecord>>(
        `/bookings?${params.toString()}`,
      );
      if (requestId !== bookingRequestSequence.current) {
        return result.data.data;
      }
      const lastPage = Math.max(
        1,
        result.data.last_page ??
          Math.ceil(result.data.total / bookingsPageSize),
      );
      if (bookingsPage > lastPage) {
        updateBookingListParams(
          { page: lastPage > 1 ? String(lastPage) : null },
          true,
        );
        return result.data.data;
      }
      setBookings(result.data.data);
      setBookingPagination({
        lastPage,
        total: result.data.total,
      });
      setError("");
      return result.data.data;
    } catch (e) {
      if (requestId === bookingRequestSequence.current) {
        setError(e instanceof Error ? e.message : "Unable to load bookings");
      }
      throw e;
    } finally {
      if (requestId === bookingRequestSequence.current) setLoading(false);
    }
  }, [
    bookingsPage,
    filter,
    search,
    sort,
    includeArchived,
    updateBookingListParams,
  ]);
  const loadSecurityDeposits = useCallback(async () => {
    try {
      const result = await api.get<{ data: PendingSecurityDeposit[] }>(
        "/security-deposits/outstanding",
        { params: { include_archived: includeArchived ? 1 : 0 } },
      );
      setPendingSecurityDepositReturns(result.data.data);
      setSecurityDepositError("");
    } catch (error) {
      setPendingSecurityDepositReturns([]);
      setSecurityDepositError(
        error instanceof Error
          ? error.message
          : "Unable to load outstanding security deposits.",
      );
    }
  }, [includeArchived]);
  const updateSearch = (value: string) =>
    updateBookingListParams(
      { search: value.trim() ? value : null, page: null },
      true,
    );
  const updateFilter = (value: string) =>
    updateBookingListParams({ filter: value || null, page: null });
  const updateSort = (value: "priority" | "latest" | "oldest") =>
    updateBookingListParams({
      sort: value === "priority" ? null : value,
      page: null,
    });
  const updateArchivedFilter = (value: boolean) =>
    updateBookingListParams({
      include_archived: value ? "1" : null,
      page: null,
    });
  const changeBookingsPage = (page: number) => {
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      page > bookingPagination.lastPage
    ) {
      return;
    }
    updateBookingListParams({ page: page > 1 ? String(page) : null });
  };
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadBookings().catch(() => undefined);
    }, 250);
    return () => {
      window.clearTimeout(timer);
      bookingRequestSequence.current += 1;
    };
  }, [loadBookings]);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSecurityDeposits();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSecurityDeposits]);
  useEffect(() => {
    Promise.all([
      api.get<Paginated<VehicleRecord>>("/vehicles?per_page=100"),
      api.get<{ funds: FundRecord[] }>("/funds"),
      api.get<{ data: Array<{ booking: BookingRecord; outstanding_amount: number; rfid_refund_credit: number }> }>("/refunds/outstanding"),
      api.get<FleetSettings>("/fleet-settings"),
      api.get<AddonRecord[]>("/addons?available_only=1"),
      api.get<{ data: Array<{ id: number; name: string; phone?: string | null; role?: string }> }>(
        "/accounts?status=active",
      ),
    ])
      .then(
        ([
          vehicleResult,
          fundResult,
          refundResult,
          settingsResult,
          addonResult,
          accountResult,
        ]) => {
          setVehicles(vehicleResult.data.data);
          setFunds(fundResult.data.funds);
          setOutstandingRefunds(refundResult.data.data.filter((item) => item.outstanding_amount > 0));
          setFleetSettings(settingsResult.data);
          setAddons(addonResult.data);
          setStaffAccounts(accountResult.data.data);
        },
      )
      .catch((e) =>
        setError(
          e instanceof Error ? e.message : "Unable to load booking options",
        ),
      );
  }, []);

  const setField = (key: keyof BookingForm, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  const openCreate = () => {
    setEditing(null);
    setEditingBookingRecord(null);
    setUseLoyaltyReward(false);
    setForm(emptyForm);
    setRouteError("");
    setPaymentsTouched(false);
    setAddCustomer(false);
    setShowForm(true);
  };
  const closeBookingForm = () => {
    setShowForm(false);
    setEditing(null);
    setEditingBookingRecord(null);
  };
  const openDetails = useCallback(
    async (booking: BookingRecord) => {
      setSelectedBooking(booking);
      setDetailTab("details");
      setShowActions(false);
      setDetailLoading(true);
      try {
        const result = await api.get<BookingRecord>(
          `/bookings/${booking.id}${includeArchived ? "?include_archived=1" : ""}`,
        );
        setSelectedBooking({
          ...result.data,
          returnPhotos: returnPhotos(result.data),
        });
      } catch (error) {
        showToast(
          error instanceof Error
            ? error.message
            : "Unable to load booking details",
          "error",
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [showToast],
  );
  const openDetailsById = useCallback(
    async (bookingId: number) => {
      setDetailTab("details");
      setShowActions(false);
      setDetailLoading(true);
      try {
        const result = await api.get<BookingRecord>(
          `/bookings/${bookingId}${includeArchived ? "?include_archived=1" : ""}`,
        );
        setSelectedBooking({
          ...result.data,
          returnPhotos: returnPhotos(result.data),
        });
      } catch (error) {
        showToast(
          error instanceof Error
            ? error.message
            : "Unable to load booking details",
          "error",
        );
      } finally {
        setDetailLoading(false);
      }
    },
    [showToast],
  );
  const openReturnProcessing = useCallback((booking: BookingRecord) => {
    const note = latestReturnNote(booking);
    setReturnProcessing({
      booking: { ...booking, returnPhotos: returnPhotos(booking) },
      stage: "return",
      form: {
        actual_return_at: booking.actual_return_at
          ? dateTimeLocalValue(booking.actual_return_at)
          : dateTimeLocalValue(booking.return_at),
        status_reason: note.startsWith("Automatically updated") ? "" : note,
        handover_easytrip: booking.handover_easytrip ?? "",
        handover_autosweep: booking.handover_autosweep ?? "",
        handover_fuel_bars: booking.handover_fuel_bars == null ? "" : String(booking.handover_fuel_bars),
        return_easytrip: booking.return_easytrip ?? "",
        return_autosweep: booking.return_autosweep ?? "",
        return_fuel_bars: booking.return_fuel_bars == null ? "" : String(booking.return_fuel_bars),
        fuel_charge: booking.fuel_charge ?? "",
        rfid_charge: booking.rfid_charge ?? "",
        damage_fees: booking.damage_fees ?? "",
        car_wash_fees: booking.car_wash_fees ?? "",
        extension_fees: booking.extension_fees ?? "",
        additional_charges: booking.additional_charges ?? "",
        charge_carwash_fee: Number(booking.car_wash_fees ?? 0) > 0,
        settlement_fund_id: funds[0] ? String(funds[0].id) : "",
      },
      photos: [],
    });
  }, []);
  const openHandoverProcessing = useCallback((booking: BookingRecord) => {
    const note = latestReturnNote(booking);
    setReturnProcessing({
      booking: { ...booking, returnPhotos: returnPhotos(booking) },
      stage: "handover",
      form: {
        actual_return_at: dateTimeLocalValue(booking.pickup_at),
        status_reason: note.startsWith("Automatically updated") ? "" : note,
        handover_easytrip: booking.handover_easytrip ?? "",
        handover_autosweep: booking.handover_autosweep ?? "",
        handover_fuel_bars: booking.handover_fuel_bars == null ? "" : String(booking.handover_fuel_bars),
        return_easytrip: "",
        return_autosweep: "",
        return_fuel_bars: "",
        fuel_charge: "",
        rfid_charge: "",
        damage_fees: "",
        car_wash_fees: "",
        extension_fees: "",
        additional_charges: "",
        charge_carwash_fee: false,
        settlement_fund_id: "",
      },
      photos: [],
    });
  }, []);
  const addReturnPhotos = (files: FileList | null) => {
    if (!files || !returnProcessing) return;
    const available =
      30 -
      returnPhotos(returnProcessing.booking).length -
      returnProcessing.photos.length;
    const selected = Array.from(files).slice(0, Math.max(0, available));
    if (selected.length < files.length)
      showToast(
        "Only 30 return media files can be attached to a booking.",
        "error",
      );
    const oversized = selected.filter((file) => file.size > maxReturnMediaBytes);
    if (oversized.length)
      showToast(
        "Each return photo or video must be 1 GB or smaller.",
        "error",
      );
    const accepted = selected.filter((file) => file.size <= maxReturnMediaBytes);
    setReturnProcessing((current) =>
      current
        ? {
            ...current,
            photos: [
              ...current.photos,
              ...accepted.map((file) => ({
                file,
                preview: URL.createObjectURL(file),
                mediaType: file.type.startsWith("video/")
                  ? ("video" as const)
                  : ("image" as const),
                label: "",
              })),
            ],
          }
        : current,
    );
  };
  const removeReturnPhoto = async (photo: BookingReturnPhoto) => {
    if (!returnProcessing) return;
    try {
      await api.delete(
        `/bookings/${returnProcessing.booking.id}/return-photos/${photo.id}`,
      );
      setReturnProcessing((current) =>
        current
          ? {
              ...current,
              booking: {
                ...current.booking,
                returnPhotos: returnPhotos(current.booking).filter(
                  (item) => item.id !== photo.id,
                ),
                return_photos: undefined,
              },
            }
          : current,
      );
      showToast("Return media removed.", "success");
    } catch (error) {
      showToast(
        error instanceof Error
          ? error.message
          : "Unable to remove return photo.",
        "error",
      );
    }
  };
  const saveReturnProcessing = async (complete: boolean) => {
    if (!returnProcessing || returnProcessingSaving) return;
    const { booking, form: returnForm } = returnProcessing;
    if (!returnForm.actual_return_at) {
      showToast(
        `Enter the ${returnProcessing.stage === "handover" ? "handover" : "return"} time before saving.`,
        "error",
      );
      return;
    }
    if (
      returnProcessing.stage === "handover" &&
      (!returnForm.handover_easytrip.trim() ||
        !returnForm.handover_autosweep.trim() ||
        returnForm.handover_fuel_bars === "")
    ) {
      showToast("Record both RFID balances and the fuel bars before handover.", "error");
      return;
    }
    if (
      returnProcessing.stage === "return" &&
      (!returnForm.return_easytrip.trim() ||
        !returnForm.return_autosweep.trim() ||
        returnForm.return_fuel_bars === "")
    ) {
      showToast("Record both RFID balances and the returned fuel bars before completing.", "error");
      return;
    }
    setReturnProcessingSaving(true);
    const status =
      returnProcessing.stage === "handover"
        ? ["for_handover", "for_delivery"].includes(returnProcessing.booking.status)
          ? "ongoing"
          : returnProcessing.booking.status
        : returnProcessing.booking.status === "complete" || complete
          ? "complete"
          : "for_completion";
    try {
      if (returnProcessing.photos.length) {
        const photoPayload = new FormData();
        returnProcessing.photos.forEach((photo, index) => {
          photoPayload.append(`photos[${index}][file]`, photo.file);
          if (photo.label.trim())
            photoPayload.append(`photos[${index}][label]`, photo.label.trim());
        });
        photoPayload.append("stage", returnProcessing.stage);
        const photoResult = await api.post<BookingRecord>(
          `/bookings/${booking.id}/return-photos`,
          photoPayload,
        );
        setReturnProcessing((current) =>
          current
            ? {
                ...current,
                booking: {
                  ...current.booking,
                  returnPhotos: returnPhotos(photoResult.data),
                },
              }
            : current,
        );
      }
      const response = await api.patch<BookingRecord>(
        `/bookings/${booking.id}`,
        {
          status,
          ...(returnProcessing.stage === "return"
            ? { actual_return_at: returnForm.actual_return_at }
            : {}),
          status_reason: returnForm.status_reason.trim(),
          ...(returnProcessing.stage === "handover"
            ? {
                handover_easytrip: returnForm.handover_easytrip.trim(),
                handover_autosweep: returnForm.handover_autosweep.trim(),
                handover_fuel_bars: Number(returnForm.handover_fuel_bars),
              }
            : {
                return_easytrip: returnForm.return_easytrip.trim(),
                return_autosweep: returnForm.return_autosweep.trim(),
                return_fuel_bars: Number(returnForm.return_fuel_bars),
              }),
          settlement_fund_id:
            returnProcessing.stage === "return" &&
            complete &&
            returnForm.settlement_fund_id
              ? Number(returnForm.settlement_fund_id)
              : null,
          ...(returnProcessing.stage === "return"
            ? Object.fromEntries(
            (
              [
                "fuel_charge",
                "rfid_charge",
                "damage_fees",
                "extension_fees",
                "additional_charges",
              ] as const
            ).map((key) => [
              key,
              returnForm[key] ? Number(returnForm[key]) : 0,
            ]),
          )
              : {}),
          ...(returnProcessing.stage === "return"
            ? { charge_carwash_fee: returnForm.charge_carwash_fee }
            : {}),
        },
      );
      setReturnProcessing(null);
      await loadBookings();
      await loadSecurityDeposits();
      setSelectedBooking({
        ...response.data,
        returnPhotos: returnPhotos(response.data),
      });
      showToast(
        returnProcessing.stage === "handover"
          ? "Handover recorded and rental started."
          : complete
            ? "Rental completed successfully."
            : "Return details saved.",
        "success",
      );
    } catch (error) {
      showToast(
        error instanceof Error
          ? error.message
          : "Unable to save return details.",
        "error",
      );
    } finally {
      setReturnProcessingSaving(false);
    }
  };
  const generateInvoice = useCallback(
    async (booking: BookingRecord) => {
      const invoiceWindow = window.open("", "_blank");
      if (!invoiceWindow) {
        showToast("Please allow pop-ups to open the invoice.", "error");
        return;
      }
      setInvoiceGenerating(true);
      try {
        const result = await api.get<string>(
          `/bookings/${booking.id}/invoice`,
          { responseType: "text" },
        );
        const url = URL.createObjectURL(
          new Blob([result.data], { type: "text/html" }),
        );
        invoiceWindow.location.href = url;
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      } catch (error) {
        invoiceWindow.close();
        showToast(
          error instanceof Error ? error.message : "Unable to generate invoice",
          "error",
        );
      } finally {
        setInvoiceGenerating(false);
      }
    },
    [showToast],
  );
  const openEdit = useCallback((booking: BookingRecord) => {
    setEditing(booking.id);
    setEditingBookingRecord(booking);
    if (booking.customer) {
      const customerOption: Customer = {
        ...booking.customer,
        archived_at: booking.customer.archived_at,
        user: booking.customer.user,
      };
      setCustomers((current) => [
        customerOption,
        ...current.filter((customer) => customer.id !== customerOption.id),
      ]);
    }
    setUseLoyaltyReward(Boolean(booking.loyalty_reward));
    setRouteError("");
    setPaymentsTouched(false);
    const completionNote = latestReturnNote(booking);
    setForm({
      ...emptyForm,
      vehicle_id: String(booking.vehicle?.id ?? ""),
      customer_id: String(booking.customer?.id ?? ""),
      addons:
        booking.addons?.flatMap((addon) =>
          Array.from({ length: addon.quantity }, () => addon.id),
        ) ?? [],
      pickup_at: dateTimeLocalValue(booking.pickup_at),
      return_at: dateTimeLocalValue(booking.return_at),
      actual_return_at: booking.actual_return_at
        ? dateTimeLocalValue(booking.actual_return_at)
        : "",
      destination: booking.destination ?? "",
      destination_province: booking.destination_province ?? "",
      destination_city: booking.destination_city ?? "",
      rental_rate: booking.rental_rate ?? "",
      discount_percent_override: booking.discount_percent_override ?? "",
      discount_code: "",
      delivery_address: booking.delivery_address ?? "",
      delivery_latitude: booking.delivery_latitude ?? "",
      delivery_longitude: booking.delivery_longitude ?? "",
      delivery_distance_km: booking.delivery_distance_km ?? "",
      delivery_rate_override: booking.delivery_rate_override ?? "",
      delivery_fee: booking.delivery_fee ?? "",
      custom_delivery_fee: booking.custom_delivery_fee ?? "",
      return_location_mode:
        booking.return_latitude && booking.return_longitude
          ? "location"
          : "garage",
      return_address: booking.return_address ?? "",
      return_latitude: booking.return_latitude ?? "",
      return_longitude: booking.return_longitude ?? "",
      return_distance_km: booking.return_distance_km ?? "",
      return_pickup_fee: booking.return_pickup_fee ?? "",
      payment_method: booking.payment_method ?? "cash_on_pickup",
      notes: booking.notes ?? "",
      fuel_charge: booking.fuel_charge ?? "",
      rfid_charge: booking.rfid_charge ?? "",
      damage_fees: booking.damage_fees ?? "",
      car_wash_fees: booking.car_wash_fees ?? "",
      extension_fees: booking.extension_fees ?? "",
      additional_charges: booking.additional_charges ?? "",
      security_deposit_type: booking.security_deposit_type ?? "cash",
      security_deposit_asset: booking.security_deposit_asset ?? "",
      payments:
        booking.payments?.map((payment) => ({
          amount: payment.amount,
          notes: payment.notes ?? "",
          paid_at: payment.paid_at.slice(0, 10),
          fund_id: payment.fund_id ? String(payment.fund_id) : "",
          provider: payment.provider,
          provider_reference: payment.provider_reference,
        })) ?? [],
      status: booking.status,
      status_reason: completionNote,
    });
    setShowForm(true);
  }, []);
  const openEditById = useCallback(
    async (bookingId: number) => {
      try {
        const result = await api.get<BookingRecord>(
          `/bookings/${bookingId}${
            includeArchived ? "?include_archived=1" : ""
          }`,
        );
        openEdit(result.data);
      } catch (error) {
        showToast(
          error instanceof Error
            ? error.message
            : "Unable to load booking for editing",
          "error",
        );
      }
    },
    [includeArchived, openEdit, showToast],
  );

  useEffect(() => {
    const editParam = searchParams.get("edit");
    if (editParam === null || showForm) return;
    const editId = Number(editParam);
    if (!Number.isSafeInteger(editId) || editId <= 0) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("edit");
      setSearchParams(nextParams, { replace: true });
      showToast("Invalid booking link.", "error");
      return;
    }
    const booking = bookings.find((item) => item.id === editId);
    const timer = window.setTimeout(() => {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("edit");
      setSearchParams(nextParams, { replace: true });
      if (booking) openEdit(booking);
      else void openEditById(editId);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    bookings,
    openEdit,
    openEditById,
    searchParams,
    setSearchParams,
    showForm,
    showToast,
  ]);
  useEffect(() => {
    const bookingId = Number(searchParams.get("booking"));
    const booking = bookings.find((item) => item.id === bookingId);
    if (bookingId <= 0 || selectedBooking || showForm) return;
    const timer = window.setTimeout(() => {
      if (booking) void openDetails(booking);
      else void openDetailsById(bookingId);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("booking");
      setSearchParams(nextParams, { replace: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [
    bookings,
    openDetails,
    openDetailsById,
    searchParams,
    setSearchParams,
    selectedBooking,
    showForm,
  ]);

  const saveCustomer = async (allowDuplicate = false) => {
    const payload = new FormData();
    Object.entries(newCustomer).forEach(([key, value]) => {
      if (value) payload.append(key, value);
    });
    payload.append("creation_source", "booking");
    if (allowDuplicate) payload.append("allow_duplicate", "1");
    let attachmentIndex = 0;
    Object.entries(newCustomerFiles).forEach(([category, files]) =>
      files.forEach((file) => {
        payload.append(`attachments[${attachmentIndex}][category]`, category);
        payload.append(`attachments[${attachmentIndex}][file]`, file);
        attachmentIndex += 1;
      }),
    );
    const result = await api.post<Customer>("/customers", payload);
    setCustomers((current) => [...current, result.data]);
    setForm((current) => ({ ...current, customer_id: String(result.data.id) }));
    setNewCustomer({
      first_name: "",
      middle_name: "",
      last_name: "",
      email: "",
      phone: "",
      address: "",
    });
    setNewCustomerFiles({ license: [], secondary_id: [], ltms: [] });
    setAddCustomer(false);
  };

  const reopenDuplicateCandidates = async () => {
    const result = await api.post<{ data: CustomerDuplicateCandidate[] }>(
      "/customers/possible-duplicates",
      newCustomer,
    );
    if (result.data.data.length > 0) {
      setCustomerDuplicates(result.data.data);
      return true;
    }

    return false;
  };

  const checkCustomerDuplicates = async () => {
    if (checkingCustomerDuplicates || savingCustomer) return;
    setCheckingCustomerDuplicates(true);
    try {
      if (await reopenDuplicateCandidates()) {
        return;
      }

      setSavingCustomer(true);
      await saveCustomer();
      showToast("Customer added successfully.", "success");
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 409) {
        try {
          if (!await reopenDuplicateCandidates()) {
            showToast(error.message, "error");
          }
        } catch (refreshError) {
          showToast(
            refreshError instanceof Error
              ? refreshError.message
              : "Unable to refresh possible duplicates",
            "error",
          );
        }
        return;
      }
      showToast(
        error instanceof Error ? error.message : "Unable to check customer duplicates",
        "error",
      );
    } finally {
      setCheckingCustomerDuplicates(false);
      setSavingCustomer(false);
    }
  };

  const createCustomerDespiteDuplicates = async () => {
    if (savingCustomer) return;
    setSavingCustomer(true);
    try {
      await saveCustomer(true);
      setCustomerDuplicates(null);
      showToast("Customer added successfully.", "success");
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 409) {
        try {
          if (!await reopenDuplicateCandidates()) {
            showToast(error.message, "error");
          }
        } catch (refreshError) {
          showToast(
            refreshError instanceof Error
              ? refreshError.message
              : "Unable to refresh possible duplicates",
            "error",
          );
        }
        return;
      }
      showToast(
        error instanceof Error ? error.message : "Unable to add customer",
        "error",
      );
    } finally {
      setSavingCustomer(false);
    }
  };

  const selectDuplicateCustomer = (customer: CustomerDuplicateCandidate) => {
    setCustomers((current) => [
      customer,
      ...current.filter((existing) => existing.id !== customer.id),
    ]);
    setForm((current) => ({ ...current, customer_id: String(customer.id) }));
    setNewCustomer({
      first_name: "",
      middle_name: "",
      last_name: "",
      email: "",
      phone: "",
      address: "",
    });
    setNewCustomerFiles({ license: [], secondary_id: [], ltms: [] });
    setCustomerDuplicates(null);
    setAddCustomer(false);
  };

  const saveBooking = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (bookingSaving) return;
    const numeric = (value: string) => (value ? Number(value) : 0);
    const bookingFields = Object.fromEntries(
      Object.entries(form).filter(
        ([key]) =>
          !["payments", "status", "status_reason", "actual_return_at", "discount_code"].includes(
            key,
          ),
      ),
    );
    const currentBooking = editingBooking;
    if (
      ["ongoing", "for_completion"].includes(currentBooking?.status ?? "") &&
      form.status === "complete" &&
      !form.status_reason.trim()
    ) {
      showToast(
        "Add return inspection notes before completing the rental.",
        "error",
      );
      return;
    }
    setBookingSaving(true);
    const lifecycle = editing
      ? {
          status: form.status,
          ...(form.status_reason.trim()
            ? { status_reason: form.status_reason.trim() }
            : {}),
        }
      : {};
    const payload = {
      ...bookingFields,
      use_loyalty_reward: !editing && useLoyaltyReward,
      ...lifecycle,
      ...(editing === null ? { discount_code: form.discount_code.trim() || null } : {}),
      rental_rate: form.rental_rate ? Number(form.rental_rate) : null,
      delivery_latitude: form.delivery_latitude
        ? Number(form.delivery_latitude)
        : null,
      delivery_longitude: form.delivery_longitude
        ? Number(form.delivery_longitude)
        : null,
      return_latitude: form.return_latitude
        ? Number(form.return_latitude)
        : null,
      return_longitude: form.return_longitude
        ? Number(form.return_longitude)
        : null,
      ...(editing === null || paymentsTouched
        ? {
            payments: form.payments
              .filter((payment) => payment.amount)
              .map((payment) => ({
                ...payment,
                amount: numeric(payment.amount),
                fund_id: payment.fund_id ? Number(payment.fund_id) : null,
              })),
          }
        : {}),
      ...Object.fromEntries(
        feeFields.map(([key]) => [key, numeric(form[key] as string)]),
      ),
    };
    try {
      if (editing) await api.patch(`/bookings/${editing}`, payload);
      else await api.post("/bookings", payload);
      setShowForm(false);
      setEditing(null);
      setEditingBookingRecord(null);
      void loadBookings().catch(() => undefined);
      void loadSecurityDeposits();
      showToast(
        editing
          ? "Booking updated successfully."
          : "Booking created successfully.",
        "success",
      );
    } catch (e) {
      showToast(
        e instanceof Error ? e.message : "Unable to save booking",
        "error",
      );
    } finally {
      setBookingSaving(false);
    }
  };

  const updateStatus = async (
    booking: BookingRecord,
    nextStatus: string,
    reason?: string,
  ) => {
    try {
      const response = await api.patch<BookingRecord>(
        `/bookings/${booking.id}`,
        { status: nextStatus, ...(reason ? { status_reason: reason } : {}) },
      );
      if (response.data.status !== nextStatus)
        throw new Error(
          `The server returned status "${response.data.status}" instead of "${nextStatus}".`,
        );
      setSelectedBooking((current) =>
        current?.id === booking.id ? response.data : current,
      );
      const refreshed = await loadBookings();
      await loadSecurityDeposits();
      const updated = refreshed.find((item) => item.id === booking.id);
      if (updated?.status !== nextStatus)
        throw new Error(
          `The booking is still "${updated?.status ?? "missing"}" after saving. Please refresh and try again.`,
        );
      showToast("Booking status updated.", "success");
    } catch (e) {
      showToast(
        e instanceof Error ? e.message : "Unable to update booking",
        "error",
      );
    }
  };
  const requestStatusChange = (booking: BookingRecord, nextStatus: string) => {
    if (nextStatus === "cancelled" || nextStatus === "rejected") {
      setPendingStatusChange({ booking, nextStatus });
      return;
    }
    void updateStatus(booking, nextStatus);
  };
  const openQuickPayment = (booking: BookingRecord) => {
    setQuickPaymentBooking(booking);
    setQuickPayment({
      amount: "",
      paid_at: new Date().toISOString().slice(0, 10),
      notes: "",
      fund_id: "",
    });
  };
  const saveQuickPayment = async (event: FormEvent) => {
    event.preventDefault();
    if (!quickPaymentBooking || !quickPayment.amount) return;
    setQuickPaymentSaving(true);
    try {
      const payments = [
        ...(quickPaymentBooking.payments ?? []).map((payment) => ({
          amount: Number(payment.amount),
          notes: payment.notes ?? "",
          paid_at: payment.paid_at,
          fund_id: payment.fund_id ?? null,
        })),
        {
          amount: Number(quickPayment.amount),
          notes: quickPayment.notes || null,
          paid_at: quickPayment.paid_at,
          fund_id: quickPayment.fund_id ? Number(quickPayment.fund_id) : null,
        },
      ];
      await api.patch(`/bookings/${quickPaymentBooking.id}`, { payments });
      setQuickPaymentBooking(null);
      await loadBookings();
      showToast("Payment added successfully.", "success");
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Unable to add payment",
        "error",
      );
    } finally {
      setQuickPaymentSaving(false);
    }
  };
  const settleBooking = async () => {
    if (!selectedBooking || settlingBooking || !settlementFundId) return;
    setSettlingBooking(true);
    try {
      const result = await api.post<BookingRecord>(
        `/bookings/${selectedBooking.id}/settle`,
        { fund_id: Number(settlementFundId) },
      );
      setSelectedBooking({
        ...result.data,
        returnPhotos: returnPhotos(result.data),
      });
      await loadBookings();
      showToast(
        "Outstanding balance settled and recorded as a fund inflow.",
        "success",
      );
      setSettlementFundId("");
    } catch (error) {
      showToast(
        error instanceof Error
          ? error.message
          : "Unable to settle booking balance.",
        "error",
      );
    } finally {
      setSettlingBooking(false);
    }
  };
  const saveRefund = async (event: FormEvent) => {
    event.preventDefault();
    if (!refundBooking || !refundForm.amount || !refundForm.reason.trim()) return;
    setRefundSaving(true);
    try {
      const result = await api.post<BookingRecord>(`/bookings/${refundBooking.id}/refund`, {
        amount: Number(refundForm.amount),
        method: refundForm.method,
        reason: refundForm.reason.trim(),
        fund_id: refundForm.method === "credit" ? undefined : (refundForm.fund_id ? Number(refundForm.fund_id) : undefined),
      });
      setRefundBooking(null);
      setSelectedBooking(result.data);
      setOutstandingRefunds((current) =>
        current
          .map((item) =>
            item.booking.id === result.data.id
              ? {
                  ...item,
                  booking: result.data,
                  outstanding_amount: Math.max(
                    0,
                    item.outstanding_amount - Number(refundForm.amount),
                  ),
                }
              : item,
          )
          .filter((item) => item.outstanding_amount > 0),
      );
      await loadBookings();
      showToast("Refund recorded successfully.", "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to record refund.", "error");
    } finally {
      setRefundSaving(false);
    }
  };
  const saveExtension = async (event: FormEvent) => {
    event.preventDefault();
    if (!extensionBooking || !extensionReturnAt || extensionSaving) return;
    setExtensionSaving(true);
    try {
      const result = await api.patch<BookingRecord>(`/bookings/${extensionBooking.id}`, {
        return_at: extensionReturnAt,
        is_extension: true,
        extension_pricing_mode: extensionPricingMode,
      });
      setExtensionBooking(null);
      setSelectedBooking(result.data);
      await loadBookings();
      showToast("Booking extended and extension rate applied.", "success");
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Unable to extend booking.",
        "error",
      );
    } finally {
      setExtensionSaving(false);
    }
  };
  const undoLatestExtension = async () => {
    if (!selectedBooking || extensionUndoSaving) return;
    const activeExtensions = (selectedBooking.extensionHistory ?? selectedBooking.extension_history ?? []).filter((item) => !item.undone_at);
    if (!activeExtensions.length || !window.confirm("Undo the most recent extension? Older extensions must be undone after this one.")) return;
    setExtensionUndoSaving(true);
    try {
      const result = await api.post<BookingRecord>(`/bookings/${selectedBooking.id}/extensions/undo`);
      setSelectedBooking(result.data);
      await loadBookings();
      showToast("Most recent extension undone.", "success");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to undo extension.", "error");
    } finally {
      setExtensionUndoSaving(false);
    }
  };
  const openSettlementConfirmation = () => {
    if (!funds.length) return;
    setSettlementFundId(String(funds[0].id));
    setShowActions(false);
  };
  const returnSecurityDeposit = async () => {
    if (!selectedBooking || returningSecurityDeposit) return;
    setReturningSecurityDeposit(true);
    try {
      const result = await api.post<BookingRecord>(
        `/bookings/${selectedBooking.id}/security-deposit/return`,
      );
      setSelectedBooking({
        ...result.data,
        returnPhotos: returnPhotos(result.data),
      });
      await loadBookings();
      await loadSecurityDeposits();
      setConfirmingSecurityDepositReturn(false);
      showToast("Security deposit marked as returned.", "success");
    } catch (error) {
      showToast(
        error instanceof Error
          ? error.message
          : "Unable to mark the security deposit as returned.",
        "error",
      );
    } finally {
      setReturningSecurityDeposit(false);
    }
  };
  const returnAllSecurityDeposits = async () => {
    if (
      returningAllSecurityDeposits ||
      pendingSecurityDepositReturns.length === 0
    )
      return;
    setReturningAllSecurityDeposits(true);
    try {
      const result = await api.post<{ returned: number }>(
        "/bookings/security-deposits/return-all",
        {
          booking_ids: pendingSecurityDepositReturns.map(
            (booking) => booking.id,
          ),
        },
      );
      await loadBookings();
      await loadSecurityDeposits();
      setConfirmingAllSecurityDeposits(false);
      showToast(
        `${result.data.returned} security deposit${result.data.returned === 1 ? "" : "s"} marked as returned.`,
        "success",
      );
    } catch (error) {
      showToast(
        error instanceof Error
          ? error.message
          : "Unable to confirm all security deposit returns.",
        "error",
      );
    } finally {
      setReturningAllSecurityDeposits(false);
    }
  };
  const requestSelectedStatus = (nextStatus: string) => {
    if (!selectedBooking) return;
    requestStatusChange(selectedBooking, nextStatus);
    setShowActions(false);
  };
  const assignBooking = async (booking: BookingRecord, value: string) => {
    setAssignmentSaving(true);
    try {
      const result = await api.patch<BookingRecord>(`/bookings/${booking.id}`, {
        assigned_to_user_id: value ? Number(value) : null,
      });
      setSelectedBooking({
        ...result.data,
        returnPhotos: returnPhotos(result.data),
      });
      await loadBookings();
      showToast(
        value
          ? `Booking assigned to ${result.data.assigned_to?.name ?? "staff"}.`
          : "Booking assignment removed.",
        "success",
      );
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Unable to assign booking.",
        "error",
      );
    } finally {
      setAssignmentSaving(false);
    }
  };
  const claimBooking = async (booking: BookingRecord) => {
    setAssignmentSaving(true);
    try {
      const result = await api.post<BookingRecord>(`/bookings/${booking.id}/claim`);
      setSelectedBooking({
        ...result.data,
        returnPhotos: returnPhotos(result.data),
      });
      await loadBookings();
      showToast("Booking claimed successfully.", "success");
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Unable to claim booking.",
        "error",
      );
    } finally {
      setAssignmentSaving(false);
    }
  };
  const selectedVehicle = vehicles.find(
    (vehicle) => String(vehicle.id) === form.vehicle_id,
  );
  useEffect(() => {
    if (!showForm || !selectedVehicle) {
      setBookedDates([]);
      return;
    }

    const params = editingBooking
      ? { ignore_booking_id: editingBooking.id }
      : undefined;
    api
      .get<{ booked_dates: BookedDateRange[] }>(
        `/vehicles/${selectedVehicle.id}/booked-dates`,
        { params },
      )
      .then((response) => setBookedDates(response.data.booked_dates))
      .catch((error) => {
        setBookedDates([]);
        showToast(
          error instanceof Error
            ? error.message
            : "Unable to load booked dates.",
          "error",
        );
      });
  }, [editingBooking, selectedVehicle, showForm, showToast]);
  const rentalDays =
    form.pickup_at && form.return_at
      ? calendarDays(form.pickup_at, form.return_at)
      : 0;
  const durationMinutes =
    form.pickup_at && form.return_at
      ? Math.ceil(
          (new Date(form.return_at).getTime() -
            new Date(form.pickup_at).getTime()) /
            60000,
        )
      : 0;
  const extensionHours =
    durationMinutes > 24 * 60
      ? Math.ceil(
          Math.max(
            0,
            (durationMinutes % (24 * 60)) -
              fleetSettings.late_return_grace_period_minutes,
          ) / 60,
        )
      : 0;
  const hourlyRate = Number(
    selectedVehicle?.hour_extension_rate ??
      fleetSettings.default_hour_extension_rate,
  );
  const outsideLaguna =
    Boolean(form.destination_province) &&
    form.destination_province.toLowerCase() !== "laguna";
  const usesOutsideLagunaRate =
    outsideLaguna &&
    !form.rental_rate &&
    selectedVehicle?.outside_laguna_rate != null;
  const dailyRate = form.rental_rate
    ? Number(form.rental_rate)
    : usesOutsideLagunaRate
      ? Number(selectedVehicle?.outside_laguna_rate)
    : Number(selectedVehicle?.daily_rate ?? 0);
  const twelveHourRate =
    selectedVehicle?.twelve_hour_rate == null
      ? dailyRate * 0.5
      : Number(selectedVehicle.twelve_hour_rate);
  const milestonePercent = discountPercent(
    fleetSettings.discount_structures,
    selectedVehicle?.type,
    rentalDays,
  );
  const discountPercentOverride = form.discount_percent_override === ""
    ? null
    : Number(form.discount_percent_override);
  const effectiveDiscountPercent = discountPercentOverride ?? milestonePercent;
  const discountedDailyRate = discountedRental(dailyRate, effectiveDiscountPercent);
  const undiscountedRentalBase =
    durationMinutes > 0 && durationMinutes <= 12 * 60
      ? twelveHourRate
      : rentalDays * dailyRate;
  const discountAmount = discountedRental(
    undiscountedRentalBase,
    effectiveDiscountPercent,
  ) - undiscountedRentalBase;
  const extensionAmount =
    durationMinutes > 24 * 60
    ? durationMinutes % (24 * 60) === 12 * 60
      ? discountedRental(twelveHourRate, effectiveDiscountPercent)
      : extensionHours === 0
      ? 0
      : extensionHours >= fleetSettings.full_day_extension_threshold_hours
        ? discountedDailyRate
        : extensionHours * hourlyRate
    : 0;
  const subtotal =
    durationMinutes > 0 && durationMinutes <= 12 * 60
      ? discountedRental(twelveHourRate, effectiveDiscountPercent)
      : discountedRental(rentalDays * dailyRate, effectiveDiscountPercent) +
        extensionAmount;
  const eligibleAddons = addons.filter(
    (addon) =>
      selectedVehicle && addon.vehicle_types.includes(selectedVehicle.type),
  );
  const addonTotal = eligibleAddons
    .filter((addon) => form.addons.includes(addon.id))
    .reduce(
      (sum, addon) =>
        sum +
        addon.pricing_tiers.reduce((tierSum, tier) => {
          const from = Number(tier.from_day);
          const to =
            tier.to_day == null
              ? rentalDays
              : Math.min(rentalDays, Number(tier.to_day));
          const daysInTier = Math.max(0, to - from + 1);
          return (
            tierSum +
            Number(tier.price) *
              (tier.billing === "per_day" ? daysInTier : daysInTier > 0 ? 1 : 0)
          );
        }, 0),
      0,
    );
  const optionalFees = feeFields.reduce(
    (sum, [key]) => sum + Number(form[key] || 0),
    0,
  );
  const reservationFee = Number(fleetSettings.reservation_fee);
  const securityDeposit =
    form.security_deposit_type === "cash"
      ? Number(selectedVehicle?.security_deposit_fee ?? 0)
      : 0;
  const deliveryRateOverride = form.delivery_rate_override === ""
    ? null
    : Number(form.delivery_rate_override);
  const calculatedDeliveryRate = deliveryRateOverride ?? Number(selectedVehicle?.delivery_rate_per_km ?? fleetSettings.default_delivery_rate_per_km);
  const deliveryFee = form.custom_delivery_fee === "" ? Number(form.delivery_fee || 0) : Number(form.custom_delivery_fee);
  const returnPickupFee = Number(form.return_pickup_fee || 0);
  const formTotal =
    subtotal +
    addonTotal +
    optionalFees +
    deliveryFee +
    returnPickupFee +
    securityDeposit +
    (fleetSettings.reservation_fee_deductible ? 0 : reservationFee);
  const formPaid = form.payments.reduce(
    (sum, payment) => sum + Number(payment.amount || 0),
    0,
  );
  const formBalance = Math.max(0, formTotal - formPaid);

  useEffect(() => {
    const origin = selectedVehicle?.garage_location === "cabuyao"
      ? [fleetSettings.cabuyao_garage_location_latitude, fleetSettings.cabuyao_garage_location_longitude]
      : [fleetSettings.garage_location_latitude, fleetSettings.garage_location_longitude];
    const originLat = origin[0];
    const originLon = origin[1];
    const deliveryLat = Number(form.delivery_latitude);
    const deliveryLon = Number(form.delivery_longitude);
    const returnLat = Number(form.return_latitude);
    const returnLon = Number(form.return_longitude);
    const hasDelivery =
      form.delivery_latitude !== "" &&
      form.delivery_longitude !== "" &&
      Number.isFinite(deliveryLat) &&
      Number.isFinite(deliveryLon);
    const hasReturn =
      form.return_latitude !== "" &&
      form.return_longitude !== "" &&
      Number.isFinite(returnLat) &&
      Number.isFinite(returnLon);
    const clearBreakdown = () =>
      setForm((current) => ({
        ...current,
        delivery_distance_km: "",
        delivery_fee: "",
        return_distance_km: "",
        return_pickup_fee: "",
      }));

    if (!hasDelivery && !hasReturn) {
      const resetTimer = window.setTimeout(() => {
        clearBreakdown();
        setRouteCalculating(false);
        setRouteError("");
      }, 0);
      return () => window.clearTimeout(resetTimer);
    }
    if (originLat === null || originLon === null) {
      const errorTimer = window.setTimeout(() => {
        clearBreakdown();
        setRouteCalculating(false);
        setRouteError(
          "Delivery fees are unavailable because the garage location has not been configured.",
        );
      }, 0);
      return () => window.clearTimeout(errorTimer);
    }

    let cancelled = false;
    const routeDistance = async (
      latitude: number,
      longitude: number,
    ): Promise<number> => {
      const response = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${originLon},${originLat};${longitude},${latitude}?overview=false`,
      );
      const data = (await response.json()) as {
        code?: string;
        routes?: Array<{ distance?: number }>;
      };
      if (
        !response.ok ||
        data.code !== "Ok" ||
        typeof data.routes?.[0]?.distance !== "number"
      ) {
        throw new Error("Unable to calculate the route distance.");
      }
      return Math.round(data.routes[0].distance / 10) / 100;
    };

    void Promise.resolve().then(() => {
      if (cancelled) return;
      setRouteCalculating(true);
      setRouteError("");
    });
    void Promise.all([
      hasDelivery
        ? routeDistance(deliveryLat, deliveryLon)
        : Promise.resolve(null),
      hasReturn ? routeDistance(returnLat, returnLon) : Promise.resolve(null),
    ])
      .then(([deliveryDistance, returnDistance]) => {
        if (cancelled) return;
        const vehicleRate =
          selectedVehicle?.delivery_rate_per_km === null ||
          selectedVehicle?.delivery_rate_per_km === undefined
            ? null
            : Number(selectedVehicle.delivery_rate_per_km);
        const rate =
          deliveryRateOverride !== null
            ? deliveryRateOverride
            : vehicleRate !== null && vehicleRate > 0
            ? vehicleRate
            : Number(fleetSettings.default_delivery_rate_per_km);
        setForm((current) => ({
          ...current,
          delivery_distance_km:
            deliveryDistance === null ? "" : String(deliveryDistance),
          delivery_fee:
            deliveryDistance === null
              ? ""
              : current.custom_delivery_fee !== ""
                ? current.delivery_fee
                : String(Math.round(deliveryDistance * rate * 100) / 100),
          return_distance_km:
            returnDistance === null ? "" : String(returnDistance),
          return_pickup_fee:
            returnDistance === null
              ? ""
              : String(Math.round(returnDistance * rate * 100) / 100),
        }));
      })
      .catch((error) => {
        if (cancelled) return;
        clearBreakdown();
        setRouteError(
          error instanceof Error
            ? error.message
            : "Unable to calculate the route distance.",
        );
      })
      .finally(() => {
        if (!cancelled) setRouteCalculating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    fleetSettings.default_delivery_rate_per_km,
    fleetSettings.garage_location_latitude,
    fleetSettings.garage_location_longitude,
    form.delivery_latitude,
    form.delivery_longitude,
    form.return_latitude,
    form.return_longitude,
    selectedVehicle,
  ]);

  const updatePayment = (index: number, changes: Partial<Payment>) => {
    setPaymentsTouched(true);
    setForm((current) => ({
      ...current,
      payments: current.payments.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...changes } : item,
      ),
    }));
  };
  const ledgerRentalDays = selectedBooking
    ? calendarDays(selectedBooking.pickup_at, selectedBooking.return_at)
    : 0;
  const ledgerRegularDailyRate = selectedBooking
    ? Number(
        selectedBooking.rental_rate ?? selectedBooking.vehicle?.daily_rate ?? 0,
      )
    : 0;
  const ledgerRentalDiscount = selectedBooking
    ? Number(selectedBooking.rental_discount ?? 0)
    : 0;
  const ledgerDiscountLabel =
    selectedBooking?.discount_percent_override !== null &&
    selectedBooking?.discount_percent_override !== undefined
      ? "Booking discount"
      : "Milestone discount";
  const ledgerEffectiveDailyRate =
    ledgerRentalDays > 0
      ? ledgerRegularDailyRate - ledgerRentalDiscount / ledgerRentalDays
      : ledgerRegularDailyRate;
  const ledgerAddonTotal = selectedBooking
    ? (selectedBooking.addons ?? []).reduce(
        (sum, addon) => sum + Number(addon.total ?? 0),
        0,
      )
    : 0;
  const ledgerBaseAdditionalCharges = selectedBooking
    ? Math.max(
        0,
        Number(selectedBooking.additional_charges ?? 0) - ledgerAddonTotal,
      )
    : 0;
  const refundBreakdown = selectedBooking
    ? {
        easytrip: Math.max(
          0,
          Number(selectedBooking.return_easytrip ?? 0) -
            Number(selectedBooking.handover_easytrip ?? 0),
        ),
        autosweep: Math.max(
          0,
          Number(selectedBooking.return_autosweep ?? 0) -
            Number(selectedBooking.handover_autosweep ?? 0),
        ),
        rfidRecorded: (selectedBooking.refunds ?? []).filter(
          (refund) => refund.reason === "RFID balance credit",
        ).reduce(
          (sum, refund) => sum + Number(refund.amount ?? 0),
          0,
        ),
        generalRefundable: Number(selectedBooking.general_refundable_amount ?? 0),
        rfidRemaining: Number(selectedBooking.rfid_refund_remaining ?? 0),
      }
    : null;
  return (
    <>
      <ConfirmDialog
        open={pendingStatusChange !== null}
        title={`${pendingStatusChange?.nextStatus === "rejected" ? "Reject" : "Cancel"} booking?`}
        message={`This action is permanent. The booking cannot be restored after it is ${pendingStatusChange?.nextStatus ?? "cancelled"}.`}
        confirmLabel={
          pendingStatusChange?.nextStatus === "rejected"
            ? "Reject booking"
            : "Cancel booking"
        }
        onCancel={() => setPendingStatusChange(null)}
        onConfirm={(reason) => {
          if (pendingStatusChange)
            void updateStatus(
              pendingStatusChange.booking,
              pendingStatusChange.nextStatus,
              reason,
            );
          setPendingStatusChange(null);
        }}
      />
      {returnProcessing && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-black/50 p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            className="theme-surface max-h-[95vh] w-full max-w-2xl overflow-y-auto bg-white p-4 shadow-2xl sm:p-6"
            onSubmit={(event) => {
              event.preventDefault();
              void saveReturnProcessing(
                returnProcessing.booking.status === "for_completion",
              );
            }}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-widest text-[#ff641f]">
                  {returnProcessing.stage === "handover"
                    ? returnProcessing.booking.status === "for_delivery"
                      ? "Delivery handover"
                      : "Vehicle handover"
                    : "Return processing"}
                </p>
                <h2 className="mt-1 text-2xl font-semibold">
                  {returnProcessing.booking.reference}
                </h2>
                <p className="mt-1 text-sm text-[#777]">
                  {returnProcessing.stage === "handover"
                    ? "Record the vehicle condition and readings before releasing the unit."
                    : "Record the inspection and actual return time before completing the rental."}
                </p>
              </div>
              <button
                type="button"
                className="text-2xl text-[#777]"
                onClick={() => setReturnProcessing(null)}
                aria-label="Close return processing"
              >
                ×
              </button>
            </div>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <label className="text-xs text-[#777]">
                {returnProcessing.stage === "handover"
                  ? "Handover date & time"
                  : "Actual return date & time"}
                <DateTimePicker
                  required
                  mode="datetime"
                  value={returnProcessing.form.actual_return_at}
                  onChange={(value) =>
                    setReturnProcessing((current) =>
                      current
                        ? {
                            ...current,
                            form: { ...current.form, actual_return_at: value },
                          }
                        : current,
                    )
                  }
                  className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm"
                />
                <span className="mt-1 block text-[11px] text-[#888]">
                  {returnProcessing.stage === "return"
                    ? "This time is used to calculate extension fees."
                    : "This records when the unit was released to the renter or delivery recipient."}
                </span>
              </label>
              {!editing && (
                <label className="flex items-start gap-2 text-xs text-[#555]">
                  <input type="checkbox" className="mt-0.5 accent-[#ff641f]" checked={useLoyaltyReward} onChange={(event) => setUseLoyaltyReward(event.target.checked)} />
                  <span><strong>Apply customer’s free 12-hour loyalty reward</strong><span className="mt-1 block text-[11px] text-[#888]">The booking must be exactly 12 hours and cannot include add-ons or delivery.</span></span>
                </label>
              )}
              <div className="rounded border border-orange-200 bg-orange-50 p-4 text-sm text-[#6b3418]">
                <p className="font-semibold">Current status</p>
                <p className="mt-1">
                  {statusLabel(returnProcessing.booking.status)}
                  {returnProcessing.booking.status === "ongoing"
                    ? " — saving keeps it for completion."
                    : ""}
                </p>
                {returnProcessing.stage === "return" &&
                  returnProcessing.booking.status === "for_completion" && (
                  <label className="mt-3 block text-xs">
                    Fund for automatic base-balance settlement
                    <select
                      required
                      className="mt-1 w-full border border-orange-200 bg-white px-2 py-2 text-sm text-[#151515]"
                      value={returnProcessing.form.settlement_fund_id}
                      onChange={(event) =>
                        setReturnProcessing((current) =>
                          current
                            ? {
                                ...current,
                                form: {
                                  ...current.form,
                                  settlement_fund_id: event.target.value,
                                },
                              }
                            : current,
                        )
                      }
                    >
                      {funds.map((fund) => (
                        <option value={fund.id} key={fund.id}>
                          {fund.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </div>
            {returnProcessing.stage === "handover" ? (
              <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {([
                  ["handover_easytrip", "Easytrip balance"],
                  ["handover_autosweep", "Autosweep balance"],
                ] as const).map(([key, label]) => (
                  <label className="text-xs text-[#777]" key={key}>
                    {label}
                    <input
                      required
                      className="mt-1 w-full border border-black/10 px-3 py-2 text-sm"
                      value={returnProcessing.form[key]}
                      onChange={(event) =>
                        setReturnProcessing((current) =>
                          current
                            ? { ...current, form: { ...current.form, [key]: event.target.value } }
                            : current,
                        )
                      }
                    />
                  </label>
                ))}
                <label className="text-xs text-[#777]">
                  Fuel bars at handover
                  <input
                    required
                    type="number"
                    min="0"
                    max="20"
                    step="1"
                    className="mt-1 w-full border border-black/10 px-3 py-2 text-sm"
                    value={returnProcessing.form.handover_fuel_bars}
                    onChange={(event) =>
                      setReturnProcessing((current) =>
                        current
                          ? { ...current, form: { ...current.form, handover_fuel_bars: event.target.value } }
                          : current,
                      )
                    }
                  />
                </label>
              </div>
            ) : (
            <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {([
                ["return_easytrip", "Easytrip balance at return"],
                ["return_autosweep", "Autosweep balance at return"],
              ] as const).map(([key, label]) => (
                <label className="text-xs text-[#777]" key={key}>
                  {label}
                  <input
                    required
                    className="mt-1 w-full border border-black/10 px-3 py-2 text-sm"
                    value={returnProcessing.form[key]}
                    onChange={(event) =>
                      setReturnProcessing((current) =>
                        current
                          ? { ...current, form: { ...current.form, [key]: event.target.value } }
                          : current,
                      )
                    }
                  />
                </label>
              ))}
              <label className="text-xs text-[#777]">
                Fuel bars at return
                <input
                  required
                  type="number"
                  min="0"
                  max="20"
                  step="1"
                  className="mt-1 w-full border border-black/10 px-3 py-2 text-sm"
                  value={returnProcessing.form.return_fuel_bars}
                  onChange={(event) =>
                    setReturnProcessing((current) =>
                      current
                        ? { ...current, form: { ...current.form, return_fuel_bars: event.target.value } }
                        : current,
                    )
                  }
                />
              </label>
              {(
                [
                  "fuel_charge",
                  "rfid_charge",
                  "damage_fees",
                  "extension_fees",
                  "additional_charges",
                ] as const
              ).map((key) => (
                <label className="text-xs text-[#777]" key={key}>
                  {key
                    .replaceAll("_", " ")
                    .replace(/\b\w/g, (character) => character.toUpperCase())}
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="mt-1 w-full border border-black/10 px-3 py-2 text-sm"
                    value={returnProcessing.form[key]}
                    onChange={(event) =>
                      setReturnProcessing((current) =>
                        current
                          ? { ...current, form: { ...current.form, [key]: event.target.value } }
                          : current,
                      )
                    }
                  />
                </label>
              ))}
              <label className="flex items-start gap-2 text-xs text-[#555]">
                <input
                  type="checkbox"
                  className="mt-0.5 accent-[#ff641f]"
                  checked={returnProcessing.form.charge_carwash_fee}
                  onChange={(event) =>
                    setReturnProcessing((current) =>
                      current
                        ? { ...current, form: { ...current.form, charge_carwash_fee: event.target.checked } }
                        : current,
                    )
                  }
                />
                <span>
                  <strong>Charge carwash fee</strong>
                  <span className="mt-1 block text-[11px] text-[#888]">
                    Applies this vehicle&apos;s configured carwash fee when the unit is returned dirty.
                  </span>
                </span>
              </label>
            </div>
            )}
            <section className="mt-5 border-t border-black/10 pt-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">
                    {returnProcessing.stage === "handover"
                      ? "Handover photos or videos"
                      : "Return photos or videos"}
                  </h3>
                  <p className="mt-1 text-xs text-[#777]">
                    Attach up to 30 photos or videos. Each file must be 1 GB or
                    smaller.
                  </p>
                </div>
                <span className="text-xs text-[#777]">
                  {returnPhotos(returnProcessing.booking).length +
                    returnProcessing.photos.length}
                  /30
                </span>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="flex min-h-14 cursor-pointer items-center justify-center rounded bg-[#ff641f] px-4 py-3 text-center text-sm font-bold text-white">
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="sr-only"
                    onChange={(event) => {
                      addReturnPhotos(event.target.files);
                      event.currentTarget.value = "";
                    }}
                  />
                  Capture photo
                </label>
                <label className="flex min-h-14 cursor-pointer items-center justify-center rounded bg-[#d94f12] px-4 py-3 text-center text-sm font-bold text-white">
                  <input
                    type="file"
                    accept="video/*"
                    capture="environment"
                    className="sr-only"
                    onChange={(event) => {
                      addReturnPhotos(event.target.files);
                      event.currentTarget.value = "";
                    }}
                  />
                  Record video
                </label>
                <label className="flex min-h-14 cursor-pointer items-center justify-center rounded border-2 border-dashed border-[#ff641f] bg-orange-50 px-4 py-3 text-center text-sm font-semibold text-[#d94f12]">
                  <input
                    type="file"
                    accept="image/*,video/*"
                    multiple
                    className="sr-only"
                    onChange={(event) => {
                      addReturnPhotos(event.target.files);
                      event.currentTarget.value = "";
                    }}
                  />
                  Choose from gallery
                </label>
              </div>
              {(returnPhotos(returnProcessing.booking).length > 0 ||
                returnProcessing.photos.length > 0) && (
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {returnPhotos(returnProcessing.booking).map((photo) => (
                    <div
                      className="overflow-hidden rounded border border-black/10"
                      key={photo.id}
                    >
                      {photo.media_type === "video" ? (
                        <video src={photo.url} controls className="aspect-square w-full object-cover" />
                      ) : (
                        <img src={photo.url} alt={photo.label || "Return inspection"} className="aspect-square w-full object-cover" />
                      )}
                      <div className="flex items-center justify-between gap-2 p-2">
                        <span className="truncate text-xs">
                          {photo.label || "Unlabelled"}
                        </span>
                        <button
                          type="button"
                          className="text-xs font-semibold text-red-600"
                          onClick={() => void removeReturnPhoto(photo)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                  {returnProcessing.photos.map((photo, index) => (
                    <div
                      className="overflow-hidden rounded border border-orange-200"
                      key={`${photo.file.name}-${index}`}
                    >
                      {photo.mediaType === "video" ? (
                        <video src={photo.preview} controls className="aspect-square w-full object-cover" />
                      ) : (
                        <img src={photo.preview} alt={`New ${returnProcessing.stage === "handover" ? "handover" : "return"} inspection`} className="aspect-square w-full object-cover" />
                      )}
                      <div className="p-2">
                        <input
                          className="w-full border border-black/10 px-2 py-1.5 text-xs"
                          placeholder="Optional label"
                          value={photo.label}
                          onChange={(event) =>
                            setReturnProcessing((current) =>
                              current
                                ? {
                                    ...current,
                                    photos: current.photos.map(
                                      (item, itemIndex) =>
                                        itemIndex === index
                                          ? {
                                              ...item,
                                              label: event.target.value,
                                            }
                                          : item,
                                    ),
                                  }
                                : current,
                            )
                          }
                        />
                        <button
                          type="button"
                          className="mt-2 text-xs font-semibold text-red-600"
                          onClick={() => {
                            URL.revokeObjectURL(photo.preview);
                            setReturnProcessing((current) =>
                              current
                                ? {
                                    ...current,
                                    photos: current.photos.filter(
                                      (_, itemIndex) => itemIndex !== index,
                                    ),
                                  }
                                : current,
                            );
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <label className="mt-5 block text-xs text-[#777]">
              Inspection notes (optional)
              <textarea
                className="mt-2 min-h-28 w-full border border-black/10 px-3 py-2 text-sm"
                value={returnProcessing.form.status_reason}
                onChange={(event) =>
                  setReturnProcessing((current) =>
                    current
                      ? {
                          ...current,
                          form: {
                            ...current.form,
                            status_reason: event.target.value,
                          },
                        }
                      : current,
                  )
                }
                placeholder={`Describe the ${returnProcessing.stage === "handover" ? "handover" : "returned"} vehicle condition, inspection findings, and any charges.`}
              />
            </label>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                className="border border-black/10 px-4 py-2 text-sm"
                onClick={() => setReturnProcessing(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={returnProcessingSaving}
                className="border border-[#ff641f] px-4 py-2 text-sm font-semibold text-[#d94f12] disabled:opacity-50"
              >
                {returnProcessingSaving
                  ? "Saving..."
                  : returnProcessing.stage === "handover"
                    ? "Save handover"
                    : "Save return details"}
              </button>
              {returnProcessing.stage === "return" &&
                returnProcessing.booking.status === "for_completion" && (
                <button
                  type="button"
                  disabled={returnProcessingSaving}
                  className="bg-[#ff641f] px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                  onClick={() => void saveReturnProcessing(true)}
                >
                  {returnProcessingSaving ? "Saving..." : "Save and complete"}
                </button>
              )}
            </div>
          </form>
        </div>
      )}
      {quickPaymentBooking && (
        <div className="fixed inset-0 z-[115] flex items-center justify-center bg-black/50 p-4">
          <form
            className="theme-surface w-full max-w-md bg-white p-6 shadow-2xl"
            onSubmit={saveQuickPayment}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold">Add payment</h2>
              <button
                type="button"
                className="text-2xl text-[#777]"
                onClick={() => setQuickPaymentBooking(null)}
              >
                ×
              </button>
            </div>
            <p className="mt-2 text-sm text-[#777]">
              {quickPaymentBooking.reference} ·{" "}
              {quickPaymentBooking.customer?.name ?? "Customer"}
            </p>
            <label className="mt-5 block text-sm">
              Amount
              <input
                required
                min="0.01"
                step="0.01"
                type="number"
                className="mt-2 w-full border border-black/10 px-3 py-3"
                value={quickPayment.amount}
                onChange={(event) =>
                  setQuickPayment((current) => ({
                    ...current,
                    amount: event.target.value,
                  }))
                }
              />
            </label>
            <label className="mt-4 block text-sm">
              Payment date
              <DateTimePicker
                value={quickPayment.paid_at}
                onChange={(value) =>
                  setQuickPayment((current) => ({ ...current, paid_at: value }))
                }
                className="mt-2 w-full border border-black/10 px-3 py-3"
              />
            </label>
            <label className="mt-4 block text-sm">
              Fund
              <select
                className="mt-2 w-full border border-black/10 px-3 py-3"
                value={quickPayment.fund_id}
                onChange={(event) =>
                  setQuickPayment((current) => ({
                    ...current,
                    fund_id: event.target.value,
                  }))
                }
              >
                <option value="">No fund selected</option>
                {funds.map((fund) => (
                  <option value={fund.id} key={fund.id}>
                    {fund.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="mt-4 block text-sm">
              Notes
              <textarea
                className="mt-2 w-full border border-black/10 px-3 py-3"
                rows={3}
                value={quickPayment.notes}
                onChange={(event) =>
                  setQuickPayment((current) => ({
                    ...current,
                    notes: event.target.value,
                  }))
                }
              />
            </label>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                className="border border-black/10 px-4 py-2 text-sm"
                onClick={() => setQuickPaymentBooking(null)}
              >
                Cancel
              </button>
              <button
                disabled={quickPaymentSaving}
                className="bg-[#ff641f] px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {quickPaymentSaving ? "Saving..." : "Add payment"}
              </button>
            </div>
          </form>
        </div>
      )}
      {refundBooking && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4">
          <form className="theme-surface w-full max-w-md bg-white p-6 shadow-2xl" onSubmit={saveRefund}>
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold">Record refund</h2>
              <button type="button" className="text-2xl text-[#777]" onClick={() => setRefundBooking(null)}>×</button>
            </div>
            <p className="mt-2 text-sm text-[#777]">{refundBooking.reference} · Maximum refund capacity: ₱{Number(refundBooking.refundable_amount ?? 0).toLocaleString()}</p>
            <label className="mt-5 block text-sm">Amount<input required min="0.01" max={refundBooking.refundable_amount ?? undefined} step="0.01" type="number" className="mt-2 w-full border border-black/10 px-3 py-3" value={refundForm.amount} onChange={(event) => setRefundForm((current) => ({ ...current, amount: event.target.value }))} /></label>
            <label className="mt-4 block text-sm">Refund method<select className="mt-2 w-full border border-black/10 px-3 py-3" value={refundForm.method} onChange={(event) => setRefundForm((current) => ({ ...current, method: event.target.value }))}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="gcash">GCash</option><option value="paymongo">PayMongo</option><option value="credit">Booking credit</option></select></label>
            {refundForm.method !== "credit" && <label className="mt-4 block text-sm">Fund<select required className="mt-2 w-full border border-black/10 px-3 py-3" value={refundForm.fund_id} onChange={(event) => setRefundForm((current) => ({ ...current, fund_id: event.target.value }))}><option value="">Select fund</option>{funds.map((fund) => <option value={fund.id} key={fund.id}>{fund.name}</option>)}</select></label>}
            <label className="mt-4 block text-sm">Reason<textarea required rows={3} className="mt-2 w-full border border-black/10 px-3 py-3" value={refundForm.reason} onChange={(event) => setRefundForm((current) => ({ ...current, reason: event.target.value }))} placeholder="e.g. RFID balance credit" /></label>
            <div className="mt-6 flex justify-end gap-3"><button type="button" className="border border-black/10 px-4 py-2 text-sm" onClick={() => setRefundBooking(null)}>Cancel</button><button disabled={refundSaving} className="bg-[#ff641f] px-5 py-2 text-sm font-bold text-white disabled:opacity-50">{refundSaving ? "Saving..." : "Record refund"}</button></div>
          </form>
        </div>
      )}
      {extensionBooking && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4">
          <form
            className="theme-surface w-full max-w-md bg-white p-6 shadow-2xl"
            onSubmit={saveExtension}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold">Extend booking</h2>
              <button
                type="button"
                className="text-2xl text-[#777]"
                onClick={() => setExtensionBooking(null)}
              >
                ×
              </button>
            </div>
            <p className="mt-2 text-sm text-[#777]">
              {extensionBooking.reference} · Current return:{" "}
              {new Date(extensionBooking.return_at).toLocaleString()}
            </p>
            <label className="mt-5 block text-sm">
              New return date and time
              <input
                required
                type="datetime-local"
                min={dateTimeLocalValue(extensionBooking.return_at)}
                className="mt-2 w-full border border-black/10 px-3 py-3"
                value={extensionReturnAt}
                onChange={(event) => setExtensionReturnAt(event.target.value)}
              />
            </label>
            <fieldset className="mt-5">
              <legend className="text-sm">Extension pricing</legend>
              <div className="mt-2 space-y-2">
                <label className="flex items-start gap-2 text-sm">
                  <input type="radio" name="extension_pricing_mode" value="hourly" checked={extensionPricingMode === "hourly"} onChange={() => setExtensionPricingMode("hourly")} />
                  <span><strong>Hourly extension</strong><span className="block text-xs text-[#777]">Up to the configured threshold is charged hourly; beyond it, the full daily rate applies.</span></span>
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input type="radio" name="extension_pricing_mode" value="twelve_hour" checked={extensionPricingMode === "twelve_hour"} onChange={() => setExtensionPricingMode("twelve_hour")} />
                  <span><strong>12-hour extension</strong><span className="block text-xs text-[#777]">The 12-hour rate applies, plus hourly charges for any time beyond 12 hours.</span></span>
                </label>
              </div>
            </fieldset>
            <p className="mt-3 text-xs leading-5 text-[#777]">
              The booking will be recalculated using the selected extension pricing.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                className="border border-black/10 px-4 py-2 text-sm"
                onClick={() => setExtensionBooking(null)}
              >
                Cancel
              </button>
              <button
                disabled={extensionSaving}
                className="bg-[#ff641f] px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
              >
                {extensionSaving ? "Applying..." : "Apply extension"}
              </button>
            </div>
          </form>
        </div>
      )}
      {selectedBooking &&
        confirmingSecurityDepositReturn &&
        !selectedBooking.security_deposit_returned_at && (
          <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/40 p-4">
            <div
              className="theme-surface w-full max-w-md bg-white p-6 shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="return-security-deposit-title"
            >
              <p className="text-xs uppercase tracking-widest text-[#ff641f]">
                Confirm return
              </p>
              <h2
                id="return-security-deposit-title"
                className="mt-2 text-xl font-semibold"
              >
                Mark security deposit as returned?
              </h2>
              <p className="mt-3 text-sm leading-6 text-[#666]">
                Confirm that the{" "}
                <strong className="text-[#151515]">
                  {selectedBooking.security_deposit_type === "asset"
                    ? selectedBooking.security_deposit_asset
                    : `₱${Number(selectedBooking.deposit ?? 0).toLocaleString()} cash deposit`}
                </strong>{" "}
                was returned to the customer.
              </p>
              <div className="mt-6 flex justify-end gap-3">
                <button
                  type="button"
                  className="border border-black/10 px-4 py-2 text-sm"
                  onClick={() => setConfirmingSecurityDepositReturn(false)}
                  disabled={returningSecurityDeposit}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="bg-[#ff641f] px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
                  onClick={() => void returnSecurityDeposit()}
                  disabled={returningSecurityDeposit}
                >
                  {returningSecurityDeposit
                    ? "Saving..."
                    : "Confirm returned"}
                </button>
              </div>
            </div>
          </div>
        )}
      {confirmingAllSecurityDeposits &&
        pendingSecurityDepositReturns.length > 0 && (
          <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/40 p-4">
            <div
              className="theme-surface w-full max-w-lg bg-white p-6 shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-labelledby="return-all-security-deposits-title"
            >
              <p className="text-xs uppercase tracking-widest text-[#ff641f]">
                Bulk return confirmation
              </p>
              <h2
                id="return-all-security-deposits-title"
                className="mt-2 text-xl font-semibold"
              >
                Confirm return of all security deposits?
              </h2>
              <p className="mt-3 text-sm leading-6 text-[#666]">
                This will mark all{" "}
                <strong className="text-[#151515]">
                  {pendingSecurityDepositReturns.length} outstanding deposits
                </strong>{" "}
                as returned. Only use this after every listed cash deposit or
                held asset has been handed back to its customer.
              </p>
              <div className="mt-4 max-h-48 space-y-2 overflow-y-auto rounded border border-black/10 p-3 text-sm">
                {pendingSecurityDepositReturns.map((booking) => (
                  <div
                    className="flex items-center justify-between gap-3"
                    key={booking.id}
                  >
                    <span className="min-w-0 truncate">
                      <span className="font-semibold">{booking.reference}</span>
                      <span className="ml-2 text-[#777]">
                        {booking.customer?.name || "Customer unavailable"}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-[#777]">
                      {booking.security_deposit_type === "asset"
                        ? "Asset"
                        : `₱${Number(booking.deposit ?? 0).toLocaleString()}`}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-6 flex justify-end gap-3">
                <button
                  type="button"
                  className="border border-black/10 px-4 py-2 text-sm"
                  onClick={() => setConfirmingAllSecurityDeposits(false)}
                  disabled={returningAllSecurityDeposits}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="bg-[#ff641f] px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
                  onClick={() => void returnAllSecurityDeposits()}
                  disabled={returningAllSecurityDeposits}
                >
                  {returningAllSecurityDeposits
                    ? "Confirming..."
                    : "Confirm return all"}
                </button>
              </div>
            </div>
          </div>
        )}
      {selectedBooking && settlementFundId && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/40 p-4">
          <div
            className="theme-surface w-full max-w-md bg-white p-6 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settle-booking-title"
          >
            <p className="text-xs uppercase tracking-widest text-[#ff641f]">
              Confirm settlement
            </p>
            <h2
              id="settle-booking-title"
              className="mt-2 text-xl font-semibold"
            >
              Settle outstanding balance?
            </h2>
            <p className="mt-3 text-sm leading-6 text-[#666]">
              This will record{" "}
              <strong className="text-[#151515]">
                ₱{Number(selectedBooking.balance ?? 0).toLocaleString()}
              </strong>{" "}
              as a payment for booking {selectedBooking.reference}.
            </p>
            <label className="mt-5 block text-sm font-medium">
              Deposit into fund
              <select
                className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm"
                value={settlementFundId}
                onChange={(event) => setSettlementFundId(event.target.value)}
                disabled={settlingBooking}
              >
                {funds.map((fund) => (
                  <option value={fund.id} key={fund.id}>
                    {fund.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                className="border border-black/10 px-4 py-2 text-sm"
                onClick={() => setSettlementFundId("")}
                disabled={settlingBooking}
              >
                Cancel
              </button>
              <button
                type="button"
                className="bg-[#ff641f] px-5 py-2 text-sm font-bold text-white disabled:opacity-50"
                onClick={() => void settleBooking()}
                disabled={settlingBooking || !settlementFundId}
              >
                {settlingBooking ? "Settling..." : "Confirm settlement"}
              </button>
            </div>
          </div>
        </div>
      )}
      {selectedBooking && (
        <div className="theme-surface booking-detail-panel fixed inset-x-0 bottom-0 top-20 z-[105] overflow-y-auto bg-[#f8f7f5] p-4 md:p-10 lg:left-[260px]">
          <div className="mx-auto max-w-6xl">
            <div className="flex items-start justify-between">
              <div>
                <button
                  className="text-sm text-[#777]"
                  onClick={() => setSelectedBooking(null)}
                >
                  ← Bookings
                </button>
                <p className="mt-5 text-xs uppercase tracking-widest text-[#ff641f]">
                  Booking details
                </p>
                <h1 className="mt-1 font-['Space_Grotesk'] text-3xl font-semibold">
                  {selectedBooking.reference}
                </h1>
                <p className="mt-1 text-sm text-[#777]">
                  {statusLabel(selectedBooking.status)}
                </p>
                {user && ["owner", "co_owner", "it_management"].includes(user.role) && (
                  <label className="mt-4 block max-w-sm text-xs text-[#777]">
                    Assigned internal
                    <select
                      className="mt-1 w-full border border-black/10 bg-white px-3 py-2 text-sm"
                      value={selectedBooking.assigned_to_user_id ?? ""}
                      onChange={(event) =>
                        void assignBooking(selectedBooking, event.target.value)
                      }
                    >
                      <option value="">Unassigned</option>
                      {staffAccounts.map((staff) => (
                        <option value={staff.id} key={staff.id}>
                          {staff.name}
                          {staff.role ? ` · ${staff.role === "it_management" ? "ITM" : staff.role.replace("_", " ")}` : ""}
                          {staff.phone ? ` · ${staff.phone}` : " · no phone"}
                        </option>
                      ))}
                    </select>
                    <span className="mt-1 block text-[11px] text-[#888]">
                      Assignment sends an in-app notice and SMS when the gateway
                      is configured.
                    </span>
                  </label>
                )}
                {user &&
                  ["owner", "co_owner", "it_management", "staff"].includes(user.role) &&
                  !selectedBooking.assigned_to_user_id &&
                  !["complete", "rejected", "cancelled"].includes(selectedBooking.status) && (
                    <button
                      type="button"
                      className="mt-4 border border-[#ff641f] px-4 py-2 text-sm font-bold text-[#d94f12] disabled:opacity-50"
                      disabled={assignmentSaving}
                      onClick={() => void claimBooking(selectedBooking)}
                    >
                      {assignmentSaving ? "Claiming..." : "Claim this booking"}
                    </button>
                  )}
                {selectedBooking.status === "complete" &&
                  !selectedBooking.security_deposit_returned_at &&
                  (selectedBooking.security_deposit_type === "asset"
                    ? Boolean(selectedBooking.security_deposit_asset)
                    : Number(selectedBooking.deposit ?? 0) > 0) && (
                    <div className="mt-4 max-w-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                      <p className="font-semibold">
                        Security deposit still needs to be returned
                      </p>
                      <p className="mt-1">
                        {selectedBooking.security_deposit_type === "asset"
                          ? selectedBooking.security_deposit_asset
                          : `₱${Number(selectedBooking.deposit ?? 0).toLocaleString()} cash deposit`}
                      </p>
                      <button
                        type="button"
                        className="mt-3 border border-amber-700 px-3 py-2 text-xs font-bold text-amber-900"
                        onClick={() =>
                          setConfirmingSecurityDepositReturn(true)
                        }
                      >
                        Confirm deposit returned
                      </button>
                    </div>
                  )}
              </div>
              <div className="relative">
                <button
                  className="border border-black/10 bg-white px-5 py-3 text-sm font-semibold"
                  onClick={() => setShowActions((value) => !value)}
                >
                  Actions
                </button>
                {showActions && (
                  <div className="theme-surface absolute right-0 z-10 mt-2 w-52 border border-black/10 bg-white p-1 shadow-xl">
                    <button
                      disabled={invoiceGenerating}
                      className="block w-full px-3 py-2 text-left text-sm hover:bg-[#f8f7f5] disabled:opacity-50"
                      onClick={() => {
                        void generateInvoice(selectedBooking);
                        setShowActions(false);
                      }}
                    >
                      {invoiceGenerating
                        ? "Generating invoice..."
                        : "Generate invoice"}
                    </button>
                    {!["cancelled", "rejected"].includes(
                      selectedBooking.status,
                    ) && (
                      <>
                        <button
                          className="block w-full px-3 py-2 text-left text-sm hover:bg-[#f8f7f5]"
                          onClick={() => {
                            openQuickPayment(selectedBooking);
                            setShowActions(false);
                          }}
                        >
                          Add payment
                        </button>
                        {selectedBooking.status !== "complete" && <button
                          className="block w-full px-3 py-2 text-left text-sm hover:bg-[#f8f7f5]"
                          onClick={() => {
                            openEdit(selectedBooking);
                            setSelectedBooking(null);
                            setShowActions(false);
                          }}
                        >
                          Edit booking
                        </button>}
                      </>
                    )}
                    {Number(selectedBooking.balance ?? 0) > 0 && funds.length > 0 && (
                      <button
                        disabled={settlingBooking}
                        className="block w-full px-3 py-2 text-left text-sm font-semibold text-[#d94f12] hover:bg-orange-50 disabled:opacity-50"
                        onClick={() => {
                          openSettlementConfirmation();
                        }}
                      >
                        {settlingBooking ? "Settling balance..." : "Settle outstanding balance"}
                      </button>
                    )}
                    {selectedBooking.status === "pending" && (
                      <button
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-[#f8f7f5]"
                        onClick={() => {
                          requestSelectedStatus("upcoming");
                          setShowActions(false);
                        }}
                      >
                        Accept booking
                      </button>
                    )}
                    <button
                      className="block w-full px-3 py-2 text-left text-sm hover:bg-[#f8f7f5]"
                      onClick={() => {
                        navigate(`/admin/contracts?booking=${selectedBooking.id}`);
                        setShowActions(false);
                      }}
                    >
                      Open contract
                    </button>
                    {statusTransitions[selectedBooking.status]?.includes(
                      "cancelled",
                    ) && (
                      <button
                        className="block w-full px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"
                        onClick={() => requestSelectedStatus("cancelled")}
                      >
                        Cancel booking
                      </button>
                    )}
                    {selectedBooking.status === "pending" && (
                      <button
                        className="block w-full px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"
                        onClick={() => requestSelectedStatus("rejected")}
                      >
                        Reject booking
                      </button>
                    )}
                    {selectedBooking.status === "complete" && (
                      <button
                        className="block w-full px-3 py-2 text-left text-sm font-semibold text-[#d94f12] hover:bg-orange-50"
                        onClick={() => {
                          void updateStatus(
                            selectedBooking,
                            "for_completion",
                            "Completion undone by staff.",
                          );
                          setShowActions(false);
                        }}
                      >
                        Undo completion
                      </button>
                    )}
                    {["ongoing", "for_completion"].includes(selectedBooking.status) && (
                      <button
                        className="block w-full px-3 py-2 text-left text-sm font-semibold text-[#d94f12] hover:bg-orange-50"
                        onClick={() => {
                          setExtensionBooking(selectedBooking);
                          setExtensionReturnAt(dateTimeLocalValue(selectedBooking.return_at));
                          setExtensionPricingMode(selectedBooking.extension_pricing_mode ?? "hourly");
                          setShowActions(false);
                        }}
                      >
                        Extend booking
                      </button>
                    )}
                    {!["cancelled", "rejected"].includes(selectedBooking.status) && (
                      <button
                        className="block w-full px-3 py-2 text-left text-sm font-semibold text-[#d94f12] hover:bg-orange-50"
                        onClick={() => {
                          openHandoverProcessing(selectedBooking);
                          setShowActions(false);
                        }}
                      >
                        {selectedBooking.status === "for_delivery"
                          ? "Process delivery"
                          : ["ongoing", "complete"].includes(selectedBooking.status)
                            ? "Edit handover"
                            : "Add handover"}
                      </button>
                    )}
                    {["ongoing", "for_completion", "complete"].includes(selectedBooking.status) && (
                      <button
                        className="block w-full px-3 py-2 text-left text-sm font-semibold text-[#d94f12] hover:bg-orange-50"
                        onClick={() => {
                          openReturnProcessing(selectedBooking);
                          setShowActions(false);
                        }}
                      >
                        {selectedBooking.status === "complete"
                          ? "Edit return details"
                          : "Return processing"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            {["rejected", "cancelled"].includes(selectedBooking.status) && (
              <RejectionNotice
                status={selectedBooking.status}
                reason={
                  selectedBooking.status_reason ??
                  selectedBooking.statusHistory?.find(
                    (history) => history.to_status === selectedBooking.status,
                  )?.reason ??
                  selectedBooking.status_history?.find(
                    (history) => history.to_status === selectedBooking.status,
                  )?.reason
                }
              />
            )}
            {Number(selectedBooking.rfid_refund_remaining ?? 0) > 0 && (
              <div className="refund-credit-banner mt-8 flex flex-wrap items-center justify-between gap-3 rounded border border-red-300 bg-red-50 px-4 py-3 text-red-900">
                <div>
                  <p className="font-semibold">RFID refund available</p>
                  <p className="mt-1 text-sm">
                    ₱{Number(selectedBooking.rfid_refund_remaining).toLocaleString()} is owed because the return balances exceeded the turnover balances.
                  </p>
                </div>
                <button
                  type="button"
                  className="refund-credit-button bg-red-600 px-4 py-2 text-sm font-bold text-white"
                  onClick={() => {
                    setDetailTab("payments");
                    setRefundBooking(selectedBooking);
                    setRefundForm({
                      amount: String(selectedBooking.rfid_refund_remaining),
                      method: "cash",
                      reason: "RFID balance credit",
                      fund_id: funds[0] ? String(funds[0].id) : "",
                    });
                  }}
                >
                  Record refund
                </button>
              </div>
            )}
            <section className="mt-8 border border-black/10 bg-white p-6">
              <p className="text-xs uppercase tracking-widest text-[#ff641f]">Handover record</p>
              <h2 className="mt-1 text-xl font-semibold">
                {selectedBooking.payment_method === "cash_on_delivery" ? "Delivery handover" : "Vehicle handover"}
              </h2>
              <p className="mt-1 text-sm text-[#777]">
                These readings are copied to the contract and establish the rental starting condition.
              </p>
              <div className="mt-5 grid gap-4 sm:grid-cols-3">
                {[
                  ["Easytrip balance", selectedBooking.handover_easytrip],
                  ["Autosweep balance", selectedBooking.handover_autosweep],
                  ["Fuel bars", selectedBooking.handover_fuel_bars],
                ].map(([label, value]) => (
                  <div key={label as string}>
                    <p className="text-xs text-[#888]">{label as string}</p>
                    <p className="mt-1 font-semibold">
                      {value === null || value === undefined || value === "" ? "Not recorded" : String(value)}
                    </p>
                  </div>
                ))}
              </div>
              {inspectionPhotos(selectedBooking, "handover").length > 0 && (
                <div className="mt-5 border-t border-black/10 pt-5">
                  <p className="text-xs text-[#888]">Handover media</p>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {inspectionPhotos(selectedBooking, "handover").map((photo) => (
                      <button
                        type="button"
                        key={photo.id}
                        className="group overflow-hidden rounded text-left"
                        onClick={() => {
                          setFocusedInspectionMedia(photo);
                          setInspectionMediaZoom(1);
                        }}
                        aria-label={`View ${photo.label || "handover inspection media"} fullscreen`}
                      >
                        {photo.media_type === "video"
                          ? <video src={photo.url} muted className="aspect-square w-full object-cover transition group-hover:scale-105" />
                          : <img src={photo.url} alt={photo.label || "Handover inspection"} className="aspect-square w-full object-cover transition group-hover:scale-105" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>
            <div className="mt-8 border border-black/10 bg-white">
              <div className="flex flex-wrap border-b border-black/10">
                <button
                  className={`px-5 py-4 text-sm font-semibold ${detailTab === "details" ? "bg-[#151515] text-white" : "text-[#777]"}`}
                  onClick={() => setDetailTab("details")}
                >
                  Booking Details
                </button>
                <button
                  className={`px-5 py-4 text-sm font-semibold ${detailTab === "payments" ? "bg-[#151515] text-white" : "text-[#777]"}`}
                  onClick={() => setDetailTab("payments")}
                >
                  Payments & refunds
                  {Number(selectedBooking.rfid_refund_remaining ?? 0) > 0 && (
                    <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-[10px] text-red-700">
                      refund
                    </span>
                  )}
                </button>
                <button
                  className={`px-5 py-4 text-sm font-semibold ${detailTab === "extensions" ? "bg-[#151515] text-white" : "text-[#777]"}`}
                  onClick={() => setDetailTab("extensions")}
                >
                  Extensions
                  {(selectedBooking.extensionHistory ?? selectedBooking.extension_history ?? []).some((item) => !item.undone_at) && (
                    <span className="ml-2 rounded-full bg-orange-100 px-2 py-0.5 text-[10px] text-orange-700">
                      active
                    </span>
                  )}
                </button>
                <button
                  className={`px-5 py-4 text-sm font-semibold ${detailTab === "customer" ? "bg-[#151515] text-white" : "text-[#777]"}`}
                  onClick={() => setDetailTab("customer")}
                >
                  Customer Profile
                </button>
                <button
                  className={`px-5 py-4 text-sm font-semibold ${detailTab === "host-contract" ? "bg-[#151515] text-white" : "text-[#777]"}`}
                  onClick={() => setDetailTab("host-contract")}
                >
                  Host Contract View
                </button>
              </div>
              {detailLoading ? (
                <div className="flex min-h-64 items-center justify-center p-6 text-sm text-[#777]">
                  <span className="mr-3 h-5 w-5 animate-spin rounded-full border-2 border-black/10 border-t-[#ff641f]" />
                  Loading booking details...
                </div>
              ) : detailTab === "details" ? (
                <>
                  <div className="grid gap-6 p-6 lg:grid-cols-[280px_1fr]">
                    <div className="border border-black/10 bg-[#f8f7f5] p-5">
                      <p className="text-xs uppercase tracking-widest text-[#ff641f]">
                        Assigned fleet
                      </p>
                      <h2 className="mt-2 text-xl font-semibold">
                        {selectedBooking.vehicle?.name ||
                          `${selectedBooking.vehicle?.brand ?? ""} ${selectedBooking.vehicle?.model ?? ""}`}
                      </h2>
                      <p className="mt-2 text-sm text-[#777]">
                        {selectedBooking.vehicle?.plate_number}
                      </p>
                      <p className="mt-8 text-sm text-[#777]">
                        {selectedBooking.vehicle?.year} ·{" "}
                        {selectedBooking.vehicle?.color}
                      </p>
                    </div>
                    <div className="border border-black/10 p-6">
                      <div className="grid gap-6 md:grid-cols-3">
                        <div>
                          <p className="text-xs uppercase text-[#888]">
                            Renter / client
                          </p>
                          <p className="mt-2 font-semibold">
                            {selectedBooking.customer?.name ?? "—"}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs uppercase text-[#888]">
                            Departure / pickup
                          </p>
                          <p className="mt-2 font-semibold">
                            {bookingDateTime(selectedBooking.pickup_at)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs uppercase text-[#888]">
                            Arrival / return
                          </p>
                          <p className="mt-2 font-semibold">
                            {bookingDateTime(selectedBooking.return_at)}
                          </p>
                        </div>
                      </div>
                      <p className="mt-8 text-sm text-[#777]">Destination</p>{" "}
                      <p className="mt-1 font-semibold">
                        {selectedBooking.destination || "—"}
                      </p>
                      <p className="mt-4 text-sm text-[#777]">Destination province</p>
                      <p className="mt-1 font-semibold">
                        {selectedBooking.destination_province || "—"}
                      </p>
                      <p className="mt-4 text-sm text-[#777]">Destination city / municipality</p>
                      <p className="mt-1 font-semibold">
                        {selectedBooking.destination_city || "—"}
                      </p>
                      <p className="mt-4 text-sm text-[#777]">Remarks</p>
                      <p className="mt-1 whitespace-pre-wrap font-semibold">
                        {selectedBooking.notes || "—"}
                      </p>
                      {selectedBooking.payment_method !== "cash_on_delivery" && (
                        <>
                          <p className="mt-4 text-sm text-[#777]">Pickup garage</p>
                          <p className="mt-1 font-semibold">
                            {pickupGarages.find((garage) => garage.value === selectedBooking.pickup_garage)?.label || "Garage not specified"}
                          </p>
                        </>
                      )}
                      {(selectedBooking.delivery_address ||
                        Number(selectedBooking.delivery_fee ?? 0) > 0) && (
                        <>
                          <p className="mt-4 text-sm text-[#777]">
                            Delivery location
                          </p>{" "}
                          <p className="mt-1 font-semibold">
                            {selectedBooking.delivery_address ===
                              "Pinned location" &&
                            selectedBooking.delivery_latitude !== null &&
                            selectedBooking.delivery_longitude !== null
                              ? `Pinned coordinates: ${Number(selectedBooking.delivery_latitude).toFixed(6)}, ${Number(selectedBooking.delivery_longitude).toFixed(6)}`
                              : selectedBooking.delivery_address ||
                                "Location pinned on map"}
                          </p>
                        </>
                      )}{" "}
                      <p className="mt-4 text-sm font-semibold">
                        {Number(selectedBooking.delivery_fee ?? 0) > 0
                          ? `    Delivery fee (${Number(selectedBooking.delivery_rate_per_km ?? 0).toFixed(2)} x ${Number(selectedBooking.delivery_distance_km ?? 0).toFixed(2)} km): ₱${Number(selectedBooking.delivery_fee).toLocaleString()}`
                          : ""}
                      </p>
                      <p className="mt-2 text-sm font-semibold">
                        {Number(selectedBooking.return_pickup_fee ?? 0) > 0
                          ? `Return pickup fee (${Number(selectedBooking.return_distance_km ?? 0).toFixed(2)} km): ₱${Number(selectedBooking.return_pickup_fee).toLocaleString()}`
                          : ""}
                      </p>
                    </div>
                  </div>
                  <div className="border-t border-black/10 p-6">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-xs uppercase tracking-widest text-[#ff641f]">
                          Financial ledger
                        </p>
                        <h2 className="mt-1 text-xl font-semibold">
                          Billing & adjustments
                        </h2>
                      </div>
                      <div className="text-right">
                        <p className="text-xs text-[#888]">Balance</p>
                        <p className="text-2xl font-bold text-[#ff641f]">
                          ₱
                          {Number(
                            selectedBooking.balance ?? 0,
                          ).toLocaleString()}
                        </p>
                      </div>
                    </div>
                    <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        {" "}
                        <p className="text-xs text-[#888]">
                          Rental fees (₱
                          {ledgerRegularDailyRate.toLocaleString()} regular; ₱
                          {ledgerEffectiveDailyRate.toLocaleString()} effective
                          × {ledgerRentalDays} day
                          {ledgerRentalDays === 1 ? "" : "s"})
                        </p>
                        <p className="mt-1 font-semibold">
                          ₱
                          {Number(
                            selectedBooking.rental_amount ?? 0,
                          ).toLocaleString()}
                        </p>
                        {ledgerRentalDiscount !== 0 && (
                          <p className="mt-1 text-xs text-emerald-700">
                            {ledgerRentalDiscount > 0
                              ? `${ledgerDiscountLabel}: -₱${ledgerRentalDiscount.toLocaleString()}`
                              : `${ledgerDiscountLabel} rate adjustment: +₱${Math.abs(ledgerRentalDiscount).toLocaleString()}`}
                          </p>
                        )}{" "}
                      </div>
                      {(selectedBooking.addons ?? []).map((addon) => (
                        <div key={addon.id}>
                          <p
                            className="truncate text-xs text-[#888]"
                            title={`${addon.name} (${addon.billing_label})`}
                          >
                            {addon.name}
                            {addon.quantity > 1 ? ` × ${addon.quantity}` : ""}
                          </p>
                          <p className="mt-1 text-xs text-[#777]">
                            {addon.billing_label}
                          </p>
                          <p className="mt-1 font-semibold">
                            {peso}
                            {Number(addon.total ?? 0).toLocaleString()}
                          </p>
                        </div>
                      ))}
                      {ledgerBaseAdditionalCharges > 0 && (
                        <div>
                          <p className="text-xs text-[#888]">
                            Additional charges
                          </p>
                          <p className="mt-1 font-semibold">
                            {peso}
                            {ledgerBaseAdditionalCharges.toLocaleString()}
                          </p>
                        </div>
                      )}
                      {[
                        ["Fuel charge", selectedBooking.fuel_charge],
                        ["RFID charge", selectedBooking.rfid_charge],
                        ["Damage fees", selectedBooking.damage_fees],
                        ["Car wash fees", selectedBooking.car_wash_fees],
                      ].map(([label, value]) => (
                        <div key={label as string}>
                          <p className="text-xs text-[#888]">
                            {label as string}
                          </p>
                          <p className="mt-1 font-semibold">
                            ₱{Number(value ?? 0).toLocaleString()}
                          </p>
                        </div>
                      ))}
                      <div>
                        <p className="text-xs text-[#888]">
                          Extension fees (
                          {bookingExtensionHours(
                            selectedBooking.pickup_at,
                            selectedBooking.return_at,
                          )}{" "}
                          hour
                          {bookingExtensionHours(
                            selectedBooking.pickup_at,
                            selectedBooking.return_at,
                          ) === 1
                            ? ""
                            : "s"}
                          )
                        </p>{" "}
                        <p className="mt-1 font-semibold">
                          ₱
                          {Number(
                            selectedBooking.extension_fees ?? 0,
                          ).toLocaleString()}
                        </p>
                      </div>{" "}
                      <div>
                        <p className="text-xs text-[#888]">Security deposit held</p>
                        <p className="mt-1 font-semibold">
                          {selectedBooking.security_deposit_type === "asset"
                            ? selectedBooking.security_deposit_asset || "Asset"
                            : Number(selectedBooking.deposit ?? 0) > 0
                              ? `₱${Number(selectedBooking.deposit ?? 0).toLocaleString()} cash`
                              : "None"}
                        </p>
                        {selectedBooking.security_deposit_returned_at && (
                          <p className="mt-1 text-xs text-emerald-700">
                            Returned{" "}
                            {new Date(
                              selectedBooking.security_deposit_returned_at,
                            ).toLocaleDateString()}
                          </p>
                        )}
                      </div>{" "}
                      <div>
                        <p className="text-xs text-[#888]">Delivery fee</p>
                        <p className="mt-1 font-semibold">
                          ₱
                          {Number(
                            selectedBooking.delivery_fee ?? 0,
                          ).toLocaleString()}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#888]">Return pickup fee</p>
                        <p className="mt-1 font-semibold">
                          ₱
                          {Number(
                            selectedBooking.return_pickup_fee ?? 0,
                          ).toLocaleString()}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#888]">Total amount</p>
                        <p className="mt-1 font-semibold">
                          ₱
                          {Number(
                            selectedBooking.total_amount,
                          ).toLocaleString()}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#888]">Payments</p>
                        <p className="mt-1 font-semibold">
                          ₱
                          {(
                            Number(selectedBooking.total_amount) -
                            Number(selectedBooking.balance ?? 0)
                          ).toLocaleString()}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="border-t border-black/10 p-6">
                    <div className="flex items-start justify-between">
                      <div>
                        <p className="text-xs uppercase tracking-widest text-[#ff641f]">
                          Return processing
                        </p>
                        <h2 className="mt-1 text-xl font-semibold">
                          Inspection & completion
                        </h2>
                      </div>
                      <span className="rounded-full bg-orange-50 px-3 py-1 text-xs font-semibold text-[#d94f12]">
                        {statusLabel(selectedBooking.status)}
                      </span>
                    </div>
                    <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <p className="text-xs text-[#888]">Scheduled return</p>
                        <p className="mt-1 font-semibold">
                          {bookingDateTime(selectedBooking.return_at)}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#888]">Actual return</p>
                        <p className="mt-1 font-semibold">
                          {selectedBooking.actual_return_at
                            ? bookingDateTime(selectedBooking.actual_return_at)
                            : "Not recorded"}
                        </p>
                      </div>
                      {[
                        ["Fuel charge", selectedBooking.fuel_charge],
                        ["RFID charge", selectedBooking.rfid_charge],
                        ["Damage fees", selectedBooking.damage_fees],
                        ["Car wash fees", selectedBooking.car_wash_fees],
                        ["Extension fees", selectedBooking.extension_fees],
                        [
                          "Additional charges",
                          selectedBooking.additional_charges,
                        ],
                      ].map(([label, value]) => (
                        <div key={`return-${label as string}`}>
                          <p className="text-xs text-[#888]">
                            {label as string}
                          </p>
                          <p className="mt-1 font-semibold">
                            ₱{Number(value ?? 0).toLocaleString()}
                          </p>
                        </div>
                      ))}
                    </div>
                    <div className="mt-5 border border-black/10 bg-[#f8f7f5] p-4">
                      <p className="text-xs uppercase tracking-widest text-[#888]">
                        Inspection notes
                      </p>{" "}
                      <p className="mt-2 whitespace-pre-wrap text-sm">
                        {latestReturnNote(selectedBooking) ||
                          "No inspection notes recorded."}
                      </p>
                    </div>
                    {inspectionPhotos(selectedBooking, "return").length > 0 && (
                      <div className="mt-5 border border-black/10 bg-[#f8f7f5] p-4">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <p className="text-xs uppercase tracking-widest text-[#888]">
                              Return media
                            </p>
                            <p className="mt-1 text-sm text-[#777]">
                              {inspectionPhotos(selectedBooking, "return").length} media file
                              {inspectionPhotos(selectedBooking, "return").length === 1
                                ? ""
                                : "s"}{" "}
                              attached
                            </p>
                          </div>
                        </div>
                        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                          {inspectionPhotos(selectedBooking, "return").map((photo) => (
                            <button
                              type="button"
                              className="group overflow-hidden rounded border border-black/10 bg-white text-left"
                              onClick={() => {
                                setFocusedInspectionMedia(photo);
                                setInspectionMediaZoom(1);
                              }}
                              aria-label={`View ${photo.label || "return inspection media"} fullscreen`}
                              key={photo.id}
                            >
                              {photo.media_type === "video" ? (
                                <video src={photo.url} controls className="aspect-square w-full object-cover" />
                              ) : (
                                <img
                                  src={photo.url}
                                  alt={photo.label || "Return inspection photo"}
                                  className="aspect-square w-full object-cover transition group-hover:scale-105"
                                />
                              )}
                              <span className="block truncate px-2 py-2 text-xs">
                                {photo.label || "Unlabelled"}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}{" "}
                  </div>
                </>
              ) : detailTab === "payments" ? (
                <div className="p-6">
                  <div className="grid gap-4 md:grid-cols-3">
                    <div className="border border-black/10 p-5">
                      <p className="text-sm text-[#777]">Total commitment</p>
                      <p className="mt-2 text-2xl font-bold">
                        ₱{Number(selectedBooking.total_amount).toLocaleString()}
                      </p>
                      <p className="mt-2 text-xs text-[#888]">Gross amount</p>
                    </div>
                    <div className="border border-emerald-200 bg-emerald-50 p-5">
                      <p className="text-sm text-emerald-700">Total remitted</p>
                      <p className="mt-2 text-2xl font-bold text-emerald-600">
                        ₱
                        {(
                          Number(selectedBooking.total_amount) -
                          Number(selectedBooking.balance ?? 0)
                        ).toLocaleString()}
                      </p>
                      <p className="mt-2 text-xs text-emerald-700">
                        Recorded payments
                      </p>
                    </div>
                    <div className="border border-red-200 bg-red-50 p-5">
                      <p className="text-sm text-red-700">
                        Outstanding payables
                      </p>
                      <p className="mt-2 text-2xl font-bold text-red-600">
                        ₱{Number(selectedBooking.balance ?? 0).toLocaleString()}
                      </p>
                      <p className="mt-2 text-xs text-red-700">
                        Payment pending
                      </p>
                    </div>
                  </div>
                  <div className="mt-6 border border-black/10">
                    <div className="flex items-center justify-between border-b border-black/10 p-5">
                      <h2 className="font-semibold">Transaction history</h2>
                      <div className="flex items-center gap-3"><span className="text-sm text-[#777]">{(selectedBooking.payments?.length ?? 0) + (selectedBooking.refunds?.length ?? 0)} record(s)</span><button type="button" className="bg-[#ff641f] px-3 py-2 text-xs font-bold text-white" onClick={() => { setRefundBooking(selectedBooking); setRefundForm({ amount: String(selectedBooking.rfid_refund_remaining ?? ""), method: "cash", reason: Number(selectedBooking.rfid_refund_remaining ?? 0) > 0 ? "RFID balance credit" : "", fund_id: funds[0] ? String(funds[0].id) : "" }); }}>Record refund</button></div>
                    </div>
                    <div className="border-b border-black/10 bg-[#fff7f3] px-5 py-3 text-sm">Total refund capacity: <strong>₱{Number(selectedBooking.refundable_amount ?? 0).toLocaleString()}</strong></div>
                    {refundBreakdown && (
                      <div className="refund-breakdown-panel border-b border-black/10 px-5 py-4">
                        <p className="text-sm font-semibold">Refund breakdown</p>
                        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                          <div className="flex justify-between gap-4">
                            <span className="text-[#777]">Easytrip balance credit</span>
                            <span className="font-semibold">₱{refundBreakdown.easytrip.toLocaleString()}</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-[#777]">Autosweep balance credit</span>
                            <span className="font-semibold">₱{refundBreakdown.autosweep.toLocaleString()}</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-[#777]">Total RFID credit</span>
                            <span className="font-semibold">₱{(refundBreakdown.easytrip + refundBreakdown.autosweep).toLocaleString()}</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-[#777]">RFID refunds already recorded</span>
                            <span className="font-semibold text-red-600">-₱{refundBreakdown.rfidRecorded.toLocaleString()}</span>
                          </div>
                        </div>
                        <div className="mt-3 flex justify-between gap-4 border-t border-black/10 pt-3 text-sm font-bold">
                          <span>Remaining RFID refund</span>
                          <span className="text-[#d94f12]">₱{refundBreakdown.rfidRemaining.toLocaleString()}</span>
                        </div>
                        <div className="mt-2 flex justify-between gap-4 text-sm">
                          <span className="text-[#777]">General payment refund capacity</span>
                          <span className="font-semibold">₱{refundBreakdown.generalRefundable.toLocaleString()}</span>
                        </div>
                      </div>
                    )}
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-black/10 text-xs uppercase text-[#888]">
                          <tr>
                            <th className="p-4">Fund source</th>
                            <th className="p-4">Settled amount</th>
                            <th className="p-4">Posting date</th>
                            <th className="p-4">Internal notes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedBooking.payments?.map((payment) => (
                            <tr
                              className="border-b border-black/[.06]"
                              key={payment.id}
                            >
                              <td className="p-4">
                                <span className="rounded-full border border-[#ff641f] px-3 py-1 text-xs text-[#ff641f]">
                                  Income
                                </span>
                              </td>
                              <td className="p-4 font-semibold">
                                ₱{Number(payment.amount).toLocaleString()}
                              </td>
                              <td className="p-4">
                                {new Date(payment.paid_at).toLocaleDateString()}
                              </td>
                              <td className="p-4 text-[#777]">
                                {payment.notes || "—"}
                              </td>
                            </tr>
                          ))}
                          {selectedBooking.refunds?.map((refund) => (
                            <tr className="border-b border-black/[.06]" key={`refund-${refund.id}`}>
                              <td className="p-4"><span className="rounded-full border border-red-500 px-3 py-1 text-xs text-red-600">Refund · {refund.method}</span></td>
                              <td className="p-4 font-semibold text-red-600">-₱{Number(refund.amount).toLocaleString()}</td>
                              <td className="p-4">{new Date(refund.refunded_at).toLocaleDateString()}</td>
                              <td className="p-4 text-[#777]">{refund.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ) : detailTab === "extensions" ? (
                <div className="p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/10 pb-5">
                    <div>
                      <p className="text-xs uppercase tracking-widest text-[#ff641f]">Extension history</p>
                      <h2 className="mt-1 text-xl font-semibold">Booking extensions</h2>
                      <p className="mt-2 text-sm text-[#777]">Extensions are undone in last-in, first-out order.</p>
                    </div>
                    {(selectedBooking.extensionHistory ?? selectedBooking.extension_history ?? []).some((item) => !item.undone_at) && (
                      <button type="button" disabled={extensionUndoSaving} onClick={() => void undoLatestExtension()} className="border border-[#d94f12] px-4 py-2 text-sm font-semibold text-[#d94f12] disabled:opacity-50">
                        {extensionUndoSaving ? "Undoing..." : "Undo latest extension"}
                      </button>
                    )}
                  </div>
                  {(selectedBooking.extensionHistory ?? selectedBooking.extension_history ?? []).length === 0 ? (
                    <p className="py-10 text-center text-sm text-[#777]">No extensions have been recorded for this booking.</p>
                  ) : (
                    <div className="mt-5 space-y-3">
                      {(selectedBooking.extensionHistory ?? selectedBooking.extension_history ?? []).map((item, index) => (
                        <article key={item.id} className="border border-black/10 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <p className="text-sm font-semibold">
                                {index === 0 && !item.undone_at && <span className="mr-2 rounded-full bg-orange-100 px-2 py-1 text-[10px] uppercase text-orange-700">Latest</span>}
                                {bookingDateTime(item.previous_return_at)} → {bookingDateTime(item.new_return_at)}
                              </p>
                              <p className="mt-1 text-xs text-[#777]">Added {bookingDateTime(item.created_at)}{item.creator?.name ? ` by ${item.creator.name}` : ""}</p>
                            </div>
                            <div className="text-right">
                              <p className="font-semibold">₱{Number(item.new_extension_fees).toLocaleString()}</p>
                              <p className="mt-1 text-xs text-[#777]">{item.undone_at ? `Undone ${bookingDateTime(item.undone_at)}` : "Active extension"}</p>
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              ) : detailTab === "host-contract" ? (
                <HostContractTab key={selectedBooking.id} booking={selectedBooking} onSaved={() => void openDetailsById(selectedBooking.id)} />
              ) : (
                <CustomerProfileTab customer={selectedBooking.customer} />
              )}
            </div>
          </div>
        </div>
      )}
      <AdminShell title="Booking management">
        <div className="mt-8 border border-black/10 bg-white p-4 md:p-6">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-[#777]">
              Create, update, and track rental bookings and balances.
            </p>
            <button
              className="bg-[#ff641f] px-5 py-3 text-sm font-bold text-white"
              onClick={openCreate}
            >
              + Add booking
            </button>
          </div>
          {pendingSecurityDepositReturns.length > 0 && (
            <div className="mt-5 overflow-hidden rounded-lg border border-amber-300 bg-amber-50/70 text-amber-950 shadow-sm">
              <div className="flex flex-col gap-3 border-b border-amber-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between md:px-5">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-200 text-lg text-amber-900">
                    !
                  </span>
                  <div>
                    <p className="font-semibold">
                      Security deposits awaiting return
                    </p>
                    <p className="mt-1 text-xs text-amber-800">
                      {pendingSecurityDepositReturns.length} completed booking
                      {pendingSecurityDepositReturns.length === 1 ? "" : "s"}{" "}
                      still need{pendingSecurityDepositReturns.length === 1 ? "s" : ""}{" "}
                      a return confirmation.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                  <span className="rounded-full bg-amber-200 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-amber-900">
                    Action required
                  </span>
                  <button
                    type="button"
                    className="rounded bg-[#ff641f] px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#e95716]"
                    onClick={() => setConfirmingAllSecurityDeposits(true)}
                  >
                    Confirm return all
                  </button>
                </div>
              </div>
              <div className="grid gap-3 p-4 md:grid-cols-2 md:p-5 xl:grid-cols-3">
                {pendingSecurityDepositReturns.slice(0, 6).map((booking) => {
                  const vehicle = booking.vehicle;
                  const vehicleImage = vehicle ? vehicleImageUrl(vehicle) : null;
                  const returnedAt =
                    booking.actual_return_at ?? booking.return_at;
                  return (
                    <button
                      type="button"
                      className="group flex min-w-0 items-center gap-3 rounded-md border border-amber-200 bg-white/80 p-3 text-left transition hover:border-[#ff641f] hover:bg-white"
                      key={booking.id}
                      onClick={() => void openDetailsById(booking.id)}
                    >
                      <span className="h-16 w-20 shrink-0 overflow-hidden rounded bg-amber-100">
                        {vehicleImage ? (
                          <img
                            src={vehicleImage}
                            alt=""
                            className="h-full w-full object-cover transition group-hover:scale-105"
                          />
                        ) : (
                          <span className="flex h-full items-center justify-center text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                            No image
                          </span>
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-bold text-[#ff641f]">
                          {booking.reference}
                        </span>
                        <span className="mt-0.5 block truncate text-sm font-semibold">
                          {vehicle
                            ? `${vehicle.brand} ${vehicle.model}`
                            : "Vehicle unavailable"}
                        </span>
                        <span className="mt-1 block truncate text-xs text-amber-800">
                          {booking.customer?.name || "Customer unavailable"}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-amber-700">
                          Returned {bookingDateTime(returnedAt)}
                        </span>
                        <span className="mt-1 block truncate text-xs font-medium text-amber-900">
                          {booking.security_deposit_type === "asset"
                            ? booking.security_deposit_asset || "Held asset"
                            : `Cash · ₱${Number(booking.deposit ?? 0).toLocaleString()}`}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {pendingSecurityDepositReturns.length > 6 && (
                <p className="border-t border-amber-200 px-5 py-3 text-xs text-amber-800">
                  Showing 6 of {pendingSecurityDepositReturns.length}. Open the
                  booking list to review the remaining notices.
                </p>
              )}
            </div>
          )}
          {outstandingRefunds.length > 0 && (
            <div className="outstanding-refunds-panel mt-5 overflow-hidden rounded-lg border border-red-300 bg-red-50/70 text-red-950 shadow-sm">
              <div className="flex items-center justify-between gap-3 border-b border-red-200 px-4 py-4 md:px-5">
                <div>
                  <p className="font-semibold">Outstanding refunds</p>
                  <p className="mt-1 text-xs text-red-800">
                    RFID balance credits waiting to be refunded to customers.
                  </p>
                </div>
                <span className="outstanding-refunds-count rounded-full bg-red-200 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-red-900">
                  {outstandingRefunds.length} pending
                </span>
              </div>
              <div className="divide-y divide-red-200">
                {outstandingRefunds.map((item) => (
                  <button
                    type="button"
                    className="outstanding-refund-row flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition hover:bg-white/70 md:px-5"
                    key={item.booking.id}
                    onClick={async () => {
                      await openDetails(item.booking);
                      setDetailTab("payments");
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold">{item.booking.reference} · {item.booking.customer?.name ?? "Customer"}</span>
                      <span className="mt-1 block text-xs text-red-800">Open booking payments to record the refund.</span>
                    </span>
                    <span className="shrink-0 font-bold text-red-700">₱{item.outstanding_amount.toLocaleString()}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {showForm && (
            <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4">
              <form
                className="theme-surface max-h-[85vh] w-full max-w-[64rem] overflow-y-auto bg-white p-6 shadow-2xl"
                onSubmit={saveBooking}
              >
                <div className="flex items-center justify-between">
                  <h2 className="font-['Space_Grotesk'] text-2xl font-semibold">
                    {editing ? "Edit booking" : "Add booking"}
                  </h2>
                  <button
                    type="button"
                    className="text-2xl text-[#777]"
                    onClick={closeBookingForm}
                  >
                    ×
                  </button>
                </div>
                <div className="mt-6 grid gap-4 md:grid-cols-2">
                  <label className="text-xs text-[#777]">
                    Vehicle
                    <span className="mt-2 block">
                      <SearchableSelect
                        value={form.vehicle_id}
                        options={vehicles}
                        placeholder="Select vehicle"
                        onChange={(value) =>
                          setForm((current) => ({
                            ...current,
                            vehicle_id: value,
                            addons: [],
                          }))
                        }
                        renderLabel={vehicleLabel}
                        renderOption={(vehicle, selected) => (
                          <VehicleOption
                            vehicle={vehicle}
                            selected={selected}
                          />
                        )}
                      />
                    </span>
                  </label>
                  <label className="text-xs text-[#777]">
                    Customer
                    <div className="mt-2 flex gap-2">
                      <span className="min-w-0 flex-1">
                        <CustomerSearchSelect
                          value={form.customer_id}
                          onChange={(value) => setField("customer_id", value)}
                          customers={customers}
                          onSelect={(customer) =>
                            setCustomers((current) => [
                              customer,
                              ...current.filter(
                                (existing) => existing.id !== customer.id,
                              ),
                            ])
                          }
                        />
                      </span>
                      <button
                        type="button"
                        className="border border-[#ff641f] px-3 text-[#ff641f]"
                        onClick={() => setAddCustomer((value) => !value)}
                      >
                        + Add
                      </button>
                    </div>
                  </label>
                  {addCustomer && (
                    <div className="border border-orange-200 bg-orange-50 p-4 md:col-span-2">
                      <p className="text-sm font-semibold">New customer</p>
                      <div className="mt-3 grid gap-3 md:grid-cols-2">
                        {[
                          ["first_name", "First Name", true],
                          ["middle_name", "Middle Name", false],
                          ["last_name", "Last Name", true],
                          ["email", "Email (optional)", false],
                          ["phone", "Phone (optional)", false],
                          ["address", "Address (optional)", false],
                        ].map(([key, label, required]) => (
                          <label
                            className="text-xs text-[#777]"
                            key={key as string}
                          >
                            {label as string}
                            <input
                              className="mt-1 w-full border border-black/10 bg-white px-3 py-2 text-sm"
                              type={key === "email" ? "email" : "text"}
                              required={required as boolean}
                              value={
                                newCustomer[key as keyof typeof newCustomer]
                              }
                              onChange={(e) =>
                                setNewCustomer({
                                  ...newCustomer,
                                  [key as keyof typeof newCustomer]:
                                    e.target.value,
                                })
                              }
                            />
                          </label>
                        ))}
                      </div>
                      <div className="mt-5 border-t border-orange-200 pt-4">
                        <p className="text-sm font-semibold">
                          Booking requirements{" "}
                          <span className="font-normal text-[#777]">
                            (optional)
                          </span>
                        </p>
                        <p className="mt-1 text-xs text-[#777]">
                          Attach clear image files now, or upload them later
                          from the customer profile.
                        </p>
                        <div className="mt-3 grid gap-3 md:grid-cols-3">
                          {quickAddRequirements.map(
                            ([category, label, limit]) => (
                              <label
                                className="text-xs text-[#777]"
                                key={category}
                              >
                                {label}
                                <input
                                  className="mt-1 w-full border border-black/10 bg-white px-3 py-2 text-xs"
                                  type="file"
                                  accept="image/*,video/*"
                                  multiple={limit > 1}
                                  onChange={(event) =>
                                    setNewCustomerFiles((current) => ({
                                      ...current,
                                      [category]: Array.from(
                                        event.target.files ?? [],
                                      ).slice(0, limit),
                                    }))
                                  }
                                />
                                {newCustomerFiles[category].length > 0 && (
                                  <span className="mt-1 block text-[11px] text-[#555]">
                                    {newCustomerFiles[category]
                                      .map((file) => file.name)
                                      .join(", ")}
                                  </span>
                                )}
                              </label>
                            ),
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="mt-3 cursor-pointer bg-[#151515] px-4 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={checkingCustomerDuplicates || savingCustomer}
                        onClick={() => void checkCustomerDuplicates()}
                      >
                        {checkingCustomerDuplicates
                          ? "Checking for matches..."
                          : savingCustomer
                            ? "Adding customer..."
                            : "Check and add customer"}
                      </button>
                    </div>
                  )}
                  <fieldset className="md:col-span-2">
                    <legend className="text-xs text-[#777]">
                      Pickup and return date & time
                    </legend>
                    <DateRangeTimePicker
                      value={dateTimeRangeValue(form.pickup_at, form.return_at)}
                      bookedDates={bookedDates}
                      onChange={(value) => {
                        setField(
                          "pickup_at",
                          value.pickupDate
                            ? `${value.pickupDate}T${value.pickupTime}`
                            : "",
                        );
                        setField(
                          "return_at",
                          value.returnDate
                            ? `${value.returnDate}T${value.returnTime}`
                            : "",
                        );
                      }}
                      className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm"
                      placeholder="Choose pickup and return dates"
                    />
                    {["ongoing", "for_completion"].includes(
                      editingBooking?.status ?? "",
                    ) && (
                      <span className="mt-1 block text-[11px] text-[#888]">
                        Adjust these times if the customer arrived late, the
                        actual handover changed, or the rental was extended.
                      </span>
                    )}
                  </fieldset>
                  {Number(selectedVehicle?.security_deposit_fee ?? 0) > 0 && (
                    <fieldset className="md:col-span-2 border border-black/10 p-4">
                      <legend className="px-1 text-xs text-[#777]">
                        Security deposit
                      </legend>
                      <p className="text-[11px] text-[#888]">
                        This vehicle requires a security deposit of ₱
                        {Number(
                          selectedVehicle?.security_deposit_fee ?? 0,
                        ).toLocaleString()}
                        .
                      </p>
                      <div className="mt-3 flex gap-5 text-sm">
                        {[
                          ["cash", "Cash"],
                          ["asset", "Asset left in place"],
                        ].map(([value, label]) => (
                          <label className="flex items-center gap-2" key={value}>
                            <input
                              type="radio"
                              name="security_deposit_type"
                              value={value}
                              checked={form.security_deposit_type === value}
                              onChange={() =>
                                setForm((current) => ({
                                  ...current,
                                  security_deposit_type: value as
                                    | "cash"
                                    | "asset",
                                  security_deposit_asset:
                                    value === "asset"
                                      ? current.security_deposit_asset
                                      : "",
                                }))
                              }
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                      {form.security_deposit_type === "asset" && (
                        <label className="mt-3 block text-xs text-[#777]">
                          Asset held in place of cash
                          <textarea
                            required
                            rows={2}
                            className="mt-1 w-full border border-black/10 px-3 py-2 text-sm"
                            placeholder="e.g. 2020 Honda Click 125, plate ABC 1234"
                            value={form.security_deposit_asset}
                            onChange={(event) =>
                              setField(
                                "security_deposit_asset",
                                event.target.value,
                              )
                            }
                          />
                        </label>
                      )}
                    </fieldset>
                  )}
                  <label className="text-xs text-[#777]">
                    Destination (optional)
                    <input
                      className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm"
                      value={form.destination}
                      onChange={(e) => setField("destination", e.target.value)}
                    />
                  </label>
                  <label className="text-xs text-[#777]">
                    Province
                    <select
                      className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm"
                      value={form.destination_province}
                      onChange={(event) => {
                        setForm((current) => ({
                          ...current,
                          destination_province: event.target.value,
                          destination_city: "",
                          rental_rate: "",
                        }));
                      }}
                    >
                      <option value="">Select province</option>
                      {luzonProvinces.map((province) => (
                        <option key={province} value={province}>
                          {province}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-[#777]">
                    City / municipality
                    <select
                      className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm disabled:bg-[#f5f5f3]"
                      value={form.destination_city}
                      onChange={(event) => setField("destination_city", event.target.value)}
                      disabled={!form.destination_province}
                    >
                      <option value="">
                        {form.destination_province
                          ? "Select city / municipality"
                          : "Select a province first"}
                      </option>
                      {(citiesByProvince[form.destination_province] ?? []).map((city) => (
                        <option key={city} value={city}>
                          {city}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs text-[#777]">
                    Rental rate per day (optional)
                    <input
                      className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm"
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder={
                        selectedVehicle
                          ? `Vehicle rate: ₱${Number(selectedVehicle.daily_rate).toLocaleString()}`
                          : "Uses vehicle rate"
                      }
                      value={form.rental_rate}
                      onChange={(e) => setField("rental_rate", e.target.value)}
                    />
                    <span className="mt-1 block text-[11px] text-[#888]">
                      Leave blank to use the vehicle’s base rate.
                    </span>
                  </label>
                  <label className="text-xs text-[#777]">
                    Discount override (optional)
                    <input
                      className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm"
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      placeholder={`${milestonePercent}% fleet discount`}
                      value={form.discount_percent_override}
                      onChange={(e) =>
                        setField("discount_percent_override", e.target.value)
                      }
                    />
                    <span className="mt-1 block text-[11px] text-[#888]">
                      Leave blank for fleet settings. Enter 0 to disable the
                      discount for this booking.
                    </span>
                  </label>
                  <label className="text-xs text-[#777]">
                    Discount code (optional)
                    <input
                      className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm uppercase"
                      value={form.discount_code}
                      onChange={(e) => setField("discount_code", e.target.value.toUpperCase())}
                      placeholder="PROMO2026"
                    />
                    <span className="mt-1 block text-[11px] text-[#888]">
                      Applies after the fleet discount structure to base rental only.
                    </span>
                  </label>
                  <fieldset className="md:col-span-2">
                    <legend className="text-xs text-[#777]">Add-ons</legend>
                    <p className="mt-1 text-[11px] text-[#888]">
                      Only add-ons available for the selected vehicle category
                      are shown.
                    </p>
                    <div className="mt-2 grid gap-2 sm:grid-cols-2">
                      {eligibleAddons.map((addon) => {
                        const selected = form.addons.includes(addon.id);
                        return (
                          <label
                            key={addon.id}
                            className={`flex cursor-pointer gap-3 rounded border p-3 ${selected ? "border-[#ff641f] bg-[#fff7f3]" : "border-black/10"}`}
                          >
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() =>
                                setForm((current) => ({
                                  ...current,
                                  addons: selected
                                    ? current.addons.filter(
                                        (id) => id !== addon.id,
                                      )
                                    : [...current.addons, addon.id],
                                }))
                              }
                            />
                            {addonImageUrl(addon.image_url) ? (
                              <img
                                src={
                                  addonImageUrl(addon.image_url) ?? undefined
                                }
                                alt=""
                                className="h-16 w-16 shrink-0 rounded bg-[#f2f1ee] object-contain"
                              />
                            ) : (
                              <span className="h-16 w-16 shrink-0 rounded bg-[#f2f1ee]" />
                            )}
                            <span className="min-w-0">
                              <span
                                className="block truncate font-semibold"
                                title={addon.name}
                              >
                                {addon.name}
                              </span>
                              <span className="mt-1 block line-clamp-2 text-xs text-[#666]">
                                {addon.description}
                              </span>
                              <span className="mt-1 block text-xs font-semibold text-[#ff641f]">
                                {addonPricingLabel(addon.pricing_tiers)}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    {!selectedVehicle && (
                      <p className="mt-2 text-sm text-[#777]">
                        Select a vehicle first.
                      </p>
                    )}
                    {selectedVehicle && eligibleAddons.length === 0 && (
                      <p className="mt-2 text-sm text-[#777]">
                        No available add-ons for this vehicle category.
                      </p>
                    )}
                  </fieldset>
                  <fieldset className="md:col-span-2">
                    <legend className="text-xs text-[#777]">
                      Payment / handoff
                    </legend>
                    <div className="mt-2 grid gap-3 sm:grid-cols-2">
                      <label className="border p-3 text-sm">
                        <input
                          type="radio"
                          name="admin-payment-method"
                          value="cash_on_pickup"
                          checked={form.payment_method === "cash_on_pickup"}
                          onChange={() =>
                            setForm((current) => ({
                              ...current,
                              payment_method: "cash_on_pickup",
                              delivery_address: "",
                              delivery_latitude: "",
                              delivery_longitude: "",
                            }))
                          }
                        />{" "}
                        <span className="ml-2 font-semibold">
                          Pick up at CL CarHub
                        </span>
                      </label>
                      <label className="border p-3 text-sm">
                        <input
                          type="radio"
                          name="admin-payment-method"
                          value="cash_on_delivery"
                          checked={form.payment_method === "cash_on_delivery"}
                          onChange={() =>
                            setForm((current) => ({
                              ...current,
                              payment_method: "cash_on_delivery",
                            }))
                          }
                        />{" "}
                        <span className="ml-2 font-semibold">
                          Deliver to customer
                        </span>
                      </label>
                    </div>
                  </fieldset>
                  {form.payment_method === "cash_on_pickup" && (
                    <div className="md:col-span-2 border border-[#ff641f]/30 bg-[#fff7f3] p-4">
                      <p className="text-xs leading-5 text-[#6f5145]">
                        Pickup is at the vehicle&apos;s assigned garage. Select a vehicle to see its pickup garage.
                      </p>
                      {selectedVehicle && (
                        <p className="mt-3 text-sm font-semibold">
                          {pickupGarages.find((garage) => garage.value === (selectedVehicle.garage_location || "calamba"))?.label || "Calamba Garage"}
                        </p>
                      )}
                    </div>
                  )}
                  {form.payment_method === "cash_on_delivery" && (
                    <LocationPicker
                      label="Delivery location (optional)"
                      value={{
                        address: form.delivery_address,
                        latitude: form.delivery_latitude
                          ? Number(form.delivery_latitude)
                          : null,
                        longitude: form.delivery_longitude
                          ? Number(form.delivery_longitude)
                          : null,
                      }}
                      onChange={(location) =>
                        setForm((current) => ({
                          ...current,
                          delivery_address: location.address,
                          delivery_latitude:
                            location.latitude === null
                              ? ""
                              : String(location.latitude),
                          delivery_longitude:
                            location.longitude === null
                              ? ""
                              : String(location.longitude),
                        }))
                      }
                    />
                  )}
                  <fieldset className="md:col-span-2">
                    <legend className="text-xs text-[#777]">
                      Return location
                    </legend>
                    <div className="mt-2 flex gap-3 text-sm">
                      <label>
                        <input
                          type="radio"
                          checked={form.return_location_mode === "garage"}
                          onChange={() =>
                            setForm((current) => ({
                              ...current,
                              return_location_mode: "garage",
                              return_address: "",
                              return_latitude: "",
                              return_longitude: "",
                            }))
                          }
                        />{" "}
                        <span className="ml-1">Return at CL CarHub</span>
                      </label>
                      <label>
                        <input
                          type="radio"
                          checked={form.return_location_mode === "location"}
                          onChange={() =>
                            setForm((current) => ({
                              ...current,
                              return_location_mode: "location",
                            }))
                          }
                        />{" "}
                        <span className="ml-1">Choose location</span>
                      </label>
                    </div>
                  </fieldset>
                  {form.return_location_mode === "location" && (
                    <LocationPicker
                      label="Return pickup location"
                      value={{
                        address: form.return_address,
                        latitude: form.return_latitude
                          ? Number(form.return_latitude)
                          : null,
                        longitude: form.return_longitude
                          ? Number(form.return_longitude)
                          : null,
                      }}
                      onChange={(location) =>
                        setForm((current) => ({
                          ...current,
                          return_address: location.address,
                          return_latitude:
                            location.latitude === null
                              ? ""
                              : String(location.latitude),
                          return_longitude:
                            location.longitude === null
                              ? ""
                              : String(location.longitude),
                        }))
                      }
                    />
                  )}
                  {form.return_location_mode === "location" &&
                    form.payment_method === "cash_on_delivery" &&
                    form.delivery_address && (
                      <button
                        type="button"
                        className="text-left text-xs font-semibold text-[#ff641f] md:col-span-2"
                        onClick={() =>
                          setForm((current) => ({
                            ...current,
                            return_address: current.delivery_address,
                            return_latitude: current.delivery_latitude,
                            return_longitude: current.delivery_longitude,
                          }))
                        }
                      >
                        Use delivery location as return pickup
                      </button>
                    )}
                  <div className="grid gap-4 md:col-span-2 md:grid-cols-2">
                    <label className="text-xs text-[#777]">
                      Delivery rate override per km (optional)
                      <input
                        className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder={`Uses calculated rate: ₱${calculatedDeliveryRate.toLocaleString()}`}
                        value={form.delivery_rate_override}
                        onChange={(e) =>
                          setField("delivery_rate_override", e.target.value)
                        }
                      />
                      <span className="mt-1 block text-[11px] text-[#888]">
                        Leave blank to use the vehicle or fleet rate. Enter 0
                        to waive the per-kilometre rate.
                      </span>
                    </label>
                    <label className="text-xs text-[#777]">
                      Custom delivery fee (optional)
                      <input
                        className="mt-2 w-full border border-black/10 px-3 py-2.5 text-sm"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="Uses the calculated delivery fee"
                        value={form.custom_delivery_fee}
                        onChange={(e) =>
                          setField("custom_delivery_fee", e.target.value)
                        }
                      />
                      <span className="mt-1 block text-[11px] text-[#888]">
                        Overrides only the delivery leg. Return pickup remains
                        based on the selected rate.
                      </span>
                    </label>
                  </div>
                  {((form.delivery_latitude && form.delivery_longitude) ||
                    (form.return_latitude && form.return_longitude)) && (
                    <div className="md:col-span-2 border border-black/10 bg-[#f8f7f5] p-4 text-sm">
                      <p className="font-semibold">Location charges</p>
                      {routeCalculating ? (
                        <p className="mt-2 text-[#777]">
                          Calculating route distances...
                        </p>
                      ) : routeError ? (
                        <p className="mt-2 text-red-600">{routeError}</p>
                      ) : (
                        <div className="mt-2 space-y-1 text-[#555]">
                          {form.delivery_distance_km && (
                            <p>
                              Delivery:{" "}
                              {Number(form.delivery_distance_km).toFixed(2)} km
                              · ₱
                              {Number(form.delivery_fee).toLocaleString(
                                undefined,
                                { minimumFractionDigits: 2 },
                              )}
                            </p>
                          )}
                          {form.return_distance_km && (
                            <p>
                              Return pickup:{" "}
                              {Number(form.return_distance_km).toFixed(2)} km ·
                              ₱
                              {Number(form.return_pickup_fee).toLocaleString(
                                undefined,
                                { minimumFractionDigits: 2 },
                              )}
                            </p>
                          )}
                          {!form.delivery_distance_km &&
                            !form.return_distance_km && (
                              <p>Route distance is not available.</p>
                            )}
                        </div>
                      )}
                    </div>
                  )}
                  <label className="text-xs text-[#777] md:col-span-2">
                    Remarks
                    <textarea
                      className="mt-2 min-h-24 w-full border border-black/10 px-3 py-2.5 text-sm"
                      value={form.notes}
                      onChange={(e) => setField("notes", e.target.value)}
                    />
                  </label>
                </div>
                {editing &&
                  !["ongoing", "for_completion", "complete"].includes(
                    editingBooking?.status ?? "",
                  ) && (
                    <div className="mt-6 border-t border-black/10 pt-5">
                      <h3 className="font-semibold">
                        {["ongoing", "for_completion"].includes(
                          editingBooking?.status ?? "",
                        )
                          ? "Return processing"
                          : "Additional charges"}
                      </h3>
                      <p className="mt-1 text-sm text-[#777]">
                        {["ongoing", "for_completion"].includes(
                          editingBooking?.status ?? "",
                        )
                          ? "Record the actual return time, vehicle inspection, final charges, and payment before completing this rental."
                          : "Adjust charges associated with this booking."}
                      </p>
                      <div className="mt-3 grid gap-3 md:grid-cols-3">
                        {feeFields.map(([key, label]) => (
                          <label className="text-xs text-[#777]" key={key}>
                            {label}
                            <input
                              className="mt-1 w-full border border-black/10 px-3 py-2 text-sm"
                              type="number"
                              min="0"
                              step="0.01"
                              value={form[key] as string}
                              onChange={(e) => setField(key, e.target.value)}
                            />
                          </label>
                        ))}
                      </div>
                      {["ongoing", "for_completion"].includes(
                        editingBooking?.status ?? "",
                      ) && (
                        <div className="mt-4 grid gap-3 md:grid-cols-2">
                          <label className="text-xs text-[#777]">
                            Return notes
                            <textarea
                              className="mt-1 min-h-20 w-full border border-black/10 px-3 py-2 text-sm"
                              value={form.status_reason}
                              onChange={(e) =>
                                setField("status_reason", e.target.value)
                              }
                              placeholder="Describe the return inspection and condition."
                              required={form.status === "complete"}
                            />
                          </label>
                          <div className="border border-orange-200 bg-orange-50 p-4 text-sm text-[#6b3418]">
                            <p className="font-semibold">
                              Complete after inspection
                            </p>
                            <p className="mt-1">
                              Set the rental to complete after confirming the
                              vehicle condition and collecting any remaining
                              balance.
                            </p>
                            <button
                              type="button"
                              className="mt-3 bg-[#ff641f] px-4 py-2 text-sm font-bold text-white"
                              onClick={() => setField("status", "complete")}
                            >
                              Mark ready to complete
                            </button>
                          </div>
                        </div>
                      )}
                      {form.status === "complete" && (
                        <p className="mt-3 text-sm font-semibold text-emerald-700">
                          This rental will be completed when you save.
                        </p>
                      )}
                    </div>
                  )}
                {editing && (
                  <div className="mt-6 border-t border-black/10 pt-5">
                    <h3 className="font-semibold">Status history</h3>
                    <div className="mt-3 space-y-3">
                      {(
                        bookings.find((booking) => booking.id === editing)
                          ?.statusHistory ?? []
                      ).length === 0 ? (
                        <p className="text-sm text-[#777]">
                          No status changes recorded.
                        </p>
                      ) : (
                        bookings
                          .find((booking) => booking.id === editing)
                          ?.statusHistory?.map((history) => (
                            <div
                              className="border-l-2 border-black/10 pl-3 text-sm"
                              key={history.id}
                            >
                              <p className="font-medium">
                                {history.from_status ?? "Created"} →{" "}
                                {history.to_status}
                              </p>
                              <p className="text-xs text-[#777]">
                                {new Date(history.created_at).toLocaleString()}{" "}
                                · {history.user?.name ?? "System"}
                              </p>
                              {history.reason && (
                                <p className="mt-1 text-xs text-[#555]">
                                  Reason: {history.reason}
                                </p>
                              )}
                            </div>
                          ))
                      )}
                    </div>
                  </div>
                )}
                <div className="mt-6 border-t border-black/10 pt-5">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold">Booking payments</h3>
                    <button
                      type="button"
                      className="text-sm text-[#ff641f]"
                      onClick={() => {
                        setPaymentsTouched(true);
                        setForm((current) => ({
                          ...current,
                          payments: [...current.payments, emptyPayment()],
                        }));
                      }}
                    >
                      + Add payment
                    </button>
                  </div>
                  {form.payments.map((payment, index) => (
                    <div
                      className="mt-3 grid gap-3 border border-black/10 p-3 md:grid-cols-[1fr_1.5fr_1fr_1fr_auto]"
                      key={index}
                    >
                      <input
                        className="border border-black/10 px-3 py-2 text-sm"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="Amount"
                        value={payment.amount}
                        onChange={(e) =>
                          updatePayment(index, { amount: e.target.value })
                        }
                      />
                      <select
                        className="border border-black/10 px-3 py-2 text-sm"
                        value={payment.fund_id}
                        onChange={(e) =>
                          updatePayment(index, { fund_id: e.target.value })
                        }
                      >
                        <option value="">Fund (optional)</option>
                        {funds.map((fund) => (
                          <option value={fund.id} key={fund.id}>
                            {fund.name}
                          </option>
                        ))}
                      </select>
                      <input
                        className="border border-black/10 px-3 py-2 text-sm"
                        placeholder="Payment note"
                        value={payment.notes}
                        onChange={(e) =>
                          updatePayment(index, { notes: e.target.value })
                        }
                      />
                      <DateTimePicker
                        value={payment.paid_at}
                        onChange={(value) =>
                          updatePayment(index, { paid_at: value })
                        }
                        className="border border-black/10 px-3 py-2 text-sm"
                        placeholder="Payment date"
                      />
                      <button
                        type="button"
                        className="text-red-600"
                        onClick={() => {
                          setPaymentsTouched(true);
                          setForm((current) => ({
                            ...current,
                            payments: current.payments.filter(
                              (_, itemIndex) => itemIndex !== index,
                            ),
                          }));
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
                <div className="mt-6 border-t border-black/10 pt-5">
                  <h3 className="font-semibold">Receipt summary</h3>
                  <div className="mt-3 max-w-md space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-[#777]">
                        Rental fees (
                        {durationMinutes > 0 && durationMinutes <= 12 * 60
                          ? `${peso}${twelveHourRate.toLocaleString()} 12-hour rate`
                          : `${peso}${dailyRate.toLocaleString()} ${usesOutsideLagunaRate ? "outside Laguna" : "regular"}; ${peso}${discountedDailyRate.toLocaleString()} effective × ${rentalDays} day${rentalDays === 1 ? "" : "s"}`}
                        )
                      </span>
                      <span>
                        {peso}
                        {subtotal.toLocaleString()}
                      </span>
                    </div>
                    {form.addons.map((addonId) => {
                      const addon = eligibleAddons.find(
                        (item) => item.id === addonId,
                      );
                      if (!addon) return null;
                      const total = addon.pricing_tiers.reduce((sum, tier) => {
                        const from = Number(tier.from_day);
                        const to =
                          tier.to_day == null
                            ? rentalDays
                            : Math.min(rentalDays, Number(tier.to_day));
                        const count = Math.max(0, to - from + 1);
                        return (
                          sum +
                          Number(tier.price) *
                            (tier.billing === "per_day"
                              ? count
                              : count > 0
                                ? 1
                                : 0)
                        );
                      }, 0);
                      return (
                        <div
                          className="flex min-w-0 justify-between gap-3"
                          key={addon.id}
                        >
                          <span
                            className="min-w-0 truncate text-[#777]"
                            title={`${addon.name} (${addonPricingLabel(addon.pricing_tiers)})`}
                          >
                            {addon.name} (
                            {addonPricingLabel(addon.pricing_tiers)})
                          </span>
                          <span className="shrink-0">
                            {peso}
                            {total.toLocaleString()}
                          </span>
                        </div>
                      );
                    })}
                    {discountPercentOverride !== null || effectiveDiscountPercent !== 0 ? (
                      <div className="flex justify-between text-emerald-700">
                        <span>
                          {discountPercentOverride === null
                            ? effectiveDiscountPercent > 0
                              ? `${effectiveDiscountPercent}% milestone discount`
                              : `${Math.abs(effectiveDiscountPercent)}% milestone rate adjustment`
                            : `${discountPercentOverride}% booking discount override`}
                        </span>
                        <span>
                          {peso}
                          {discountAmount.toLocaleString()}
                        </span>
                      </div>
                    ) : null}
                    {extensionHours > 0 && (
                      <div className="flex justify-between">
                        <span className="text-[#777]">
                          Extension fees ({extensionHours} hour
                          {extensionHours === 1 ? "" : "s"})
                        </span>
                        <span>
                          {peso}
                          {extensionAmount.toLocaleString()}
                        </span>
                      </div>
                    )}{" "}
                    {feeFields.map(
                      ([key, label]) =>
                        Number(form[key] || 0) > 0 && (
                          <div className="flex justify-between" key={key}>
                            <span className="text-[#777]">{label}</span>
                            <span>
                              {peso}
                              {Number(form[key]).toLocaleString()}
                            </span>
                          </div>
                        ),
                    )}{" "}
                    {deliveryFee > 0 && (
                      <div className="flex justify-between">
                        <span className="text-[#777]">Delivery fee</span>
                        <span>
                          {peso}
                          {deliveryFee.toLocaleString()}
                        </span>
                      </div>
                    )}
                    {returnPickupFee > 0 && (
                      <div className="flex justify-between">
                        <span className="text-[#777]">
                          Return pickup fee (
                          {Number(form.return_distance_km || 0).toFixed(2)} km ×
                          2)
                        </span>
                        <span>
                          {peso}
                          {returnPickupFee.toLocaleString()}
                        </span>
                      </div>
                    )}
                    {reservationFee > 0 && (
                      <div className="flex justify-between">
                        <span className="text-[#777]">Reservation fee</span>
                        <span>
                          {peso}
                          {reservationFee.toLocaleString()}
                        </span>
                      </div>
                    )}
                    {securityDeposit > 0 && (
                      <div className="flex justify-between">
                        <span className="text-[#777]">Security deposit</span>
                        <span>
                          {peso}
                          {securityDeposit.toLocaleString()}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-black/10 pt-2 font-semibold">
                      <span>Total</span>
                      <span>
                        {peso}
                        {formTotal.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#777]">Payments</span>
                      <span>
                        - {peso}
                        {formPaid.toLocaleString()}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-black/10 pt-2 text-base font-bold text-[#ff641f]">
                      <span>Remaining balance</span>
                      <span>
                        {peso}
                        {formBalance.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="mt-6 flex justify-end gap-3">
                  <button
                    type="button"
                    disabled={bookingSaving}
                    className="border border-black/10 px-4 py-2 text-sm disabled:opacity-50"
                    onClick={closeBookingForm}
                  >
                    Cancel
                  </button>
                  <button
                    disabled={bookingSaving}
                    className="bg-[#151515] px-5 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {bookingSaving
                      ? "Saving booking..."
                      : form.status === "complete" && editing
                        ? "Save and complete rental"
                        : "Save booking"}
                  </button>
                </div>
              </form>
            </div>
          )}
          {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
          {securityDepositError && (
            <p className="mt-4 border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              Unable to load outstanding security deposits. The bulk return
              action is unavailable. {securityDepositError}
            </p>
          )}
          <div className="mt-6 grid gap-3 md:grid-cols-[minmax(0,1fr)_180px_140px]">
            <input
              className="w-full border border-black/10 bg-white px-3 py-2.5 text-sm"
              placeholder="Search reference, customer, vehicle, or plate..."
              value={search}
              onChange={(event) => updateSearch(event.target.value)}
            />
            <select
              className="w-full border border-black/10 bg-white px-3 py-2.5 text-sm"
              value={filter}
              onChange={(event) => updateFilter(event.target.value)}
            >
              <option value="">All bookings</option>
              <option value="pending">Pending</option>
              <option value="for_handover">For handover</option>
              <option value="for_delivery">For delivery</option>
              <option value="for_completion">For completion</option>
              <option value="upcoming">Upcoming</option>
              <option value="ongoing">Ongoing</option>
              <option value="complete">Complete</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <select
              className="w-full border border-black/10 bg-white px-3 py-2.5 text-sm"
              value={sort}
              onChange={(event) =>
                updateSort(event.target.value as "priority" | "latest" | "oldest")
              }
            >
              <option value="priority">Priority &amp; closest departure</option>
              <option value="latest">Latest departure</option>
              <option value="oldest">Oldest departure</option>
            </select>
            <label className="flex items-center gap-2 text-xs text-[#777] md:col-span-3">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(event) => updateArchivedFilter(event.target.checked)}
              />{" "}
              Show archived customer bookings
            </label>
          </div>
          <div className="mt-6 overflow-x-auto">
            <table className="w-full min-w-[1000px] text-left text-sm">
              <thead className="border-b border-black/10 text-[10px] uppercase tracking-widest text-[#888]">
                <tr>
                  <th className="pb-3">Reference</th>
                  <th className="pb-3">Customer</th>
                  <th className="pb-3">Vehicle</th>
                  <th className="pb-3">Dates</th>
                  <th className="pb-3">Balance</th>
                  <th className="pb-3">Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td className="py-8 text-[#888]" colSpan={7}>
                      Loading bookings...
                    </td>
                  </tr>
                ) : (
                  bookings.map((booking) => {
                    const isPending = booking.status === "pending";
                    const isTerminal = [
                      "cancelled",
                      "rejected",
                      "complete",
                    ].includes(booking.status);
                    const rowClass = `${isPending ? "border-b border-black/[.06] bg-yellow-100/70" : booking.status === "rejected" ? "border-b border-red-200 bg-red-100/60 text-red-900 opacity-75" : booking.status === "cancelled" ? "border-b border-black/[.06] bg-gray-100 text-gray-500 opacity-75" : "border-b border-black/[.06]"} cursor-pointer transition hover:bg-orange-50`;
                    return (
                      <tr
                        className={rowClass}
                        key={booking.id}
                        onClick={() => openDetails(booking)}
                      >
                        <td className="py-4 font-semibold text-[#ff641f]">
                          <span className="inline-flex flex-wrap items-center gap-2">
                            <span>{booking.reference}</span>
                            {booking.assigned_to?.name && (
                              <span
                                className="rounded-full bg-orange-50 px-2 py-1 text-[10px] font-semibold leading-none text-[#d94f12]"
                                title={`Assigned to ${booking.assigned_to.name}`}
                              >
                                {booking.assigned_to.name}
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="py-4">
                          {booking.customer?.name ?? "—"}
                        </td>
                        <td className="py-4 text-[#777]">
                          {booking.vehicle
                            ? booking.vehicle.name ||
                              `${booking.vehicle.brand} ${booking.vehicle.model}`
                            : "—"}
                        </td>
                        <td className="py-4 text-xs">
                          <div className="flex items-start gap-2">
                            <div>
                              <span
                                className={`block ${isToday(booking.pickup_at) ? "font-bold text-[#ff641f]" : "text-[#777]"}`}
                              >
                                Departure: {bookingDatePart(booking.pickup_at)}{" "}
                                {bookingTimePart(booking.pickup_at)}
                              </span>
                              <span
                                className={`mt-1 block ${isToday(booking.return_at) ? "font-bold text-[#ff641f]" : "text-[#777]"}`}
                              >
                                Return: {bookingDatePart(booking.return_at)}{" "}
                                {bookingTimePart(booking.return_at)}
                              </span>
                            </div>
                            <span className="whitespace-nowrap rounded-full bg-orange-50 px-2 py-1 text-[10px] font-semibold text-[#d94f12]">
                              {rentalDurationLabel(
                                booking.pickup_at,
                                booking.return_at,
                              )}
                            </span>
                          </div>
                        </td>
                        <td className="py-4">
                          ₱{Number(booking.balance ?? 0).toLocaleString()}
                        </td>
                        <td className="py-4">
                          <span className="rounded-full bg-orange-50 px-2 py-1 text-xs font-semibold text-[#d94f12]">
                            {statusLabel(booking.status)}
                          </span>
                        </td>
                        <td
                          className="py-4 text-right"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <RowActions
                            actions={[
                              {
                                label: "View Details",
                                onClick: () => openDetails(booking),
                              },
                              ...(user &&
                              ["owner", "co_owner", "it_management", "staff"].includes(user.role) &&
                              !booking.assigned_to_user_id &&
                              !isTerminal
                                ? [
                                    {
                                      label: "Claim booking",
                                      onClick: () => void claimBooking(booking),
                                    },
                                  ]
                                : []),
                              ...(user &&
                              ["owner", "co_owner", "it_management"].includes(
                                user.role,
                              )
                                ? [
                                    {
                                      label: "Assign staff",
                                      onClick: () =>
                                        setAssignmentBooking(booking),
                                    },
                                  ]
                                : []),
                              ...(!["cancelled", "rejected"].includes(booking.status)
                                ? [
                                    {
                                      label:
                                        booking.status === "for_delivery"
                                          ? "Process delivery"
                                          : ["ongoing", "complete"].includes(booking.status)
                                            ? "Edit handover"
                                            : "Add handover",
                                      onClick: () =>
                                        openHandoverProcessing(booking),
                                    },
                                  ]
                                : []),
                              ...(["ongoing", "for_completion", "complete"].includes(
                                booking.status,
                              )
                                ? [
                                    {
                                        label:
                                          booking.status === "complete"
                                            ? "Edit return details"
                                            : "Return processing",
                                      onClick: () =>
                                        openReturnProcessing(booking),
                                    },
                                  ]
                                : []),
                              ...(booking.status === "pending"
                                ? [
                                    {
                                      label: "Accept booking",
                                      onClick: () =>
                                        requestStatusChange(
                                          booking,
                                          "upcoming",
                                        ),
                                    },
                                    {
                                      label: "Reject booking",
                                      onClick: () =>
                                        requestStatusChange(
                                          booking,
                                          "rejected",
                                        ),
                                    },
                                  ]
                                : []),
                              ...(!isTerminal
                                ? [
                                    {
                                      label: "Edit",
                                      onClick: () => openEdit(booking),
                                    },
                                    {
                                      label: "Add payment",
                                      onClick: () => openQuickPayment(booking),
                                    },
                                  ]
                                : []),
                              ...(["pending", "upcoming"].includes(
                                booking.status,
                              )
                                ? [
                                    {
                                      label: "Cancel booking",
                                      onClick: () =>
                                        requestStatusChange(
                                          booking,
                                          "cancelled",
                                        ),
                                      danger: true,
                                    },
                                  ]
                                : []),
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <PaginationControls
            currentPage={bookingsPage}
            lastPage={Math.max(bookingPagination.lastPage, bookingsPage)}
            perPage={bookingsPageSize}
            total={bookingPagination.total}
            itemLabel="bookings"
            onPageChange={changeBookingsPage}
          />
        </div>
      </AdminShell>
      {customerDuplicates && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center overflow-y-auto bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="customer-duplicates-title"
        >
          <section className="theme-surface max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto rounded bg-white p-5 shadow-2xl sm:p-6">
            <p className="text-xs font-bold uppercase tracking-widest text-[#ff641f]">
              Possible duplicate records
            </p>
            <h2
              id="customer-duplicates-title"
              className="mt-2 text-xl font-semibold"
            >
              Similar customer records found
            </h2>
            <p className="mt-2 text-sm text-[#666]">
              Review these records before adding{" "}
              <span className="font-semibold">
                {[newCustomer.first_name, newCustomer.middle_name, newCustomer.last_name]
                  .filter(Boolean)
                  .join(" ")}
              </span>
              . You can use an existing record or continue creating a new one.
            </p>
            <ul className="mt-5 space-y-3">
              {customerDuplicates.map((customer) => {
                const accountName =
                  customer.user?.name && customer.user.name !== customer.name
                    ? customer.user.name
                    : null;
                return (
                  <li
                    className="rounded border border-black/10 p-4"
                    key={customer.id}
                  >
                    <div className="flex flex-col justify-between gap-3 sm:flex-row">
                      <div className="min-w-0">
                        <h3 className="font-semibold">
                          {customer.name}
                          {customer.archived_at && (
                            <span className="ml-2 text-xs font-normal text-[#777]">
                              Archived
                            </span>
                          )}
                        </h3>
                        {accountName && (
                          <p className="mt-1 text-xs text-[#666]">
                            Account name: {accountName}
                          </p>
                        )}
                        <p className="mt-1 break-words text-sm text-[#666]">
                          {customer.email || customer.user?.email || "No email"}
                          {" · "}
                          {customer.phone || customer.user?.phone || "No phone"}
                        </p>
                        <ul className="mt-2 flex flex-wrap gap-2">
                          {customer.match_reasons.map((reason) => (
                            <li
                              className="rounded bg-orange-50 px-2 py-1 text-xs text-[#8a3b13]"
                              key={reason}
                            >
                              {reason}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <button
                        type="button"
                        className="shrink-0 cursor-pointer self-start bg-[#ff641f] px-3 py-2 text-xs font-bold text-white"
                        onClick={() => selectDuplicateCustomer(customer)}
                      >
                        Use this customer
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="mt-6 flex flex-col-reverse justify-end gap-2 sm:flex-row">
              <button
                type="button"
                className="cursor-pointer border border-black/15 px-4 py-2 text-sm"
                onClick={() => setCustomerDuplicates(null)}
              >
                Back to editing
              </button>
              <button
                type="button"
                className="cursor-pointer bg-[#151515] px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                disabled={savingCustomer}
                onClick={() => void createCustomerDespiteDuplicates()}
              >
                {savingCustomer
                  ? "Adding customer..."
                  : "Continue creating new customer"}
              </button>
            </div>
          </section>
        </div>
      )}
      {focusedInspectionMedia && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Inspection media viewer"
          onClick={() => setFocusedInspectionMedia(null)}
        >
          <div
            className="relative flex max-h-full max-w-full items-center justify-center"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="absolute right-2 top-2 z-10 rounded-full bg-black/70 px-3 py-1 text-2xl leading-none text-white hover:bg-black"
              onClick={() => setFocusedInspectionMedia(null)}
              aria-label="Close media viewer"
            >
              ×
            </button>
            <div className="absolute bottom-2 left-2 z-10 flex items-center gap-1 rounded bg-black/70 p-1 text-white">
              <button type="button" className="px-3 py-1 text-lg hover:bg-white/20" onClick={() => setInspectionMediaZoom((zoom) => Math.max(1, zoom - 0.25))} aria-label="Zoom out">−</button>
              <span className="min-w-14 text-center text-sm">{Math.round(inspectionMediaZoom * 100)}%</span>
              <button type="button" className="px-3 py-1 text-lg hover:bg-white/20" onClick={() => setInspectionMediaZoom((zoom) => Math.min(3, zoom + 0.25))} aria-label="Zoom in">+</button>
              <button type="button" className="px-2 py-1 text-xs hover:bg-white/20" onClick={() => setInspectionMediaZoom(1)}>Reset</button>
            </div>
            {focusedInspectionMedia.media_type === "video" ? (
              <video
                src={focusedInspectionMedia.url}
                controls
                autoPlay
                className="max-h-[90vh] max-w-[90vw] object-contain transition-transform"
                style={{ transform: `scale(${inspectionMediaZoom})` }}
              />
            ) : (
              <img
                src={focusedInspectionMedia.url}
                alt={focusedInspectionMedia.label || "Inspection media"}
                className="max-h-[90vh] max-w-[90vw] object-contain transition-transform"
                style={{ transform: `scale(${inspectionMediaZoom})` }}
              />
            )}
          </div>
        </div>
      )}
      {assignmentBooking && (
        <AssignStaffModal
          booking={assignmentBooking}
          staffAccounts={staffAccounts}
          saving={assignmentSaving}
          onClose={() => setAssignmentBooking(null)}
          onAssign={(staffId) =>
            void assignBooking(
              assignmentBooking,
              staffId ? String(staffId) : "",
            )
          }
        />
      )}
    </>
  );
}

function AssignStaffModal({
  booking,
  staffAccounts,
  saving,
  onClose,
  onAssign,
}: {
  booking: BookingRecord;
  staffAccounts: Array<{ id: number; name: string; phone?: string | null; role?: string }>;
  saving: boolean;
  onClose: () => void;
  onAssign: (staffId: number | null) => void;
}) {
  const [selectedStaffId, setSelectedStaffId] = useState(
    booking.assigned_to_user_id ? String(booking.assigned_to_user_id) : "",
  );

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="assign-staff-title"
    >
      <div className="theme-surface w-full max-w-md rounded p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="assign-staff-title" className="text-xl font-semibold">
              Assign staff
            </h2>
            <p className="mt-1 text-sm text-[#777]">
              {booking.reference} · {booking.customer?.name ?? "Customer"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-2xl text-[#777] hover:text-[#ff641f]"
            aria-label="Close assign staff modal"
          >
            ×
          </button>
        </div>
        <label className="mt-6 block text-sm font-semibold">
          Staff member
          <select
            className="mt-2 w-full border border-black/10 bg-transparent px-3 py-3 font-normal"
            value={selectedStaffId}
            onChange={(event) => setSelectedStaffId(event.target.value)}
          >
            <option value="">Unassigned</option>
            {staffAccounts.map((staff) => (
              <option value={staff.id} key={staff.id}>
                {staff.name}
                {staff.phone ? ` · ${staff.phone}` : ""}
              </option>
            ))}
          </select>
        </label>
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 py-2.5 text-sm">
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() =>
              onAssign(selectedStaffId ? Number(selectedStaffId) : null)
            }
            className="bg-[#ff641f] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save assignment"}
          </button>
        </div>
      </div>
    </div>
  );
}
