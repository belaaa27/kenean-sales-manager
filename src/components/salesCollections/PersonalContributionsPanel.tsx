import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  getPersonalContributionRecovery,
  listPersonalContributions,
  recordPersonalContribution,
  voidPersonalContribution,
  type PersonalContributionRecord,
  type PersonalContributionRecoveryStatus,
} from "../../api/salesCollections";
import type { SelectableCustomer } from "./SalesPanel";

export interface PersonalContributionsPanelProps {
  openWorkdayId: number | null;
  selectedWorkdayId: number | null;
  customers: SelectableCustomer[];
  refreshToken?: number;
  onContributionChanged?: () => void;
}

export function PersonalContributionsPanel({
  openWorkdayId,
  selectedWorkdayId,
  customers,
  refreshToken = 0,
  onContributionChanged,
}: PersonalContributionsPanelProps) {
  const activeCustomers = useMemo(
    () => customers.filter((c) => c.is_active !== false),
    [customers],
  );

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("");
  const effectiveCustomerId = useMemo(() => {
    if (selectedCustomerId) {
      const stillActive = activeCustomers.some(
        (c) => String(c.id) === selectedCustomerId,
      );
      if (stillActive) return selectedCustomerId;
    }
    return activeCustomers[0] ? String(activeCustomers[0].id) : "";
  }, [activeCustomers, selectedCustomerId]);

  const [saleIdInput, setSaleIdInput] = useState<string>("");
  const [contributedAmount, setContributedAmount] = useState<string>("");
  const [notes, setNotes] = useState<string>("");

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const [contributions, setContributions] = useState<
    PersonalContributionRecord[]
  >([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedContributionId, setSelectedContributionId] = useState<
    number | null
  >(null);
  const [recoveryStatus, setRecoveryStatus] =
    useState<PersonalContributionRecoveryStatus | null>(null);
  const [loadingRecovery, setLoadingRecovery] = useState(false);
  const [voidReason, setVoidReason] = useState<string>("");
  const [voiding, setVoiding] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const runContributionsLoad = useCallback(
    (isCancelled: () => boolean) => {
      const parsedCustomerId = Number(effectiveCustomerId);
      const hasCustomer =
        Number.isInteger(parsedCustomerId) && parsedCustomerId > 0;
      const targetWorkdayId = selectedWorkdayId ?? openWorkdayId ?? undefined;

      void Promise.resolve().then(async () => {
        if (isCancelled()) return;
        setLoadingList(true);
        setListError(null);
        try {
          const res = await listPersonalContributions({
            ...(hasCustomer ? { customerId: parsedCustomerId } : {}),
            ...(targetWorkdayId !== undefined
              ? { workdayId: targetWorkdayId }
              : {}),
          });
          if (!isCancelled()) {
            setContributions(res.contributions);
          }
        } catch (err) {
          if (!isCancelled()) {
            setListError(
              err instanceof Error
                ? err.message
                : "Failed to load personal contributions",
            );
          }
        } finally {
          if (!isCancelled()) {
            setLoadingList(false);
          }
        }
      });
    },
    [effectiveCustomerId, openWorkdayId, selectedWorkdayId],
  );

  const refreshContributions = useCallback(() => {
    runContributionsLoad(() => false);
  }, [runContributionsLoad]);

  useEffect(() => {
    let cancelled = false;
    runContributionsLoad(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [runContributionsLoad, refreshToken]);

  const handleInspectRecovery = useCallback(async (contributionId: number) => {
    setSelectedContributionId(contributionId);
    setActionMessage(null);
    setLoadingRecovery(true);
    try {
      const res = await getPersonalContributionRecovery(contributionId);
      setRecoveryStatus(res.recovery);
    } catch (err) {
      setActionMessage(
        err instanceof Error
          ? err.message
          : "Failed to load contribution recovery status",
      );
      setRecoveryStatus(null);
    } finally {
      setLoadingRecovery(false);
    }
  }, []);

  const handleCreateContribution = async (
    event: FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (!openWorkdayId) {
      setFormError(
        "An OPEN workday is required to record a personal contribution.",
      );
      return;
    }

    const parsedCustomerId = Number(effectiveCustomerId);
    if (!Number.isInteger(parsedCustomerId) || parsedCustomerId <= 0) {
      setFormError("Please select a customer.");
      return;
    }

    const parsedSaleId = Number(saleIdInput.trim());
    if (!Number.isInteger(parsedSaleId) || parsedSaleId <= 0) {
      setFormError("Please enter a valid Sale ID.");
      return;
    }

    const parsedAmount = Number(contributedAmount.trim());
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFormError("Contributed amount must be greater than 0.");
      return;
    }

    setSubmitting(true);
    try {
      const created = await recordPersonalContribution({
        workday_id: openWorkdayId,
        customer_id: parsedCustomerId,
        sale_id: parsedSaleId,
        contributed_amount: contributedAmount.trim(),
        notes: notes.trim() ? notes.trim() : null,
      });
      setFormSuccess(
        `Personal contribution #${created.contribution.id} recorded (${created.contribution.contributed_amount} ETB).`,
      );
      setContributedAmount("");
      setNotes("");
      refreshContributions();
      await handleInspectRecovery(created.contribution.id);
      onContributionChanged?.();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : "Failed to record personal contribution",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoidContribution = async () => {
    if (!selectedContributionId) return;
    if (!voidReason.trim()) {
      setActionMessage(
        "Please enter a reason before voiding a personal contribution.",
      );
      return;
    }

    setVoiding(true);
    setActionMessage(null);
    try {
      const updated = await voidPersonalContribution(
        selectedContributionId,
        voidReason.trim(),
      );
      setVoidReason("");
      setActionMessage(
        `Contribution #${updated.contribution.id} status is now ${updated.contribution.status}.`,
      );
      refreshContributions();
      await handleInspectRecovery(updated.contribution.id);
      onContributionChanged?.();
    } catch (err) {
      setActionMessage(
        err instanceof Error
          ? err.message
          : "Unable to void personal contribution",
      );
    } finally {
      setVoiding(false);
    }
  };

  return (
    <section className="space-y-6 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Personal Contributions & Recovery
          </h2>
          <p className="text-xs text-slate-500">
            Record Kenean&apos;s personal contributions toward uncovered sales,
            inspect recovery progress, and void unrecovered contributions.
          </p>
        </div>
        <span className="rounded bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
          Open Workday: {openWorkdayId ? `#${openWorkdayId}` : "None"}
        </span>
      </div>

      <form onSubmit={handleCreateContribution} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Customer
            </label>
            <select
              value={effectiveCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
            >
              <option value="">Select customer...</option>
              {activeCustomers.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name} (#{c.id})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Target Sale ID
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={saleIdInput}
              onChange={(e) => setSaleIdInput(e.target.value)}
              placeholder="Sale ID"
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Contributed Amount (ETB)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={contributedAmount}
              onChange={(e) => setContributedAmount(e.target.value)}
              placeholder="0.00"
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">
            Notes (Optional)
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Contribution note..."
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting || !openWorkdayId}
            className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {submitting
              ? "Recording Contribution..."
              : "Record Personal Contribution"}
          </button>
        </div>

        {formError && (
          <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            {formError}
          </p>
        )}
        {formSuccess && (
          <p className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {formSuccess}
          </p>
        )}
      </form>

      <div className="grid gap-4 border-t border-slate-200 pt-4 lg:grid-cols-2">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-800">
              Personal Contributions
            </h3>
            <button
              type="button"
              onClick={() => refreshContributions()}
              className="text-xs font-medium text-slate-600 underline"
            >
              Refresh
            </button>
          </div>

          {listError && <p className="text-xs text-rose-700">{listError}</p>}
          {loadingList ? (
            <p className="text-xs text-slate-500">
              Loading personal contributions...
            </p>
          ) : contributions.length === 0 ? (
            <p className="text-xs text-slate-500">
              No personal contributions found.
            </p>
          ) : (
            <div className="max-h-60 overflow-auto rounded border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-3 py-2">ID</th>
                    <th className="px-3 py-2">Sale</th>
                    <th className="px-3 py-2">Amount</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {contributions.map((item) => (
                    <tr
                      key={item.id}
                      onClick={() => void handleInspectRecovery(item.id)}
                      className={`cursor-pointer hover:bg-slate-50 ${
                        selectedContributionId === item.id
                          ? "bg-slate-100/80"
                          : ""
                      }`}
                    >
                      <td className="px-3 py-2 font-medium">#{item.id}</td>
                      <td className="px-3 py-2">#{item.sale_id}</td>
                      <td className="px-3 py-2">
                        {item.contributed_amount} ETB
                      </td>
                      <td className="px-3 py-2">{item.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-3 rounded border border-slate-200 bg-slate-50/50 p-3 text-xs">
          <h3 className="text-sm font-semibold text-slate-800">
            Recovery Progress & Controlled Void
          </h3>

          {!selectedContributionId ? (
            <p className="text-slate-500">
              Select a contribution row to view recovery progress and void
              options.
            </p>
          ) : loadingRecovery ? (
            <p className="text-slate-500">Loading recovery progress...</p>
          ) : recoveryStatus ? (
            <div className="space-y-2 text-slate-700">
              <div className="grid grid-cols-2 gap-2 rounded border border-slate-200 bg-white p-2.5">
                <div>
                  <span className="text-slate-500">Contribution:</span>{" "}
                  <strong>#{recoveryStatus.contribution_id}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Status:</span>{" "}
                  <strong>{recoveryStatus.status}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Contributed:</span>{" "}
                  <strong>{recoveryStatus.contributed_amount} ETB</strong>
                </div>
                <div>
                  <span className="text-slate-500">Recovered:</span>{" "}
                  <strong>{recoveryStatus.recovered_amount} ETB</strong>
                </div>
                <div className="col-span-2">
                  <span className="text-slate-500">Unrecovered Balance:</span>{" "}
                  <strong>{recoveryStatus.unrecovered_amount} ETB</strong>
                </div>
              </div>

              {recoveryStatus.status === "ACTIVE" && (
                <div className="space-y-2 pt-1">
                  <input
                    type="text"
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                    placeholder="Reason for voiding unrecovered contribution..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={voiding}
                    onClick={() => void handleVoidContribution()}
                    className="rounded border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                  >
                    {voiding ? "Voiding..." : "Void Contribution"}
                  </button>
                </div>
              )}
            </div>
          ) : null}

          {actionMessage && (
            <p className="text-xs text-slate-700">{actionMessage}</p>
          )}
        </div>
      </div>
    </section>
  );
}
