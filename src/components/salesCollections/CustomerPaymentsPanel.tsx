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

const fieldControlStyle = {
  backgroundColor: "var(--surface)",
  borderColor: "var(--border-color)",
  color: "var(--text-primary)",
  borderRadius: "var(--radius-control)",
} as const;

const readOnlyControlStyle = {
  backgroundColor: "var(--surface-muted)",
  borderColor: "var(--border-color)",
  color: "var(--text-secondary)",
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
    <section className="ks-surface-card space-y-6 rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b ks-border-subtle pb-3">
        <div>
          <h2 className="text-lg font-semibold ks-text-primary">
            Customer Payments &amp; Debt to Kenean
          </h2>
          <p className="text-xs ks-text-muted">
            Record payments received by Kenean and allocate 100% across
            uncovered sales and personal contribution recoveries. Customer debt
            owed to Kenean is distinct from company sales obligations.
          </p>
        </div>
        <span className="ks-pill-neutral rounded-full px-2.5 py-1 text-xs font-medium">
          Idempotency Key Active
        </span>
      </div>

      {debtSummary && (
        <div
          style={{
            backgroundColor:
              "color-mix(in srgb, var(--warning) 10%, var(--surface))",
            borderColor:
              "color-mix(in srgb, var(--warning) 35%, var(--border-color))",
            borderRadius: "var(--radius-control)",
          }}
          className="grid gap-3 border p-3 text-xs sm:grid-cols-3"
        >
          <div>
            <span className="ks-text-secondary">
              Active Personal Contributed:
            </span>{" "}
            <strong className="ks-text-primary">
              {debtSummary.total_active_contributed} ETB
            </strong>
          </div>
          <div>
            <span className="ks-text-secondary">Recovered by Kenean:</span>{" "}
            <strong className="ks-text-primary">
              {debtSummary.total_recovered} ETB
            </strong>
          </div>
          <div>
            <span className="ks-text-secondary">
              Customer Debt Owed to Kenean:
            </span>{" "}
            <strong style={{ color: "var(--warning)" }}>
              {debtSummary.customer_debt_owed_to_kenean} ETB
            </strong>
          </div>
        </div>
      )}
      {loadingDebt && (
        <p className="text-xs ks-text-muted">
          Loading customer debt summary...
        </p>
      )}

      <form onSubmit={handleSubmitPayment} className="space-y-4">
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
              Payment Method
            </label>
            <select
              value={paymentMethod}
              onChange={(e) =>
                setPaymentMethod(e.target.value as PaymentTransferMethod)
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
              Payment Amount (ETB)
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

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium ks-text-secondary">
              Reference Note (Optional)
            </label>
            <input
              type="text"
              value={referenceNote}
              onChange={(e) => setReferenceNote(e.target.value)}
              placeholder="Receipt or transfer note"
              style={fieldControlStyle}
              className="mt-1 w-full border px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium ks-text-secondary">
              Idempotency Key (Reused Across Retries)
            </label>
            <input
              type="text"
              readOnly
              value={idempotencyKey}
              style={readOnlyControlStyle}
              className="mt-1 w-full border px-3 py-2 font-mono text-xs"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium ks-text-primary">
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
              style={fieldControlStyle}
              className="border px-2.5 py-1 text-xs font-medium ks-text-secondary"
            >
              + Add Allocation
            </button>
          </div>

          {allocations.map((row, idx) => (
            <div
              key={row.key}
              style={nestedPanelStyle}
              className="grid gap-3 border p-3 sm:grid-cols-4"
            >
              <div>
                <label className="block text-xs ks-text-secondary">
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
                  style={fieldControlStyle}
                  className="mt-1 w-full border px-2.5 py-1.5 text-sm"
                >
                  <option value="SALE_UNCOVERED">SALE_UNCOVERED</option>
                  <option value="PERSONAL_CONTRIBUTION_RECOVERY">
                    PERSONAL_CONTRIBUTION_RECOVERY
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs ks-text-secondary">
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
                  style={fieldControlStyle}
                  className="mt-1 w-full border px-2.5 py-1.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs ks-text-secondary">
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
                  style={fieldControlStyle}
                  className="mt-1 w-full border px-2.5 py-1.5 text-sm"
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
                    style={dangerActionButtonStyle}
                    className="border px-2.5 py-1.5 text-xs"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          ))}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs ks-text-secondary">
            <span>
              Allocated Sum (est.):{" "}
              <strong className="ks-text-primary">
                {allocatedPreviewSum.toFixed(2)} ETB
              </strong>
            </span>
            <span>
              Payment Amount (est.):{" "}
              <strong className="ks-text-primary">
                {paymentPreviewAmount.toFixed(2)} ETB
              </strong>
            </span>
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting || !openWorkdayId}
          style={primaryActionButtonStyle}
          className="px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {submitting ? "Recording Payment..." : "Record Customer Payment"}
        </button>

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
          <h3 className="text-sm font-semibold ks-text-primary">
            Recent Customer Payments
          </h3>
          {loadingPayments ? (
            <p className="text-xs ks-text-muted">Loading payments...</p>
          ) : payments.length === 0 ? (
            <p className="text-xs ks-text-muted">No payments recorded.</p>
          ) : (
            <div
              style={{
                borderColor: "var(--border-color)",
                borderRadius: "var(--radius-control)",
              }}
              className="max-h-56 overflow-auto border"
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
                    <th className="px-3 py-2">Payment</th>
                    <th className="px-3 py-2">Method</th>
                    <th className="px-3 py-2">Amount</th>
                    <th className="px-3 py-2">Workday</th>
                  </tr>
                </thead>
                <tbody className="ks-text-secondary">
                  {payments.map((p) => {
                    const isSelected =
                      selectedPaymentDetail?.payment.id === p.id;
                    return (
                      <tr
                        key={p.id}
                        onClick={() => void handleInspectPayment(p.id)}
                        style={{
                          backgroundColor: isSelected
                            ? "var(--brand-soft)"
                            : "var(--surface)",
                          borderBottomColor: "var(--border-color)",
                        }}
                        className="cursor-pointer border-b last:border-b-0"
                      >
                        <td className="px-3 py-2 font-medium ks-text-primary">
                          #{p.id}
                        </td>
                        <td className="px-3 py-2">{p.payment_method}</td>
                        <td className="px-3 py-2">{p.amount} ETB</td>
                        <td className="px-3 py-2">#{p.received_workday_id}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div style={nestedPanelStyle} className="space-y-2 border p-3 text-xs">
          <h3 className="text-sm font-semibold ks-text-primary">
            Payment Allocation Breakdown
          </h3>
          {!selectedPaymentDetail ? (
            <p className="ks-text-muted">
              Select a payment row to inspect its allocation breakdown.
            </p>
          ) : (
            <div className="space-y-2 ks-text-secondary">
              <div>
                Payment{" "}
                <strong className="ks-text-primary">
                  #{selectedPaymentDetail.payment.id}
                </strong>{" "}
                —{" "}
                <strong className="ks-text-primary">
                  {selectedPaymentDetail.payment.amount} ETB
                </strong>{" "}
                ({selectedPaymentDetail.payment.payment_method})
              </div>
              <ul className="space-y-1">
                {selectedPaymentDetail.allocations.map((alloc) => (
                  <li
                    key={alloc.id}
                    style={fieldControlStyle}
                    className="border px-2.5 py-1.5"
                  >
                    <strong className="ks-text-primary">
                      {alloc.allocation_type}
                    </strong>
                    : {alloc.allocated_amount} ETB{" "}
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
