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
  createCustomer,
  getCustomers,
  updateCustomer,
  type Customer,
} from "../services/catalogService";

type StatusFilter = "active" | "all" | "inactive";

interface CustomerFormValues {
  name: string;
  business_type: string;
  phone: string;
  notes: string;
}

interface PendingCustomerStatusChange {
  id: number;
  name: string;
  nextActive: boolean;
}

function validateCustomerForm(values: CustomerFormValues): string | null {
  const name = values.name.trim();
  const businessType = values.business_type.trim();
  const phone = values.phone.trim();

  if (!name) return "Customer name is required.";
  if (name.length > 150) {
    return "Customer name must not exceed 150 characters.";
  }

  if (!businessType) return "Business type is required.";
  if (businessType.length > 64) {
    return "Business type must not exceed 64 characters.";
  }

  if (phone.length > 32) {
    return "Phone number must not exceed 32 characters.";
  }

  return null;
}

export function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loadedIncludesInactive, setLoadedIncludesInactive] =
    useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Filters: defaults to active customers (matching GET /api/v1/catalog/customers default).
  // Switching to "all" or "inactive" fetches ?includeInactive=true from the backend.
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedBusinessType, setSelectedBusinessType] =
    useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");

  // Create / Edit Customer Modal
  const [customerModalOpen, setCustomerModalOpen] = useState<boolean>(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [customerForm, setCustomerForm] = useState<CustomerFormValues>({
    name: "",
    business_type: "",
    phone: "",
    notes: "",
  });
  const [customerFormError, setCustomerFormError] = useState<string | null>(
    null,
  );
  const [isSavingCustomer, setIsSavingCustomer] = useState<boolean>(false);

  // Confirmation Dialog for Activate / Deactivate
  const [pendingStatusChange, setPendingStatusChange] =
    useState<PendingCustomerStatusChange | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState<boolean>(false);
  const [statusActionError, setStatusActionError] = useState<string | null>(
    null,
  );

  const customerNameInputRef = useRef<HTMLInputElement | null>(null);

  const shouldIncludeInactive = statusFilter !== "active";

  const fetchCustomers = useCallback(async (includeInactive: boolean) => {
    setIsRefreshing(true);
    setLoadError(null);

    try {
      const items = await getCustomers(includeInactive);
      setCustomers(items);
      setLoadedIncludesInactive(includeInactive);
    } catch (err) {
      if (err instanceof ApiError) {
        setLoadError(err.message);
      } else {
        setLoadError("Unable to load customers. Please try again.");
      }
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  // Load customers on initial mount and whenever whether inactive rows are needed changes.
  useEffect(() => {
    let isCancelled = false;

    async function loadCustomersForMode() {
      try {
        const items = await getCustomers(shouldIncludeInactive);
        if (!isCancelled) {
          setCustomers(items);
          setLoadedIncludesInactive(shouldIncludeInactive);
          setLoadError(null);
        }
      } catch (err) {
        if (!isCancelled) {
          if (err instanceof ApiError) {
            setLoadError(err.message);
          } else {
            setLoadError("Unable to load customers. Please try again.");
          }
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    }

    void loadCustomersForMode();

    return () => {
      isCancelled = true;
    };
  }, [shouldIncludeInactive]);

  useEffect(() => {
    if (customerModalOpen) {
      customerNameInputRef.current?.focus();
    }
  }, [customerModalOpen]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (pendingStatusChange && !isUpdatingStatus) {
        setPendingStatusChange(null);
        setStatusActionError(null);
        return;
      }
      if (customerModalOpen && !isSavingCustomer) {
        setCustomerModalOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [
    pendingStatusChange,
    isUpdatingStatus,
    customerModalOpen,
    isSavingCustomer,
  ]);

  // Derived metrics strictly from retrieved customer records
  const metrics = useMemo(() => {
    let activeCustomers = 0;
    let inactiveCustomers = 0;

    for (const customer of customers) {
      if (customer.is_active) {
        activeCustomers += 1;
      } else {
        inactiveCustomers += 1;
      }
    }

    return {
      fetchedCount: customers.length,
      activeCustomers,
      inactiveCustomers,
    };
  }, [customers]);

  const businessTypes = useMemo(() => {
    const unique = new Set<string>();
    for (const customer of customers) {
      if (customer.business_type.trim()) {
        unique.add(customer.business_type.trim());
      }
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase();

    return customers.filter((customer) => {
      if (statusFilter === "active" && !customer.is_active) return false;
      if (statusFilter === "inactive" && customer.is_active) return false;
      if (
        selectedBusinessType !== "all" &&
        customer.business_type.trim() !== selectedBusinessType
      ) {
        return false;
      }
      if (normalizedSearch) {
        const matchesName = customer.name
          .toLowerCase()
          .includes(normalizedSearch);
        const matchesBusinessType = customer.business_type
          .toLowerCase()
          .includes(normalizedSearch);
        const matchesPhone = (customer.phone ?? "")
          .toLowerCase()
          .includes(normalizedSearch);

        if (!matchesName && !matchesBusinessType && !matchesPhone) {
          return false;
        }
      }
      return true;
    });
  }, [customers, searchQuery, selectedBusinessType, statusFilter]);

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    selectedBusinessType !== "all" ||
    statusFilter !== "active";

  function handleStatusFilterChange(nextStatus: StatusFilter) {
    const nextNeedsInactive = nextStatus !== "active";
    if (nextNeedsInactive !== loadedIncludesInactive) {
      setIsRefreshing(true);
    }
    setStatusFilter(nextStatus);
  }

  function clearFilters() {
    setSearchQuery("");
    setSelectedBusinessType("all");
    handleStatusFilterChange("active");
  }

  function openCreateCustomerModal() {
    setEditingCustomer(null);
    setCustomerForm({
      name: "",
      business_type: "",
      phone: "",
      notes: "",
    });
    setCustomerFormError(null);
    setCustomerModalOpen(true);
  }

  function openEditCustomerModal(customer: Customer) {
    setEditingCustomer(customer);
    setCustomerForm({
      name: customer.name,
      business_type: customer.business_type,
      phone: customer.phone ?? "",
      notes: customer.notes ?? "",
    });
    setCustomerFormError(null);
    setCustomerModalOpen(true);
  }

  async function handleCustomerSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCustomerFormError(null);

    const validationError = validateCustomerForm(customerForm);
    if (validationError) {
      setCustomerFormError(validationError);
      return;
    }

    const trimmedPhone = customerForm.phone.trim();
    const trimmedNotes = customerForm.notes.trim();

    const payload = {
      name: customerForm.name.trim(),
      business_type: customerForm.business_type.trim(),
      phone: trimmedPhone ? trimmedPhone : null,
      notes: trimmedNotes ? trimmedNotes : null,
    };

    setIsSavingCustomer(true);
    try {
      if (editingCustomer) {
        const updated = await updateCustomer(editingCustomer.id, payload);
        setCustomerModalOpen(false);
        setBannerMessage({
          type: "success",
          text: `Updated customer "${updated.name}".`,
        });
      } else {
        const created = await createCustomer(payload);
        setCustomerModalOpen(false);
        setBannerMessage({
          type: "success",
          text: `Added customer "${created.name}".`,
        });
      }
      await fetchCustomers(shouldIncludeInactive);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 404) {
          setCustomerFormError(
            "This customer record was not found. Refresh the directory and try again.",
          );
        } else {
          setCustomerFormError(err.message);
        }
      } else {
        setCustomerFormError("Unable to save customer. Please try again.");
      }
    } finally {
      setIsSavingCustomer(false);
    }
  }

  async function confirmStatusChange() {
    if (!pendingStatusChange) return;
    setIsUpdatingStatus(true);
    setStatusActionError(null);

    try {
      await updateCustomer(pendingStatusChange.id, {
        is_active: pendingStatusChange.nextActive,
      });

      const actionVerb = pendingStatusChange.nextActive
        ? "Activated"
        : "Deactivated";
      setBannerMessage({
        type: "success",
        text: `${actionVerb} customer "${pendingStatusChange.name}".`,
      });
      setPendingStatusChange(null);
      await fetchCustomers(shouldIncludeInactive);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 404) {
          setStatusActionError(
            "Customer not found. Close this dialog and refresh the list.",
          );
        } else {
          setStatusActionError(err.message);
        }
      } else {
        setStatusActionError(
          "Unable to update customer status. Please try again.",
        );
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
              Customer Directory
            </h2>
            <span className="inline-flex items-center rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/25">
              Accounts
            </span>
          </div>
          <p className="mt-1 text-sm ks-text-muted">
            Manage retail shops, wholesalers, and business accounts, contact
            details, delivery notes, and active status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
          <button
            type="button"
            onClick={() => void fetchCustomers(shouldIncludeInactive)}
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
            onClick={openCreateCustomerModal}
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
            <span>Add Customer</span>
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
        aria-label="Customer summary metrics"
        className="grid grid-cols-1 gap-4 sm:grid-cols-3"
      >
        <article className="ks-surface-card rounded-2xl p-5">
          <p className="text-xs font-medium uppercase tracking-wider ks-text-muted">
            {loadedIncludesInactive
              ? "Total Customers (All)"
              : "Loaded Customers (Active Only)"}
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight ks-text-primary">
            {isLoading ? "—" : metrics.fetchedCount}
          </p>
          <p className="mt-1 text-xs ks-text-muted">
            {loadedIncludesInactive
              ? "Includes both active and inactive records"
              : "Inactive records excluded until requested"}
          </p>
        </article>

        <article className="ks-surface-card rounded-2xl p-5">
          <p className="text-xs font-medium uppercase tracking-wider ks-text-muted">
            Active Customers
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-emerald-700 dark:text-emerald-300">
            {isLoading ? "—" : metrics.activeCustomers}
          </p>
          <p className="mt-1 text-xs ks-text-muted">
            Selectable for sales and collections
          </p>
        </article>

        <article className="ks-surface-card rounded-2xl p-5">
          <p className="text-xs font-medium uppercase tracking-wider ks-text-muted">
            Inactive Customers
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight ks-text-secondary">
            {isLoading
              ? "—"
              : loadedIncludesInactive
                ? metrics.inactiveCustomers
                : "Not loaded"}
          </p>
          <p className="mt-1 text-xs ks-text-muted">
            {loadedIncludesInactive ? (
              "Archived customer accounts"
            ) : (
              <button
                type="button"
                onClick={() => handleStatusFilterChange("all")}
                className="font-medium text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-300"
              >
                Load inactive customers
              </button>
            )}
          </p>
        </article>
      </section>

      {/* Search & Filtering */}
      <section
        aria-label="Filter customers"
        className="ks-surface-card rounded-2xl p-4 sm:p-5"
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end">
          <div className="md:col-span-5">
            <label
              htmlFor="customer-search-input"
              className="block text-xs font-medium ks-text-secondary"
            >
              Search customers
            </label>
            <input
              id="customer-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name, business type, or phone..."
              className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
            />
          </div>

          <div className="sm:col-span-6 md:col-span-3">
            <label
              htmlFor="customer-business-type-filter"
              className="block text-xs font-medium ks-text-secondary"
            >
              Business Type
            </label>
            <select
              id="customer-business-type-filter"
              value={selectedBusinessType}
              onChange={(e) => setSelectedBusinessType(e.target.value)}
              className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
            >
              <option
                value="all"
                className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
              >
                All business types
              </option>
              {businessTypes.map((type) => (
                <option
                  key={type}
                  value={type}
                  className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                >
                  {type}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-6 md:col-span-2">
            <label
              htmlFor="customer-status-filter"
              className="block text-xs font-medium ks-text-secondary"
            >
              Status View
            </label>
            <select
              id="customer-status-filter"
              value={statusFilter}
              onChange={(e) =>
                handleStatusFilterChange(e.target.value as StatusFilter)
              }
              className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
            >
              <option
                value="active"
                className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
              >
                Active only
              </option>
              <option
                value="all"
                className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
              >
                All (include inactive)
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
              Reset
            </button>
          </div>
        </div>
      </section>

      {/* Customer Listing */}
      <section
        aria-label="Customer directory list"
        className="ks-surface-card overflow-hidden rounded-2xl"
      >
        {isLoading ? (
          <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
            <div className="h-9 w-9 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent" />
            <p className="mt-3 text-sm font-medium ks-text-secondary">
              Loading customer directory...
            </p>
          </div>
        ) : loadError ? (
          <div role="alert" className="p-8 text-center">
            <p className="text-sm font-semibold text-red-600 dark:text-red-400">
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => void fetchCustomers(shouldIncludeInactive)}
              className="mt-4 inline-flex items-center rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
            >
              Retry loading customers
            </button>
          </div>
        ) : customers.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="text-base font-semibold ks-text-primary">
              {loadedIncludesInactive
                ? "No customers in the directory yet"
                : "No active customers found"}
            </h3>
            <p className="mt-1 text-sm ks-text-muted">
              {loadedIncludesInactive
                ? "Add your first customer account to track sales, deliveries, and collections."
                : "Add a new customer or switch the status filter to include inactive accounts."}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={openCreateCustomerModal}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
              >
                Add Customer
              </button>
              {!loadedIncludesInactive && (
                <button
                  type="button"
                  onClick={() => handleStatusFilterChange("all")}
                  className="inline-flex items-center rounded-xl border ks-border-subtle px-4 py-2.5 text-sm font-medium ks-text-secondary hover:bg-slate-500/10"
                >
                  Check inactive accounts
                </button>
              )}
            </div>
          </div>
        ) : filteredCustomers.length === 0 ? (
          <div className="p-10 text-center">
            <h3 className="text-base font-semibold ks-text-primary">
              No matching customers
            </h3>
            <p className="mt-1 text-sm ks-text-muted">
              No customers match your current search or filter criteria.
            </p>
            <button
              type="button"
              onClick={clearFilters}
              className="mt-4 inline-flex items-center rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
            >
              Reset filters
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
                      Customer Name
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Business Type
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Phone
                    </th>
                    <th scope="col" className="px-4 py-3.5">
                      Notes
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
                  {filteredCustomers.map((customer) => (
                    <tr
                      key={customer.id}
                      className="transition-colors hover:bg-slate-500/5"
                    >
                      <td className="px-6 py-4">
                        <div className="font-semibold ks-text-primary">
                          {customer.name}
                        </div>
                        <div className="text-xs ks-text-muted">
                          ID #{customer.id}
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <span className="ks-pill-neutral rounded-lg px-2.5 py-1 text-xs font-semibold">
                          {customer.business_type}
                        </span>
                      </td>
                      <td className="px-4 py-4 ks-text-secondary">
                        {customer.phone ? (
                          <span>{customer.phone}</span>
                        ) : (
                          <span className="text-xs italic ks-text-muted">
                            No phone
                          </span>
                        )}
                      </td>
                      <td className="max-w-xs px-4 py-4">
                        {customer.notes ? (
                          <p
                            className="line-clamp-2 text-xs ks-text-secondary"
                            title={customer.notes}
                          >
                            {customer.notes}
                          </p>
                        ) : (
                          <span className="text-xs italic ks-text-muted">
                            —
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-4">
                        {customer.is_active ? (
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
                            onClick={() => openEditCustomerModal(customer)}
                            className="rounded-xl border ks-border-subtle px-3 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setStatusActionError(null);
                              setPendingStatusChange({
                                id: customer.id,
                                name: customer.name,
                                nextActive: !customer.is_active,
                              });
                            }}
                            className={`rounded-xl border px-3 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 ${
                              customer.is_active
                                ? "border-amber-500/30 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300 focus-visible:outline-amber-500"
                                : "border-emerald-500/30 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300 focus-visible:outline-emerald-600"
                            }`}
                          >
                            {customer.is_active ? "Deactivate" : "Activate"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile & Tablet Cards */}
            <div className="divide-y ks-border-subtle lg:hidden">
              {filteredCustomers.map((customer) => (
                <article key={customer.id} className="space-y-3 p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-semibold ks-text-primary">
                        {customer.name}
                      </h3>
                      <p className="text-xs ks-text-muted">
                        {customer.business_type} &middot; ID #{customer.id}
                      </p>
                    </div>
                    {customer.is_active ? (
                      <span className="shrink-0 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                        Active
                      </span>
                    ) : (
                      <span className="ks-pill-neutral shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold">
                        Inactive
                      </span>
                    )}
                  </div>

                  <div className="space-y-1 text-xs ks-text-secondary">
                    <p>
                      <span className="ks-text-muted">Phone:</span>{" "}
                      {customer.phone ? (
                        <span className="font-medium ks-text-primary">
                          {customer.phone}
                        </span>
                      ) : (
                        <span className="italic ks-text-muted">
                          No phone provided
                        </span>
                      )}
                    </p>
                    {customer.notes && (
                      <p className="leading-relaxed">
                        <span className="ks-text-muted">Notes:</span>{" "}
                        {customer.notes}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openEditCustomerModal(customer)}
                      className="rounded-xl border ks-border-subtle px-3 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStatusActionError(null);
                        setPendingStatusChange({
                          id: customer.id,
                          name: customer.name,
                          nextActive: !customer.is_active,
                        });
                      }}
                      className={`rounded-xl border px-3 py-1.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 ${
                        customer.is_active
                          ? "border-amber-500/30 text-amber-700 hover:bg-amber-500/10 dark:text-amber-300 focus-visible:outline-amber-500"
                          : "border-emerald-500/30 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300 focus-visible:outline-emerald-600"
                      }`}
                    >
                      {customer.is_active ? "Deactivate" : "Activate"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </section>

      {/* Create / Edit Customer Dialog */}
      {customerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="customer-modal-title"
        >
          <div className="ks-surface-card w-full max-w-lg rounded-2xl p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b ks-border-subtle pb-4">
              <div>
                <h3
                  id="customer-modal-title"
                  className="text-base font-bold ks-text-primary"
                >
                  {editingCustomer ? "Edit Customer" : "Add Customer"}
                </h3>
                <p className="mt-0.5 text-xs ks-text-muted">
                  {editingCustomer
                    ? "Update customer profile details, contact number, or notes."
                    : "Create a new customer account in the directory."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomerModalOpen(false)}
                disabled={isSavingCustomer}
                aria-label="Close customer dialog"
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
              onSubmit={(e) => void handleCustomerSubmit(e)}
              noValidate
            >
              {customerFormError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-500/40 dark:text-red-300"
                >
                  {customerFormError}
                </div>
              )}

              <div>
                <label
                  htmlFor="customer-form-name"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Customer Name <span className="text-red-500">*</span>
                </label>
                <input
                  ref={customerNameInputRef}
                  id="customer-form-name"
                  type="text"
                  maxLength={150}
                  required
                  disabled={isSavingCustomer}
                  value={customerForm.name}
                  onChange={(e) =>
                    setCustomerForm((prev) => ({
                      ...prev,
                      name: e.target.value,
                    }))
                  }
                  placeholder="e.g. Selam Mini Market"
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <p className="mt-1 text-[11px] ks-text-muted">
                  Required, up to 150 characters.
                </p>
              </div>

              <div>
                <label
                  htmlFor="customer-form-business-type"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Business Type <span className="text-red-500">*</span>
                </label>
                <input
                  id="customer-form-business-type"
                  type="text"
                  maxLength={64}
                  required
                  disabled={isSavingCustomer}
                  value={customerForm.business_type}
                  onChange={(e) =>
                    setCustomerForm((prev) => ({
                      ...prev,
                      business_type: e.target.value,
                    }))
                  }
                  placeholder="e.g. Retail Shop, Supermarket, Wholesaler"
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <p className="mt-1 text-[11px] ks-text-muted">
                  Required, up to 64 characters.
                </p>
              </div>

              <div>
                <label
                  htmlFor="customer-form-phone"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Phone Number
                </label>
                <input
                  id="customer-form-phone"
                  type="tel"
                  maxLength={32}
                  disabled={isSavingCustomer}
                  value={customerForm.phone}
                  onChange={(e) =>
                    setCustomerForm((prev) => ({
                      ...prev,
                      phone: e.target.value,
                    }))
                  }
                  placeholder="e.g. +251911223344"
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <p className="mt-1 text-[11px] ks-text-muted">
                  Optional, up to 32 characters. Leave blank if unavailable.
                </p>
              </div>

              <div>
                <label
                  htmlFor="customer-form-notes"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Notes
                </label>
                <textarea
                  id="customer-form-notes"
                  rows={3}
                  disabled={isSavingCustomer}
                  value={customerForm.notes}
                  onChange={(e) =>
                    setCustomerForm((prev) => ({
                      ...prev,
                      notes: e.target.value,
                    }))
                  }
                  placeholder="e.g. Morning delivery preferred, Bole sub-city"
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <p className="mt-1 text-[11px] ks-text-muted">
                  Optional route, delivery window, or account notes.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t ks-border-subtle pt-4">
                <button
                  type="button"
                  onClick={() => setCustomerModalOpen(false)}
                  disabled={isSavingCustomer}
                  className="rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingCustomer}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  {isSavingCustomer
                    ? "Saving..."
                    : editingCustomer
                      ? "Save Changes"
                      : "Create Customer"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation Dialog for Customer Status Change */}
      {pendingStatusChange && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="customer-status-confirm-title"
        >
          <div className="ks-surface-card w-full max-w-md rounded-2xl p-6 shadow-2xl">
            <h3
              id="customer-status-confirm-title"
              className="text-base font-bold ks-text-primary"
            >
              {pendingStatusChange.nextActive
                ? "Activate Customer?"
                : "Deactivate Customer?"}
            </h3>
            <p className="mt-2 text-sm leading-relaxed ks-text-secondary">
              {pendingStatusChange.nextActive ? (
                <>
                  Are you sure you want to activate{" "}
                  <span className="font-semibold ks-text-primary">
                    {pendingStatusChange.name}
                  </span>
                  ? They will appear in active customer selections again.
                </>
              ) : (
                <>
                  Are you sure you want to deactivate{" "}
                  <span className="font-semibold ks-text-primary">
                    {pendingStatusChange.name}
                  </span>
                  ? Historical records are preserved, and you can reactivate
                  this customer at any time.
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

export default CustomersPage;
