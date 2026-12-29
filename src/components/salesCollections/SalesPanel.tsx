import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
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
import {
  createCustomer,
  searchCustomers,
  type Customer,
} from "../../services/catalogService";

export interface SelectableCustomer {
  id: number;
  name: string;
  city?: string | null;
  phone?: string | null;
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
  onCustomerCreated?: (customer: SelectableCustomer) => void;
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

interface CustomerSearchState {
  query: string;
  items: SelectableCustomer[];
  error: string | null;
}

const SEARCH_DEBOUNCE_MS = 300;
const SEARCH_RESULT_LIMIT = 15;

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

function toSelectableCustomer(customer: Customer): SelectableCustomer {
  return {
    id: customer.id,
    name: customer.name,
    city: customer.city,
    phone: customer.phone,
    is_active: customer.is_active,
  };
}

export function SalesPanel({
  openWorkdayId,
  selectedWorkdayId,
  customers,
  products,
  onCustomerCreated,
  onSaleCreated,
}: SalesPanelProps) {
  const activeProducts = useMemo(
    () => products.filter((p) => p.is_active !== false),
    [products],
  );

  // Pinned customer selection: never auto-replaced by customers[0].
  const [selectedCustomer, setSelectedCustomer] =
    useState<SelectableCustomer | null>(null);
  const [customerSearch, setCustomerSearch] = useState<string>("");
  const [searchState, setSearchState] = useState<CustomerSearchState>({
    query: "",
    items: [],
    error: null,
  });
  const [pendingSearchQuery, setPendingSearchQuery] = useState<string | null>(
    null,
  );
  const [selectorOpen, setSelectorOpen] = useState(false);

  const selectorContainerRef = useRef<HTMLDivElement | null>(null);

  // Quick-create customer modal state inside selector
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerCity, setNewCustomerCity] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");
  const [newCustomerNotes, setNewCustomerNotes] = useState("");
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const [quickCreateError, setQuickCreateError] = useState<string | null>(null);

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

  const effectiveSelectedCustomer = useMemo<SelectableCustomer | null>(() => {
    if (!selectedCustomer) return null;
    const match = customers.find((c) => c.id === selectedCustomer.id);
    if (!match) return selectedCustomer;
    if (match.is_active === false) return null;
    return {
      ...selectedCustomer,
      name: match.name,
      city: match.city !== undefined ? match.city : selectedCustomer.city,
      phone: match.phone !== undefined ? match.phone : selectedCustomer.phone,
      is_active: match.is_active,
    };
  }, [customers, selectedCustomer]);

  // Close selector popover on outside click or Escape.
  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        selectorContainerRef.current &&
        !selectorContainerRef.current.contains(event.target as Node)
      ) {
        setSelectorOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (quickCreateOpen && !creatingCustomer) {
          setQuickCreateOpen(false);
          return;
        }
        setSelectorOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [quickCreateOpen, creatingCustomer]);

  const trimmedSearch = customerSearch.trim();

  // Debounced backend search; empty search never fetches the full directory.
  useEffect(() => {
    if (!trimmedSearch) {
      return;
    }

    let cancelled = false;

    const timer = window.setTimeout(() => {
      void searchCustomers({ q: trimmedSearch, limit: SEARCH_RESULT_LIMIT })
        .then((matches) => {
          if (cancelled) return;
          setSearchState({
            query: trimmedSearch,
            items: matches
              .filter((c) => c.is_active !== false)
              .map(toSelectableCustomer),
            error: null,
          });
        })
        .catch((err) => {
          if (cancelled) return;
          setSearchState({
            query: trimmedSearch,
            items: [],
            error:
              err instanceof Error ? err.message : "Failed to search customers",
          });
        })
        .finally(() => {
          if (!cancelled) {
            setPendingSearchQuery((prev) =>
              prev === trimmedSearch ? null : prev,
            );
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedSearch]);

  const isSearchingCustomers =
    trimmedSearch.length > 0 &&
    (pendingSearchQuery === trimmedSearch ||
      searchState.query !== trimmedSearch);
  const visibleSearchResults = trimmedSearch ? searchState.items : [];
  const visibleSearchError = trimmedSearch ? searchState.error : null;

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

  const handleSelectCustomer = (customer: SelectableCustomer) => {
    setSelectedCustomer(customer);
    setSelectorOpen(false);
    setFormError(null);
  };

  const handleClearSelectedCustomer = () => {
    setSelectedCustomer(null);
    setFormError(null);
  };

  const openQuickCreateModal = () => {
    setQuickCreateError(null);
    setNewCustomerName(customerSearch.trim());
    setNewCustomerCity("");
    setNewCustomerPhone("");
    setNewCustomerNotes("");
    setSelectorOpen(false);
    setQuickCreateOpen(true);
  };

  const handleQuickCreateSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setQuickCreateError(null);

    const trimmedName = newCustomerName.trim();
    const trimmedCity = newCustomerCity.trim();
    const trimmedPhone = newCustomerPhone.trim();
    const trimmedNotes = newCustomerNotes.trim();

    if (!trimmedName) {
      setQuickCreateError("Customer name is required.");
      return;
    }
    if (trimmedName.length > 150) {
      setQuickCreateError("Customer name must not exceed 150 characters.");
      return;
    }
    if (!trimmedCity) {
      setQuickCreateError("City is required.");
      return;
    }
    if (trimmedCity.length > 100) {
      setQuickCreateError("City must not exceed 100 characters.");
      return;
    }
    if (trimmedPhone.length > 32) {
      setQuickCreateError("Phone number must not exceed 32 characters.");
      return;
    }

    setCreatingCustomer(true);
    try {
      const created = await createCustomer({
        name: trimmedName,
        city: trimmedCity,
        phone: trimmedPhone ? trimmedPhone : null,
        notes: trimmedNotes ? trimmedNotes : null,
      });

      const selectable = toSelectableCustomer(created);
      setSelectedCustomer(selectable);
      setCustomerSearch(created.name);
      setPendingSearchQuery(created.name);
      setQuickCreateOpen(false);
      setFormError(null);
      onCustomerCreated?.(selectable);
    } catch (err) {
      setQuickCreateError(
        err instanceof Error ? err.message : "Unable to create customer.",
      );
    } finally {
      setCreatingCustomer(false);
    }
  };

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

    const parsedCustomerId = effectiveSelectedCustomer
      ? effectiveSelectedCustomer.id
      : NaN;
    if (!Number.isInteger(parsedCustomerId) || parsedCustomerId <= 0) {
      setFormError("Please search and select an active customer.");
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
    <section className="ks-surface-card space-y-6 rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b ks-border-subtle pb-3">
        <div>
          <h2 className="text-lg font-semibold ks-text-primary">
            Sales Management
          </h2>
          <p className="text-xs ks-text-muted">
            Record sales against an OPEN workday, inspect sale balances, and
            void unallocated sales. Display subtotals are indicative; backend
            totals are authoritative.
          </p>
        </div>
        <span className="ks-pill-neutral rounded-full px-2.5 py-1 text-xs font-medium">
          Open Workday: {openWorkdayId ? `#${openWorkdayId}` : "None"}
        </span>
      </div>

      <form onSubmit={handleSubmitSale} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div ref={selectorContainerRef} className="relative">
            <label
              htmlFor="sales-customer-search"
              className="block text-xs font-medium ks-text-secondary"
            >
              Customer
            </label>

            {effectiveSelectedCustomer && (
              <div
                style={nestedPanelStyle}
                className="mt-1 mb-1.5 flex items-center justify-between gap-2 border px-3 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-semibold ks-text-primary">
                    {effectiveSelectedCustomer.name}
                  </span>
                  <span className="ml-1.5 ks-text-muted">
                    #{effectiveSelectedCustomer.id}
                    {effectiveSelectedCustomer.city
                      ? ` · ${effectiveSelectedCustomer.city}`
                      : ""}
                    {effectiveSelectedCustomer.phone
                      ? ` · ${effectiveSelectedCustomer.phone}`
                      : ""}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleClearSelectedCustomer}
                  className="shrink-0 text-xs font-medium ks-text-secondary hover:ks-text-primary underline"
                >
                  Change
                </button>
              </div>
            )}

            <div className="flex gap-2">
              <input
                id="sales-customer-search"
                type="search"
                autoComplete="off"
                value={customerSearch}
                onFocus={() => setSelectorOpen(true)}
                onChange={(e) => {
                  const nextValue = e.target.value;
                  const nextTrimmed = nextValue.trim();
                  setCustomerSearch(nextValue);
                  setPendingSearchQuery(nextTrimmed || null);
                  setSelectorOpen(true);
                }}
                placeholder="Search customer by name, city, or phone..."
                style={fieldControlStyle}
                className="mt-1 w-full border px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={openQuickCreateModal}
                style={fieldControlStyle}
                className="mt-1 shrink-0 border px-3 py-2 text-xs font-medium ks-text-secondary hover:opacity-90"
              >
                + New
              </button>
            </div>

            {selectorOpen && (
              <div
                role="listbox"
                aria-label="Customer search results"
                style={fieldControlStyle}
                className="absolute z-30 mt-1 w-full overflow-hidden border shadow-lg"
              >
                {!trimmedSearch ? (
                  <div className="px-3 py-2.5 text-xs ks-text-muted">
                    Type at least 1 character to search customers by name, city,
                    or phone.
                  </div>
                ) : isSearchingCustomers ? (
                  <div className="px-3 py-2.5 text-xs ks-text-muted">
                    Searching customers...
                  </div>
                ) : visibleSearchError ? (
                  <div
                    style={{ color: "var(--danger)" }}
                    className="px-3 py-2.5 text-xs"
                  >
                    {visibleSearchError}
                  </div>
                ) : visibleSearchResults.length === 0 ? (
                  <div className="px-3 py-2.5 text-xs ks-text-muted">
                    No matching active customers for &ldquo;{trimmedSearch}
                    &rdquo;.
                  </div>
                ) : (
                  <ul className="max-h-56 divide-y ks-border-subtle overflow-y-auto">
                    {visibleSearchResults.map((customer) => {
                      const isSelected =
                        effectiveSelectedCustomer?.id === customer.id;
                      return (
                        <li key={customer.id}>
                          <button
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => handleSelectCustomer(customer)}
                            style={{
                              backgroundColor: isSelected
                                ? "var(--brand-soft)"
                                : "transparent",
                            }}
                            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-slate-500/10"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-semibold ks-text-primary">
                                {customer.name}
                              </p>
                              <p className="truncate ks-text-muted">
                                {customer.city || "No city"}
                                {customer.phone ? ` · ${customer.phone}` : ""}
                              </p>
                            </div>
                            <span className="shrink-0 ks-text-muted">
                              #{customer.id}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <div
                  style={nestedPanelStyle}
                  className="flex items-center justify-between border-t px-3 py-2 text-xs"
                >
                  <span className="ks-text-muted">Need a new account?</span>
                  <button
                    type="button"
                    onClick={openQuickCreateModal}
                    className="font-semibold text-emerald-700 hover:underline dark:text-emerald-300"
                  >
                    + Create New Customer
                  </button>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium ks-text-secondary">
              Sale Notes (Optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="City / delivery reference"
              style={fieldControlStyle}
              className="mt-1 w-full border px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium ks-text-primary">Sale Items</h3>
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
              style={fieldControlStyle}
              className="border px-2.5 py-1 text-xs font-medium ks-text-secondary"
            >
              + Add Item
            </button>
          </div>

          {previewLines.map((line, index) => {
            const units = getUnitsForProduct(line.productId);
            return (
              <div
                key={line.key}
                style={nestedPanelStyle}
                className="space-y-2 border p-3"
              >
                <div className="grid gap-3 sm:grid-cols-5">
                  <div>
                    <label className="block text-xs ks-text-secondary">
                      Product #{index + 1}
                    </label>
                    <select
                      value={line.productId}
                      onChange={(e) =>
                        handleProductChange(line.key, e.target.value)
                      }
                      style={fieldControlStyle}
                      className="mt-1 w-full border px-2.5 py-1.5 text-sm"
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
                    <label className="block text-xs ks-text-secondary">
                      Unit
                    </label>
                    <select
                      value={line.productUnitId}
                      onChange={(e) =>
                        handleUnitChange(line.key, e.target.value)
                      }
                      style={fieldControlStyle}
                      className="mt-1 w-full border px-2.5 py-1.5 text-sm"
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
                    <label className="block text-xs ks-text-secondary">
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
                      style={fieldControlStyle}
                      className="mt-1 w-full border px-2.5 py-1.5 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs ks-text-secondary">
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
                      style={fieldControlStyle}
                      className="mt-1 w-full border px-2.5 py-1.5 text-sm"
                    />
                  </div>

                  <div className="flex items-end justify-between gap-2">
                    <div className="text-right">
                      <span className="block text-xs ks-text-muted">
                        Subtotal (est.)
                      </span>
                      <span className="text-sm font-semibold ks-text-primary">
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
                        style={dangerActionButtonStyle}
                        className="border px-2 py-1 text-xs"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                {line.isPriceOverride && (
                  <div className="pt-1">
                    <label
                      style={{ color: "var(--warning)" }}
                      className="block text-xs font-medium"
                    >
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
                      style={{
                        ...fieldControlStyle,
                        borderColor:
                          "color-mix(in srgb, var(--warning) 45%, var(--border-color))",
                      }}
                      className="mt-1 w-full border px-2.5 py-1.5 text-sm"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t ks-border-subtle pt-3">
          <div className="text-sm font-semibold ks-text-primary">
            Estimated Sale Total: {formatDisplayMoney(previewSaleTotal)}
          </div>
          <button
            type="submit"
            disabled={submitting || !openWorkdayId}
            style={primaryActionButtonStyle}
            className="px-4 py-2 text-sm font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {submitting ? "Recording Sale..." : "Record Sale"}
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
              Recorded Sales
            </h3>
            <button
              type="button"
              onClick={() => refreshSales()}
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
          {loadingSales ? (
            <p className="text-xs ks-text-muted">Loading sales...</p>
          ) : sales.length === 0 ? (
            <p className="text-xs ks-text-muted">No recorded sales found.</p>
          ) : (
            <div
              style={{
                borderColor: "var(--border-color)",
                borderRadius: "var(--radius-control)",
              }}
              className="max-h-64 overflow-auto border"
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
                    <th className="px-3 py-2">Sale</th>
                    <th className="px-3 py-2">Customer</th>
                    <th className="px-3 py-2">Total</th>
                    <th className="px-3 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="ks-text-secondary">
                  {sales.map((sale) => {
                    const isSelected = selectedSaleId === sale.id;
                    return (
                      <tr
                        key={sale.id}
                        onClick={() => void handleInspectSale(sale.id)}
                        style={{
                          backgroundColor: isSelected
                            ? "var(--brand-soft)"
                            : "var(--surface)",
                          borderBottomColor: "var(--border-color)",
                        }}
                        className="cursor-pointer border-b last:border-b-0"
                      >
                        <td className="px-3 py-2 font-medium ks-text-primary">
                          #{sale.id}
                        </td>
                        <td className="px-3 py-2">#{sale.customer_id}</td>
                        <td className="px-3 py-2">{sale.total_amount} ETB</td>
                        <td className="px-3 py-2">{sale.sale_status}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div style={nestedPanelStyle} className="space-y-3 border p-3">
          <h3 className="text-sm font-semibold ks-text-primary">
            Sale Balance &amp; Controlled Void
          </h3>

          {!selectedSaleId ? (
            <p className="text-xs ks-text-muted">
              Select a sale from the list to inspect its balance and void
              options.
            </p>
          ) : loadingBalance ? (
            <p className="text-xs ks-text-muted">Loading sale balance...</p>
          ) : balanceSummary ? (
            <div className="space-y-2 text-xs ks-text-secondary">
              <div
                style={fieldControlStyle}
                className="grid grid-cols-2 gap-2 border p-2.5"
              >
                <div>
                  <span className="ks-text-muted">Sale ID:</span>{" "}
                  <strong className="ks-text-primary">
                    #{balanceSummary.sale_id}
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Status:</span>{" "}
                  <strong className="ks-text-primary">
                    {balanceSummary.sale_status}
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Total Amount:</span>{" "}
                  <strong className="ks-text-primary">
                    {balanceSummary.total_amount} ETB
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Uncovered Paid:</span>{" "}
                  <strong className="ks-text-primary">
                    {balanceSummary.allocated_sale_paid} ETB
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Personal Covered:</span>{" "}
                  <strong className="ks-text-primary">
                    {balanceSummary.active_personal_contributions} ETB
                  </strong>
                </div>
                <div>
                  <span className="ks-text-muted">Remaining Uncovered:</span>{" "}
                  <strong className="ks-text-primary">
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
                    style={fieldControlStyle}
                    className="w-full border px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={voidingSale}
                    onClick={() => void handleVoidSelectedSale()}
                    style={dangerActionButtonStyle}
                    className="border px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {voidingSale ? "Voiding..." : "Void Sale"}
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

      {quickCreateOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-create-customer-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="ks-surface-card w-full max-w-md rounded-2xl p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b ks-border-subtle pb-3">
              <div>
                <h3
                  id="quick-create-customer-title"
                  className="text-base font-bold ks-text-primary"
                >
                  Create New Customer
                </h3>
                <p className="mt-0.5 text-xs ks-text-muted">
                  Name and city are required. The new customer will be selected
                  immediately for this sale.
                </p>
              </div>
              <button
                type="button"
                disabled={creatingCustomer}
                onClick={() => setQuickCreateOpen(false)}
                aria-label="Close quick create customer modal"
                className="rounded-lg px-2 py-1 text-xs font-medium ks-text-muted hover:ks-text-primary"
              >
                Close
              </button>
            </div>

            <form
              onSubmit={(e) => void handleQuickCreateSubmit(e)}
              className="mt-4 space-y-3"
              noValidate
            >
              {quickCreateError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:border-red-500/40 dark:text-red-300"
                >
                  {quickCreateError}
                </div>
              )}

              <div>
                <label
                  htmlFor="quick-customer-name"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Customer Name <span className="text-red-500">*</span>
                </label>
                <input
                  id="quick-customer-name"
                  type="text"
                  maxLength={150}
                  required
                  disabled={creatingCustomer}
                  value={newCustomerName}
                  onChange={(e) => setNewCustomerName(e.target.value)}
                  placeholder="e.g. Abebe Hotel"
                  style={fieldControlStyle}
                  className="mt-1 w-full border px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="quick-customer-city"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  City <span className="text-red-500">*</span>
                </label>
                <input
                  id="quick-customer-city"
                  type="text"
                  maxLength={100}
                  required
                  disabled={creatingCustomer}
                  value={newCustomerCity}
                  onChange={(e) => setNewCustomerCity(e.target.value)}
                  placeholder="e.g. Sagure, Itayya, Addis Ababa"
                  style={fieldControlStyle}
                  className="mt-1 w-full border px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="quick-customer-phone"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Phone Number (Optional)
                </label>
                <input
                  id="quick-customer-phone"
                  type="tel"
                  maxLength={32}
                  disabled={creatingCustomer}
                  value={newCustomerPhone}
                  onChange={(e) => setNewCustomerPhone(e.target.value)}
                  placeholder="e.g. +251911223344"
                  style={fieldControlStyle}
                  className="mt-1 w-full border px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="quick-customer-notes"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Notes (Optional)
                </label>
                <textarea
                  id="quick-customer-notes"
                  rows={2}
                  disabled={creatingCustomer}
                  value={newCustomerNotes}
                  onChange={(e) => setNewCustomerNotes(e.target.value)}
                  placeholder="Delivery window or account notes"
                  style={fieldControlStyle}
                  className="mt-1 w-full border px-3 py-2 text-sm"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t ks-border-subtle pt-3">
                <button
                  type="button"
                  disabled={creatingCustomer}
                  onClick={() => setQuickCreateOpen(false)}
                  style={fieldControlStyle}
                  className="border px-3.5 py-2 text-xs font-medium ks-text-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCustomer}
                  style={primaryActionButtonStyle}
                  className="px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {creatingCustomer ? "Creating..." : "Create & Select"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
