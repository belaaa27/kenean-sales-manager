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
    <section className="space-y-6 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Admin Remittances & Daily Financial Settlement
          </h2>
          <p className="text-xs text-slate-500">
            Record multiple remittances to admin, inspect workday settlement
            obligations and shortage/penalty metrics, configure financial
            deadlines, and finalize settlement manually.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
            Workday: {workdayId ? `#${workdayId}` : "None Selected"}
          </span>
          <button
            type="button"
            onClick={() => refreshWorkdayFinance()}
            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Refresh
          </button>
        </div>
      </div>

      {!workdayId ? (
        <p className="text-sm text-slate-500">
          Select an active or historical workday to view and manage admin
          remittances and financial settlement.
        </p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-800">
              Record Admin Remittance
            </h3>

            <form onSubmit={handleRecordRemittance} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Transfer Method
                  </label>
                  <select
                    value={transferMethod}
                    onChange={(e) =>
                      setTransferMethod(e.target.value as PaymentTransferMethod)
                    }
                    className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="CASH">CASH</option>
                    <option value="MOBILE_MONEY">MOBILE_MONEY</option>
                    <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                    <option value="OTHER">OTHER</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Amount (ETB)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Reference Note (Optional)
                </label>
                <input
                  type="text"
                  value={referenceNote}
                  onChange={(e) => setReferenceNote(e.target.value)}
                  placeholder="Bank / mobile money reference"
                  className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submittingRemittance}
                className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {submittingRemittance
                  ? "Recording Remittance..."
                  : "Record Admin Remittance"}
              </button>

              {remittanceError && (
                <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                  {remittanceError}
                </p>
              )}
              {remittanceSuccess && (
                <p className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  {remittanceSuccess}
                </p>
              )}
            </form>

            <div className="space-y-2 pt-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Workday Remittance History
              </h4>
              {loadingRemittances ? (
                <p className="text-xs text-slate-500">Loading remittances...</p>
              ) : remittances.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No remittances recorded for this workday.
                </p>
              ) : (
                <div className="max-h-52 overflow-auto rounded border border-slate-200">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50 text-left text-slate-600">
                      <tr>
                        <th className="px-3 py-2">ID</th>
                        <th className="px-3 py-2">Method</th>
                        <th className="px-3 py-2">Amount</th>
                        <th className="px-3 py-2">Reference</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {remittances.map((rem) => (
                        <tr key={rem.id}>
                          <td className="px-3 py-2 font-medium">#{rem.id}</td>
                          <td className="px-3 py-2">{rem.transfer_method}</td>
                          <td className="px-3 py-2">{rem.amount} ETB</td>
                          <td className="px-3 py-2 text-slate-600">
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

          <div className="space-y-4 rounded border border-slate-200 bg-slate-50/50 p-4">
            <h3 className="text-sm font-semibold text-slate-800">
              Daily Financial Settlement Summary
            </h3>

            {summaryError && (
              <p className="rounded border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {summaryError}
              </p>
            )}
            {loadingSummary ? (
              <p className="text-xs text-slate-500">
                Loading financial settlement summary...
              </p>
            ) : summary ? (
              <div className="grid grid-cols-2 gap-2.5 rounded border border-slate-200 bg-white p-3 text-xs">
                <div>
                  <span className="text-slate-500">
                    Daily Sales Obligation:
                  </span>{" "}
                  <strong>{summary.daily_sales_obligation} ETB</strong>
                </div>
                <div>
                  <span className="text-slate-500">
                    Customer Payments Received:
                  </span>{" "}
                  <strong>
                    {summary.customer_payments_received_on_day} ETB
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">
                    Personal Contributions:
                  </span>{" "}
                  <strong>{summary.personal_contributions_total} ETB</strong>
                </div>
                <div>
                  <span className="text-slate-500">Admin Remittances:</span>{" "}
                  <strong>{summary.admin_remittances_total} ETB</strong>
                </div>
                <div>
                  <span className="text-slate-500">Company Shortage:</span>{" "}
                  <strong>{summary.company_shortage_amount} ETB</strong>
                </div>
                <div>
                  <span className="text-slate-500">
                    Penalty ({summary.penalty_rate}):
                  </span>{" "}
                  <strong>{summary.penalty_amount} ETB</strong>
                </div>
                {settlementRecord && (
                  <>
                    <div>
                      <span className="text-slate-500">Settlement Status:</span>{" "}
                      <strong>{settlementRecord.settlement_status}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500">
                        Financial Deadline:
                      </span>{" "}
                      <strong>
                        {settlementRecord.financial_deadline_at ?? "Not set"}
                      </strong>
                    </div>
                  </>
                )}
              </div>
            ) : null}

            <form
              onSubmit={handleSaveDeadline}
              className="space-y-2 border-t border-slate-200 pt-3"
            >
              <label className="block text-xs font-medium text-slate-700">
                Configure Financial Deadline (ISO / Date-Time)
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  type="datetime-local"
                  value={deadlineInput}
                  onChange={(e) => setDeadlineInput(e.target.value)}
                  className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={savingDeadline}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                >
                  {savingDeadline ? "Saving..." : "Set Deadline"}
                </button>
              </div>
            </form>

            <div className="flex items-center justify-between border-t border-slate-200 pt-3">
              <span className="text-xs text-slate-600">
                Manual finalization evaluates settlement status against backend
                rules.
              </span>
              <button
                type="button"
                disabled={finalizing}
                onClick={() => void handleFinalizeSettlement()}
                className="rounded bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {finalizing ? "Finalizing..." : "Finalize Settlement"}
              </button>
            </div>

            {settlementActionMessage && (
              <p className="rounded border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800">
                {settlementActionMessage}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
