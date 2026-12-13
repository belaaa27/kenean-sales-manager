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

const fieldControlStyle = {
  backgroundColor: "var(--surface)",
  borderColor: "var(--border-color)",
  color: "var(--text-primary)",
  borderRadius: "var(--radius-control)",
} as const;

const nestedPanelStyle = {
  backgroundColor: "var(--surface-muted)",
  borderColor: "var(--border-color)",
  borderRadius: "var(--radius-control)",
} as const;

const primaryActionButtonStyle = {
  backgroundColor: "var(--brand)",
  color: "#ffffff",
  borderRadius: "var(--radius-control)",
} as const;

const dangerActionButtonStyle = {
  backgroundColor: "color-mix(in srgb, var(--danger) 12%, var(--surface))",
  borderColor: "color-mix(in srgb, var(--danger) 35%, var(--border-color))",
  color: "var(--danger)",
  borderRadius: "var(--radius-control)",
} as const;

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
    <section className="ks-surface-card space-y-6 rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b ks-border-subtle pb-3">
        <div>
          <h2 className="text-lg font-semibold ks-text-primary">
            Personal Contributions &amp; Recovery
          </h2>
          <p className="text-xs ks-text-muted">
            Record Kenean&apos;s personal contributions toward uncovered sales,
            inspect recovery progress, and void unrecovered contributions.
          </p>
        </div>
        <span className="ks-pill-neutral rounded-full px-2.5 py-1 text-xs font-medium">
          Open Workday: {openWorkdayId ? `#${openWorkdayId}` : "None"}
        </span>
      </div>

      <form onSubmit={handleCreateContribution} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium ks-text-secondary">
              Customer
            </label>
            <select
              value={effectiveCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              style={fieldControlStyle}
              className="mt-1 w-full border px-3 py-2 text-sm"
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
            <label className="block text-xs font-medium ks-text-secondary">
              Target Sale ID
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={saleIdInput}
              onChange={(e) => setSaleIdInput(e.target.value)}
              placeholder="Sale ID"
              style={fieldControlStyle}
              className="mt-1 w-full border px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium ks-text-secondary">
              Contributed Amount (ETB)
            </label>
            <input
              type="text"
              inputMode="decimal"
              value={contributedAmount}
              onChange={(e) => setContributedAmount(e.target.value)}
              placeholder="0.00"
              style={fieldControlStyle}
              className="mt-1 w-full border px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium ks-text-secondary">
            Notes (Optional)
          </label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Contribution note..."
            style={fieldControlStyle}
            className="mt-1 w-full border px-3 py-2 text-sm"
          />
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={submitting || !openWorkdayId}
            style={primaryActionButtonStyle}
            className="px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting
              ? "Recording Contribution..."
              : "Record Personal Contribution"}
          </button>
        </div>

        {formError && (
          <p
            style={{
              backgroundColor:
                "color-mix(in srgb, var(--danger) 10%, var(--surface))",
              borderColor:
                "color-mix(in srgb, var(--danger) 35%, var(--border-color))",
              color: "var(--danger)",
              borderRadius: "var(--radius-control)",
            }}
            className="border px-3 py-2 text-sm"
          >
            {formError}
          </p>
        )}
        {formSuccess && (
          <p
            style={{
              backgroundColor: "var(--brand-soft)",
              borderColor:
                "color-mix(in srgb, var(--success) 35%, var(--border-color))",
              color: "var(--success)",
              borderRadius: "var(--radius-control)",
            }}
            className="border px-3 py-2 text-sm"
          >
            {formSuccess}
          </p>
        )}
      </form>

      <div className="grid gap-4 border-t ks-border-subtle pt-4 lg:grid-cols-2">
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold ks-text-primary">
              Personal Contributions
            </h3>
            <button
              type="button"
              onClick={() => refreshContributions()}
              className="text-xs font-medium ks-text-secondary hover:ks-text-primary underline"
            >
              Refresh
            </button>
          </div>

          {listError && (
            <p style={{ color: "var(--danger)" }} className="text-xs">
              {listError}
            </p>
          )}
          {loadingList ? (
            <p className="text-xs ks-text-muted">
              Loading personal contributions...
            </p>
          ) : contributions.length === 0 ? (
            <p className="text-xs ks-text-muted">
              No personal contributions found.
            </p>
          ) : (
            <div
              style={{
                borderColor: "var(--border-color)",
                borderRadius: "var(--radius-control)",
              }}
              className="max-h-60 overflow-auto border"
            >
              <table className="min-w-full text-xs">
                <thead
                  style={{
                    backgroundColor: "var(--surface-muted)",
                    color: "var(--text-secondary)",
                    borderBottomColor: "var(--border-color)",
                  }}
                  className="border-b text-left"
                >
                  <tr>
                    <th className="px-3 py-2">ID</th>
                    <th className="px-3 py-2">Sale</th>
                    <th className="px-3 py-2">Amount</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="ks-text-secondary">
                  {contributions.map((item) => {
                    const isSelected = selectedContributionId === item.id;
                    return (
                      <tr
                        key={item.id}
                        onClick={() => void handleInspectRecovery(item.id)}
                        style={{
                          backgroundColor: isSelected
                            ? "var(--brand-soft)"
                            : "var(--surface)",
                          borderBottomColor: "var(--border-color)",
                        }}
                        className="cursor-pointer border-b last:border-b-0"
                      >
                        <td className="px-3 py-2 font-medium ks-text-primary">
                          #{item.id}
                        </td>
                        <td className="px-3 py-2">#{item.sale_id}</td>
                        <td className="px-3 py-2">
                          {item.contributed_amount} ETB
                        </td>
                        <td className="px-3 py-2">{item.status}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div style={nestedPanelStyle} className="space-y-3 border p-3 text-xs">
          <h3 className="text-sm font-semibold ks-text-primary">
            Recovery Progress &amp; Controlled Void
          </h3>

          {!selectedContributionId ? (
            <p className="ks-text-muted">
              Select a contribution row to view recovery progress and void
              options.
            </p>
          ) : loadingRecovery ? (
            <p className="ks-text-muted">Loading recovery progress...</p>
          ) : recoveryStatus ? (
            <div className="space-y-2 ks-text-secondary">
              <div
                style={fieldControlStyle}
                className="grid grid-cols-2 gap-2 border p-2.5"
              >
                <div>
                  <span className="ks-text-muted">Contribution:</span>{" "}
                  <strong className="ks-text-primary">
                    #{recoveryStatus.contribution_id}
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Status:</span>{" "}
                  <strong className="ks-text-primary">
                    {recoveryStatus.status}
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Contributed:</span>{" "}
                  <strong className="ks-text-primary">
                    {recoveryStatus.contributed_amount} ETB
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Recovered:</span>{" "}
                  <strong className="ks-text-primary">
                    {recoveryStatus.recovered_amount} ETB
                  </strong>
                </div>
                <div className="col-span-2">
                  <span className="ks-text-muted">Unrecovered Balance:</span>{" "}
                  <strong className="ks-text-primary">
                    {recoveryStatus.unrecovered_amount} ETB
                  </strong>
                </div>
              </div>

              {recoveryStatus.status === "ACTIVE" && (
                <div className="space-y-2 pt-1">
                  <input
                    type="text"
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                    placeholder="Reason for voiding unrecovered contribution..."
                    style={fieldControlStyle}
                    className="w-full border px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={voiding}
                    onClick={() => void handleVoidContribution()}
                    style={dangerActionButtonStyle}
                    className="border px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {voiding ? "Voiding..." : "Void Contribution"}
                  </button>
                </div>
              )}
            </div>
          ) : null}

          {actionMessage && (
            <p className="text-xs ks-text-secondary">{actionMessage}</p>
          )}
        </div>
      </div>
    </section>
  );
}
