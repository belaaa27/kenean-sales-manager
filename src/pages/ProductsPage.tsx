import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { ApiError } from "../lib/api";
import {
  createProduct,
  createProductUnit,
  getProducts,
  updateProduct,
  updateProductUnit,
  type Product,
  type ProductUnit,
} from "../services/catalogService";

type StatusFilter = "all" | "active" | "inactive";

interface ProductFormValues {
  name: string;
  category: string;
  base_unit_name: string;
}

interface UnitFormValues {
  unit_name: string;
  conversion_factor: string;
  default_price: string;
}

interface PendingStatusChange {
  kind: "product" | "unit";
  id: number;
  label: string;
  nextActive: boolean;
}

const DECIMAL_POSITIVE_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/;
const DECIMAL_NON_NEGATIVE_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;

function formatTrimmedDecimal(value: string, maxDecimals: number): string {
  const trimmed = value.trim();
  if (!trimmed) return "0";
  const [whole, fraction = ""] = trimmed.split(".");
  if (!fraction) return whole;
  const sliced = fraction.slice(0, maxDecimals).replace(/0+$/, "");
  return sliced ? `${whole}.${sliced}` : whole;
}

function formatMoneyDisplay(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "0.00";
  const [whole, fraction = ""] = trimmed.split(".");
  const padded = `${fraction}00`.slice(0, 2);
  return `${whole}.${padded}`;
}

function isGreaterThanZeroDecimal(value: string): boolean {
  if (!DECIMAL_POSITIVE_PATTERN.test(value)) return false;
  const [whole, fraction = ""] = value.split(".");
  if (Number(whole) > 0) return true;
  return Number(fraction || "0") > 0;
}

function validateProductForm(values: ProductFormValues): string | null {
  const name = values.name.trim();
  const category = values.category.trim();
  const baseUnit = values.base_unit_name.trim();

  if (!name) return "Product name is required.";
  if (name.length > 120) return "Product name must not exceed 120 characters.";

  if (!category) return "Category is required.";
  if (category.length > 64) return "Category must not exceed 64 characters.";

  if (!baseUnit) return "Base unit name is required.";
  if (baseUnit.length > 32) {
    return "Base unit name must not exceed 32 characters.";
  }

  return null;
}

function validateUnitForm(values: UnitFormValues): string | null {
  const unitName = values.unit_name.trim();
  const factor = values.conversion_factor.trim();
  const price = values.default_price.trim();

  if (!unitName) return "Selling unit name is required.";
  if (unitName.length > 48) {
    return "Selling unit name must not exceed 48 characters.";
  }

  if (!factor) return "Conversion factor is required.";
  if (
    !DECIMAL_POSITIVE_PATTERN.test(factor) ||
    !isGreaterThanZeroDecimal(factor)
  ) {
    return "Conversion factor must be greater than 0 with up to 4 decimal places.";
  }

  if (!price) return "Default price is required.";
  if (!DECIMAL_NON_NEGATIVE_PATTERN.test(price)) {
    return "Default price must be 0 or greater with up to 2 decimal places.";
  }

  return null;
}

export function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  // Create / Edit Product Modal
  const [productModalOpen, setProductModalOpen] = useState<boolean>(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [productForm, setProductForm] = useState<ProductFormValues>({
    name: "",
    category: "",
    base_unit_name: "",
  });
  const [productFormError, setProductFormError] = useState<string | null>(null);
  const [isSavingProduct, setIsSavingProduct] = useState<boolean>(false);

  // Selling Units Drawer / Modal
  const [managingUnitsProductId, setManagingUnitsProductId] = useState<
    number | null
  >(null);
  const [editingUnit, setEditingUnit] = useState<ProductUnit | null>(null);
  const [unitForm, setUnitForm] = useState<UnitFormValues>({
    unit_name: "",
    conversion_factor: "",
    default_price: "",
  });
  const [unitFormError, setUnitFormError] = useState<string | null>(null);
  const [isSavingUnit, setIsSavingUnit] = useState<boolean>(false);

  // Confirmation Dialog for Activate / Deactivate
  const [pendingStatusChange, setPendingStatusChange] =
    useState<PendingStatusChange | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState<boolean>(false);
  const [statusActionError, setStatusActionError] = useState<string | null>(
    null,
  );

  const productNameInputRef = useRef<HTMLInputElement | null>(null);
  const unitNameInputRef = useRef<HTMLInputElement | null>(null);

  // Refreshes catalog products after mutations or manual refresh clicks.
  const fetchProducts = useCallback(async () => {
    setIsRefreshing(true);
    setLoadError(null);

    try {
      const items = await getProducts(true);
      setProducts(items);
    } catch (err) {
      if (err instanceof ApiError) {
        setLoadError(err.message);
      } else {
        setLoadError("Unable to load products. Please try again.");
      }
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  // Performs the initial catalog load on mount without synchronous effect state updates.
  useEffect(() => {
    let isCancelled = false;

    async function loadInitialProducts() {
      try {
        const items = await getProducts(true);
        if (!isCancelled) {
          setProducts(items);
          setLoadError(null);
        }
      } catch (err) {
        if (!isCancelled) {
          if (err instanceof ApiError) {
            setLoadError(err.message);
          } else {
            setLoadError("Unable to load products. Please try again.");
          }
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }

    void loadInitialProducts();

    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    if (productModalOpen) {
      productNameInputRef.current?.focus();
    }
  }, [productModalOpen]);

  useEffect(() => {
    if (managingUnitsProductId !== null) {
      unitNameInputRef.current?.focus();
    }
  }, [managingUnitsProductId]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (pendingStatusChange && !isUpdatingStatus) {
        setPendingStatusChange(null);
        setStatusActionError(null);
        return;
      }
      if (productModalOpen && !isSavingProduct) {
        setProductModalOpen(false);
        return;
      }
      if (managingUnitsProductId !== null && !isSavingUnit) {
        setManagingUnitsProductId(null);
        setEditingUnit(null);
        setUnitFormError(null);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [
    pendingStatusChange,
    isUpdatingStatus,
    productModalOpen,
    isSavingProduct,
    managingUnitsProductId,
    isSavingUnit,
  ]);

  // Derived metrics from fetched products
  const metrics = useMemo(() => {
    let activeProducts = 0;
    let inactiveProducts = 0;
    let activeSellingUnits = 0;

    for (const product of products) {
      if (product.is_active) {
        activeProducts += 1;
      } else {
        inactiveProducts += 1;
      }
      const units = product.units ?? [];
      for (const unit of units) {
        if (unit.is_active) {
          activeSellingUnits += 1;
        }
      }
    }

    return {
      totalProducts: products.length,
      activeProducts,
      inactiveProducts,
      activeSellingUnits,
    };
  }, [products]);

  const categories = useMemo(() => {
    const unique = new Set<string>();
    for (const product of products) {
      if (product.category.trim()) {
        unique.add(product.category.trim());
      }
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const filteredProducts = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();

    return products.filter((product) => {
      if (statusFilter === "active" && !product.is_active) return false;
      if (statusFilter === "inactive" && product.is_active) return false;
      if (
        selectedCategory !== "all" &&
        product.category.trim() !== selectedCategory
      ) {
        return false;
      }
      if (normalizedSearch) {
        const matchesName = product.name
          .toLowerCase()
          .includes(normalizedSearch);
        const matchesCategory = product.category
          .toLowerCase()
          .includes(normalizedSearch);
        if (!matchesName && !matchesCategory) return false;
      }
      return true;
    });
  }, [products, searchQuery, selectedCategory, statusFilter]);

  const managingUnitsProduct = useMemo(
    () =>
      managingUnitsProductId === null
        ? null
        : (products.find((p) => p.id === managingUnitsProductId) ?? null),
    [products, managingUnitsProductId],
  );

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    selectedCategory !== "all" ||
    statusFilter !== "all";

  function clearFilters() {
    setSearchQuery("");
    setSelectedCategory("all");
    setStatusFilter("all");
  }

  function openCreateProductModal() {
    setEditingProduct(null);
    setProductForm({ name: "", category: "", base_unit_name: "" });
    setProductFormError(null);
    setProductModalOpen(true);
  }

  function openEditProductModal(product: Product) {
    setEditingProduct(product);
    setProductForm({
      name: product.name,
      category: product.category,
      base_unit_name: product.base_unit_name,
    });
    setProductFormError(null);
    setProductModalOpen(true);
  }

  async function handleProductSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProductFormError(null);

    const validationError = validateProductForm(productForm);
    if (validationError) {
      setProductFormError(validationError);
      return;
    }

    const payload = {
      name: productForm.name.trim(),
      category: productForm.category.trim(),
      base_unit_name: productForm.base_unit_name.trim().toUpperCase(),
    };

    setIsSavingProduct(true);
    try {
      if (editingProduct) {
        const updated = await updateProduct(editingProduct.id, payload);
        setProductModalOpen(false);
        setBannerMessage({
          type: "success",
          text: `Updated product "${updated.name}".`,
        });
      } else {
        const created = await createProduct(payload);
        setProductModalOpen(false);
        setBannerMessage({
          type: "success",
          text: `Created product "${created.name}". You can now configure its selling units.`,
        });
      }
      await fetchProducts();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          setProductFormError(
            err.message || `A product named "${payload.name}" already exists.`,
          );
        } else {
          setProductFormError(err.message);
        }
      } else {
        setProductFormError("Unable to save product. Please try again.");
      }
    } finally {
      setIsSavingProduct(false);
    }
  }

  function openUnitsManager(product: Product) {
    setManagingUnitsProductId(product.id);
    setEditingUnit(null);
    setUnitForm({
      unit_name: "",
      conversion_factor: "",
      default_price: "",
    });
    setUnitFormError(null);
  }

  function startEditUnit(unit: ProductUnit) {
    setEditingUnit(unit);
    setUnitForm({
      unit_name: unit.unit_name,
      conversion_factor: formatTrimmedDecimal(unit.conversion_factor, 4),
      default_price: formatMoneyDisplay(unit.default_price),
    });
    setUnitFormError(null);
    unitNameInputRef.current?.focus();
  }

  function cancelEditUnit() {
    setEditingUnit(null);
    setUnitForm({
      unit_name: "",
      conversion_factor: "",
      default_price: "",
    });
    setUnitFormError(null);
  }

  async function handleUnitSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!managingUnitsProduct) return;
    setUnitFormError(null);

    const validationError = validateUnitForm(unitForm);
    if (validationError) {
      setUnitFormError(validationError);
      return;
    }

    const payload = {
      unit_name: unitForm.unit_name.trim(),
      conversion_factor: unitForm.conversion_factor.trim(),
      default_price: unitForm.default_price.trim(),
    };

    setIsSavingUnit(true);
    try {
      if (editingUnit) {
        const updated = await updateProductUnit(editingUnit.id, payload);
        setEditingUnit(null);
        setUnitForm({
          unit_name: "",
          conversion_factor: "",
          default_price: "",
        });
        setBannerMessage({
          type: "success",
          text: `Updated selling unit "${updated.unit_name}" for ${managingUnitsProduct.name}.`,
        });
      } else {
        const created = await createProductUnit(
          managingUnitsProduct.id,
          payload,
        );
        setUnitForm({
          unit_name: "",
          conversion_factor: "",
          default_price: "",
        });
        setBannerMessage({
          type: "success",
          text: `Added selling unit "${created.unit_name}" to ${managingUnitsProduct.name}.`,
        });
      }
      await fetchProducts();
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) {
          setUnitFormError(
            err.message ||
              `Unit "${payload.unit_name}" already exists for ${managingUnitsProduct.name}.`,
          );
        } else {
          setUnitFormError(err.message);
        }
      } else {
        setUnitFormError("Unable to save selling unit. Please try again.");
      }
    } finally {
      setIsSavingUnit(false);
    }
  }

  async function confirmStatusChange() {
    if (!pendingStatusChange) return;
    setIsUpdatingStatus(true);
    setStatusActionError(null);

    try {
      if (pendingStatusChange.kind === "product") {
        await updateProduct(pendingStatusChange.id, {
          is_active: pendingStatusChange.nextActive,
        });
      } else {
        await updateProductUnit(pendingStatusChange.id, {
          is_active: pendingStatusChange.nextActive,
        });
      }
      const actionVerb = pendingStatusChange.nextActive
        ? "Activated"
        : "Deactivated";
      const entityLabel =
        pendingStatusChange.kind === "product" ? "product" : "selling unit";
      setBannerMessage({
        type: "success",
        text: `${actionVerb} ${entityLabel} "${pendingStatusChange.label}".`,
      });
      setPendingStatusChange(null);
      await fetchProducts();
    } catch (err) {
      if (err instanceof ApiError) {
        setStatusActionError(err.message);
      } else {
        setStatusActionError("Unable to update status. Please try again.");
      }
    } finally {
      setIsUpdatingStatus(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <section className="ks-surface-card flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-bold tracking-tight ks-text-primary sm:text-xl">
              Products &amp; Selling Units
            </h2>
            <span className="inline-flex items-center rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/25">
              Catalog
            </span>
          </div>
          <p className="mt-1 text-sm ks-text-muted">
            Manage catalog products, base inventory units, and configurable
            selling units with conversion factors and default prices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
          <button
            type="button"
            onClick={() => void fetchProducts()}
            disabled={isLoading || isRefreshing}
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

          <button
            type="button"
            onClick={openCreateProductModal}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors"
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
            <span>Add Product</span>
          </button>
        </div>
      </section>

      {/* Feedback Banner */}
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
            aria-label="Dismiss notification"
            className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium ks-text-muted hover:ks-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Overview Metric Cards */}
      <section
        aria-label="Catalog summary metrics"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        <article className="ks-surface-card rounded-2xl p-5">
          <p className="text-xs font-medium uppercase tracking-wider ks-text-muted">
            Total Products
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight ks-text-primary">
            {isLoading ? "—" : metrics.totalProducts}
          </p>
          <p className="mt-1 text-xs ks-text-muted">
            All active and inactive catalog items
          </p>
        </article>

        <article className="ks-surface-card rounded-2xl p-5">
          <p className="text-xs font-medium uppercase tracking-wider ks-text-muted">
            Active Products
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-emerald-700 dark:text-emerald-300">
            {isLoading ? "—" : metrics.activeProducts}
          </p>
          <p className="mt-1 text-xs ks-text-muted">
            Available for stock loads and sales
          </p>
        </article>

        <article className="ks-surface-card rounded-2xl p-5">
          <p className="text-xs font-medium uppercase tracking-wider ks-text-muted">
            Inactive Products
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight ks-text-secondary">
            {isLoading ? "—" : metrics.inactiveProducts}
          </p>
          <p className="mt-1 text-xs ks-text-muted">
            Archived items preserved for history
          </p>
        </article>

        <article className="ks-surface-card rounded-2xl p-5">
          <p className="text-xs font-medium uppercase tracking-wider ks-text-muted">
            Active Selling Units
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-amber-700 dark:text-amber-300">
            {isLoading ? "—" : metrics.activeSellingUnits}
          </p>
          <p className="mt-1 text-xs ks-text-muted">
            Configured packaging &amp; pricing units
          </p>
        </article>
      </section>

      {/* Search & Filters */}
      <section
        aria-label="Filter products"
        className="ks-surface-card rounded-2xl p-4 sm:p-5"
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
          <div className="md:col-span-5">
            <label
              htmlFor="product-search-input"
              className="block text-xs font-medium ks-text-secondary"
            >
              Search products
            </label>
            <input
              id="product-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by product name or category..."
              className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
            />
          </div>

          <div className="sm:col-span-6 md:col-span-3">
            <label
              htmlFor="product-category-filter"
              className="block text-xs font-medium ks-text-secondary"
            >
              Category
            </label>
            <select
              id="product-category-filter"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
            >
              <option
                value="all"
                className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
              >
                All categories
              </option>
              {categories.map((cat) => (
                <option
                  key={cat}
                  value={cat}
                  className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                >
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-6 md:col-span-2">
            <label
              htmlFor="product-status-filter"
              className="block text-xs font-medium ks-text-secondary"
            >
              Status
            </label>
            <select
              id="product-status-filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
            >
              <option
                value="all"
                className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
              >
                All statuses
              </option>
              <option
                value="active"
                className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
              >
                Active only
              </option>
              <option
                value="inactive"
                className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
              >
                Inactive only
              </option>
            </select>
          </div>

          <div className="md:col-span-2 flex md:justify-end">
            <button
              type="button"
              onClick={clearFilters}
              disabled={!hasActiveFilters}
              className="w-full md:w-auto rounded-xl border ks-border-subtle px-3.5 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
            >
              Clear filters
            </button>
          </div>
        </div>
      </section>

      {/* Product Listing */}
      <section
        aria-label="Product catalog list"
        className="ks-surface-card overflow-hidden rounded-2xl"
      >
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
            <div className="h-9 w-9 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent" />
            <p className="mt-3 text-sm font-medium ks-text-secondary">
              Loading product catalog...
            </p>
          </div>
        ) : loadError ? (
          <div role="alert" className="p-8 text-center">
            <p className="text-sm font-semibold text-red-600 dark:text-red-400">
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => void fetchProducts()}
              className="mt-4 inline-flex items-center rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
            >
              Retry loading products
            </button>
          </div>
        ) : products.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="text-base font-semibold ks-text-primary">
              No products in the catalog yet
            </h3>
            <p className="mt-1 text-sm ks-text-muted">
              Add your first product with its base inventory unit, then
              configure selling units and prices.
            </p>
            <button
              type="button"
              onClick={openCreateProductModal}
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
            >
              Add Product
            </button>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="text-base font-semibold ks-text-primary">
              No matching products
            </h3>
            <p className="mt-1 text-sm ks-text-muted">
              No products match your current search or filter criteria.
            </p>
            <button
              type="button"
              onClick={clearFilters}
              className="mt-4 inline-flex items-center rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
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
                    <th scope="col" className="px-6 py-3.5">
                      Product Name
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Category
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Base Unit
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Selling Units
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Status
                    </th>
                    <th scope="col" className="px-6 py-3.5 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y ks-border-subtle">
                  {filteredProducts.map((product) => {
                    const units = product.units ?? [];
                    const activeUnitsCount = units.filter(
                      (u) => u.is_active,
                    ).length;

                    return (
                      <tr
                        key={product.id}
                        className="transition-colors hover:bg-slate-500/5"
                      >
                        <td className="px-6 py-4">
                          <div className="font-semibold ks-text-primary">
                            {product.name}
                          </div>
                          <div className="text-xs ks-text-muted">
                            ID #{product.id}
                          </div>
                        </td>
                        <td className="px-4 py-4 ks-text-secondary">
                          {product.category}
                        </td>
                        <td className="px-4 py-4">
                          <span className="ks-pill-neutral rounded-lg px-2.5 py-1 text-xs font-semibold">
                            {product.base_unit_name}
                          </span>
                        </td>
                        <td className="px-4 py-4">
                          <div className="text-sm font-medium ks-text-primary">
                            {units.length}{" "}
                            {units.length === 1 ? "unit" : "units"}
                          </div>
                          <div className="text-xs ks-text-muted">
                            {activeUnitsCount} active
                          </div>
                        </td>
                        <td className="px-4 py-4">
                          {product.is_active ? (
                            <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                              Active
                            </span>
                          ) : (
                            <span className="ks-pill-neutral inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold">
                              Inactive
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openUnitsManager(product)}
                              className="rounded-xl border ks-border-subtle px-3 py-1.5 text-xs font-semibold ks-text-primary hover:bg-emerald-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                            >
                              Selling Units ({units.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditProductModal(product)}
                              className="rounded-xl border ks-border-subtle px-3 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setStatusActionError(null);
                                setPendingStatusChange({
                                  kind: "product",
                                  id: product.id,
                                  label: product.name,
                                  nextActive: !product.is_active,
                                });
                              }}
                              className={`rounded-xl border px-3 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 ${
                                product.is_active
                                  ? "border-amber-500/30 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300 focus-visible:outline-amber-500"
                                  : "border-emerald-500/30 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300 focus-visible:outline-emerald-600"
                              }`}
                            >
                              {product.is_active ? "Deactivate" : "Activate"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile & Tablet Cards */}
            <div className="divide-y ks-border-subtle lg:hidden">
              {filteredProducts.map((product) => {
                const units = product.units ?? [];
                const activeUnitsCount = units.filter(
                  (u) => u.is_active,
                ).length;

                return (
                  <article key={product.id} className="space-y-3 p-4 sm:p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="truncate text-base font-semibold ks-text-primary">
                          {product.name}
                        </h3>
                        <p className="text-xs ks-text-muted">
                          {product.category} &middot; Base unit:{" "}
                          <span className="font-semibold ks-text-secondary">
                            {product.base_unit_name}
                          </span>
                        </p>
                      </div>
                      {product.is_active ? (
                        <span className="shrink-0 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                          Active
                        </span>
                      ) : (
                        <span className="ks-pill-neutral shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold">
                          Inactive
                        </span>
                      )}
                    </div>

                    <div className="text-xs ks-text-secondary">
                      Selling units:{" "}
                      <span className="font-semibold ks-text-primary">
                        {units.length}
                      </span>{" "}
                      ({activeUnitsCount} active)
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => openUnitsManager(product)}
                        className="rounded-xl border ks-border-subtle px-3 py-1.5 text-xs font-semibold ks-text-primary hover:bg-emerald-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                      >
                        Selling Units ({units.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditProductModal(product)}
                        className="rounded-xl border ks-border-subtle px-3 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStatusActionError(null);
                          setPendingStatusChange({
                            kind: "product",
                            id: product.id,
                            label: product.name,
                            nextActive: !product.is_active,
                          });
                        }}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 ${
                          product.is_active
                            ? "border-amber-500/30 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300 focus-visible:outline-amber-500"
                            : "border-emerald-500/30 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300 focus-visible:outline-emerald-600"
                        }`}
                      >
                        {product.is_active ? "Deactivate" : "Activate"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Create / Edit Product Dialog */}
      {productModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
        >
          <div className="ks-surface-card w-full max-w-lg rounded-2xl p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b ks-border-subtle pb-4">
              <div>
                <h3
                  id="product-modal-title"
                  className="text-base font-bold ks-text-primary"
                >
                  {editingProduct ? "Edit Product" : "Add Product"}
                </h3>
                <p className="mt-0.5 text-xs ks-text-muted">
                  {editingProduct
                    ? "Update product name, category, or base inventory unit."
                    : "Create a product record first, then add its selling units."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                disabled={isSavingProduct}
                aria-label="Close product dialog"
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
              onSubmit={(e) => void handleProductSubmit(e)}
              noValidate
            >
              {productFormError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-500/40 dark:text-red-300"
                >
                  {productFormError}
                </div>
              )}

              <div>
                <label
                  htmlFor="product-form-name"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Product Name <span className="text-red-500">*</span>
                </label>
                <input
                  ref={productNameInputRef}
                  id="product-form-name"
                  type="text"
                  maxLength={120}
                  required
                  disabled={isSavingProduct}
                  value={productForm.name}
                  onChange={(e) =>
                    setProductForm((prev) => ({
                      ...prev,
                      name: e.target.value,
                    }))
                  }
                  placeholder="e.g. Bottled Water 1L"
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <p className="mt-1 text-[11px] ks-text-muted">
                  Unique product name, up to 120 characters.
                </p>
              </div>

              <div>
                <label
                  htmlFor="product-form-category"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Category <span className="text-red-500">*</span>
                </label>
                <input
                  id="product-form-category"
                  type="text"
                  maxLength={64}
                  required
                  disabled={isSavingProduct}
                  value={productForm.category}
                  onChange={(e) =>
                    setProductForm((prev) => ({
                      ...prev,
                      category: e.target.value,
                    }))
                  }
                  placeholder="e.g. Beverages"
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <p className="mt-1 text-[11px] ks-text-muted">
                  Up to 64 characters.
                </p>
              </div>

              <div>
                <label
                  htmlFor="product-form-base-unit"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Base Inventory Unit <span className="text-red-500">*</span>
                </label>
                <input
                  id="product-form-base-unit"
                  type="text"
                  maxLength={32}
                  required
                  disabled={isSavingProduct}
                  value={productForm.base_unit_name}
                  onChange={(e) =>
                    setProductForm((prev) => ({
                      ...prev,
                      base_unit_name: e.target.value,
                    }))
                  }
                  placeholder="e.g. BOTTLE"
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm uppercase ks-text-primary placeholder:normal-case placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <p className="mt-1 text-[11px] ks-text-muted">
                  Smallest stock-tracking unit (e.g. BOTTLE, PIECE, KG). Stored
                  in uppercase, up to 32 characters.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t ks-border-subtle pt-4">
                <button
                  type="button"
                  onClick={() => setProductModalOpen(false)}
                  disabled={isSavingProduct}
                  className="rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingProduct}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  {isSavingProduct
                    ? "Saving..."
                    : editingProduct
                      ? "Save Changes"
                      : "Create Product"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Selling Units Management Dialog */}
      {managingUnitsProduct && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="units-modal-title"
        >
          <div className="ks-surface-card flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b ks-border-subtle px-6 py-4">
              <div className="min-w-0">
                <h3
                  id="units-modal-title"
                  className="truncate text-base font-bold ks-text-primary"
                >
                  Selling Units — {managingUnitsProduct.name}
                </h3>
                <p className="mt-0.5 text-xs ks-text-muted">
                  Base inventory unit:{" "}
                  <span className="font-semibold ks-text-secondary">
                    {managingUnitsProduct.base_unit_name}
                  </span>{" "}
                  &middot; Each selling unit defines how many{" "}
                  {managingUnitsProduct.base_unit_name} units are included in 1
                  selling unit.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setManagingUnitsProductId(null);
                  setEditingUnit(null);
                  setUnitFormError(null);
                }}
                disabled={isSavingUnit}
                aria-label="Close selling units dialog"
                className="shrink-0 rounded-lg p-1.5 ks-text-muted hover:bg-slate-500/10 hover:ks-text-primary"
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

            <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
              {/* Add / Edit Selling Unit Form */}
              <form
                onSubmit={(e) => void handleUnitSubmit(e)}
                noValidate
                className="rounded-xl border ks-border-subtle p-4 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold ks-text-primary">
                    {editingUnit
                      ? `Edit Selling Unit: ${editingUnit.unit_name}`
                      : "Add Selling Unit"}
                  </h4>
                  {editingUnit && (
                    <button
                      type="button"
                      onClick={cancelEditUnit}
                      disabled={isSavingUnit}
                      className="text-xs font-medium ks-text-muted hover:ks-text-primary"
                    >
                      Cancel edit
                    </button>
                  )}
                </div>

                {unitFormError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-300 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-500/40 dark:text-red-300"
                  >
                    {unitFormError}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor="unit-form-name"
                      className="block text-xs font-semibold ks-text-secondary"
                    >
                      Unit Name <span className="text-red-500">*</span>
                    </label>
                    <input
                      ref={unitNameInputRef}
                      id="unit-form-name"
                      type="text"
                      maxLength={48}
                      required
                      disabled={isSavingUnit}
                      value={unitForm.unit_name}
                      onChange={(e) =>
                        setUnitForm((prev) => ({
                          ...prev,
                          unit_name: e.target.value,
                        }))
                      }
                      placeholder="e.g. Cask"
                      className="mt-1 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="unit-form-factor"
                      className="block text-xs font-semibold ks-text-secondary"
                    >
                      Conversion Factor <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="unit-form-factor"
                      type="text"
                      inputMode="decimal"
                      required
                      disabled={isSavingUnit}
                      value={unitForm.conversion_factor}
                      onChange={(e) =>
                        setUnitForm((prev) => ({
                          ...prev,
                          conversion_factor: e.target.value,
                        }))
                      }
                      placeholder="e.g. 24"
                      className="mt-1 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="unit-form-price"
                      className="block text-xs font-semibold ks-text-secondary"
                    >
                      Default Price <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="unit-form-price"
                      type="text"
                      inputMode="decimal"
                      required
                      disabled={isSavingUnit}
                      value={unitForm.default_price}
                      onChange={(e) =>
                        setUnitForm((prev) => ({
                          ...prev,
                          default_price: e.target.value,
                        }))
                      }
                      placeholder="e.g. 480.00"
                      className="mt-1 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                    />
                  </div>
                </div>

                {/* Live conversion preview */}
                {unitForm.unit_name.trim() &&
                  DECIMAL_POSITIVE_PATTERN.test(
                    unitForm.conversion_factor.trim(),
                  ) &&
                  isGreaterThanZeroDecimal(
                    unitForm.conversion_factor.trim(),
                  ) && (
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      Conversion preview: 1 {unitForm.unit_name.trim()} ={" "}
                      {formatTrimmedDecimal(unitForm.conversion_factor, 4)}{" "}
                      {managingUnitsProduct.base_unit_name}
                    </p>
                  )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={isSavingUnit}
                    className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                  >
                    {isSavingUnit
                      ? "Saving..."
                      : editingUnit
                        ? "Update Selling Unit"
                        : "Add Selling Unit"}
                  </button>
                </div>
              </form>

              {/* Existing Selling Units List */}
              <div>
                <h4 className="mb-3 text-sm font-semibold ks-text-primary">
                  Configured Selling Units (
                  {(managingUnitsProduct.units ?? []).length})
                </h4>

                {(managingUnitsProduct.units ?? []).length === 0 ? (
                  <div className="rounded-xl border border-dashed ks-border-subtle p-6 text-center text-xs ks-text-muted">
                    No selling units configured for{" "}
                    <span className="font-semibold ks-text-secondary">
                      {managingUnitsProduct.name}
                    </span>{" "}
                    yet. Add a unit above (for example, 1{" "}
                    {managingUnitsProduct.base_unit_name} with conversion factor
                    1).
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {(managingUnitsProduct.units ?? []).map((unit) => {
                      const cleanFactor = formatTrimmedDecimal(
                        unit.conversion_factor,
                        4,
                      );
                      const cleanPrice = formatMoneyDisplay(unit.default_price);

                      return (
                        <div
                          key={unit.id}
                          className="flex flex-col justify-between gap-3 rounded-xl border ks-border-subtle p-3.5 sm:flex-row sm:items-center"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold ks-text-primary">
                                {unit.unit_name}
                              </span>
                              {unit.is_active ? (
                                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                                  Active
                                </span>
                              ) : (
                                <span className="ks-pill-neutral rounded-full px-2 py-0.5 text-[11px] font-semibold">
                                  Inactive
                                </span>
                              )}
                            </div>
                            <p className="text-xs ks-text-secondary">
                              1 {unit.unit_name} ={" "}
                              <span className="font-semibold ks-text-primary">
                                {cleanFactor}{" "}
                                {managingUnitsProduct.base_unit_name}
                              </span>{" "}
                              &middot; Default price:{" "}
                              <span className="font-semibold ks-text-primary">
                                {cleanPrice}
                              </span>
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startEditUnit(unit)}
                              className="rounded-lg border ks-border-subtle px-2.5 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setStatusActionError(null);
                                setPendingStatusChange({
                                  kind: "unit",
                                  id: unit.id,
                                  label: `${unit.unit_name} (${managingUnitsProduct.name})`,
                                  nextActive: !unit.is_active,
                                });
                              }}
                              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                                unit.is_active
                                  ? "border-amber-500/30 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
                                  : "border-emerald-500/30 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300"
                              }`}
                            >
                              {unit.is_active ? "Deactivate" : "Activate"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end border-t ks-border-subtle px-6 py-3.5">
              <button
                type="button"
                onClick={() => {
                  setManagingUnitsProductId(null);
                  setEditingUnit(null);
                  setUnitFormError(null);
                }}
                disabled={isSavingUnit}
                className="rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog for Product / Unit Status Change */}
      {pendingStatusChange && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="status-confirm-title"
        >
          <div className="ks-surface-card w-full max-w-md rounded-2xl p-6 shadow-2xl">
            <h3
              id="status-confirm-title"
              className="text-base font-bold ks-text-primary"
            >
              {pendingStatusChange.nextActive
                ? `Activate ${pendingStatusChange.kind === "product" ? "Product" : "Selling Unit"}?`
                : `Deactivate ${pendingStatusChange.kind === "product" ? "Product" : "Selling Unit"}?`}
            </h3>
            <p className="mt-2 text-sm leading-relaxed ks-text-secondary">
              {pendingStatusChange.nextActive ? (
                <>
                  Are you sure you want to activate{" "}
                  <span className="font-semibold ks-text-primary">
                    {pendingStatusChange.label}
                  </span>
                  ? It will become selectable again for operational workflows.
                </>
              ) : (
                <>
                  Are you sure you want to deactivate{" "}
                  <span className="font-semibold ks-text-primary">
                    {pendingStatusChange.label}
                  </span>
                  ? Historical records remain preserved, and you can reactivate
                  it at any time.
                </>
              )}
            </p>

            {statusActionError && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-red-300 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:border-red-500/40 dark:text-red-300"
              >
                {statusActionError}
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setPendingStatusChange(null);
                  setStatusActionError(null);
                }}
                disabled={isUpdatingStatus}
                className="rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmStatusChange()}
                disabled={isUpdatingStatus}
                className={`rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                  pendingStatusChange.nextActive
                    ? "bg-emerald-600 hover:bg-emerald-700 focus-visible:outline-emerald-600"
                    : "bg-amber-600 hover:bg-amber-700 focus-visible:outline-amber-600"
                }`}
              >
                {isUpdatingStatus
                  ? "Updating..."
                  : pendingStatusChange.nextActive
                    ? "Confirm Activate"
                    : "Confirm Deactivate"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default ProductsPage;
