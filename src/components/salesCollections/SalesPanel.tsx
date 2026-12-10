import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  createSale,
  getSaleBalance,
  listSales,
  voidSale,
  type SaleBalanceSummary,
  type SaleItemRecord,
  type SaleRecord,
} from "../../api/salesCollections";

export interface SelectableCustomer {
  id: number;
  name: string;
  is_active?: boolean;
}

export interface SelectableProductUnit {
  id: number;
  product_id: number;
  unit_name: string;
  conversion_factor: string;
  default_price: string;
  is_active?: boolean;
}

export interface SelectableProduct {
  id: number;
  name: string;
  base_unit_name: string;
  is_active?: boolean;
  units?: SelectableProductUnit[];
}

export interface SalesPanelProps {
  openWorkdayId: number | null;
  selectedWorkdayId: number | null;
  customers: SelectableCustomer[];
  products: SelectableProduct[];
  onSaleCreated?: (sale: SaleRecord, items: SaleItemRecord[]) => void;
}

interface DraftSaleLine {
  key: string;
  productId: string;
  productUnitId: string;
  enteredQty: string;
  unitPrice: string;
  isPriceOverride: boolean;
  priceOverrideReason: string;
}

function createEmptyLine(defaultProductId = ""): DraftSaleLine {
  return {
    key: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    productId: defaultProductId,
    productUnitId: "",
    enteredQty: "",
    unitPrice: "",
    isPriceOverride: false,
    priceOverrideReason: "",
  };
}

function toFiniteNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDisplayMoney(amount: number): string {
  return `${amount.toFixed(2)} ETB`;
}

export function SalesPanel({
  openWorkdayId,
  selectedWorkdayId,
  customers,
  products,
  onSaleCreated,
}: SalesPanelProps) {
  const activeCustomers = useMemo(
    () => customers.filter((c) => c.is_active !== false),
    [customers],
  );
  const activeProducts = useMemo(
    () => products.filter((p) => p.is_active !== false),
    [products],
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

  const [notes, setNotes] = useState<string>("");
  const [lines, setLines] = useState<DraftSaleLine[]>([
    createEmptyLine(activeProducts[0] ? String(activeProducts[0].id) : ""),
  ]);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [loadingSales, setLoadingSales] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedSaleId, setSelectedSaleId] = useState<number | null>(null);
  const [balanceSummary, setBalanceSummary] =
    useState<SaleBalanceSummary | null>(null);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [voidReason, setVoidReason] = useState<string>("");
  const [voidingSale, setVoidingSale] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const runSalesLoad = useCallback(
    (isCancelled: () => boolean) => {
      const targetWorkdayId = selectedWorkdayId ?? openWorkdayId ?? undefined;

      void Promise.resolve().then(async () => {
        if (isCancelled()) return;

        setLoadingSales(true);
        setListError(null);
        try {
          const response = await listSales(
            targetWorkdayId !== undefined
              ? { workdayId: targetWorkdayId }
              : undefined,
          );
          if (!isCancelled()) {
            setSales(response.sales);
          }
        } catch (err) {
          if (!isCancelled()) {
            setListError(
              err instanceof Error
                ? err.message
                : "Failed to load recorded sales",
            );
          }
        } finally {
          if (!isCancelled()) {
            setLoadingSales(false);
          }
        }
      });
    },
    [openWorkdayId, selectedWorkdayId],
  );

  const refreshSales = useCallback(() => {
    runSalesLoad(() => false);
  }, [runSalesLoad]);

  useEffect(() => {
    let cancelled = false;
    runSalesLoad(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [runSalesLoad]);

  const handleInspectSale = useCallback(async (saleId: number) => {
    setSelectedSaleId(saleId);
    setActionMessage(null);
    setLoadingBalance(true);
    try {
      const res = await getSaleBalance(saleId);
      setBalanceSummary(res.balance);
    } catch (err) {
      setActionMessage(
        err instanceof Error ? err.message : "Failed to load sale balance",
      );
      setBalanceSummary(null);
    } finally {
      setLoadingBalance(false);
    }
  }, []);

  const getUnitsForProduct = useCallback(
    (productIdStr: string): SelectableProductUnit[] => {
      const pid = Number(productIdStr);
      const found = activeProducts.find((p) => p.id === pid);
      if (!found?.units) return [];
      return found.units.filter((u) => u.is_active !== false);
    },
    [activeProducts],
  );

  const updateLine = (
    key: string,
    updater: (prev: DraftSaleLine) => DraftSaleLine,
  ) => {
    setLines((prev) =>
      prev.map((line) => (line.key === key ? updater(line) : line)),
    );
  };

  const handleProductChange = (key: string, nextProductIdStr: string) => {
    const units = getUnitsForProduct(nextProductIdStr);
    const firstUnit = units[0];
    updateLine(key, (prev) => ({
      ...prev,
      productId: nextProductIdStr,
      productUnitId: firstUnit ? String(firstUnit.id) : "",
      unitPrice: firstUnit ? firstUnit.default_price : "",
      isPriceOverride: false,
      priceOverrideReason: "",
    }));
  };

  const handleUnitChange = (key: string, nextUnitIdStr: string) => {
    const line = lines.find((l) => l.key === key);
    const units = line ? getUnitsForProduct(line.productId) : [];
    const chosenUnit = units.find((u) => String(u.id) === nextUnitIdStr);
    updateLine(key, (prev) => ({
      ...prev,
      productUnitId: nextUnitIdStr,
      unitPrice: chosenUnit ? chosenUnit.default_price : prev.unitPrice,
      isPriceOverride: false,
      priceOverrideReason: "",
    }));
  };

  const handlePriceChange = (key: string, nextPriceStr: string) => {
    const line = lines.find((l) => l.key === key);
    const units = line ? getUnitsForProduct(line.productId) : [];
    const chosenUnit = units.find(
      (u) => String(u.id) === (line?.productUnitId ?? ""),
    );
    const defaultPriceStr = chosenUnit?.default_price ?? "";
    const overridden =
      defaultPriceStr !== "" && nextPriceStr.trim() !== defaultPriceStr.trim();

    updateLine(key, (prev) => ({
      ...prev,
      unitPrice: nextPriceStr,
      isPriceOverride: overridden,
      priceOverrideReason: overridden ? prev.priceOverrideReason : "",
    }));
  };

  const previewLines = useMemo(
    () =>
      lines.map((line) => {
        const qty = toFiniteNumber(line.enteredQty);
        const price = toFiniteNumber(line.unitPrice);
        const subtotal = qty > 0 && price >= 0 ? qty * price : 0;
        return { ...line, previewSubtotal: subtotal };
      }),
    [lines],
  );

  const previewSaleTotal = useMemo(
    () => previewLines.reduce((acc, item) => acc + item.previewSubtotal, 0),
    [previewLines],
  );

  const handleSubmitSale = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (!openWorkdayId) {
      setFormError("An OPEN workday is required before recording a sale.");
      return;
    }

    const parsedCustomerId = Number(effectiveCustomerId);
    if (!Number.isInteger(parsedCustomerId) || parsedCustomerId <= 0) {
      setFormError("Please select an active customer.");
      return;
    }

    if (lines.length === 0) {
      setFormError("Please add at least one sale item.");
      return;
    }

    const payloadItems = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const pid = Number(l.productId);
      if (!Number.isInteger(pid) || pid <= 0) {
        setFormError(`Line ${i + 1}: Please select an active product.`);
        return;
      }
      const qtyNum = toFiniteNumber(l.enteredQty);
      if (qtyNum <= 0) {
        setFormError(`Line ${i + 1}: Quantity must be greater than 0.`);
        return;
      }
      const hasUnit = Boolean(l.productUnitId);
      const priceNum = toFiniteNumber(l.unitPrice);
      if (!hasUnit && l.unitPrice.trim() === "") {
        setFormError(
          `Line ${i + 1}: Unit price is required when no selling unit is selected.`,
        );
        return;
      }
      if (priceNum < 0) {
        setFormError(`Line ${i + 1}: Unit price cannot be negative.`);
        return;
      }
      if (l.isPriceOverride && !l.priceOverrideReason.trim()) {
        setFormError(
          `Line ${i + 1}: Please provide a reason for the negotiated price override.`,
        );
        return;
      }

      payloadItems.push({
        product_id: pid,
        product_unit_id: hasUnit ? Number(l.productUnitId) : null,
        entered_qty: l.enteredQty.trim(),
        ...(l.unitPrice.trim() !== ""
          ? { unit_price: l.unitPrice.trim() }
          : {}),
        is_price_override: l.isPriceOverride,
        price_override_reason: l.isPriceOverride
          ? l.priceOverrideReason.trim()
          : null,
      });
    }

    setSubmitting(true);
    try {
      const created = await createSale({
        workday_id: openWorkdayId,
        customer_id: parsedCustomerId,
        items: payloadItems,
        notes: notes.trim() ? notes.trim() : null,
      });
      setFormSuccess(
        `Sale #${created.sale.id} recorded (authoritative total: ${created.sale.total_amount} ETB).`,
      );
      setNotes("");
      setLines([
        createEmptyLine(activeProducts[0] ? String(activeProducts[0].id) : ""),
      ]);
      onSaleCreated?.(created.sale, created.items);
      refreshSales();
      await handleInspectSale(created.sale.id);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to record sale",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoidSelectedSale = async () => {
    if (!selectedSaleId) return;
    if (!voidReason.trim()) {
      setActionMessage("Please enter a void reason before voiding a sale.");
      return;
    }

    setVoidingSale(true);
    setActionMessage(null);
    try {
      const updated = await voidSale(selectedSaleId, voidReason.trim());
      setVoidReason("");
      setActionMessage(
        `Sale #${updated.sale.id} updated to ${updated.sale.sale_status}.`,
      );
      refreshSales();
      await handleInspectSale(updated.sale.id);
    } catch (err) {
      setActionMessage(
        err instanceof Error ? err.message : "Unable to void sale",
      );
    } finally {
      setVoidingSale(false);
    }
  };

  return (
    <section className="space-y-6 rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Sales Management
          </h2>
          <p className="text-xs text-slate-500">
            Record sales against an OPEN workday, inspect sale balances, and
            void unallocated sales. Display subtotals are indicative; backend
            totals are authoritative.
          </p>
        </div>
        <span className="rounded bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
          Open Workday: {openWorkdayId ? `#${openWorkdayId}` : "None"}
        </span>
      </div>

      <form onSubmit={handleSubmitSale} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Customer
            </label>
            <select
              value={effectiveCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm text-slate-900"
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
              Sale Notes (Optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="City / delivery reference"
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-slate-800">Sale Items</h3>
            <button
              type="button"
              onClick={() =>
                setLines((prev) => [
                  ...prev,
                  createEmptyLine(
                    activeProducts[0] ? String(activeProducts[0].id) : "",
                  ),
                ])
              }
              className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              + Add Item
            </button>
          </div>

          {previewLines.map((line, index) => {
            const units = getUnitsForProduct(line.productId);
            return (
              <div
                key={line.key}
                className="space-y-2 rounded border border-slate-200 bg-slate-50/60 p-3"
              >
                <div className="grid gap-3 sm:grid-cols-5">
                  <div>
                    <label className="block text-xs text-slate-600">
                      Product #{index + 1}
                    </label>
                    <select
                      value={line.productId}
                      onChange={(e) =>
                        handleProductChange(line.key, e.target.value)
                      }
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                    >
                      <option value="">Select product...</option>
                      {activeProducts.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-600">Unit</label>
                    <select
                      value={line.productUnitId}
                      onChange={(e) =>
                        handleUnitChange(line.key, e.target.value)
                      }
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                    >
                      <option value="">Base unit (explicit price)</option>
                      {units.map((u) => (
                        <option key={u.id} value={String(u.id)}>
                          {u.unit_name} (default {u.default_price})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-600">
                      Quantity
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={line.enteredQty}
                      onChange={(e) =>
                        updateLine(line.key, (prev) => ({
                          ...prev,
                          enteredQty: e.target.value,
                        }))
                      }
                      placeholder="0.000"
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-600">
                      Unit Price (ETB)
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={line.unitPrice}
                      onChange={(e) =>
                        handlePriceChange(line.key, e.target.value)
                      }
                      placeholder="0.00"
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                    />
                  </div>

                  <div className="flex items-end justify-between gap-2">
                    <div className="text-right">
                      <span className="block text-xs text-slate-500">
                        Subtotal (est.)
                      </span>
                      <span className="text-sm font-semibold text-slate-900">
                        {formatDisplayMoney(line.previewSubtotal)}
                      </span>
                    </div>
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setLines((prev) =>
                            prev.filter((item) => item.key !== line.key),
                          )
                        }
                        className="rounded border border-rose-200 px-2 py-1 text-xs text-rose-700 hover:bg-rose-50"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                {line.isPriceOverride && (
                  <div className="pt-1">
                    <label className="block text-xs font-medium text-amber-800">
                      Price Override Reason (Required for negotiated price)
                    </label>
                    <input
                      type="text"
                      value={line.priceOverrideReason}
                      onChange={(e) =>
                        updateLine(line.key, (prev) => ({
                          ...prev,
                          priceOverrideReason: e.target.value,
                        }))
                      }
                      placeholder="Reason for negotiated price override..."
                      className="mt-1 w-full rounded border border-amber-300 bg-amber-50/40 px-2.5 py-1.5 text-sm text-slate-900"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="text-sm font-semibold text-slate-900">
            Estimated Sale Total: {formatDisplayMoney(previewSaleTotal)}
          </div>
          <button
            type="submit"
            disabled={submitting || !openWorkdayId}
            className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {submitting ? "Recording Sale..." : "Record Sale"}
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
              Recorded Sales
            </h3>
            <button
              type="button"
              onClick={() => refreshSales()}
              className="text-xs font-medium text-slate-600 underline"
            >
              Refresh
            </button>
          </div>

          {listError && <p className="text-xs text-rose-700">{listError}</p>}
          {loadingSales ? (
            <p className="text-xs text-slate-500">Loading sales...</p>
          ) : sales.length === 0 ? (
            <p className="text-xs text-slate-500">No recorded sales found.</p>
          ) : (
            <div className="max-h-64 overflow-auto rounded border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Sale</th>
                    <th className="px-3 py-2">Customer</th>
                    <th className="px-3 py-2">Total</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sales.map((sale) => (
                    <tr
                      key={sale.id}
                      onClick={() => void handleInspectSale(sale.id)}
                      className={`cursor-pointer hover:bg-slate-50 ${
                        selectedSaleId === sale.id ? "bg-slate-100/80" : ""
                      }`}
                    >
                      <td className="px-3 py-2 font-medium">#{sale.id}</td>
                      <td className="px-3 py-2">#{sale.customer_id}</td>
                      <td className="px-3 py-2">{sale.total_amount} ETB</td>
                      <td className="px-3 py-2">{sale.sale_status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-3 rounded border border-slate-200 bg-slate-50/50 p-3">
          <h3 className="text-sm font-semibold text-slate-800">
            Sale Balance & Controlled Void
          </h3>

          {!selectedSaleId ? (
            <p className="text-xs text-slate-500">
              Select a sale from the list to inspect its balance and void
              options.
            </p>
          ) : loadingBalance ? (
            <p className="text-xs text-slate-500">Loading sale balance...</p>
          ) : balanceSummary ? (
            <div className="space-y-2 text-xs text-slate-700">
              <div className="grid grid-cols-2 gap-2 rounded border border-slate-200 bg-white p-2.5">
                <div>
                  <span className="text-slate-500">Sale ID:</span>{" "}
                  <strong>#{balanceSummary.sale_id}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Status:</span>{" "}
                  <strong>{balanceSummary.sale_status}</strong>
                </div>
                <div>
                  <span className="text-slate-500">Total Amount:</span>{" "}
                  <strong>{balanceSummary.total_amount} ETB</strong>
                </div>
                <div>
                  <span className="text-slate-500">Uncovered Paid:</span>{" "}
                  <strong>{balanceSummary.allocated_sale_paid} ETB</strong>
                </div>
                <div>
                  <span className="text-slate-500">Personal Covered:</span>{" "}
                  <strong>
                    {balanceSummary.active_personal_contributions} ETB
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">Remaining Uncovered:</span>{" "}
                  <strong>
                    {balanceSummary.remaining_uncovered_amount} ETB
                  </strong>
                </div>
              </div>

              {balanceSummary.sale_status === "RECORDED" && (
                <div className="space-y-2 pt-1">
                  <input
                    type="text"
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                    placeholder="Reason for voiding this sale..."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={voidingSale}
                    onClick={() => void handleVoidSelectedSale()}
                    className="rounded border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                  >
                    {voidingSale ? "Voiding..." : "Void Sale"}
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
