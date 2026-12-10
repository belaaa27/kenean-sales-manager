import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  generatePaymentIdempotencyKey,
  getCustomerDebtToKenean,
  getCustomerPayment,
  listCustomerPayments,
  recordCustomerPayment,
  type CustomerDebtSummary,
  type CustomerPaymentAllocationRecord,
  type CustomerPaymentRecord,
  type PaymentAllocationType,
  type PaymentTransferMethod,
} from "../../api/salesCollections";
import type { SelectableCustomer } from "./SalesPanel";

export interface CustomerPaymentsPanelProps {
  openWorkdayId: number | null;
  customers: SelectableCustomer[];
  onPaymentRecorded?: (
    payment: CustomerPaymentRecord,
    allocations: CustomerPaymentAllocationRecord[],
  ) => void;
}

interface DraftAllocationRow {
  key: string;
  allocationType: PaymentAllocationType;
  targetId: string;
  allocatedAmount: string;
}

function createAllocationRow(
  allocationType: PaymentAllocationType = "SALE_UNCOVERED",
): DraftAllocationRow {
  return {
    key: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    allocationType,
    targetId: "",
    allocatedAmount: "",
  };
}

function parseAmount(raw: string): number {
  const n = Number(raw.trim());
  return Number.isFinite(n) ? n : 0;
}

export function CustomerPaymentsPanel({
  openWorkdayId,
  customers,
  onPaymentRecorded,
}: CustomerPaymentsPanelProps) {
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

  const [paymentMethod, setPaymentMethod] =
    useState<PaymentTransferMethod>("CASH");
  const [amount, setAmount] = useState<string>("");
  const [referenceNote, setReferenceNote] = useState<string>("");
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    generatePaymentIdempotencyKey(),
  );
  const [allocations, setAllocations] = useState<DraftAllocationRow[]>([
    createAllocationRow("SALE_UNCOVERED"),
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const [payments, setPayments] = useState<CustomerPaymentRecord[]>([]);
  const [loadingPayments, setLoadingPayments] = useState(false);
  const [selectedPaymentDetail, setSelectedPaymentDetail] = useState<{
    payment: CustomerPaymentRecord;
    allocations: CustomerPaymentAllocationRecord[];
  } | null>(null);

  const [debtSummary, setDebtSummary] = useState<CustomerDebtSummary | null>(
    null,
  );
  const [loadingDebt, setLoadingDebt] = useState(false);

  const runPaymentsAndDebtLoad = useCallback(
    (isCancelled: () => boolean) => {
      const parsedCustomerId = Number(effectiveCustomerId);
      const hasCustomer =
        Number.isInteger(parsedCustomerId) && parsedCustomerId > 0;

      void Promise.resolve().then(async () => {
        if (isCancelled()) return;

        setLoadingPayments(true);
        if (hasCustomer) {
          setLoadingDebt(true);
        } else {
          setDebtSummary(null);
        }

        try {
          const paymentRes = await listCustomerPayments(
            hasCustomer ? { customerId: parsedCustomerId } : undefined,
          );
          if (!isCancelled()) {
            setPayments(paymentRes.payments);
          }
        } catch (err) {
          if (!isCancelled()) {
            setFormError(
              err instanceof Error
                ? err.message
                : "Failed to load customer payments",
            );
          }
        } finally {
          if (!isCancelled()) {
            setLoadingPayments(false);
          }
        }

        if (hasCustomer) {
          try {
            const debtRes = await getCustomerDebtToKenean(parsedCustomerId);
            if (!isCancelled()) {
              setDebtSummary(debtRes.debt);
            }
          } catch {
            if (!isCancelled()) {
              setDebtSummary(null);
            }
          } finally {
            if (!isCancelled()) {
              setLoadingDebt(false);
            }
          }
        }
      });
    },
    [effectiveCustomerId],
  );

  const refreshPaymentsAndDebt = useCallback(() => {
    runPaymentsAndDebtLoad(() => false);
  }, [runPaymentsAndDebtLoad]);

  useEffect(() => {
    let cancelled = false;
    runPaymentsAndDebtLoad(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [runPaymentsAndDebtLoad]);

  const handleInspectPayment = async (paymentId: number) => {
    try {
      const detail = await getCustomerPayment(paymentId);
      setSelectedPaymentDetail(detail);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to load payment details",
      );
    }
  };

  const allocatedPreviewSum = useMemo(
    () =>
      allocations.reduce(
        (sum, row) => sum + parseAmount(row.allocatedAmount),
        0,
      ),
    [allocations],
  );

  const paymentPreviewAmount = useMemo(() => parseAmount(amount), [amount]);

  const handleSubmitPayment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (!openWorkdayId) {
      setFormError(
        "An OPEN received workday is required to record a customer payment.",
      );
      return;
    }

    const parsedCustomerId = Number(effectiveCustomerId);
    if (!Number.isInteger(parsedCustomerId) || parsedCustomerId <= 0) {
      setFormError("Please select a customer.");
      return;
    }

    if (parseAmount(amount) <= 0) {
      setFormError("Payment amount must be greater than 0.");
      return;
    }

    if (allocations.length === 0) {
      setFormError(
        "At least one allocation row is required; full allocation is mandatory.",
      );
      return;
    }

    const payloadAllocations = [];
    for (let i = 0; i < allocations.length; i++) {
      const row = allocations[i];
      const targetNum = Number(row.targetId);
      if (!Number.isInteger(targetNum) || targetNum <= 0) {
        setFormError(
          row.allocationType === "SALE_UNCOVERED"
            ? `Allocation ${i + 1}: Please enter a valid Sale ID.`
            : `Allocation ${i + 1}: Please enter a valid Personal Contribution ID.`,
        );
        return;
      }
      if (parseAmount(row.allocatedAmount) <= 0) {
        setFormError(
          `Allocation ${i + 1}: Allocated amount must be greater than 0.`,
        );
        return;
      }

      if (row.allocationType === "SALE_UNCOVERED") {
        payloadAllocations.push({
          allocation_type: "SALE_UNCOVERED" as const,
          sale_id: targetNum,
          personal_contribution_id: null,
          allocated_amount: row.allocatedAmount.trim(),
        });
      } else {
        payloadAllocations.push({
          allocation_type: "PERSONAL_CONTRIBUTION_RECOVERY" as const,
          sale_id: null,
          personal_contribution_id: targetNum,
          allocated_amount: row.allocatedAmount.trim(),
        });
      }
    }

    setSubmitting(true);
    try {
      const result = await recordCustomerPayment({
        customer_id: parsedCustomerId,
        received_workday_id: openWorkdayId,
        idempotency_key: idempotencyKey,
        payment_method: paymentMethod,
        amount: amount.trim(),
        reference_note: referenceNote.trim() ? referenceNote.trim() : null,
        allocations: payloadAllocations,
      });

      setFormSuccess(
        result.idempotent_replay
          ? `Payment #${result.payment.id} already recorded (idempotent replay, no duplicate created).`
          : `Payment #${result.payment.id} recorded (${result.payment.amount} ETB).`,
      );
      setSelectedPaymentDetail({
        payment: result.payment,
        allocations: result.allocations,
      });
      setAmount("");
      setReferenceNote("");
      setAllocations([createAllocationRow("SALE_UNCOVERED")]);
      setIdempotencyKey(generatePaymentIdempotencyKey());
      onPaymentRecorded?.(result.payment, result.allocations);
      refreshPaymentsAndDebt();
    } catch (err) {
      setFormError(
        err instanceof Error
          ? err.message
          : "Failed to record customer payment",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="space-y-6 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Customer Payments & Debt to Kenean
          </h2>
          <p className="text-xs text-slate-500">
            Record payments received by Kenean and allocate 100% across
            uncovered sales and personal contribution recoveries. Customer debt
            owed to Kenean is distinct from company sales obligations.
          </p>
        </div>
        <span className="rounded bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
          Idempotency Key Active
        </span>
      </div>

      {debtSummary && (
        <div className="grid gap-3 rounded-md border border-amber-200 bg-amber-50/50 p-3 text-xs sm:grid-cols-3">
          <div>
            <span className="text-slate-600">Active Personal Contributed:</span>{" "}
            <strong className="text-slate-900">
              {debtSummary.total_active_contributed} ETB
            </strong>
          </div>
          <div>
            <span className="text-slate-600">Recovered by Kenean:</span>{" "}
            <strong className="text-slate-900">
              {debtSummary.total_recovered} ETB
            </strong>
          </div>
          <div>
            <span className="text-slate-600">
              Customer Debt Owed to Kenean:
            </span>{" "}
            <strong className="text-amber-950">
              {debtSummary.customer_debt_owed_to_kenean} ETB
            </strong>
          </div>
        </div>
      )}
      {loadingDebt && (
        <p className="text-xs text-slate-500">
          Loading customer debt summary...
        </p>
      )}

      <form onSubmit={handleSubmitPayment} className="space-y-4">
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
              Payment Method
            </label>
            <select
              value={paymentMethod}
              onChange={(e) =>
                setPaymentMethod(e.target.value as PaymentTransferMethod)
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
              Payment Amount (ETB)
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

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Reference Note (Optional)
            </label>
            <input
              type="text"
              value={referenceNote}
              onChange={(e) => setReferenceNote(e.target.value)}
              placeholder="Receipt or transfer note"
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Idempotency Key (Reused Across Retries)
            </label>
            <input
              type="text"
              readOnly
              value={idempotencyKey}
              className="mt-1 w-full rounded border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-600"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-slate-800">
              Payment Allocations (Must Equal Full Payment Amount)
            </h3>
            <button
              type="button"
              onClick={() =>
                setAllocations((prev) => [
                  ...prev,
                  createAllocationRow("PERSONAL_CONTRIBUTION_RECOVERY"),
                ])
              }
              className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              + Add Allocation
            </button>
          </div>

          {allocations.map((row, idx) => (
            <div
              key={row.key}
              className="grid gap-3 rounded border border-slate-200 bg-slate-50/60 p-3 sm:grid-cols-4"
            >
              <div>
                <label className="block text-xs text-slate-600">
                  Allocation #{idx + 1} Type
                </label>
                <select
                  value={row.allocationType}
                  onChange={(e) =>
                    setAllocations((prev) =>
                      prev.map((item) =>
                        item.key === row.key
                          ? {
                              ...item,
                              allocationType: e.target
                                .value as PaymentAllocationType,
                              targetId: "",
                            }
                          : item,
                      ),
                    )
                  }
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  <option value="SALE_UNCOVERED">SALE_UNCOVERED</option>
                  <option value="PERSONAL_CONTRIBUTION_RECOVERY">
                    PERSONAL_CONTRIBUTION_RECOVERY
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-600">
                  {row.allocationType === "SALE_UNCOVERED"
                    ? "Sale ID"
                    : "Personal Contribution ID"}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={row.targetId}
                  onChange={(e) =>
                    setAllocations((prev) =>
                      prev.map((item) =>
                        item.key === row.key
                          ? { ...item, targetId: e.target.value }
                          : item,
                      ),
                    )
                  }
                  placeholder="ID"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-600">
                  Allocated Amount (ETB)
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={row.allocatedAmount}
                  onChange={(e) =>
                    setAllocations((prev) =>
                      prev.map((item) =>
                        item.key === row.key
                          ? { ...item, allocatedAmount: e.target.value }
                          : item,
                      ),
                    )
                  }
                  placeholder="0.00"
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                />
              </div>

              <div className="flex items-end">
                {allocations.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setAllocations((prev) =>
                        prev.filter((item) => item.key !== row.key),
                      )
                    }
                    className="rounded border border-rose-200 px-2.5 py-1.5 text-xs text-rose-700 hover:bg-rose-50"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
            <span>
              Allocated Sum (est.):{" "}
              <strong>{allocatedPreviewSum.toFixed(2)} ETB</strong>
            </span>
            <span>
              Payment Amount (est.):{" "}
              <strong>{paymentPreviewAmount.toFixed(2)} ETB</strong>
            </span>
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting || !openWorkdayId}
          className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {submitting ? "Recording Payment..." : "Record Customer Payment"}
        </button>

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
          <h3 className="text-sm font-semibold text-slate-800">
            Recent Customer Payments
          </h3>
          {loadingPayments ? (
            <p className="text-xs text-slate-500">Loading payments...</p>
          ) : payments.length === 0 ? (
            <p className="text-xs text-slate-500">No payments recorded.</p>
          ) : (
            <div className="max-h-56 overflow-auto rounded border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Payment</th>
                    <th className="px-3 py-2">Method</th>
                    <th className="px-3 py-2">Amount</th>
                    <th className="px-3 py-2">Workday</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payments.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => void handleInspectPayment(p.id)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-3 py-2 font-medium">#{p.id}</td>
                      <td className="px-3 py-2">{p.payment_method}</td>
                      <td className="px-3 py-2">{p.amount} ETB</td>
                      <td className="px-3 py-2">#{p.received_workday_id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-2 rounded border border-slate-200 bg-slate-50/50 p-3 text-xs">
          <h3 className="text-sm font-semibold text-slate-800">
            Payment Allocation Breakdown
          </h3>
          {!selectedPaymentDetail ? (
            <p className="text-slate-500">
              Select a payment row to inspect its allocation breakdown.
            </p>
          ) : (
            <div className="space-y-2">
              <div>
                Payment <strong>#{selectedPaymentDetail.payment.id}</strong> —{" "}
                <strong>{selectedPaymentDetail.payment.amount} ETB</strong> (
                {selectedPaymentDetail.payment.payment_method})
              </div>
              <ul className="space-y-1">
                {selectedPaymentDetail.allocations.map((alloc) => (
                  <li
                    key={alloc.id}
                    className="rounded border border-slate-200 bg-white px-2.5 py-1.5"
                  >
                    <strong>{alloc.allocation_type}</strong>:{" "}
                    {alloc.allocated_amount} ETB{" "}
                    {alloc.sale_id ? `(Sale #${alloc.sale_id})` : ""}
                    {alloc.personal_contribution_id
                      ? `(Contribution #${alloc.personal_contribution_id})`
                      : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
