import { useCallback, useEffect, useState } from "react";
import api from "../lib/api";
import type { Paginated } from "../types";

type DuplicateRecord = {
  id: number;
  user_id?: number | null;
  name: string;
  first_name?: string | null;
  middle_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  date_of_birth?: string | null;
  license_number?: string | null;
  license_expiry?: string | null;
  identification_information?: string | null;
  notes?: string | null;
  referral_source?: string | null;
  social_profile_url?: string | null;
  archived_at?: string | null;
  user?: { id: number; name?: string | null; email?: string | null; phone?: string | null } | null;
};

type MergeConflict = {
  field: string;
  label: string;
  first_value: string | null;
  second_value: string | null;
};

type DuplicatePair = {
  customer: DuplicateRecord;
  possible_duplicate: DuplicateRecord;
  match_reasons: string[];
  confidence: "strong" | "possible";
  merge_conflicts: MergeConflict[];
  merge_blockers: string[];
};

type MergeHistory = {
  id: number;
  canonical_customer_id: number;
  duplicate_customer_id: number;
  canonical_customer?: { id: number; name: string } | null;
  duplicate_customer?: { id: number; name: string } | null;
  performer?: { id: number; name: string } | null;
  undone_at?: string | null;
  created_at: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
  showToast: (message: string, tone?: "success" | "error" | "info") => void;
};

export function CustomerDuplicateReview({ open, onClose, onChanged, showToast }: Props) {
  const [tab, setTab] = useState<"candidates" | "dismissed" | "history">("candidates");
  const [pairs, setPairs] = useState<DuplicatePair[]>([]);
  const [history, setHistory] = useState<MergeHistory[]>([]);
  const [selected, setSelected] = useState<DuplicatePair | null>(null);
  const [canonicalId, setCanonicalId] = useState<number | null>(null);
  const [fieldChoices, setFieldChoices] = useState<Record<string, "canonical" | "duplicate">>({});
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadCandidates = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get<Paginated<DuplicatePair>>(
        `/customers/duplicate-candidates?page=${page}&per_page=20${tab === "dismissed" ? "&include_dismissed=1" : ""}`,
      );
      setPairs(response.data.data);
      setLastPage(response.data.last_page ?? 1);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to load duplicate candidates", "error");
    } finally {
      setLoading(false);
    }
  }, [page, showToast, tab]);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get<Paginated<MergeHistory>>("/customers/merges?per_page=50");
      setHistory(response.data.data);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to load customer merge history", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  const reload = useCallback(async () => {
    if (tab === "history") await loadHistory();
    else await loadCandidates();
  }, [loadCandidates, loadHistory, tab]);

  useEffect(() => {
    if (open) void Promise.resolve().then(reload);
  }, [open, reload]);

  const choosePair = (pair: DuplicatePair) => {
    setSelected(pair);
    setCanonicalId(pair.customer.id);
    setFieldChoices({});
  };

  const dismiss = async (pair: DuplicatePair) => {
    const firstId = pair.customer.id;
    const secondId = pair.possible_duplicate.id;
    setSaving(true);
    try {
      if (tab === "dismissed") {
        await api.delete(`/customers/duplicate-candidates/${firstId}/${secondId}/dismiss`);
        showToast("Duplicate review reopened.", "success");
      } else {
        await api.post(`/customers/duplicate-candidates/${firstId}/${secondId}/dismiss`);
        showToast("Marked these records as separate customers.", "success");
      }
      await loadCandidates();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to update duplicate review", "error");
    } finally {
      setSaving(false);
    }
  };

  const mergeSelected = async () => {
    if (!selected || canonicalId === null || saving) return;
    const duplicateId =
      selected.customer.id === canonicalId
        ? selected.possible_duplicate.id
        : selected.customer.id;
    if (!window.confirm("Merge the selected duplicate into the canonical customer? This moves its bookings and history. You can undo the merge if the records remain unchanged.")) return;

    setSaving(true);
    try {
      await api.post("/customers/merges", {
        canonical_customer_id: canonicalId,
        duplicate_customer_id: duplicateId,
        field_choices: fieldChoices,
      });
      setSelected(null);
      showToast("Customer records merged. The merge is available in history for review or undo.", "success");
      onChanged();
      await reload();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to merge customer records", "error");
    } finally {
      setSaving(false);
    }
  };

  const undo = async (merge: MergeHistory) => {
    if (saving || !window.confirm(`Undo the merge of ${merge.duplicate_customer?.name ?? "this customer"}?`)) return;
    setSaving(true);
    try {
      await api.post(`/customers/merges/${merge.id}/undo`);
      showToast("Customer merge undone.", "success");
      onChanged();
      await loadHistory();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to undo customer merge", "error");
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const canonical =
    selected && canonicalId !== null
      ? selected.customer.id === canonicalId
        ? selected.customer
        : selected.possible_duplicate
      : null;
  const duplicate =
    selected && canonicalId !== null
      ? selected.customer.id === canonicalId
        ? selected.possible_duplicate
        : selected.customer
      : null;
  const missingDecisions = selected?.merge_conflicts.some(
    (conflict) => !fieldChoices[conflict.field],
  ) ?? false;

  return (
    <div
      className="fixed inset-0 z-[130] flex items-center justify-center overflow-y-auto bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-duplicate-review-title"
    >
      <section className="theme-surface max-h-[calc(100dvh-2rem)] w-full max-w-6xl overflow-y-auto rounded bg-white p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-[#ff641f]">Customer data quality</p>
            <h2 id="customer-duplicate-review-title" className="mt-2 text-2xl font-semibold">
              Possible duplicate records
            </h2>
            <p className="mt-1 text-sm text-[#666]">
              Exact contact matches are prioritized. Similar names are suggestions for staff review, not automatic merges.
            </p>
          </div>
          <button type="button" className="cursor-pointer text-2xl text-[#777]" onClick={onClose} aria-label="Close duplicate review">×</button>
        </div>

        <div className="mt-5 flex flex-wrap gap-2 border-b border-black/10">
          {([
            ["candidates", "Candidates"],
            ["dismissed", "Marked separate"],
            ["history", "Merge history"],
          ] as const).map(([value, label]) => (
            <button
              type="button"
              key={value}
              className={`cursor-pointer border-b-2 px-3 py-2 text-sm ${tab === value ? "border-[#ff641f] font-semibold text-[#d94f12]" : "border-transparent text-[#777]"}`}
              onClick={() => {
                setSelected(null);
                setPage(1);
                setTab(value);
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "history" ? (
          <div className="mt-4">
            {loading ? (
              <p className="py-8 text-center text-sm text-[#777]">Loading merge history...</p>
            ) : history.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#777]">No customer merges have been recorded.</p>
            ) : (
              <ul className="divide-y divide-black/10">
                {history.map((merge) => (
                  <li key={merge.id} className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center">
                    <div className="text-sm">
                      <p>
                        <span className="font-semibold">{merge.duplicate_customer?.name ?? `Customer #${merge.duplicate_customer_id}`}</span>
                        {" merged into "}
                        <span className="font-semibold">{merge.canonical_customer?.name ?? `Customer #${merge.canonical_customer_id}`}</span>
                      </p>
                      <p className="mt-1 text-xs text-[#777]">
                        {new Date(merge.created_at).toLocaleString()}
                        {merge.performer?.name ? ` · ${merge.performer.name}` : ""}
                        {merge.undone_at ? ` · Undone ${new Date(merge.undone_at).toLocaleString()}` : ""}
                      </p>
                    </div>
                    {!merge.undone_at && (
                      <button
                        type="button"
                        disabled={saving}
                        className="cursor-pointer self-start border border-black/15 px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50 sm:self-auto"
                        onClick={() => void undo(merge)}
                      >
                        Undo merge
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : selected && canonical && duplicate ? (
          <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(240px,0.8fr)_minmax(0,1.4fr)]">
            <aside>
              <button type="button" className="cursor-pointer text-sm font-semibold text-[#d94f12]" onClick={() => setSelected(null)}>
                ← Back to candidate list
              </button>
              <h3 className="mt-4 font-semibold">Choose the canonical customer</h3>
              <p className="mt-1 text-xs text-[#777]">The other record will be retained as a merged history record.</p>
              {[selected.customer, selected.possible_duplicate].map((customer) => (
                <label key={customer.id} className="mt-3 flex cursor-pointer gap-3 rounded border border-black/10 p-3">
                  <input
                    type="radio"
                    name="canonical-customer"
                    checked={canonicalId === customer.id}
                    onChange={() => {
                      setCanonicalId(customer.id);
                      setFieldChoices({});
                    }}
                  />
                  <span className="min-w-0 text-sm">
                    <span className="block font-semibold">{customer.name}</span>
                    <span className="mt-1 block break-all text-xs text-[#777]">{customer.email || customer.phone || "No contact details"}</span>
                    {customer.archived_at && <span className="mt-1 block text-xs text-amber-700">Archived</span>}
                    {customer.user && <span className="mt-1 block text-xs text-emerald-700">Linked login: {customer.user.email || customer.user.name || `#${customer.user.id}`}</span>}
                  </span>
                </label>
              ))}
              {selected.merge_blockers.length > 0 && (
                <div className="mt-4 border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                  <p className="font-semibold">Merge requires manual resolution</p>
                  <ul className="mt-2 list-disc space-y-1 pl-5">
                    {selected.merge_blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
                  </ul>
                </div>
              )}
              <div className="mt-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={saving || selected.merge_blockers.length > 0 || missingDecisions}
                  className="cursor-pointer bg-[#151515] px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => void mergeSelected()}
                >
                  {saving ? "Merging..." : "Merge records"}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  className="cursor-pointer border border-black/15 px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => void dismiss(selected)}
                >
                  Mark as separate
                </button>
              </div>
            </aside>

            <div className="min-w-0">
              <h3 className="font-semibold">Review conflicting details</h3>
              <p className="mt-1 text-xs text-[#777]">For each difference, choose which value to keep. Blank canonical values are filled from the duplicate automatically.</p>
              {selected.match_reasons.length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {selected.match_reasons.map((reason) => <li key={reason} className="rounded bg-orange-50 px-2 py-1 text-xs text-[#8a3b13]">{reason}</li>)}
                </ul>
              )}
              {selected.merge_conflicts.length > 0 ? (
                <div className="mt-4 space-y-3">
                  {selected.merge_conflicts.map((conflict) => (
                    <fieldset key={conflict.field} className="rounded border border-black/10 p-3">
                      <legend className="px-1 text-sm font-semibold">{conflict.label}</legend>
                      <label className="flex cursor-pointer gap-2 py-1 text-sm">
                        <input
                          type="radio"
                          name={`field-${conflict.field}`}
                          checked={fieldChoices[conflict.field] === "canonical"}
                          onChange={() => setFieldChoices((current) => ({ ...current, [conflict.field]: "canonical" }))}
                        />
                        <span><span className="font-semibold">{canonical.name}:</span> {String(canonical[conflict.field as keyof DuplicateRecord] ?? "—")}</span>
                      </label>
                      <label className="flex cursor-pointer gap-2 py-1 text-sm">
                        <input
                          type="radio"
                          name={`field-${conflict.field}`}
                          checked={fieldChoices[conflict.field] === "duplicate"}
                          onChange={() => setFieldChoices((current) => ({ ...current, [conflict.field]: "duplicate" }))}
                        />
                        <span><span className="font-semibold">{duplicate.name}:</span> {String(duplicate[conflict.field as keyof DuplicateRecord] ?? "—")}</span>
                      </label>
                    </fieldset>
                  ))}
                </div>
              ) : (
                <p className="mt-4 rounded bg-emerald-50 p-3 text-sm text-emerald-800">
                  No conflicting profile fields. The merge can fill blank canonical fields from the other record.
                </p>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="mt-4">
              {loading ? (
                <p className="py-8 text-center text-sm text-[#777]">Scanning customer records...</p>
              ) : pairs.length === 0 ? (
                <p className="py-8 text-center text-sm text-[#777]">
                  {tab === "dismissed" ? "No pairs are currently marked as separate." : "No possible duplicate pairs found."}
                </p>
              ) : (
                <ul className="divide-y divide-black/10">
                  {pairs.map((pair) => (
                    <li key={`${pair.customer.id}-${pair.possible_duplicate.id}`} className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-semibold">{pair.customer.name} <span className="font-normal text-[#777]">↔</span> {pair.possible_duplicate.name}</p>
                        <p className="mt-1 break-words text-xs text-[#777]">
                          {pair.match_reasons.join(" · ")}
                          {pair.customer.archived_at || pair.possible_duplicate.archived_at ? " · Includes archived record" : ""}
                        </p>
                        {pair.merge_blockers.length > 0 && <p className="mt-1 text-xs font-semibold text-red-700">Requires manual resolution before merging</p>}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        {tab === "candidates" ? (
                          <button type="button" className="cursor-pointer bg-[#ff641f] px-3 py-2 text-xs font-bold text-white" onClick={() => choosePair(pair)}>Review</button>
                        ) : (
                          <button type="button" disabled={saving} className="cursor-pointer border border-black/15 px-3 py-2 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50" onClick={() => void dismiss(pair)}>Reopen</button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {tab === "candidates" && lastPage > 1 && (
              <div className="mt-4 flex items-center justify-between border-t border-black/10 pt-3 text-sm">
                <button type="button" disabled={page <= 1 || loading} className="cursor-pointer border px-3 py-2 disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setPage((current) => current - 1)}>Previous</button>
                <span>Page {page} of {lastPage}</span>
                <button type="button" disabled={page >= lastPage || loading} className="cursor-pointer border px-3 py-2 disabled:cursor-not-allowed disabled:opacity-50" onClick={() => setPage((current) => current + 1)}>Next</button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
