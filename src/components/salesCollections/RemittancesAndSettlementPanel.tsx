import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  configureWorkdayFinancialDeadline,
  finalizeWorkdayFinancialSettlement,
  getDailyFinancialSummary,
  listWorkdayAdminRemittances,
  recordAdminRemittance,
  type AdminRemittanceRecord,
  type DailyFinancialSettlementRecord,
  type DailyFinancialSummary,
  type PaymentTransferMethod,
} from "../../api/salesCollections";

export interface RemittancesAndSettlementPanelProps {
  workdayId: number | null;
  refreshToken?: number;
  onSettlementChanged?: () => void;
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

export function RemittancesAndSettlementPanel({
  workdayId,
  refreshToken = 0,
  onSettlementChanged,
}: RemittancesAndSettlementPanelProps) {
  const [transferMethod, setTransferMethod] =
    useState<PaymentTransferMethod>("CASH");
  const [amount, setAmount] = useState<string>("");
  const [referenceNote, setReferenceNote] = useState<string>("");

  const [submittingRemittance, setSubmittingRemittance] = useState(false);
  const [remittanceError, setRemittanceError] = useState<string | null>(null);
  const [remittanceSuccess, setRemittanceSuccess] = useState<string | null>(
    null,
  );

  const [remittances, setRemittances] = useState<AdminRemittanceRecord[]>([]);
  const [loadingRemittances, setLoadingRemittances] = useState(false);

  const [summary, setSummary] = useState<DailyFinancialSummary | null>(null);
  const [settlementRecord, setSettlementRecord] =
    useState<DailyFinancialSettlementRecord | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [deadlineInput, setDeadlineInput] = useState<string>("");
  const [savingDeadline, setSavingDeadline] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [settlementActionMessage, setSettlementActionMessage] = useState<
    string | null
  >(null);

  const runWorkdayFinanceLoad = useCallback(
    (isCancelled: () => boolean) => {
      if (!workdayId) {
        void Promise.resolve().then(() => {
          if (isCancelled()) return;
          setRemittances([]);
          setSummary(null);
          setSummaryError(null);
        });
        return;
      }

      const targetWorkdayId = workdayId;
      void Promise.resolve().then(async () => {
        if (isCancelled()) return;
        setLoadingRemittances(true);
        setLoadingSummary(true);
        setSummaryError(null);

        try {
          const [remRes, sumRes] = await Promise.all([
            listWorkdayAdminRemittances(targetWorkdayId),
            getDailyFinancialSummary(targetWorkdayId),
          ]);
          if (isCancelled()) return;
          setRemittances(remRes.remittances);
          setSummary(sumRes.summary);
        } catch (err) {
          if (!isCancelled()) {
            setSummaryError(
              err instanceof Error
                ? err.message
                : "Failed to load workday remittances and financial summary",
            );
          }
        } finally {
          if (!isCancelled()) {
            setLoadingRemittances(false);
            setLoadingSummary(false);
          }
        }
      });
    },
    [workdayId],
  );

  const refreshWorkdayFinance = useCallback(() => {
    runWorkdayFinanceLoad(() => false);
  }, [runWorkdayFinanceLoad]);

  useEffect(() => {
    let cancelled = false;
    runWorkdayFinanceLoad(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [runWorkdayFinanceLoad, refreshToken]);

  const handleRecordRemittance = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setRemittanceError(null);
    setRemittanceSuccess(null);

    if (!workdayId) {
      setRemittanceError("Please select a workday first.");
      return;
    }

    const parsedAmount = Number(amount.trim());
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setRemittanceError("Remittance amount must be greater than 0.");
      return;
    }

    setSubmittingRemittance(true);
    try {
      const created = await recordAdminRemittance({
        workday_id: workdayId,
        transfer_method: transferMethod,
        amount: amount.trim(),
        reference_note: referenceNote.trim() ? referenceNote.trim() : null,
      });
      setRemittanceSuccess(
        `Admin remittance #${created.remittance.id} recorded (${created.remittance.amount} ETB via ${created.remittance.transfer_method}).`,
      );
      setAmount("");
      setReferenceNote("");
      refreshWorkdayFinance();
      onSettlementChanged?.();
    } catch (err) {
      setRemittanceError(
        err instanceof Error
          ? err.message
          : "Failed to record admin remittance",
      );
    } finally {
      setSubmittingRemittance(false);
    }
  };

  const handleSaveDeadline = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSettlementActionMessage(null);

    if (!workdayId) {
      setSettlementActionMessage("Please select a workday first.");
      return;
    }
    if (!deadlineInput.trim()) {
      setSettlementActionMessage(
        "Please enter a financial deadline timestamp.",
      );
      return;
    }

    const parsedDate = new Date(deadlineInput.trim());
    if (Number.isNaN(parsedDate.getTime())) {
      setSettlementActionMessage("Invalid financial deadline date/time.");
      return;
    }

    setSavingDeadline(true);
    try {
      const res = await configureWorkdayFinancialDeadline(
        workdayId,
        parsedDate.toISOString(),
      );
      setSettlementRecord(res.settlement);
      setSettlementActionMessage(
        "Financial deadline updated from backend settlement record.",
      );
      refreshWorkdayFinance();
      onSettlementChanged?.();
    } catch (err) {
      setSettlementActionMessage(
        err instanceof Error
          ? err.message
          : "Failed to configure financial deadline",
      );
    } finally {
      setSavingDeadline(false);
    }
  };

  const handleFinalizeSettlement = async () => {
    if (!workdayId) {
      setSettlementActionMessage("Please select a workday first.");
      return;
    }

    setFinalizing(true);
    setSettlementActionMessage(null);
    try {
      const res = await finalizeWorkdayFinancialSettlement(workdayId);
      setSettlementRecord(res.settlement);
      setSettlementActionMessage(
        `Settlement finalized with status: ${res.settlement.settlement_status}.`,
      );
      refreshWorkdayFinance();
      onSettlementChanged?.();
    } catch (err) {
      setSettlementActionMessage(
        err instanceof Error
          ? err.message
          : "Failed to finalize financial settlement",
      );
    } finally {
      setFinalizing(false);
    }
  };

  return (
    <section className="ks-surface-card space-y-6 rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b ks-border-subtle pb-3">
        <div>
          <h2 className="text-lg font-semibold ks-text-primary">
            Admin Remittances &amp; Daily Financial Settlement
          </h2>
          <p className="text-xs ks-text-muted">
            Record multiple remittances to admin, inspect workday settlement
            obligations and shortage/penalty metrics, configure financial
            deadlines, and finalize settlement manually.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="ks-pill-neutral rounded-full px-2.5 py-1 text-xs font-medium">
            Workday: {workdayId ? `#${workdayId}` : "None Selected"}
          </span>
          <button
            type="button"
            onClick={() => refreshWorkdayFinance()}
            style={fieldControlStyle}
            className="border px-2.5 py-1 text-xs font-medium ks-text-secondary"
          >
            Refresh
          </button>
        </div>
      </div>

      {!workdayId ? (
        <p className="text-sm ks-text-muted">
          Select an active or historical workday to view and manage admin
          remittances and financial settlement.
        </p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold ks-text-primary">
              Record Admin Remittance
            </h3>

            <form onSubmit={handleRecordRemittance} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium ks-text-secondary">
                    Transfer Method
                  </label>
                  <select
                    value={transferMethod}
                    onChange={(e) =>
                      setTransferMethod(e.target.value as PaymentTransferMethod)
                    }
                    style={fieldControlStyle}
                    className="mt-1 w-full border px-3 py-2 text-sm"
                  >
                    <option value="CASH">CASH</option>
                    <option value="MOBILE_MONEY">MOBILE_MONEY</option>
                    <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                    <option value="OTHER">OTHER</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium ks-text-secondary">
                    Amount (ETB)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    style={fieldControlStyle}
                    className="mt-1 w-full border px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium ks-text-secondary">
                  Reference Note (Optional)
                </label>
                <input
                  type="text"
                  value={referenceNote}
                  onChange={(e) => setReferenceNote(e.target.value)}
                  placeholder="Bank / mobile money reference"
                  style={fieldControlStyle}
                  className="mt-1 w-full border px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submittingRemittance}
                style={primaryActionButtonStyle}
                className="px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {submittingRemittance
                  ? "Recording Remittance..."
                  : "Record Admin Remittance"}
              </button>

              {remittanceError && (
                <p
                  style={{
                    backgroundColor:
                      "color-mix(in srgb, var(--danger) 10%, var(--surface))",
                    borderColor:
                      "color-mix(in srgb, var(--danger) 35%, var(--border-color))",
                    color: "var(--danger)",
                    borderRadius: "var(--radius-control)",
                  }}
                  className="border px-3 py-2 text-xs"
                >
                  {remittanceError}
                </p>
              )}
              {remittanceSuccess && (
                <p
                  style={{
                    backgroundColor: "var(--brand-soft)",
                    borderColor:
                      "color-mix(in srgb, var(--success) 35%, var(--border-color))",
                    color: "var(--success)",
                    borderRadius: "var(--radius-control)",
                  }}
                  className="border px-3 py-2 text-xs"
                >
                  {remittanceSuccess}
                </p>
              )}
            </form>

            <div className="space-y-2 pt-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide ks-text-muted">
                Workday Remittance History
              </h4>
              {loadingRemittances ? (
                <p className="text-xs ks-text-muted">Loading remittances...</p>
              ) : remittances.length === 0 ? (
                <p className="text-xs ks-text-muted">
                  No remittances recorded for this workday.
                </p>
              ) : (
                <div
                  style={{
                    borderColor: "var(--border-color)",
                    borderRadius: "var(--radius-control)",
                  }}
                  className="max-h-52 overflow-auto border"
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
                        <th className="px-3 py-2">Method</th>
                        <th className="px-3 py-2">Amount</th>
                        <th className="px-3 py-2">Reference</th>
                      </tr>
                    </thead>
                    <tbody className="ks-text-secondary">
                      {remittances.map((rem) => (
                        <tr
                          key={rem.id}
                          style={{
                            backgroundColor: "var(--surface)",
                            borderBottomColor: "var(--border-color)",
                          }}
                          className="border-b last:border-b-0"
                        >
                          <td className="px-3 py-2 font-medium ks-text-primary">
                            #{rem.id}
                          </td>
                          <td className="px-3 py-2">{rem.transfer_method}</td>
                          <td className="px-3 py-2">{rem.amount} ETB</td>
                          <td className="px-3 py-2 ks-text-muted">
                            {rem.reference_note ?? "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div style={nestedPanelStyle} className="space-y-4 border p-4">
            <h3 className="text-sm font-semibold ks-text-primary">
              Daily Financial Settlement Summary
            </h3>

            {summaryError && (
              <p
                style={{
                  backgroundColor:
                    "color-mix(in srgb, var(--danger) 10%, var(--surface))",
                  borderColor:
                    "color-mix(in srgb, var(--danger) 35%, var(--border-color))",
                  color: "var(--danger)",
                  borderRadius: "var(--radius-control)",
                }}
                className="border px-3 py-2 text-xs"
              >
                {summaryError}
              </p>
            )}
            {loadingSummary ? (
              <p className="text-xs ks-text-muted">
                Loading financial settlement summary...
              </p>
            ) : summary ? (
              <div
                style={fieldControlStyle}
                className="grid grid-cols-2 gap-2.5 border p-3 text-xs ks-text-secondary"
              >
                <div>
                  <span className="ks-text-muted">Daily Sales Obligation:</span>{" "}
                  <strong className="ks-text-primary">
                    {summary.daily_sales_obligation} ETB
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">
                    Customer Payments Received:
                  </span>{" "}
                  <strong className="ks-text-primary">
                    {summary.customer_payments_received_on_day} ETB
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Personal Contributions:</span>{" "}
                  <strong className="ks-text-primary">
                    {summary.personal_contributions_total} ETB
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Admin Remittances:</span>{" "}
                  <strong className="ks-text-primary">
                    {summary.admin_remittances_total} ETB
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Company Shortage:</span>{" "}
                  <strong className="ks-text-primary">
                    {summary.company_shortage_amount} ETB
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">
                    Penalty ({summary.penalty_rate}):
                  </span>{" "}
                  <strong className="ks-text-primary">
                    {summary.penalty_amount} ETB
                  </strong>
                </div>
                {settlementRecord && (
                  <>
                    <div>
                      <span className="ks-text-muted">Settlement Status:</span>{" "}
                      <strong className="ks-text-primary">
                        {settlementRecord.settlement_status}
                      </strong>
                    </div>
                    <div>
                      <span className="ks-text-muted">Financial Deadline:</span>{" "}
                      <strong className="ks-text-primary">
                        {settlementRecord.financial_deadline_at ?? "Not set"}
                      </strong>
                    </div>
                  </>
                )}
              </div>
            ) : null}

            <form
              onSubmit={handleSaveDeadline}
              className="space-y-2 border-t ks-border-subtle pt-3"
            >
              <label className="block text-xs font-medium ks-text-secondary">
                Configure Financial Deadline (ISO / Date-Time)
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  type="datetime-local"
                  value={deadlineInput}
                  onChange={(e) => setDeadlineInput(e.target.value)}
                  style={fieldControlStyle}
                  className="flex-1 border px-2.5 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={savingDeadline}
                  style={fieldControlStyle}
                  className="border px-3 py-1.5 text-xs font-medium ks-text-primary disabled:opacity-50"
                >
                  {savingDeadline ? "Saving..." : "Set Deadline"}
                </button>
              </div>
            </form>

            <div className="flex items-center justify-between border-t ks-border-subtle pt-3">
              <span className="text-xs ks-text-muted">
                Manual finalization evaluates settlement status against backend
                rules.
              </span>
              <button
                type="button"
                disabled={finalizing}
                onClick={() => void handleFinalizeSettlement()}
                style={primaryActionButtonStyle}
                className="px-3.5 py-2 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {finalizing ? "Finalizing..." : "Finalize Settlement"}
              </button>
            </div>

            {settlementActionMessage && (
              <p
                style={fieldControlStyle}
                className="border px-3 py-2 text-xs ks-text-secondary"
              >
                {settlementActionMessage}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
