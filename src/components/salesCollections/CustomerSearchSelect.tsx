import { useEffect, useMemo, useRef, useState } from "react";
import { searchCustomers, type Customer } from "../../services/catalogService";
import type { SelectableCustomer } from "./SalesPanel";

export interface CustomerSearchSelectProps {
  id: string;
  label?: string;
  customers: SelectableCustomer[];
  selectedCustomerId: string;
  onChange: (customerId: string, customer: SelectableCustomer | null) => void;
  placeholder?: string;
  disabled?: boolean;
}

interface SearchResultsState {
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

function toSelectableCustomer(customer: Customer): SelectableCustomer {
  return {
    id: customer.id,
    name: customer.name,
    city: customer.city,
    phone: customer.phone,
    is_active: customer.is_active,
  };
}

export function CustomerSearchSelect({
  id,
  label = "Customer",
  customers,
  selectedCustomerId,
  onChange,
  placeholder = "Search customer by name, city, or phone...",
  disabled = false,
}: CustomerSearchSelectProps) {
  const [pinnedCustomer, setPinnedCustomer] =
    useState<SelectableCustomer | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [searchState, setSearchState] = useState<SearchResultsState>({
    query: "",
    items: [],
    error: null,
  });
  const [pendingQuery, setPendingQuery] = useState<string | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);

  const effectiveSelectedCustomer = useMemo<SelectableCustomer | null>(() => {
    const parsedId = Number(selectedCustomerId);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      return null;
    }

    const fromProp = customers.find((c) => c.id === parsedId);
    if (fromProp) {
      if (fromProp.is_active === false) {
        return null;
      }
      if (pinnedCustomer && pinnedCustomer.id === parsedId) {
        return {
          ...pinnedCustomer,
          name: fromProp.name,
          city:
            fromProp.city !== undefined ? fromProp.city : pinnedCustomer.city,
          phone:
            fromProp.phone !== undefined
              ? fromProp.phone
              : pinnedCustomer.phone,
          is_active: fromProp.is_active,
        };
      }
      return fromProp;
    }

    if (pinnedCustomer && pinnedCustomer.id === parsedId) {
      if (pinnedCustomer.is_active === false) {
        return null;
      }
      return pinnedCustomer;
    }

    return { id: parsedId, name: `Customer #${parsedId}` };
  }, [customers, pinnedCustomer, selectedCustomerId]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const trimmedQuery = searchInput.trim();

  useEffect(() => {
    if (!trimmedQuery) {
      return;
    }

    let cancelled = false;

    const timer = window.setTimeout(() => {
      void searchCustomers({ q: trimmedQuery, limit: SEARCH_RESULT_LIMIT })
        .then((matches) => {
          if (cancelled) return;
          setSearchState({
            query: trimmedQuery,
            items: matches
              .filter((c) => c.is_active !== false)
              .map(toSelectableCustomer),
            error: null,
          });
        })
        .catch((err) => {
          if (cancelled) return;
          setSearchState({
            query: trimmedQuery,
            items: [],
            error:
              err instanceof Error ? err.message : "Failed to search customers",
          });
        })
        .finally(() => {
          if (!cancelled) {
            setPendingQuery((prev) => (prev === trimmedQuery ? null : prev));
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedQuery]);

  const isSearching =
    trimmedQuery.length > 0 &&
    (pendingQuery === trimmedQuery || searchState.query !== trimmedQuery);
  const visibleItems = trimmedQuery ? searchState.items : [];
  const visibleError = trimmedQuery ? searchState.error : null;

  const handleSelect = (customer: SelectableCustomer) => {
    setPinnedCustomer(customer);
    setSearchInput(customer.name);
    setPendingQuery(null);
    setIsOpen(false);
    onChange(String(customer.id), customer);
  };

  const handleClear = () => {
    setPinnedCustomer(null);
    setSearchInput("");
    setPendingQuery(null);
    setIsOpen(true);
    onChange("", null);
  };

  return (
    <div ref={containerRef} className="relative">
      <label
        htmlFor={id}
        className="block text-xs font-medium ks-text-secondary"
      >
        {label}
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
            disabled={disabled}
            onClick={handleClear}
            className="shrink-0 text-xs font-medium ks-text-secondary hover:ks-text-primary underline disabled:opacity-50"
          >
            Change
          </button>
        </div>
      )}

      <input
        id={id}
        type="search"
        autoComplete="off"
        disabled={disabled}
        value={searchInput}
        onFocus={() => setIsOpen(true)}
        onChange={(e) => {
          const nextValue = e.target.value;
          const nextTrimmed = nextValue.trim();
          setSearchInput(nextValue);
          setPendingQuery(nextTrimmed || null);
          setIsOpen(true);
        }}
        placeholder={placeholder}
        style={fieldControlStyle}
        className="mt-1 w-full border px-3 py-2 text-sm disabled:opacity-50"
      />

      {isOpen && !disabled && (
        <div
          role="listbox"
          aria-label="Customer search results"
          style={fieldControlStyle}
          className="absolute z-30 mt-1 w-full overflow-hidden border shadow-lg"
        >
          {!trimmedQuery ? (
            <div className="px-3 py-2.5 text-xs ks-text-muted">
              Type at least 1 character to search customers by name, city, or
              phone.
            </div>
          ) : isSearching ? (
            <div className="px-3 py-2.5 text-xs ks-text-muted">
              Searching customers...
            </div>
          ) : visibleError ? (
            <div
              style={{ color: "var(--danger)" }}
              className="px-3 py-2.5 text-xs"
            >
              {visibleError}
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="px-3 py-2.5 text-xs ks-text-muted">
              No matching active customers for &ldquo;{trimmedQuery}&rdquo;.
            </div>
          ) : (
            <ul className="max-h-56 divide-y ks-border-subtle overflow-y-auto">
              {visibleItems.map((customer) => {
                const isSelected =
                  effectiveSelectedCustomer?.id === customer.id;
                return (
                  <li key={customer.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => handleSelect(customer)}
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
        </div>
      )}
    </div>
  );
}
