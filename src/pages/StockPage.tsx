import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { ApiError } from "../lib/api";
import { getProducts, type Product } from "../services/catalogService";
import {
  getWorkdayMovements,
  getWorkdayReconciliation,
  recordPhysicalReturn,
  recordStockMovement,
  type ProductStockSummary,
  type StockMovement,
  type StockMovementDirection,
  type StockMovementType,
} from "../services/stockService";
import {
  getOpenWorkday,
  getWorkdays,
  type DailyWorkday,
} from "../services/workdayService";

type ActivityFilter = "all" | "active_only" | "no_activity";
type ReconciliationStatusFilter = "all" | "recorded" | "pending";

interface BannerMessage {
  type: "success" | "error";
  text: string;
}

const BUSINESS_TIMEZONE = "Africa/Addis_Ababa";

const dateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIMEZONE,
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

function formatTimestampAddisAbaba(
  isoTimestamp: string | null | undefined,
): string {
  if (!isoTimestamp) return "—";
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return isoTimestamp;
  }
  return `${dateTimeFormatter.format(parsed)} EAT`;
}

function formatMovementTypeLabel(type: StockMovementType): string {
  switch (type) {
    case "MORNING_LOAD":
      return "Morning Load";
    case "ADJUSTMENT_DAMAGED":
      return "Damaged Adjustment";
    case "ADJUSTMENT_LOST":
      return "Lost Adjustment";
    case "ADJUSTMENT_OTHER":
      return "Other Adjustment";
  }
}

function formatDirectionLabel(direction: StockMovementDirection): string {
  return direction === "IN" ? "IN" : "OUT";
}

function formatErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    return err.message.trim() || fallback;
  }
  return fallback;
}

function resolveMovementDirectionForType(
  movementType: StockMovementType,
  otherDirection: StockMovementDirection,
): StockMovementDirection {
  if (movementType === "MORNING_LOAD") {
    return "IN";
  }
  if (
    movementType === "ADJUSTMENT_DAMAGED" ||
    movementType === "ADJUSTMENT_LOST"
  ) {
    return "OUT";
  }
  return otherDirection;
}

function parseFiniteQuantityInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

export function StockPage() {
  const [openWorkday, setOpenWorkday] = useState<DailyWorkday | null>(null);
  const [workdayHistory, setWorkdayHistory] = useState<DailyWorkday[]>([]);
  const [selectedWorkdayId, setSelectedWorkdayId] = useState<number | null>(
    null,
  );

  const [activeProducts, setActiveProducts] = useState<Product[]>([]);
  const [stockSummary, setStockSummary] = useState<ProductStockSummary[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);

  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(true);
  const [isWorkdayDataLoading, setIsWorkdayDataLoading] =
    useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const [workdaysLoadError, setWorkdaysLoadError] = useState<string | null>(
    null,
  );
  const [stockLoadError, setStockLoadError] = useState<string | null>(null);
  const [productsNotice, setProductsNotice] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<BannerMessage | null>(
    null,
  );

  // Client-side filters for overview / reconciliation and movements
  const [productSearch, setProductSearch] = useState<string>("");
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>("all");
  const [reconciliationFilter, setReconciliationFilter] =
    useState<ReconciliationStatusFilter>("all");
  const [movementTypeFilter, setMovementTypeFilter] = useState<
    "all" | StockMovementType
  >("all");
  const [movementProductFilter, setMovementProductFilter] =
    useState<string>("all");

  // Step 3E.3 — Stock Movement Modal state
  const [movementModalOpen, setMovementModalOpen] = useState<boolean>(false);
  const [movementProductId, setMovementProductId] = useState<string>("");
  const [movementUnitSelection, setMovementUnitSelection] =
    useState<string>("BASE");
  const [movementType, setMovementType] =
    useState<StockMovementType>("MORNING_LOAD");
  const [otherAdjustmentDirection, setOtherAdjustmentDirection] =
    useState<StockMovementDirection>("IN");
  const [movementQtyInput, setMovementQtyInput] = useState<string>("");
  const [movementReasonInput, setMovementReasonInput] = useState<string>("");
  const [movementFormError, setMovementFormError] = useState<string | null>(
    null,
  );
  const [isSubmittingMovement, setIsSubmittingMovement] =
    useState<boolean>(false);

  // Step 3E.3 — Physical Return Reconciliation Modal state
  const [returnModalOpen, setReturnModalOpen] = useState<boolean>(false);
  const [returnProductId, setReturnProductId] = useState<string>("");
  const [returnUnitSelection, setReturnUnitSelection] =
    useState<string>("BASE");
  const [returnQtyInput, setReturnQtyInput] = useState<string>("");
  const [returnExplanationInput, setReturnExplanationInput] =
    useState<string>("");
  const [returnFormError, setReturnFormError] = useState<string | null>(null);
  const [isSubmittingReturn, setIsSubmittingReturn] = useState<boolean>(false);

  const movementProductSelectRef = useRef<HTMLSelectElement | null>(null);
  const returnProductSelectRef = useRef<HTMLSelectElement | null>(null);

  const loadWorkdayStockDetails = useCallback(
    async (workdayId: number, mode: "select" | "refresh") => {
      if (mode === "refresh") {
        setIsRefreshing(true);
      } else {
        setIsWorkdayDataLoading(true);
      }
      setStockLoadError(null);

      try {
        const [reconciliationRes, workdayMovements] = await Promise.all([
          getWorkdayReconciliation(workdayId),
          getWorkdayMovements(workdayId),
        ]);
        setStockSummary(reconciliationRes.summary);
        setMovements(workdayMovements);
      } catch (err) {
        setStockLoadError(
          formatErrorMessage(
            err,
            "Unable to load stock summary and movements for the selected workday.",
          ),
        );
      } finally {
        if (mode === "refresh") {
          setIsRefreshing(false);
        } else {
          setIsWorkdayDataLoading(false);
        }
      }
    },
    [],
  );

  const refreshWorkspace = useCallback(async () => {
    setIsRefreshing(true);
    setWorkdaysLoadError(null);
    setStockLoadError(null);
    setProductsNotice(null);

    try {
      const [currentOpen, recentWorkdays, catalogProducts] = await Promise.all([
        getOpenWorkday(),
        getWorkdays(30),
        getProducts(false).catch(() => null),
      ]);

      setOpenWorkday(currentOpen);
      setWorkdayHistory(recentWorkdays);

      if (catalogProducts) {
        setActiveProducts(catalogProducts);
      } else {
        setProductsNotice(
          "Active product catalog reference could not be refreshed; showing workday stock data.",
        );
      }

      const targetWorkdayId =
        selectedWorkdayId !== null
          ? selectedWorkdayId
          : (currentOpen?.id ?? recentWorkdays[0]?.id ?? null);

      if (targetWorkdayId !== null) {
        setSelectedWorkdayId(targetWorkdayId);
        const [reconciliationRes, workdayMovements] = await Promise.all([
          getWorkdayReconciliation(targetWorkdayId),
          getWorkdayMovements(targetWorkdayId),
        ]);
        setStockSummary(reconciliationRes.summary);
        setMovements(workdayMovements);
      } else {
        setStockSummary([]);
        setMovements([]);
      }
    } catch (err) {
      setWorkdaysLoadError(
        formatErrorMessage(
          err,
          "Unable to load workday records. Please try again.",
        ),
      );
    } finally {
      setIsRefreshing(false);
    }
  }, [selectedWorkdayId]);

  useEffect(() => {
    let isCancelled = false;

    async function loadInitial() {
      setIsInitialLoading(true);
      setWorkdaysLoadError(null);
      setStockLoadError(null);
      setProductsNotice(null);

      try {
        const [currentOpen, recentWorkdays, catalogProducts] =
          await Promise.all([
            getOpenWorkday(),
            getWorkdays(30),
            getProducts(false).catch(() => null),
          ]);

        if (isCancelled) return;

        setOpenWorkday(currentOpen);
        setWorkdayHistory(recentWorkdays);

        if (catalogProducts) {
          setActiveProducts(catalogProducts);
        } else {
          setProductsNotice(
            "Active product catalog reference could not be loaded; displaying backend stock records.",
          );
        }

        const initialWorkdayId =
          currentOpen?.id ?? recentWorkdays[0]?.id ?? null;
        setSelectedWorkdayId(initialWorkdayId);

        if (initialWorkdayId !== null) {
          try {
            const [reconciliationRes, workdayMovements] = await Promise.all([
              getWorkdayReconciliation(initialWorkdayId),
              getWorkdayMovements(initialWorkdayId),
            ]);
            if (!isCancelled) {
              setStockSummary(reconciliationRes.summary);
              setMovements(workdayMovements);
            }
          } catch (err) {
            if (!isCancelled) {
              setStockLoadError(
                formatErrorMessage(
                  err,
                  "Unable to load stock summary and movements for the selected workday.",
                ),
              );
            }
          }
        }
      } catch (err) {
        if (!isCancelled) {
          setWorkdaysLoadError(
            formatErrorMessage(
              err,
              "Unable to load workday list. Please try again.",
            ),
          );
        }
      } finally {
        if (!isCancelled) {
          setIsInitialLoading(false);
        }
      }
    }

    void loadInitial();

    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    if (movementModalOpen) {
      movementProductSelectRef.current?.focus();
    }
  }, [movementModalOpen]);

  useEffect(() => {
    if (returnModalOpen) {
      returnProductSelectRef.current?.focus();
    }
  }, [returnModalOpen]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (movementModalOpen && !isSubmittingMovement) {
        setMovementModalOpen(false);
        setMovementFormError(null);
        return;
      }
      if (returnModalOpen && !isSubmittingReturn) {
        setReturnModalOpen(false);
        setReturnFormError(null);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [
    movementModalOpen,
    isSubmittingMovement,
    returnModalOpen,
    isSubmittingReturn,
  ]);

  const selectableWorkdays = useMemo(() => {
    const byId = new Map<number, DailyWorkday>();
    if (openWorkday) {
      byId.set(openWorkday.id, openWorkday);
    }
    for (const wd of workdayHistory) {
      byId.set(wd.id, wd);
    }
    return Array.from(byId.values());
  }, [openWorkday, workdayHistory]);

  const closedWorkdays = useMemo(
    () => workdayHistory.filter((wd) => wd.status === "CLOSED"),
    [workdayHistory],
  );

  const selectedWorkday = useMemo(() => {
    if (selectedWorkdayId === null) return null;
    return selectableWorkdays.find((wd) => wd.id === selectedWorkdayId) ?? null;
  }, [selectableWorkdays, selectedWorkdayId]);

  const canRecordOnSelectedWorkday =
    openWorkday !== null &&
    selectedWorkday !== null &&
    selectedWorkday.status === "OPEN" &&
    selectedWorkday.id === openWorkday.id;

  const activeProductById = useMemo(() => {
    const map = new Map<number, Product>();
    for (const p of activeProducts) {
      map.set(p.id, p);
    }
    return map;
  }, [activeProducts]);

  const summaryByProductId = useMemo(() => {
    const map = new Map<number, ProductStockSummary>();
    for (const item of stockSummary) {
      map.set(item.product_id, item);
    }
    return map;
  }, [stockSummary]);

  // Products with recorded stock activity or reconciliation entries from backend
  const productsWithActivity = useMemo(
    () =>
      stockSummary.map((item) => ({
        kind: "with_activity" as const,
        product_id: item.product_id,
        product_name: item.product_name,
        category: activeProductById.get(item.product_id)?.category ?? null,
        base_unit_name: item.base_unit_name,
        isActiveInCatalog: activeProductById.has(item.product_id),
        summary: item,
      })),
    [stockSummary, activeProductById],
  );

  // Active catalog products absent from backend reconciliation response:
  // Do NOT interpret absence as zero stock; clearly mark as having no recorded stock activity.
  const inactiveOnWorkdayProducts = useMemo(
    () =>
      activeProducts
        .filter((p) => !summaryByProductId.has(p.id))
        .map((p) => ({
          kind: "no_activity" as const,
          product_id: p.id,
          product_name: p.name,
          category: p.category,
          base_unit_name: p.base_unit_name,
          isActiveInCatalog: true,
          summary: null,
        })),
    [activeProducts, summaryByProductId],
  );

  const combinedProductRows = useMemo(
    () => [...productsWithActivity, ...inactiveOnWorkdayProducts],
    [productsWithActivity, inactiveOnWorkdayProducts],
  );

  const filteredProductRows = useMemo(() => {
    const normalizedSearch = productSearch.trim().toLowerCase();

    return combinedProductRows.filter((row) => {
      if (activityFilter === "active_only" && row.kind !== "with_activity") {
        return false;
      }
      if (activityFilter === "no_activity" && row.kind !== "no_activity") {
        return false;
      }

      if (reconciliationFilter === "recorded") {
        if (!row.summary || row.summary.reconciliation === null) {
          return false;
        }
      } else if (reconciliationFilter === "pending") {
        if (!row.summary || row.summary.reconciliation !== null) {
          return false;
        }
      }

      if (normalizedSearch) {
        const matchesName = row.product_name
          .toLowerCase()
          .includes(normalizedSearch);
        const matchesCategory = row.category
          ? row.category.toLowerCase().includes(normalizedSearch)
          : false;
        const matchesUnit = row.base_unit_name
          .toLowerCase()
          .includes(normalizedSearch);
        if (!matchesName && !matchesCategory && !matchesUnit) {
          return false;
        }
      }

      return true;
    });
  }, [
    combinedProductRows,
    productSearch,
    activityFilter,
    reconciliationFilter,
  ]);

  const filteredMovements = useMemo(() => {
    return movements.filter((m) => {
      if (
        movementTypeFilter !== "all" &&
        m.movement_type !== movementTypeFilter
      ) {
        return false;
      }
      if (
        movementProductFilter !== "all" &&
        String(m.product_id) !== movementProductFilter
      ) {
        return false;
      }
      return true;
    });
  }, [movements, movementTypeFilter, movementProductFilter]);

  const movementProductOptions = useMemo(() => {
    const map = new Map<number, string>();
    for (const m of movements) {
      const label =
        m.product?.name ??
        summaryByProductId.get(m.product_id)?.product_name ??
        activeProductById.get(m.product_id)?.name ??
        `Product #${m.product_id}`;
      map.set(m.product_id, label);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [movements, summaryByProductId, activeProductById]);

  const selectedMovementProduct = useMemo(() => {
    const id = Number(movementProductId);
    if (!Number.isInteger(id) || id <= 0) return null;
    return activeProductById.get(id) ?? null;
  }, [activeProductById, movementProductId]);

  const selectedMovementActiveUnits = useMemo(
    () => (selectedMovementProduct?.units ?? []).filter((u) => u.is_active),
    [selectedMovementProduct],
  );

  const selectedReturnProduct = useMemo(() => {
    const id = Number(returnProductId);
    if (!Number.isInteger(id) || id <= 0) return null;
    return activeProductById.get(id) ?? null;
  }, [activeProductById, returnProductId]);

  const selectedReturnActiveUnits = useMemo(
    () => (selectedReturnProduct?.units ?? []).filter((u) => u.is_active),
    [selectedReturnProduct],
  );

  const selectedReturnSummary = useMemo(() => {
    if (!selectedReturnProduct) return null;
    return summaryByProductId.get(selectedReturnProduct.id) ?? null;
  }, [selectedReturnProduct, summaryByProductId]);

  const hasProductFilters =
    productSearch.trim() !== "" ||
    activityFilter !== "all" ||
    reconciliationFilter !== "all";

  const hasMovementFilters =
    movementTypeFilter !== "all" || movementProductFilter !== "all";

  function handleWorkdaySelectChange(nextIdRaw: string) {
    const nextId = Number(nextIdRaw);
    if (!Number.isInteger(nextId) || nextId <= 0) return;
    setSelectedWorkdayId(nextId);
    setMovementProductFilter("all");
    setMovementTypeFilter("all");
    void loadWorkdayStockDetails(nextId, "select");
  }

  function openMovementModal() {
    if (!canRecordOnSelectedWorkday || !openWorkday) {
      setBannerMessage({
        type: "error",
        text: "Stock movements can only be recorded on an OPEN workday.",
      });
      return;
    }
    const defaultProduct = activeProducts[0] ?? null;
    setMovementProductId(defaultProduct ? String(defaultProduct.id) : "");
    setMovementUnitSelection("BASE");
    setMovementType("MORNING_LOAD");
    setOtherAdjustmentDirection("IN");
    setMovementQtyInput("");
    setMovementReasonInput("");
    setMovementFormError(null);
    setMovementModalOpen(true);
  }

  function openReturnModal(preselectProductId?: number) {
    if (!canRecordOnSelectedWorkday || !openWorkday) {
      setBannerMessage({
        type: "error",
        text: "Physical return reconciliation can only be recorded on an OPEN workday.",
      });
      return;
    }

    const chosenProduct =
      (preselectProductId !== undefined
        ? activeProductById.get(preselectProductId)
        : undefined) ??
      activeProducts[0] ??
      null;

    const existingRecon = chosenProduct
      ? (summaryByProductId.get(chosenProduct.id)?.reconciliation ?? null)
      : null;

    setReturnProductId(chosenProduct ? String(chosenProduct.id) : "");
    setReturnUnitSelection("BASE");
    setReturnQtyInput(
      existingRecon ? existingRecon.physical_return_base_qty : "",
    );
    setReturnExplanationInput(existingRecon?.explanation ?? "");
    setReturnFormError(null);
    setReturnModalOpen(true);
  }

  async function refreshSelectedWorkdayAfterMutation(workdayId: number) {
    const [reconciliationRes, workdayMovements] = await Promise.all([
      getWorkdayReconciliation(workdayId),
      getWorkdayMovements(workdayId),
    ]);
    setStockSummary(reconciliationRes.summary);
    setMovements(workdayMovements);
  }

  async function handleMovementFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmittingMovement) return;

    if (!canRecordOnSelectedWorkday || !openWorkday) {
      setMovementFormError(
        "No OPEN workday is selected. Stock movements can only be recorded on an OPEN workday.",
      );
      return;
    }

    const productId = Number(movementProductId);
    if (!Number.isInteger(productId) || productId <= 0) {
      setMovementFormError("Please select an active product.");
      return;
    }

    const qtyNum = parseFiniteQuantityInput(movementQtyInput);
    if (qtyNum === null || qtyNum <= 0) {
      setMovementFormError("Quantity must be greater than zero.");
      return;
    }

    const resolvedDirection = resolveMovementDirectionForType(
      movementType,
      otherAdjustmentDirection,
    );

    const trimmedReason = movementReasonInput.trim();
    if (movementType !== "MORNING_LOAD" && !trimmedReason) {
      setMovementFormError(
        `A reason is required for ${formatMovementTypeLabel(movementType)}.`,
      );
      return;
    }

    let productUnitId: number | null = null;
    if (movementUnitSelection !== "BASE") {
      const parsedUnitId = Number(movementUnitSelection);
      if (!Number.isInteger(parsedUnitId) || parsedUnitId <= 0) {
        setMovementFormError("Please select a valid unit.");
        return;
      }
      productUnitId = parsedUnitId;
    }

    setMovementFormError(null);
    setIsSubmittingMovement(true);

    try {
      const created = await recordStockMovement({
        workday_id: openWorkday.id,
        product_id: productId,
        product_unit_id: productUnitId,
        movement_type: movementType,
        direction: resolvedDirection,
        entered_qty: movementQtyInput.trim(),
        reason: trimmedReason ? trimmedReason : null,
      });

      setMovementModalOpen(false);
      setBannerMessage({
        type: "success",
        text: `Recorded ${formatMovementTypeLabel(created.movement_type)} (${created.direction}) of ${created.entered_qty} for movement #${created.id} on workday ${openWorkday.work_date}.`,
      });
      await refreshSelectedWorkdayAfterMutation(openWorkday.id);
    } catch (err) {
      setMovementFormError(
        formatErrorMessage(
          err,
          "Unable to record stock movement. Please check your input and try again.",
        ),
      );
    } finally {
      setIsSubmittingMovement(false);
    }
  }

  async function handleReturnFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmittingReturn) return;

    if (!canRecordOnSelectedWorkday || !openWorkday) {
      setReturnFormError(
        "No OPEN workday is selected. Physical returns can only be recorded on an OPEN workday.",
      );
      return;
    }

    const productId = Number(returnProductId);
    if (!Number.isInteger(productId) || productId <= 0) {
      setReturnFormError("Please select a product.");
      return;
    }

    const qtyNum = parseFiniteQuantityInput(returnQtyInput);
    if (qtyNum === null || qtyNum < 0) {
      setReturnFormError(
        "Physical return quantity must be zero or a positive number.",
      );
      return;
    }

    let productUnitId: number | null = null;
    if (returnUnitSelection !== "BASE") {
      const parsedUnitId = Number(returnUnitSelection);
      if (!Number.isInteger(parsedUnitId) || parsedUnitId <= 0) {
        setReturnFormError("Please select a valid unit.");
        return;
      }
      productUnitId = parsedUnitId;
    }

    const trimmedExplanation = returnExplanationInput.trim();

    setReturnFormError(null);
    setIsSubmittingReturn(true);

    try {
      const savedRecon = await recordPhysicalReturn({
        workday_id: openWorkday.id,
        product_id: productId,
        product_unit_id: productUnitId,
        physical_return_entered_qty: returnQtyInput.trim(),
        explanation: trimmedExplanation ? trimmedExplanation : null,
      });

      setReturnModalOpen(false);
      setBannerMessage({
        type: "success",
        text: `Saved physical return reconciliation for product #${savedRecon.product_id} on workday ${openWorkday.work_date} (discrepancy: ${savedRecon.discrepancy_base_qty}).`,
      });
      await refreshSelectedWorkdayAfterMutation(openWorkday.id);
    } catch (err) {
      setReturnFormError(
        formatErrorMessage(
          err,
          "Unable to record physical return reconciliation. Please check your input and try again.",
        ),
      );
    } finally {
      setIsSubmittingReturn(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <section className="ks-surface-card flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg font-bold tracking-tight ks-text-primary sm:text-xl">
              Stock Management
            </h2>
            <span className="inline-flex items-center rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/25">
              {canRecordOnSelectedWorkday ? "OPEN Workday" : "Read-Only View"}
            </span>
          </div>
          <p className="mt-1 text-sm ks-text-muted">
            Inspect workday base-unit stock summaries, physical-return
            reconciliation records, and stock movement history, or record
            movements and returns on an open workday.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
          <button
            type="button"
            onClick={() => void refreshWorkspace()}
            disabled={
              isInitialLoading ||
              isWorkdayDataLoading ||
              isRefreshing ||
              isSubmittingMovement ||
              isSubmittingReturn
            }
            className="inline-flex items-center gap-2 rounded-xl border ks-border-subtle px-3.5 py-2.5 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
          >
            <svg
              className={`h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
              <path d="M21 3v5h-5" />
            </svg>
            <span>{isRefreshing ? "Refreshing..." : "Refresh"}</span>
          </button>

          {canRecordOnSelectedWorkday && (
            <>
              <button
                type="button"
                onClick={openMovementModal}
                disabled={isInitialLoading || isWorkdayDataLoading}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors"
              >
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 5v14" />
                  <path d="M5 12h14" />
                </svg>
                <span>Record Movement</span>
              </button>

              <button
                type="button"
                onClick={() => openReturnModal()}
                disabled={isInitialLoading || isWorkdayDataLoading}
                className="inline-flex items-center gap-2 rounded-xl border border-emerald-600/40 bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors"
              >
                <span>Record Physical Return</span>
              </button>
            </>
          )}
        </div>
      </section>

      {/* Action Status Banner */}
      {bannerMessage && (
        <div
          role={bannerMessage.type === "error" ? "alert" : "status"}
          className={`ks-surface-card flex items-center justify-between gap-3 rounded-2xl border-l-4 px-4 py-3 text-sm ${
            bannerMessage.type === "success"
              ? "border-l-emerald-500"
              : "border-l-red-500"
          }`}
        >
          <p
            className={
              bannerMessage.type === "success"
                ? "font-medium text-emerald-700 dark:text-emerald-300"
                : "font-medium text-red-600 dark:text-red-400"
            }
          >
            {bannerMessage.text}
          </p>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            aria-label="Dismiss message"
            className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium ks-text-muted hover:ks-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Optional Notice if Catalog Reference Had a Non-Fatal Fetch Issue */}
      {productsNotice && (
        <div
          role="status"
          className="ks-surface-card flex items-center justify-between gap-3 rounded-2xl border-l-4 border-l-amber-500 px-4 py-3 text-sm"
        >
          <p className="ks-text-secondary">{productsNotice}</p>
          <button
            type="button"
            onClick={() => setProductsNotice(null)}
            aria-label="Dismiss notice"
            className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium ks-text-muted hover:ks-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 1. Workday Selection & Status Banner */}
      <section aria-labelledby="stock-workday-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            id="stock-workday-heading"
            className="text-sm font-semibold uppercase tracking-wider ks-text-muted"
          >
            Selected Workday
          </h3>
          <span className="text-xs ks-text-muted">
            {openWorkday
              ? `Open workday: ${openWorkday.work_date} (#${openWorkday.id})`
              : "No workday currently OPEN"}
          </span>
        </div>

        <div className="ks-surface-card rounded-2xl p-5 sm:p-6">
          {isInitialLoading ? (
            <div className="flex flex-col items-center justify-center py-8 text-center">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent" />
              <p className="mt-3 text-sm font-medium ks-text-secondary">
                Loading workdays and stock records...
              </p>
            </div>
          ) : workdaysLoadError ? (
            <div role="alert" className="space-y-3">
              <p className="text-sm font-semibold text-red-600 dark:text-red-400">
                {workdaysLoadError}
              </p>
              <button
                type="button"
                onClick={() => void refreshWorkspace()}
                className="inline-flex items-center rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                Retry loading workdays
              </button>
            </div>
          ) : selectableWorkdays.length === 0 ? (
            <div className="space-y-1.5">
              <span className="ks-pill-neutral inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold">
                No Open Workday &middot; No History
              </span>
              <h4 className="text-base font-bold ks-text-primary">
                No workdays available to inspect
              </h4>
              <p className="text-sm ks-text-muted">
                No workday is currently open and no recent workdays exist in
                history. Open a workday in Workdays before viewing or recording
                daily stock activity.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {!openWorkday ? (
                <div
                  role="status"
                  className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200"
                >
                  <span className="font-semibold">
                    No workday is currently OPEN.
                  </span>{" "}
                  Stock movements and physical returns cannot be submitted while
                  no workday is open. You can inspect historical closed workdays
                  in read-only mode
                  {closedWorkdays.length > 0
                    ? ` (${closedWorkdays.length} closed workday${closedWorkdays.length === 1 ? "" : "s"} in recent history).`
                    : "."}
                </div>
              ) : (
                selectedWorkday &&
                selectedWorkday.status === "CLOSED" && (
                  <div
                    role="status"
                    className="rounded-xl border border-slate-500/25 bg-slate-500/10 px-4 py-3 text-xs leading-relaxed ks-text-secondary"
                  >
                    <span className="font-semibold ks-text-primary">
                      Viewing closed workday ({selectedWorkday.work_date}):
                    </span>{" "}
                    Historical closed workdays are read-only. Switch to the open
                    workday ({openWorkday.work_date}) to record stock movements
                    or physical returns.
                  </div>
                )
              )}

              <div className="flex flex-col justify-between gap-4 border-b ks-border-subtle pb-4 lg:flex-row lg:items-end">
                <div className="w-full max-w-md">
                  <label
                    htmlFor="stock-workday-select"
                    className="block text-xs font-semibold ks-text-secondary"
                  >
                    Select Workday (Open or Historical)
                  </label>
                  <select
                    id="stock-workday-select"
                    value={selectedWorkdayId ?? ""}
                    onChange={(e) => handleWorkdaySelectChange(e.target.value)}
                    disabled={isWorkdayDataLoading || isRefreshing}
                    className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2 text-sm font-medium ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  >
                    {selectableWorkdays.map((wd) => (
                      <option
                        key={wd.id}
                        value={wd.id}
                        className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {wd.work_date} — {wd.status} (#{wd.id})
                      </option>
                    ))}
                  </select>
                </div>

                {openWorkday && selectedWorkday?.id !== openWorkday.id && (
                  <button
                    type="button"
                    onClick={() =>
                      handleWorkdaySelectChange(String(openWorkday.id))
                    }
                    className="inline-flex items-center justify-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300"
                  >
                    Jump to Open Workday ({openWorkday.work_date})
                  </button>
                )}
              </div>

              {selectedWorkday && (
                <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border ks-border-subtle p-3.5">
                    <dt className="ks-text-muted">Workday Date</dt>
                    <dd className="mt-1 flex items-center gap-2 text-sm font-bold ks-text-primary">
                      <span>{selectedWorkday.work_date}</span>
                      <span className="text-xs font-medium ks-text-muted">
                        #{selectedWorkday.id}
                      </span>
                    </dd>
                  </div>

                  <div className="rounded-xl border ks-border-subtle p-3.5">
                    <dt className="ks-text-muted">Workday Status</dt>
                    <dd className="mt-1">
                      {selectedWorkday.status === "OPEN" ? (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          OPEN
                        </span>
                      ) : (
                        <span className="ks-pill-neutral inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold">
                          CLOSED (Read-Only)
                        </span>
                      )}
                    </dd>
                  </div>

                  <div className="rounded-xl border ks-border-subtle p-3.5">
                    <dt className="ks-text-muted">Opened At</dt>
                    <dd className="mt-1 text-xs font-semibold ks-text-primary">
                      {formatTimestampAddisAbaba(selectedWorkday.opened_at)}
                    </dd>
                  </div>

                  <div className="rounded-xl border ks-border-subtle p-3.5">
                    <dt className="ks-text-muted">Closed At</dt>
                    <dd className="mt-1 text-xs font-semibold ks-text-primary">
                      {selectedWorkday.closed_at
                        ? formatTimestampAddisAbaba(selectedWorkday.closed_at)
                        : "—"}
                    </dd>
                  </div>
                </dl>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Main Workday Stock & Reconciliation Views */}
      {selectedWorkdayId !== null && !workdaysLoadError && (
        <>
          {stockLoadError ? (
            <div
              role="alert"
              className="ks-surface-card rounded-2xl border-l-4 border-l-red-500 p-6"
            >
              <p className="text-sm font-semibold text-red-600 dark:text-red-400">
                {stockLoadError}
              </p>
              <button
                type="button"
                onClick={() =>
                  void loadWorkdayStockDetails(selectedWorkdayId, "select")
                }
                className="mt-4 inline-flex items-center rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                Retry loading stock data
              </button>
            </div>
          ) : isWorkdayDataLoading ? (
            <div className="ks-surface-card flex flex-col items-center justify-center rounded-2xl py-12 px-4 text-center">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent" />
              <p className="mt-3 text-sm font-medium ks-text-secondary">
                Loading stock summary, reconciliation, and movements...
              </p>
            </div>
          ) : (
            <>
              {/* 2. Stock Overview & 4. Reconciliation Overview */}
              <section
                aria-labelledby="stock-overview-heading"
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3
                      id="stock-overview-heading"
                      className="text-sm font-semibold uppercase tracking-wider ks-text-muted"
                    >
                      Stock &amp; Reconciliation Overview
                    </h3>
                  </div>
                  <span className="text-xs ks-text-muted">
                    {stockSummary.length} product
                    {stockSummary.length === 1 ? "" : "s"} with stock activity
                    &middot; {inactiveOnWorkdayProducts.length} active catalog
                    product{inactiveOnWorkdayProducts.length === 1 ? "" : "s"}{" "}
                    without recorded activity
                  </span>
                </div>

                {/* Note on sold_base_qty placeholder */}
                <div
                  role="note"
                  className="ks-surface-card rounded-2xl border-l-4 border-l-emerald-600 px-4 py-3 text-xs leading-relaxed ks-text-secondary"
                >
                  <span className="font-semibold ks-text-primary">
                    Sales milestone note:
                  </span>{" "}
                  Sold base quantities (
                  <code className="font-mono">sold_base_qty</code>) currently
                  reflect a <span className="font-semibold">0.000</span>{" "}
                  placeholder until the Sales milestone is connected. Products
                  absent from the reconciliation response are shown as having no
                  recorded stock activity for this workday rather than zero
                  stock.
                </div>

                {/* Filter Bar */}
                <div className="ks-surface-card rounded-2xl p-4 sm:p-5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12 lg:items-end">
                    <div className="lg:col-span-4">
                      <label
                        htmlFor="stock-product-search"
                        className="block text-xs font-medium ks-text-secondary"
                      >
                        Search product or unit
                      </label>
                      <input
                        id="stock-product-search"
                        type="search"
                        value={productSearch}
                        onChange={(e) => setProductSearch(e.target.value)}
                        placeholder="Filter by product, category, or base unit..."
                        className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                      />
                    </div>

                    <div className="lg:col-span-3">
                      <label
                        htmlFor="stock-activity-filter"
                        className="block text-xs font-medium ks-text-secondary"
                      >
                        Workday activity
                      </label>
                      <select
                        id="stock-activity-filter"
                        value={activityFilter}
                        onChange={(e) =>
                          setActivityFilter(e.target.value as ActivityFilter)
                        }
                        className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                      >
                        <option
                          value="all"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          All listed products
                        </option>
                        <option
                          value="active_only"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          With recorded activity
                        </option>
                        <option
                          value="no_activity"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          No activity recorded (Catalog)
                        </option>
                      </select>
                    </div>

                    <div className="lg:col-span-3">
                      <label
                        htmlFor="stock-reconciliation-filter"
                        className="block text-xs font-medium ks-text-secondary"
                      >
                        Reconciliation status
                      </label>
                      <select
                        id="stock-reconciliation-filter"
                        value={reconciliationFilter}
                        onChange={(e) =>
                          setReconciliationFilter(
                            e.target.value as ReconciliationStatusFilter,
                          )
                        }
                        className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                      >
                        <option
                          value="all"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          All statuses
                        </option>
                        <option
                          value="recorded"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          Recorded
                        </option>
                        <option
                          value="pending"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          Pending
                        </option>
                      </select>
                    </div>

                    <div className="lg:col-span-2 flex lg:justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setProductSearch("");
                          setActivityFilter("all");
                          setReconciliationFilter("all");
                        }}
                        disabled={!hasProductFilters}
                        className="w-full lg:w-auto rounded-xl border ks-border-subtle px-3.5 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        Clear filters
                      </button>
                    </div>
                  </div>
                </div>

                {/* Product Summary & Reconciliation Table / Cards */}
                <div className="ks-surface-card overflow-hidden rounded-2xl">
                  {combinedProductRows.length === 0 ? (
                    <div className="p-10 text-center">
                      <h4 className="text-base font-semibold ks-text-primary">
                        No stock activity or active products to display
                      </h4>
                      <p className="mt-1 text-sm ks-text-muted">
                        There are no stock reconciliation entries on this
                        workday and no active catalog products available.
                      </p>
                    </div>
                  ) : filteredProductRows.length === 0 ? (
                    <div className="p-10 text-center">
                      <h4 className="text-base font-semibold ks-text-primary">
                        No matching products
                      </h4>
                      <p className="mt-1 text-sm ks-text-muted">
                        No products match the current search or filter
                        selection.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setProductSearch("");
                          setActivityFilter("all");
                          setReconciliationFilter("all");
                        }}
                        className="mt-4 inline-flex items-center rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10"
                      >
                        Clear filters
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Desktop Table */}
                      <div className="hidden overflow-x-auto xl:block">
                        <table className="min-w-full divide-y ks-border-subtle text-left text-xs">
                          <thead>
                            <tr className="border-b ks-border-subtle text-[11px] font-semibold uppercase tracking-wider ks-text-muted">
                              <th scope="col" className="px-4 py-3.5">
                                Product &amp; Base Unit
                              </th>
                              <th scope="col" className="px-3 py-3.5">
                                Loaded
                              </th>
                              <th scope="col" className="px-3 py-3.5">
                                Sold (Placeholder)
                              </th>
                              <th scope="col" className="px-3 py-3.5">
                                Approved Losses
                              </th>
                              <th scope="col" className="px-3 py-3.5">
                                Approved Gains
                              </th>
                              <th scope="col" className="px-3 py-3.5">
                                Net Adjusted
                              </th>
                              <th scope="col" className="px-3 py-3.5">
                                Expected Return
                              </th>
                              <th scope="col" className="px-3 py-3.5">
                                Physical Return
                              </th>
                              <th scope="col" className="px-3 py-3.5">
                                Discrepancy
                              </th>
                              <th scope="col" className="px-3 py-3.5">
                                Reconciliation
                              </th>
                              <th scope="col" className="px-4 py-3.5">
                                Explanation
                              </th>
                              {canRecordOnSelectedWorkday && (
                                <th
                                  scope="col"
                                  className="px-4 py-3.5 text-right"
                                >
                                  Action
                                </th>
                              )}
                            </tr>
                          </thead>
                          <tbody className="divide-y ks-border-subtle">
                            {filteredProductRows.map((row) => {
                              if (!row.summary) {
                                return (
                                  <tr
                                    key={`catalog-${row.product_id}`}
                                    className="transition-colors hover:bg-slate-500/5"
                                  >
                                    <td className="px-4 py-3.5">
                                      <div className="font-semibold text-sm ks-text-primary">
                                        {row.product_name}
                                      </div>
                                      <div className="text-[11px] ks-text-muted">
                                        Base unit: {row.base_unit_name}
                                        {row.category
                                          ? ` · ${row.category}`
                                          : ""}
                                      </div>
                                    </td>
                                    <td
                                      colSpan={6}
                                      className="px-3 py-3.5 ks-text-muted"
                                    >
                                      No stock activity recorded on this workday
                                      (not present in reconciliation summary;
                                      not treated as zero stock).
                                    </td>
                                    <td className="px-3 py-3.5 ks-text-muted">
                                      —
                                    </td>
                                    <td className="px-3 py-3.5 ks-text-muted">
                                      —
                                    </td>
                                    <td className="px-3 py-3.5">
                                      <span className="ks-pill-neutral inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold">
                                        No Activity Recorded
                                      </span>
                                    </td>
                                    <td className="px-4 py-3.5 ks-text-muted">
                                      —
                                    </td>
                                    {canRecordOnSelectedWorkday && (
                                      <td className="px-4 py-3.5 text-right">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            openReturnModal(row.product_id)
                                          }
                                          className="rounded-lg border ks-border-subtle px-2.5 py-1 text-[11px] font-semibold ks-text-primary hover:bg-emerald-500/10"
                                        >
                                          Record Return
                                        </button>
                                      </td>
                                    )}
                                  </tr>
                                );
                              }

                              const s = row.summary;
                              const recon = s.reconciliation;
                              const isRecorded = recon !== null;

                              return (
                                <tr
                                  key={`summary-${s.product_id}`}
                                  className="transition-colors hover:bg-slate-500/5"
                                >
                                  <td className="px-4 py-3.5">
                                    <div className="font-semibold text-sm ks-text-primary">
                                      {s.product_name}
                                    </div>
                                    <div className="text-[11px] ks-text-muted">
                                      Base unit: {s.base_unit_name}
                                      {row.category ? ` · ${row.category}` : ""}
                                    </div>
                                  </td>
                                  <td className="px-3 py-3.5 font-mono font-semibold ks-text-primary">
                                    {s.loaded_base_qty}
                                  </td>
                                  <td className="px-3 py-3.5 font-mono ks-text-secondary">
                                    {s.sold_base_qty}
                                  </td>
                                  <td className="px-3 py-3.5 font-mono ks-text-secondary">
                                    {s.approved_losses_base_qty}
                                  </td>
                                  <td className="px-3 py-3.5 font-mono ks-text-secondary">
                                    {s.approved_gains_base_qty}
                                  </td>
                                  <td className="px-3 py-3.5 font-mono font-medium ks-text-primary">
                                    {s.net_adjusted_base_qty}
                                  </td>
                                  <td className="px-3 py-3.5 font-mono font-semibold ks-text-primary">
                                    {s.expected_return_base_qty}
                                  </td>
                                  <td className="px-3 py-3.5 font-mono ks-text-primary">
                                    {recon
                                      ? recon.physical_return_base_qty
                                      : "—"}
                                  </td>
                                  <td className="px-3 py-3.5 font-mono ks-text-primary">
                                    {recon ? recon.discrepancy_base_qty : "—"}
                                  </td>
                                  <td className="px-3 py-3.5">
                                    {isRecorded ? (
                                      <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                        Recorded
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                                        Pending
                                      </span>
                                    )}
                                  </td>
                                  <td className="max-w-xs px-4 py-3.5 ks-text-secondary">
                                    {recon?.explanation ? (
                                      <span
                                        className="line-clamp-2"
                                        title={recon.explanation}
                                      >
                                        {recon.explanation}
                                      </span>
                                    ) : (
                                      <span className="italic ks-text-muted">
                                        —
                                      </span>
                                    )}
                                  </td>
                                  {canRecordOnSelectedWorkday && (
                                    <td className="px-4 py-3.5 text-right">
                                      {row.isActiveInCatalog ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            openReturnModal(s.product_id)
                                          }
                                          className="rounded-lg border ks-border-subtle px-2.5 py-1 text-[11px] font-semibold ks-text-primary hover:bg-emerald-500/10"
                                        >
                                          {recon
                                            ? "Update Return"
                                            : "Record Return"}
                                        </button>
                                      ) : (
                                        <span className="text-[11px] ks-text-muted">
                                          Inactive
                                        </span>
                                      )}
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Mobile & Tablet / Medium Cards */}
                      <div className="divide-y ks-border-subtle xl:hidden">
                        {filteredProductRows.map((row) => {
                          if (!row.summary) {
                            return (
                              <article
                                key={`card-catalog-${row.product_id}`}
                                className="space-y-2.5 p-4 sm:p-5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <h4 className="text-sm font-bold ks-text-primary">
                                      {row.product_name}
                                    </h4>
                                    <p className="text-xs ks-text-muted">
                                      Base unit: {row.base_unit_name}
                                      {row.category ? ` · ${row.category}` : ""}
                                    </p>
                                  </div>
                                  <span className="ks-pill-neutral shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold">
                                    No Activity Recorded
                                  </span>
                                </div>
                                <p className="text-xs ks-text-muted">
                                  No stock activity recorded on this workday
                                  (absent from reconciliation summary; not
                                  interpreted as zero stock).
                                </p>
                                {canRecordOnSelectedWorkday && (
                                  <div className="pt-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openReturnModal(row.product_id)
                                      }
                                      className="rounded-lg border ks-border-subtle px-3 py-1.5 text-xs font-semibold ks-text-primary hover:bg-emerald-500/10"
                                    >
                                      Record Return
                                    </button>
                                  </div>
                                )}
                              </article>
                            );
                          }

                          const s = row.summary;
                          const recon = s.reconciliation;

                          return (
                            <article
                              key={`card-summary-${s.product_id}`}
                              className="space-y-3 p-4 sm:p-5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <h4 className="text-sm font-bold ks-text-primary">
                                    {s.product_name}
                                  </h4>
                                  <p className="text-xs ks-text-muted">
                                    Base unit: {s.base_unit_name}
                                    {row.category ? ` · ${row.category}` : ""}
                                  </p>
                                </div>
                                {recon ? (
                                  <span className="shrink-0 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                    Recorded
                                  </span>
                                ) : (
                                  <span className="shrink-0 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                                    Pending
                                  </span>
                                )}
                              </div>

                              <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                                <div className="rounded-lg border ks-border-subtle p-2.5">
                                  <dt className="ks-text-muted">Loaded</dt>
                                  <dd className="mt-0.5 font-mono font-semibold ks-text-primary">
                                    {s.loaded_base_qty}
                                  </dd>
                                </div>
                                <div className="rounded-lg border ks-border-subtle p-2.5">
                                  <dt className="ks-text-muted">
                                    Sold (Placeholder)
                                  </dt>
                                  <dd className="mt-0.5 font-mono ks-text-secondary">
                                    {s.sold_base_qty}
                                  </dd>
                                </div>
                                <div className="rounded-lg border ks-border-subtle p-2.5">
                                  <dt className="ks-text-muted">
                                    Approved Losses
                                  </dt>
                                  <dd className="mt-0.5 font-mono ks-text-secondary">
                                    {s.approved_losses_base_qty}
                                  </dd>
                                </div>
                                <div className="rounded-lg border ks-border-subtle p-2.5">
                                  <dt className="ks-text-muted">
                                    Approved Gains
                                  </dt>
                                  <dd className="mt-0.5 font-mono ks-text-secondary">
                                    {s.approved_gains_base_qty}
                                  </dd>
                                </div>
                                <div className="rounded-lg border ks-border-subtle p-2.5">
                                  <dt className="ks-text-muted">
                                    Net Adjusted
                                  </dt>
                                  <dd className="mt-0.5 font-mono font-medium ks-text-primary">
                                    {s.net_adjusted_base_qty}
                                  </dd>
                                </div>
                                <div className="rounded-lg border ks-border-subtle p-2.5">
                                  <dt className="ks-text-muted">
                                    Expected Return
                                  </dt>
                                  <dd className="mt-0.5 font-mono font-semibold ks-text-primary">
                                    {s.expected_return_base_qty}
                                  </dd>
                                </div>
                                <div className="rounded-lg border ks-border-subtle p-2.5">
                                  <dt className="ks-text-muted">
                                    Physical Return
                                  </dt>
                                  <dd className="mt-0.5 font-mono ks-text-primary">
                                    {recon
                                      ? recon.physical_return_base_qty
                                      : "—"}
                                  </dd>
                                </div>
                                <div className="rounded-lg border ks-border-subtle p-2.5">
                                  <dt className="ks-text-muted">Discrepancy</dt>
                                  <dd className="mt-0.5 font-mono ks-text-primary">
                                    {recon ? recon.discrepancy_base_qty : "—"}
                                  </dd>
                                </div>
                                <div className="col-span-2 rounded-lg border ks-border-subtle p-2.5 sm:col-span-1">
                                  <dt className="ks-text-muted">Explanation</dt>
                                  <dd className="mt-0.5 ks-text-secondary">
                                    {recon?.explanation ?? "—"}
                                  </dd>
                                </div>
                              </dl>

                              {canRecordOnSelectedWorkday &&
                                row.isActiveInCatalog && (
                                  <div className="pt-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openReturnModal(s.product_id)
                                      }
                                      className="rounded-lg border ks-border-subtle px-3 py-1.5 text-xs font-semibold ks-text-primary hover:bg-emerald-500/10"
                                    >
                                      {recon
                                        ? "Update Return"
                                        : "Record Return"}
                                    </button>
                                  </div>
                                )}
                            </article>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              </section>

              {/* 5. Movement History Section */}
              <section
                aria-labelledby="stock-movements-heading"
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3
                    id="stock-movements-heading"
                    className="text-sm font-semibold uppercase tracking-wider ks-text-muted"
                  >
                    Stock Movement History
                  </h3>
                  <span className="text-xs ks-text-muted">
                    {filteredMovements.length} of {movements.length} movement
                    {movements.length === 1 ? "" : "s"}
                  </span>
                </div>

                {/* Movement Filters */}
                <div className="ks-surface-card rounded-2xl p-4 sm:p-5">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                    <div className="sm:col-span-5">
                      <label
                        htmlFor="movement-product-filter"
                        className="block text-xs font-medium ks-text-secondary"
                      >
                        Product
                      </label>
                      <select
                        id="movement-product-filter"
                        value={movementProductFilter}
                        onChange={(e) =>
                          setMovementProductFilter(e.target.value)
                        }
                        className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                      >
                        <option
                          value="all"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          All products with movements
                        </option>
                        {movementProductOptions.map(([prodId, prodLabel]) => (
                          <option
                            key={prodId}
                            value={String(prodId)}
                            className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                          >
                            {prodLabel}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-4">
                      <label
                        htmlFor="movement-type-filter"
                        className="block text-xs font-medium ks-text-secondary"
                      >
                        Movement type
                      </label>
                      <select
                        id="movement-type-filter"
                        value={movementTypeFilter}
                        onChange={(e) =>
                          setMovementTypeFilter(
                            e.target.value as "all" | StockMovementType,
                          )
                        }
                        className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                      >
                        <option
                          value="all"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          All movement types
                        </option>
                        <option
                          value="MORNING_LOAD"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          Morning Load
                        </option>
                        <option
                          value="ADJUSTMENT_DAMAGED"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          Damaged Adjustment
                        </option>
                        <option
                          value="ADJUSTMENT_LOST"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          Lost Adjustment
                        </option>
                        <option
                          value="ADJUSTMENT_OTHER"
                          className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                        >
                          Other Adjustment
                        </option>
                      </select>
                    </div>

                    <div className="sm:col-span-3 flex sm:justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setMovementTypeFilter("all");
                          setMovementProductFilter("all");
                        }}
                        disabled={!hasMovementFilters}
                        className="w-full sm:w-auto rounded-xl border ks-border-subtle px-3.5 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        Clear filters
                      </button>
                    </div>
                  </div>
                </div>

                {/* Movements Table / Cards */}
                <div className="ks-surface-card overflow-hidden rounded-2xl">
                  {movements.length === 0 ? (
                    <div className="p-10 text-center">
                      <h4 className="text-base font-semibold ks-text-primary">
                        No stock movements recorded on this workday
                      </h4>
                      <p className="mt-1 text-sm ks-text-muted">
                        No morning loads or stock adjustments have been recorded
                        for the selected workday.
                      </p>
                    </div>
                  ) : filteredMovements.length === 0 ? (
                    <div className="p-10 text-center">
                      <h4 className="text-base font-semibold ks-text-primary">
                        No matching stock movements
                      </h4>
                      <p className="mt-1 text-sm ks-text-muted">
                        No movements match the selected product or movement type
                        filter.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setMovementTypeFilter("all");
                          setMovementProductFilter("all");
                        }}
                        className="mt-4 inline-flex items-center rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10"
                      >
                        Clear filters
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Desktop Table */}
                      <div className="hidden overflow-x-auto lg:block">
                        <table className="min-w-full divide-y ks-border-subtle text-left text-sm">
                          <thead>
                            <tr className="border-b ks-border-subtle text-xs font-semibold uppercase tracking-wider ks-text-muted">
                              <th scope="col" className="px-5 py-3.5">
                                Product
                              </th>
                              <th scope="col" className="px-4 py-3.5">
                                Movement Type
                              </th>
                              <th scope="col" className="px-4 py-3.5">
                                Direction
                              </th>
                              <th scope="col" className="px-4 py-3.5">
                                Entered Qty &amp; Unit
                              </th>
                              <th scope="col" className="px-4 py-3.5">
                                Base Qty
                              </th>
                              <th scope="col" className="px-4 py-3.5">
                                Reason
                              </th>
                              <th scope="col" className="px-5 py-3.5">
                                Recorded At
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y ks-border-subtle">
                            {filteredMovements.map((m) => {
                              const productName =
                                m.product?.name ??
                                summaryByProductId.get(m.product_id)
                                  ?.product_name ??
                                activeProductById.get(m.product_id)?.name ??
                                `Product #${m.product_id}`;
                              const baseUnitName =
                                m.product?.base_unit_name ??
                                summaryByProductId.get(m.product_id)
                                  ?.base_unit_name ??
                                activeProductById.get(m.product_id)
                                  ?.base_unit_name ??
                                "";
                              const unitLabel =
                                m.productUnit?.unit_name ?? baseUnitName;

                              return (
                                <tr
                                  key={m.id}
                                  className="transition-colors hover:bg-slate-500/5"
                                >
                                  <td className="px-5 py-3.5">
                                    <div className="font-semibold ks-text-primary">
                                      {productName}
                                    </div>
                                    <div className="text-xs ks-text-muted">
                                      Movement #{m.id}
                                    </div>
                                  </td>
                                  <td className="px-4 py-3.5 text-xs font-medium ks-text-primary">
                                    {formatMovementTypeLabel(m.movement_type)}
                                  </td>
                                  <td className="px-4 py-3.5">
                                    <span
                                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                        m.direction === "IN"
                                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                          : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                                      }`}
                                    >
                                      {formatDirectionLabel(m.direction)}
                                    </span>
                                  </td>
                                  <td className="px-4 py-3.5 font-mono text-xs ks-text-primary">
                                    {m.entered_qty}
                                    {unitLabel ? ` ${unitLabel}` : ""}
                                  </td>
                                  <td className="px-4 py-3.5 font-mono text-xs font-semibold ks-text-primary">
                                    {m.base_qty}
                                    {baseUnitName ? ` ${baseUnitName}` : ""}
                                  </td>
                                  <td className="max-w-xs px-4 py-3.5 text-xs ks-text-secondary">
                                    {m.reason ? (
                                      <span
                                        className="line-clamp-2"
                                        title={m.reason}
                                      >
                                        {m.reason}
                                      </span>
                                    ) : (
                                      <span className="italic ks-text-muted">
                                        —
                                      </span>
                                    )}
                                  </td>
                                  <td className="px-5 py-3.5 text-xs ks-text-secondary">
                                    {formatTimestampAddisAbaba(m.recorded_at)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {/* Mobile & Tablet Cards */}
                      <div className="divide-y ks-border-subtle lg:hidden">
                        {filteredMovements.map((m) => {
                          const productName =
                            m.product?.name ??
                            summaryByProductId.get(m.product_id)
                              ?.product_name ??
                            activeProductById.get(m.product_id)?.name ??
                            `Product #${m.product_id}`;
                          const baseUnitName =
                            m.product?.base_unit_name ??
                            summaryByProductId.get(m.product_id)
                              ?.base_unit_name ??
                            activeProductById.get(m.product_id)
                              ?.base_unit_name ??
                            "";
                          const unitLabel =
                            m.productUnit?.unit_name ?? baseUnitName;

                          return (
                            <article
                              key={`card-mov-${m.id}`}
                              className="space-y-2.5 p-4 sm:p-5"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <h4 className="text-sm font-bold ks-text-primary">
                                    {productName}
                                  </h4>
                                  <p className="text-xs ks-text-muted">
                                    {formatMovementTypeLabel(m.movement_type)}{" "}
                                    &middot; Movement #{m.id}
                                  </p>
                                </div>
                                <span
                                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                                    m.direction === "IN"
                                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                      : "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                                  }`}
                                >
                                  {formatDirectionLabel(m.direction)}
                                </span>
                              </div>

                              <dl className="space-y-1 text-xs">
                                <div className="flex justify-between gap-2">
                                  <dt className="ks-text-muted">
                                    Entered Qty:
                                  </dt>
                                  <dd className="font-mono font-medium ks-text-primary">
                                    {m.entered_qty}
                                    {unitLabel ? ` ${unitLabel}` : ""}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <dt className="ks-text-muted">Base Qty:</dt>
                                  <dd className="font-mono font-semibold ks-text-primary">
                                    {m.base_qty}
                                    {baseUnitName ? ` ${baseUnitName}` : ""}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <dt className="ks-text-muted">
                                    Recorded At:
                                  </dt>
                                  <dd className="font-medium ks-text-secondary">
                                    {formatTimestampAddisAbaba(m.recorded_at)}
                                  </dd>
                                </div>
                                {m.reason && (
                                  <div className="pt-1">
                                    <dt className="ks-text-muted">Reason:</dt>
                                    <dd className="mt-0.5 ks-text-secondary">
                                      {m.reason}
                                    </dd>
                                  </div>
                                )}
                              </dl>
                            </article>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              </section>
            </>
          )}
        </>
      )}

      {/* Step 3E.3 — Record Stock Movement Modal (OPEN workday only) */}
      {movementModalOpen && canRecordOnSelectedWorkday && openWorkday && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="record-movement-modal-title"
        >
          <div className="ks-surface-card max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b ks-border-subtle pb-4">
              <div>
                <h3
                  id="record-movement-modal-title"
                  className="text-base font-bold ks-text-primary"
                >
                  Record Stock Movement
                </h3>
                <p className="mt-0.5 text-xs ks-text-muted">
                  Workday {openWorkday.work_date} (#{openWorkday.id}) &middot;
                  Base-unit conversion is handled by the server.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMovementModalOpen(false);
                  setMovementFormError(null);
                }}
                disabled={isSubmittingMovement}
                aria-label="Close record movement dialog"
                className="rounded-lg p-1.5 ks-text-muted hover:bg-slate-500/10 hover:ks-text-primary"
              >
                <svg
                  className="h-5 w-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>

            <form
              className="mt-5 space-y-4"
              onSubmit={(e) => void handleMovementFormSubmit(e)}
              noValidate
            >
              {movementFormError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 bg-red-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-red-700 dark:border-red-500/40 dark:text-red-300"
                >
                  {movementFormError}
                </div>
              )}

              <div>
                <label
                  htmlFor="movement-form-product"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Active Product <span className="text-red-500">*</span>
                </label>
                <select
                  ref={movementProductSelectRef}
                  id="movement-form-product"
                  value={movementProductId}
                  disabled={isSubmittingMovement || activeProducts.length === 0}
                  onChange={(e) => {
                    setMovementProductId(e.target.value);
                    setMovementUnitSelection("BASE");
                  }}
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                >
                  {activeProducts.length === 0 ? (
                    <option
                      value=""
                      className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                    >
                      No active products available
                    </option>
                  ) : (
                    activeProducts.map((product) => (
                      <option
                        key={product.id}
                        value={product.id}
                        className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {product.name} ({product.base_unit_name})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="movement-form-type"
                    className="block text-xs font-semibold ks-text-secondary"
                  >
                    Movement Type <span className="text-red-500">*</span>
                  </label>
                  <select
                    id="movement-form-type"
                    value={movementType}
                    disabled={isSubmittingMovement}
                    onChange={(e) =>
                      setMovementType(e.target.value as StockMovementType)
                    }
                    className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  >
                    <option
                      value="MORNING_LOAD"
                      className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                    >
                      Morning Load (IN)
                    </option>
                    <option
                      value="ADJUSTMENT_DAMAGED"
                      className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                    >
                      Damaged Adjustment (OUT)
                    </option>
                    <option
                      value="ADJUSTMENT_LOST"
                      className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                    >
                      Lost Adjustment (OUT)
                    </option>
                    <option
                      value="ADJUSTMENT_OTHER"
                      className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                    >
                      Other Adjustment
                    </option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="movement-form-direction"
                    className="block text-xs font-semibold ks-text-secondary"
                  >
                    Direction <span className="text-red-500">*</span>
                  </label>
                  {movementType === "ADJUSTMENT_OTHER" ? (
                    <select
                      id="movement-form-direction"
                      value={otherAdjustmentDirection}
                      disabled={isSubmittingMovement}
                      onChange={(e) =>
                        setOtherAdjustmentDirection(
                          e.target.value as StockMovementDirection,
                        )
                      }
                      className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                    >
                      <option
                        value="IN"
                        className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                      >
                        IN (Gain / Stock In)
                      </option>
                      <option
                        value="OUT"
                        className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                      >
                        OUT (Loss / Stock Out)
                      </option>
                    </select>
                  ) : (
                    <div
                      id="movement-form-direction"
                      className="mt-1.5 flex items-center rounded-xl border ks-border-subtle px-3.5 py-2.5 text-sm font-semibold ks-text-primary"
                    >
                      {resolveMovementDirectionForType(
                        movementType,
                        otherAdjustmentDirection,
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="movement-form-unit"
                    className="block text-xs font-semibold ks-text-secondary"
                  >
                    Unit (Base or Selling Unit)
                  </label>
                  <select
                    id="movement-form-unit"
                    value={movementUnitSelection}
                    disabled={isSubmittingMovement || !selectedMovementProduct}
                    onChange={(e) => setMovementUnitSelection(e.target.value)}
                    className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  >
                    <option
                      value="BASE"
                      className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {selectedMovementProduct
                        ? `${selectedMovementProduct.base_unit_name} (Base Unit)`
                        : "Base Unit"}
                    </option>
                    {selectedMovementActiveUnits.map((unit) => (
                      <option
                        key={unit.id}
                        value={unit.id}
                        className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {unit.unit_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="movement-form-qty"
                    className="block text-xs font-semibold ks-text-secondary"
                  >
                    Entered Quantity (&gt; 0){" "}
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="movement-form-qty"
                    type="text"
                    inputMode="decimal"
                    required
                    disabled={isSubmittingMovement}
                    value={movementQtyInput}
                    onChange={(e) => setMovementQtyInput(e.target.value)}
                    placeholder="e.g. 10 or 2.500"
                    className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm font-mono ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="movement-form-reason"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Reason{" "}
                  {movementType === "MORNING_LOAD" ? (
                    <span className="font-normal ks-text-muted">
                      (Optional for Morning Load)
                    </span>
                  ) : (
                    <span className="text-red-500">*</span>
                  )}
                </label>
                <textarea
                  id="movement-form-reason"
                  rows={2}
                  disabled={isSubmittingMovement}
                  value={movementReasonInput}
                  onChange={(e) => setMovementReasonInput(e.target.value)}
                  placeholder={
                    movementType === "MORNING_LOAD"
                      ? "Optional load note..."
                      : "Required reason for adjustment..."
                  }
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t ks-border-subtle pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setMovementModalOpen(false);
                    setMovementFormError(null);
                  }}
                  disabled={isSubmittingMovement}
                  className="rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingMovement || activeProducts.length === 0}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  {isSubmittingMovement ? "Saving..." : "Submit Movement"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Step 3E.3 — Record Physical Return Modal (OPEN workday only) */}
      {returnModalOpen && canRecordOnSelectedWorkday && openWorkday && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="record-return-modal-title"
        >
          <div className="ks-surface-card max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b ks-border-subtle pb-4">
              <div>
                <h3
                  id="record-return-modal-title"
                  className="text-base font-bold ks-text-primary"
                >
                  Record Physical Return
                </h3>
                <p className="mt-0.5 text-xs ks-text-muted">
                  Workday {openWorkday.work_date} (#{openWorkday.id}) &middot;
                  Expected return and discrepancy are evaluated on the server.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReturnModalOpen(false);
                  setReturnFormError(null);
                }}
                disabled={isSubmittingReturn}
                aria-label="Close physical return dialog"
                className="rounded-lg p-1.5 ks-text-muted hover:bg-slate-500/10 hover:ks-text-primary"
              >
                <svg
                  className="h-5 w-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M18 6 6 18" />
                  <path d="m6 6 12 12" />
                </svg>
              </button>
            </div>

            <form
              className="mt-5 space-y-4"
              onSubmit={(e) => void handleReturnFormSubmit(e)}
              noValidate
            >
              {returnFormError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 bg-red-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-red-700 dark:border-red-500/40 dark:text-red-300"
                >
                  {returnFormError}
                </div>
              )}

              <div>
                <label
                  htmlFor="return-form-product"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Product <span className="text-red-500">*</span>
                </label>
                <select
                  ref={returnProductSelectRef}
                  id="return-form-product"
                  value={returnProductId}
                  disabled={isSubmittingReturn || activeProducts.length === 0}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setReturnProductId(nextId);
                    setReturnUnitSelection("BASE");
                    const numericId = Number(nextId);
                    const existingRecon = Number.isInteger(numericId)
                      ? (summaryByProductId.get(numericId)?.reconciliation ??
                        null)
                      : null;
                    setReturnQtyInput(
                      existingRecon
                        ? existingRecon.physical_return_base_qty
                        : "",
                    );
                    setReturnExplanationInput(existingRecon?.explanation ?? "");
                  }}
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                >
                  {activeProducts.length === 0 ? (
                    <option
                      value=""
                      className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                    >
                      No active products available
                    </option>
                  ) : (
                    activeProducts.map((product) => (
                      <option
                        key={product.id}
                        value={product.id}
                        className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {product.name} ({product.base_unit_name})
                      </option>
                    ))
                  )}
                </select>
              </div>

              {selectedReturnSummary && (
                <div className="rounded-xl border ks-border-subtle bg-slate-500/5 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="ks-text-muted">
                      Backend Expected Return (
                      {selectedReturnSummary.base_unit_name}):
                    </span>
                    <span className="font-mono font-semibold ks-text-primary">
                      {selectedReturnSummary.expected_return_base_qty}
                    </span>
                  </div>
                  {selectedReturnSummary.reconciliation && (
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                      <span className="ks-text-muted">
                        Current Recorded Discrepancy:
                      </span>
                      <span className="font-mono font-semibold ks-text-primary">
                        {
                          selectedReturnSummary.reconciliation
                            .discrepancy_base_qty
                        }
                      </span>
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="return-form-unit"
                    className="block text-xs font-semibold ks-text-secondary"
                  >
                    Unit (Base or Selling Unit)
                  </label>
                  <select
                    id="return-form-unit"
                    value={returnUnitSelection}
                    disabled={isSubmittingReturn || !selectedReturnProduct}
                    onChange={(e) => setReturnUnitSelection(e.target.value)}
                    className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  >
                    <option
                      value="BASE"
                      className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                    >
                      {selectedReturnProduct
                        ? `${selectedReturnProduct.base_unit_name} (Base Unit)`
                        : "Base Unit"}
                    </option>
                    {selectedReturnActiveUnits.map((unit) => (
                      <option
                        key={unit.id}
                        value={unit.id}
                        className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {unit.unit_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="return-form-qty"
                    className="block text-xs font-semibold ks-text-secondary"
                  >
                    Physical Return Quantity (&ge; 0){" "}
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="return-form-qty"
                    type="text"
                    inputMode="decimal"
                    required
                    disabled={isSubmittingReturn}
                    value={returnQtyInput}
                    onChange={(e) => setReturnQtyInput(e.target.value)}
                    placeholder="e.g. 0 or 5.000"
                    className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm font-mono ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="return-form-explanation"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Discrepancy Explanation{" "}
                  <span className="font-normal ks-text-muted">
                    (Required by backend when a discrepancy exists)
                  </span>
                </label>
                <textarea
                  id="return-form-explanation"
                  rows={2}
                  disabled={isSubmittingReturn}
                  value={returnExplanationInput}
                  onChange={(e) => setReturnExplanationInput(e.target.value)}
                  placeholder="Explain any difference between physical return and expected return..."
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t ks-border-subtle pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setReturnModalOpen(false);
                    setReturnFormError(null);
                  }}
                  disabled={isSubmittingReturn}
                  className="rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingReturn || activeProducts.length === 0}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  {isSubmittingReturn ? "Saving..." : "Save Physical Return"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default StockPage;
