import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { OfflineBanner } from "./components/OfflineBanner";
import { SalesCollectionsWorkspace } from "./components/salesCollections/SalesCollectionsWorkspace";
import { BusinessDashboard } from "./components/dashboard/BusinessDashboard";
import type {
  SelectableCustomer,
  SelectableProduct,
} from "./components/salesCollections/SalesPanel";
import { PWAControls } from "./components/PWAControls";
import { AuthProvider } from "./context/AuthContext.tsx";
import { useAuth } from "./context/authContext";
import { useOnlineStatus } from "./hooks/useOnlineStatus";
import { CustomersPage } from "./pages/CustomersPage";
import { LoginPage } from "./pages/LoginPage";
import { ProductsPage } from "./pages/ProductsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { StockPage } from "./pages/StockPage";
import { WorkdaysPage } from "./pages/WorkdaysPage";
import "./App.css";

type NavKey =
  | "dashboard"
  | "sales"
  | "collections"
  | "customers"
  | "products"
  | "stock"
  | "workdays"
  | "reports"
  | "settings";

type ActivePageKey =
  | "dashboard"
  | "sales"
  | "collections"
  | "customers"
  | "products"
  | "stock"
  | "workdays"
  | "settings";

interface NavItem {
  key: NavKey;
  label: string;
  available: boolean;
  icon: ReactNode;
}

type ThemeMode = "light" | "dark";
type AppearanceMode = "premium" | "standard";

interface WorkdaySummary {
  id: number;
  workday_date: string;
  status: string;
}

const THEME_STORAGE_KEY = "kenean.ui.theme";
const APPEARANCE_STORAGE_KEY = "kenean.ui.appearance";

function readStoredTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "dark" || stored === "light") {
      return stored;
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return document.documentElement.getAttribute("data-theme") === "dark"
    ? "dark"
    : "light";
}

function readStoredAppearance(): AppearanceMode {
  try {
    const stored = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (stored === "standard" || stored === "premium") {
      return stored;
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return document.documentElement.getAttribute("data-appearance") === "standard"
    ? "standard"
    : "premium";
}

async function fetchJsonWithSession<T>(path: string): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    credentials: "include",
  });
  const payload = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;
  if (!response.ok) {
    throw new Error(
      payload?.error || `Request failed with status ${response.status}`,
    );
  }
  return payload as T;
}

const NAV_ITEMS: NavItem[] = [
  {
    key: "dashboard",
    label: "Dashboard",
    available: true,
    icon: (
      <svg
        className="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
      </svg>
    ),
  },
  {
    key: "sales",
    label: "Sales",
    available: true,
    icon: (
      <svg
        className="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" />
        <path d="M3 6h18" />
        <path d="M16 10a4 4 0 0 1-8 0" />
      </svg>
    ),
  },
  {
    key: "collections",
    label: "Collections & Settlement",
    available: true,
    icon: (
      <svg
        className="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="2" y="5" width="20" height="14" rx="2" />
        <path d="M2 10h20" />
        <path d="M6 15h4" />
      </svg>
    ),
  },
  {
    key: "customers",
    label: "Customers",
    available: true,
    icon: (
      <svg
        className="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m7.5 4.27 9 5.15" />
        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
        <path d="m3.3 7 8.7 5 8.7-5" />
        <path d="M12 22V12" />
      </svg>
    ),
  },
  {
    key: "products",
    label: "Products",
    available: true,
    icon: (
      <svg
        className="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="m7.5 4.27 9 5.15" />
        <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
        <path d="m3.3 7 8.7 5 8.7-5" />
        <path d="M12 22V12" />
      </svg>
    ),
  },
  {
    key: "stock",
    label: "Stock Management",
    available: true,
    icon: (
      <svg
        className="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 9h18v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9Z" />
        <path d="m3 9 2.45-4.9A2 2 0 0 1 7.24 3h9.52a2 2 0 0 1 1.8 1.1L21 9" />
        <path d="M12 3v6" />
      </svg>
    ),
  },
  {
    key: "workdays",
    label: "Workdays",
    available: true,
    icon: (
      <svg
        className="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4" />
        <path d="M8 2v4" />
        <path d="M3 10h18" />
        <path d="m9 16 2 2 4-4" />
      </svg>
    ),
  },
  {
    key: "reports",
    label: "Reports",
    available: false,
    icon: (
      <svg
        className="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 3v18h18" />
        <path d="m19 9-5 5-4-4-3 3" />
      </svg>
    ),
  },
  {
    key: "settings",
    label: "Settings",
    available: true,
    icon: (
      <svg
        className="h-5 w-5 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
      </svg>
    ),
  },
];

function getInitials(fullName: string, username: string): string {
  const source = fullName.trim() || username.trim() || "KS";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function AuthenticatedWorkspace() {
  const { user, isLoading, logout } = useAuth();
  const [activePage, setActivePage] = useState<ActivePageKey>("dashboard");
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [navNotice, setNavNotice] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(readStoredTheme);
  const [appearance, setAppearance] =
    useState<AppearanceMode>(readStoredAppearance);

  const [workdays, setWorkdays] = useState<WorkdaySummary[]>([]);
  const [selectedWorkdayId, setSelectedWorkdayId] = useState<number | null>(
    null,
  );
  const [customers, setCustomers] = useState<SelectableCustomer[]>([]);
  const [products, setProducts] = useState<SelectableProduct[]>([]);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);

  const userMenuRef = useRef<HTMLDivElement | null>(null);

  const openWorkdayId = useMemo(() => {
    const open = workdays.find((w) => w.status === "OPEN");
    return open ? open.id : null;
  }, [workdays]);

  const handleCustomerCreated = useCallback((created: SelectableCustomer) => {
    setCustomers((prev) => {
      const withoutDuplicate = prev.filter((item) => item.id !== created.id);
      return [created, ...withoutDuplicate];
    });
  }, []);

  const runSalesCollectionsContextLoad = useCallback(
    (isCancelled: () => boolean) => {
      void Promise.resolve().then(async () => {
        if (isCancelled()) return;
        setContextLoading(true);
        setContextError(null);
        try {
          const [workdaysRes, customersRes, productsRes] = await Promise.all([
            fetchJsonWithSession<{ workdays?: WorkdaySummary[] }>("/workdays"),
            fetchJsonWithSession<{ customers?: SelectableCustomer[] }>(
              "/catalog/customers",
            ),
            fetchJsonWithSession<{ products?: SelectableProduct[] }>(
              "/catalog/products",
            ),
          ]);
          if (isCancelled()) return;

          const fetchedWorkdays = Array.isArray(workdaysRes.workdays)
            ? workdaysRes.workdays
            : [];
          const fetchedCustomers = Array.isArray(customersRes.customers)
            ? customersRes.customers
            : [];
          const fetchedProducts = Array.isArray(productsRes.products)
            ? productsRes.products
            : [];

          setWorkdays(fetchedWorkdays);
          setCustomers(fetchedCustomers);
          setProducts(fetchedProducts);

          setSelectedWorkdayId((prev) => {
            if (prev && fetchedWorkdays.some((w) => w.id === prev)) {
              return prev;
            }
            const openWorkday = fetchedWorkdays.find(
              (w) => w.status === "OPEN",
            );
            if (openWorkday) return openWorkday.id;
            return fetchedWorkdays[0] ? fetchedWorkdays[0].id : null;
          });
        } catch (err) {
          if (!isCancelled()) {
            setContextError(
              err instanceof Error
                ? err.message
                : "Failed to load workdays, customers, and products",
            );
          }
        } finally {
          if (!isCancelled()) {
            setContextLoading(false);
          }
        }
      });
    },
    [],
  );

  const refreshSalesCollectionsContext = useCallback(() => {
    runSalesCollectionsContextLoad(() => false);
  }, [runSalesCollectionsContextLoad]);

  useEffect(() => {
    if (!user) return;
    if (
      activePage !== "dashboard" &&
      activePage !== "sales" &&
      activePage !== "collections"
    ) {
      return;
    }
    let cancelled = false;
    runSalesCollectionsContextLoad(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [user, activePage, runSalesCollectionsContextLoad]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.setAttribute("data-theme", "dark");
    } else {
      root.removeAttribute("data-theme");
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors
    }
  }, [theme]);

  useEffect(() => {
    const root = document.documentElement;
    if (appearance === "standard") {
      root.setAttribute("data-appearance", "standard");
    } else {
      root.removeAttribute("data-appearance");
    }
    try {
      window.localStorage.setItem(APPEARANCE_STORAGE_KEY, appearance);
    } catch {
      // Ignore storage access errors
    }
  }, [appearance]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(event.target as Node)
      ) {
        setUserMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setUserMenuOpen(false);
        setMobileNavOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  if (isLoading) {
    return (
      <div className="ks-app-shell min-h-screen flex items-center justify-center p-4">
        <div className="text-center">
          <div className="mx-auto h-9 w-9 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent" />
          <p className="mt-3 text-sm font-medium ks-text-secondary">
            Restoring authenticated session...
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  async function handleLogout() {
    setUserMenuOpen(false);
    setMobileNavOpen(false);
    setIsLoggingOut(true);
    try {
      await logout();
    } finally {
      setIsLoggingOut(false);
    }
  }

  function handleNavClick(item: NavItem) {
    if (
      item.available &&
      (item.key === "dashboard" ||
        item.key === "sales" ||
        item.key === "collections" ||
        item.key === "customers" ||
        item.key === "products" ||
        item.key === "stock" ||
        item.key === "workdays" ||
        item.key === "settings")
    ) {
      setActivePage(item.key);
      setNavNotice(null);
      setMobileNavOpen(false);
      return;
    }
    setNavNotice(
      `${item.label} is scheduled for a future milestone step and is not yet implemented.`,
    );
    setMobileNavOpen(false);
  }

  const isSalesCollectionsActive =
    activePage === "sales" || activePage === "collections";

  const userInitials = getInitials(user.full_name, user.username);
  const pageTitle =
    activePage === "sales"
      ? "Sales Management"
      : activePage === "collections"
        ? "Collections & Settlement"
        : activePage === "customers"
          ? "Customers"
          : activePage === "products"
            ? "Products"
            : activePage === "stock"
              ? "Stock Management"
              : activePage === "workdays"
                ? "Workday Management"
                : activePage === "settings"
                  ? "Settings"
                  : "Dashboard";
  const pageBadge =
    activePage === "sales"
      ? "Sales"
      : activePage === "collections"
        ? "Collections & Settlement"
        : activePage === "customers"
          ? "Directory"
          : activePage === "products"
            ? "Catalog"
            : activePage === "stock"
              ? "Stock"
              : activePage === "workdays"
                ? "Workdays"
                : activePage === "settings"
                  ? "Retention"
                  : "Overview";
  const pageDescription =
    activePage === "sales"
      ? "Record sales against an OPEN workday, inspect sale balances, and void unallocated sales"
      : activePage === "collections"
        ? "Customer payments, personal contribution recovery, admin remittances, and daily settlement"
        : activePage === "customers"
          ? "Customer accounts, cities, contact numbers, and notes"
          : activePage === "products"
            ? "Product catalog, base units, and configurable selling units"
            : activePage === "stock"
              ? "Workday base-unit stock overview, physical-return reconciliation, and movements"
              : activePage === "workdays"
                ? "Open, monitor, and close daily business workdays in Africa/Addis_Ababa"
                : activePage === "settings"
                  ? "Data management and read-only workday retention eligibility preview"
                  : "Kenean's Personal Sales & Collection Manager";

  const renderNavList = (isCollapsedDesktop: boolean) => (
    <nav
      aria-label="Primary Workspace Navigation"
      className="flex-1 space-y-1 px-2.5 py-4"
    >
      {NAV_ITEMS.map((item) => {
        const isActive = item.key === activePage;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => handleNavClick(item)}
            aria-current={isActive ? "page" : undefined}
            title={
              isCollapsedDesktop
                ? item.available
                  ? item.label
                  : `${item.label} (Coming soon)`
                : undefined
            }
            className={`group flex w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
              isActive
                ? "ks-nav-item-active"
                : item.available
                  ? "ks-nav-item"
                  : "ks-nav-item-upcoming"
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <span
                className={
                  isActive
                    ? "text-amber-300"
                    : "text-slate-300/80 group-hover:text-white"
                }
              >
                {item.icon}
              </span>
              {!isCollapsedDesktop && (
                <span className="truncate">{item.label}</span>
              )}
            </span>

            {!isCollapsedDesktop && !item.available && (
              <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium tracking-wide text-slate-300">
                Coming soon
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="ks-app-shell min-h-screen flex">
      {/* Mobile navigation backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Mobile slide-over drawer */}
      <aside
        id="mobile-navigation-drawer"
        aria-label="Mobile Navigation Drawer"
        aria-hidden={!mobileNavOpen}
        className={`ks-sidebar fixed inset-y-0 left-0 z-50 flex w-72 flex-col transition-transform duration-200 ease-out lg:hidden ${
          mobileNavOpen
            ? "translate-x-0"
            : "-translate-x-full pointer-events-none"
        }`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="ks-brand-badge flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold">
              KS
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white">
                Kenean&apos;s Manager
              </p>
              <p className="truncate text-[11px] text-amber-300/90">
                Sales &amp; Collection
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation menu"
            className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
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

        <div className="flex-1 overflow-y-auto">{renderNavList(false)}</div>

        <div className="border-t border-white/10 p-4">
          <div className="rounded-xl bg-white/6 px-3 py-2.5 text-xs text-slate-300">
            <p className="font-medium text-white truncate">{user.full_name}</p>
            <p className="truncate text-slate-400">@{user.username}</p>
          </div>
        </div>
      </aside>

      {/* Desktop / Tablet persistent sidebar */}
      <aside
        aria-label="Sidebar Navigation"
        className={`ks-sidebar hidden lg:flex lg:shrink-0 lg:flex-col transition-all duration-200 ${
          desktopCollapsed ? "lg:w-20" : "lg:w-72"
        }`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="ks-brand-badge flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold">
              KS
            </div>
            {!desktopCollapsed && (
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  Kenean&apos;s Manager
                </p>
                <p className="truncate text-[11px] text-amber-300/90">
                  Sales &amp; Collection
                </p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setDesktopCollapsed((prev) => !prev)}
            aria-label={
              desktopCollapsed ? "Expand sidebar" : "Collapse sidebar"
            }
            aria-expanded={!desktopCollapsed}
            className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            <svg
              className={`h-4 w-4 transition-transform ${
                desktopCollapsed ? "rotate-180" : ""
              }`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {renderNavList(desktopCollapsed)}
        </div>

        <div className="border-t border-white/10 p-3">
          <div
            className={`flex items-center gap-2.5 rounded-xl bg-white/6 px-3 py-2.5 ${
              desktopCollapsed ? "justify-center" : ""
            }`}
          >
            <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
            {!desktopCollapsed && (
              <div className="min-w-0 text-xs">
                <p className="truncate font-medium text-white">
                  TiDB Session Active
                </p>
                <p className="truncate text-slate-400">Owner Workspace</p>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Application header */}
        <header className="ks-header sticky top-0 z-30 border-b ks-border-subtle backdrop-blur-md">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                aria-controls="mobile-navigation-drawer"
                aria-expanded={mobileNavOpen}
                className="inline-flex items-center justify-center rounded-xl border ks-border-subtle p-2 ks-text-secondary hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 lg:hidden"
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
                  <line x1="4" y1="6" x2="20" y2="6" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <line x1="4" y1="18" x2="20" y2="18" />
                </svg>
              </button>

              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate text-base font-bold tracking-tight ks-text-primary sm:text-lg">
                    {pageTitle}
                  </h1>
                  <span className="hidden sm:inline-flex items-center rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/25">
                    {pageBadge}
                  </span>
                </div>
                <p className="hidden truncate text-xs ks-text-muted sm:block">
                  {pageDescription}
                </p>
              </div>
            </div>

            {/* Right controls: Appearance, Theme & User Menu */}
            <div className="flex items-center gap-2 sm:gap-3">
              {/* Appearance Switcher (Premium / Standard) */}
              <div
                role="group"
                aria-label="Workspace appearance style"
                className="hidden sm:inline-flex items-center rounded-xl border ks-border-subtle p-0.5 ks-control-group"
              >
                <button
                  type="button"
                  onClick={() => setAppearance("premium")}
                  aria-pressed={appearance === "premium"}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-600 ${
                    appearance === "premium"
                      ? "ks-control-active"
                      : "ks-text-muted hover:ks-text-primary"
                  }`}
                >
                  Premium
                </button>
                <button
                  type="button"
                  onClick={() => setAppearance("standard")}
                  aria-pressed={appearance === "standard"}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-emerald-600 ${
                    appearance === "standard"
                      ? "ks-control-active"
                      : "ks-text-muted hover:ks-text-primary"
                  }`}
                >
                  Standard
                </button>
              </div>

              {/* Light / Dark Mode Toggle */}
              <button
                type="button"
                onClick={() =>
                  setTheme((prev) => (prev === "dark" ? "light" : "dark"))
                }
                aria-label={
                  theme === "dark"
                    ? "Switch to light mode"
                    : "Switch to dark mode"
                }
                aria-pressed={theme === "dark"}
                className="inline-flex items-center gap-1.5 rounded-xl border ks-border-subtle px-2.5 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
              >
                {theme === "dark" ? (
                  <>
                    <svg
                      className="h-4 w-4 text-amber-400"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="12" cy="12" r="4" />
                      <path d="M12 2v2" />
                      <path d="M12 20v2" />
                      <path d="m4.93 4.93 1.41 1.41" />
                      <path d="m17.66 17.66 1.41 1.41" />
                      <path d="M2 12h2" />
                      <path d="M20 12h2" />
                      <path d="m6.34 17.66-1.41 1.41" />
                      <path d="m19.07 4.93-1.41 1.41" />
                    </svg>
                    <span className="hidden md:inline">Light</span>
                  </>
                ) : (
                  <>
                    <svg
                      className="h-4 w-4 text-slate-700"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
                    </svg>
                    <span className="hidden md:inline">Dark</span>
                  </>
                )}
              </button>

              {/* User Profile & Sign-out Menu */}
              <div className="relative" ref={userMenuRef}>
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((prev) => !prev)}
                  aria-haspopup="menu"
                  aria-expanded={userMenuOpen}
                  aria-label="Open user account menu"
                  className="flex items-center gap-2.5 rounded-xl border ks-border-subtle py-1 pl-1.5 pr-2.5 text-left hover:bg-slate-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  <span className="ks-brand-badge flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold">
                    {userInitials}
                  </span>
                  <div className="hidden text-left sm:block">
                    <p className="max-w-[140px] truncate text-xs font-semibold ks-text-primary">
                      {user.full_name}
                    </p>
                    <p className="max-w-[140px] truncate text-[11px] ks-text-muted">
                      @{user.username}
                    </p>
                  </div>
                  <svg
                    className={`h-4 w-4 ks-text-muted transition-transform ${
                      userMenuOpen ? "rotate-180" : ""
                    }`}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>

                {userMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Account and display options"
                    className="ks-surface-card absolute right-0 mt-2 w-64 origin-top-right rounded-2xl p-2 shadow-xl z-50"
                  >
                    <div className="border-b ks-border-subtle px-3 py-2.5">
                      <p className="truncate text-sm font-semibold ks-text-primary">
                        {user.full_name}
                      </p>
                      <p className="truncate text-xs ks-text-muted">
                        @{user.username} &middot; Account #{user.id}
                      </p>
                    </div>

                    {/* Mobile-visible appearance selector inside user menu */}
                    <div className="border-b ks-border-subtle px-3 py-2.5 sm:hidden">
                      <p className="text-[11px] font-medium uppercase tracking-wider ks-text-muted">
                        Appearance
                      </p>
                      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setAppearance("premium")}
                          aria-pressed={appearance === "premium"}
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                            appearance === "premium"
                              ? "ks-control-active"
                              : "border ks-border-subtle ks-text-secondary"
                          }`}
                        >
                          Premium
                        </button>
                        <button
                          type="button"
                          onClick={() => setAppearance("standard")}
                          aria-pressed={appearance === "standard"}
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                            appearance === "standard"
                              ? "ks-control-active"
                              : "border ks-border-subtle ks-text-secondary"
                          }`}
                        >
                          Standard
                        </button>
                      </div>
                    </div>

                    <div className="pt-1.5">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleLogout()}
                        disabled={isLoggingOut}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-red-600 hover:bg-red-500/10 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 dark:text-red-400"
                      >
                        <svg
                          className="h-4 w-4 shrink-0"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                          <polyline points="16 17 21 12 16 7" />
                          <line x1="21" y1="12" x2="9" y2="12" />
                        </svg>
                        <span>
                          {isLoggingOut ? "Signing out..." : "Sign out"}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Main workspace content */}
        <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-6 sm:px-6 lg:px-8">
          {/* Navigation feedback banner when clicking an unimplemented module */}
          {navNotice && (
            <div
              role="status"
              className="ks-surface-card flex items-center justify-between gap-3 rounded-2xl border-l-4 border-l-amber-500 px-4 py-3 text-sm"
            >
              <p className="ks-text-secondary">{navNotice}</p>
              <button
                type="button"
                onClick={() => setNavNotice(null)}
                aria-label="Dismiss module notice"
                className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium ks-text-muted hover:ks-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
              >
                Dismiss
              </button>
            </div>
          )}

          {activePage === "dashboard" ? (
            <BusinessDashboard
              operatorName={user.full_name || user.username}
              selectedWorkdayId={selectedWorkdayId}
              onNavigatePage={setActivePage}
            />
          ) : activePage === "customers" ? (
            <CustomersPage />
          ) : activePage === "products" ? (
            <ProductsPage />
          ) : activePage === "stock" ? (
            <StockPage />
          ) : activePage === "workdays" ? (
            <WorkdaysPage />
          ) : activePage === "settings" ? (
            <SettingsPage />
          ) : isSalesCollectionsActive ? (
            <div className="space-y-4">
              <div className="ks-surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-semibold ks-text-primary">
                    Open Workday: {openWorkdayId ? `#${openWorkdayId}` : "None"}
                  </span>
                  <label className="flex items-center gap-2 ks-text-secondary">
                    <span>Selected Workday:</span>
                    <select
                      value={selectedWorkdayId ? String(selectedWorkdayId) : ""}
                      onChange={(e) =>
                        setSelectedWorkdayId(
                          e.target.value ? Number(e.target.value) : null,
                        )
                      }
                      className="rounded-lg border ks-border-subtle bg-transparent px-2.5 py-1 text-xs font-medium ks-text-primary"
                    >
                      <option value="">All / None</option>
                      {workdays.map((w) => (
                        <option key={w.id} value={String(w.id)}>
                          #{w.id} — {w.workday_date} ({w.status})
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <button
                  type="button"
                  onClick={() => refreshSalesCollectionsContext()}
                  disabled={contextLoading}
                  className="rounded-lg border ks-border-subtle px-3 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10 disabled:opacity-50"
                >
                  {contextLoading ? "Refreshing..." : "Refresh Context"}
                </button>
              </div>

              {contextError && (
                <p className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-4 py-2.5 text-xs text-rose-800 dark:text-rose-300">
                  {contextError}
                </p>
              )}

              <SalesCollectionsWorkspace
                mode={activePage === "sales" ? "sales" : "collections"}
                openWorkdayId={openWorkdayId}
                selectedWorkdayId={selectedWorkdayId}
                customers={customers}
                products={products}
                onCustomerCreated={handleCustomerCreated}
              />
            </div>
          ) : (
            <BusinessDashboard
              operatorName={user.full_name || user.username}
              selectedWorkdayId={selectedWorkdayId}
              onNavigatePage={setActivePage}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export function App() {
  const isOnline = useOnlineStatus();

  return (
    <AuthProvider>
      <OfflineBanner isOnline={isOnline} />
      <PWAControls />
      <AuthenticatedWorkspace />
    </AuthProvider>
  );
}

export default App;
