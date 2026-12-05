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
  closeWorkday,
  getOpenWorkday,
  getWorkdays,
  openWorkday,
  type DailyWorkday,
} from "../services/workdayService";
import {
  getAddisAbabaTodayString,
  validateStrictWorkDate,
} from "../utils/workdayDate";

type HistoryStatusFilter = "all" | "OPEN" | "CLOSED";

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

/**
 * Formats an ISO timestamp in Africa/Addis_Ababa without altering date-only strings.
 */
function formatTimestampAddisAbaba(isoTimestamp: string | null): string {
  if (!isoTimestamp) return "—";
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return isoTimestamp;
  }
  return `${dateTimeFormatter.format(parsed)} EAT`;
}

function formatWorkdayError(
  err: unknown,
  fallbackMessage: string,
  context: "open" | "close",
): string {
  if (!(err instanceof ApiError)) {
    return fallbackMessage;
  }

  const rawMessage = err.message.trim();
  const lower = rawMessage.toLowerCase();

  if (err.status === 0) {
    return `Network error: ${rawMessage || "unable to reach the server."}`;
  }

  if (
    lower.includes("missing physical return reconciliation") ||
    lower.includes("missing physical-return reconciliation")
  ) {
    return `${rawMessage} Please complete Stock Management and physical return reconciliation before closing this workday.`;
  }

  if (
    lower.includes("unexplained discrepancy") ||
    (lower.includes("discrepancy") && lower.includes("explanation"))
  ) {
    return `${rawMessage} Please review stock reconciliation in Stock Management and provide a discrepancy explanation before closing this workday.`;
  }

  if (lower.includes("already closed")) {
    return (
      rawMessage || "This workday is already CLOSED and cannot be closed again."
    );
  }

  if (context === "open" && err.status === 409) {
    return (
      rawMessage ||
      "Cannot open workday due to a conflict with an existing open workday or business date."
    );
  }

  return rawMessage || fallbackMessage;
}

export function WorkdaysPage() {
  const [openWorkdayRecord, setOpenWorkdayRecord] =
    useState<DailyWorkday | null>(null);
  const [workdays, setWorkdays] = useState<DailyWorkday[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // History filters (client-side only)
  const [statusFilter, setStatusFilter] = useState<HistoryStatusFilter>("all");
  const [dateSearch, setDateSearch] = useState<string>("");

  // Open Workday Modal state
  const [openModalOpen, setOpenModalOpen] = useState<boolean>(false);
  const [workDateInput, setWorkDateInput] = useState<string>(() =>
    getAddisAbabaTodayString(),
  );
  const [openFormError, setOpenFormError] = useState<string | null>(null);
  const [isOpeningWorkday, setIsOpeningWorkday] = useState<boolean>(false);

  // Close Workday Modal state
  const [closingTarget, setClosingTarget] = useState<DailyWorkday | null>(null);
  const [closingNotesInput, setClosingNotesInput] = useState<string>("");
  const [closeFormError, setCloseFormError] = useState<string | null>(null);
  const [isClosingWorkday, setIsClosingWorkday] = useState<boolean>(false);

  const openDateInputRef = useRef<HTMLInputElement | null>(null);
  const closingNotesInputRef = useRef<HTMLTextAreaElement | null>(null);

  const loadWorkdayData = useCallback(async (initial: boolean) => {
    if (initial) {
      setIsLoading(true);
    } else {
      setIsRefreshing(true);
    }
    setLoadError(null);

    try {
      const [currentOpen, recentHistory] = await Promise.all([
        getOpenWorkday(),
        getWorkdays(30),
      ]);
      setOpenWorkdayRecord(currentOpen);
      setWorkdays(recentHistory);
    } catch (err) {
      setLoadError(
        formatWorkdayError(
          err,
          "Unable to load workday information. Please try again.",
          "open",
        ),
      );
    } finally {
      if (initial) {
        setIsLoading(false);
      } else {
        setIsRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    let isCancelled = false;

    async function runInitialFetch() {
      setIsLoading(true);
      setLoadError(null);
      try {
        const [currentOpen, recentHistory] = await Promise.all([
          getOpenWorkday(),
          getWorkdays(30),
        ]);
        if (!isCancelled) {
          setOpenWorkdayRecord(currentOpen);
          setWorkdays(recentHistory);
        }
      } catch (err) {
        if (!isCancelled) {
          setLoadError(
            formatWorkdayError(
              err,
              "Unable to load workday information. Please try again.",
              "open",
            ),
          );
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }

    void runInitialFetch();

    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    if (openModalOpen) {
      openDateInputRef.current?.focus();
    }
  }, [openModalOpen]);

  useEffect(() => {
    if (closingTarget) {
      closingNotesInputRef.current?.focus();
    }
  }, [closingTarget]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (closingTarget && !isClosingWorkday) {
        setClosingTarget(null);
        setCloseFormError(null);
        return;
      }
      if (openModalOpen && !isOpeningWorkday) {
        setOpenModalOpen(false);
        setOpenFormError(null);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [closingTarget, isClosingWorkday, openModalOpen, isOpeningWorkday]);

  const filteredWorkdays = useMemo(() => {
    const normalizedDate = dateSearch.trim().toLowerCase();

    return workdays.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) {
        return false;
      }
      if (
        normalizedDate &&
        !item.work_date.toLowerCase().includes(normalizedDate)
      ) {
        return false;
      }
      return true;
    });
  }, [workdays, statusFilter, dateSearch]);

  const hasHistoryFilters = statusFilter !== "all" || dateSearch.trim() !== "";

  function openNewWorkdayModal() {
    if (openWorkdayRecord) {
      setBannerMessage({
        type: "error",
        text: `Workday ${openWorkdayRecord.work_date} is already OPEN. Close it before opening another workday.`,
      });
      return;
    }
    setWorkDateInput(getAddisAbabaTodayString());
    setOpenFormError(null);
    setOpenModalOpen(true);
  }

  async function handleOpenWorkdaySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isOpeningWorkday) return;

    if (openWorkdayRecord) {
      setOpenFormError(
        `Workday ${openWorkdayRecord.work_date} is already OPEN. Close it before opening a new workday.`,
      );
      return;
    }

    const dateError = validateStrictWorkDate(workDateInput);
    if (dateError) {
      setOpenFormError(dateError);
      return;
    }

    const cleanDate = workDateInput.trim();
    setOpenFormError(null);
    setIsOpeningWorkday(true);

    try {
      const opened = await openWorkday(cleanDate);
      setOpenModalOpen(false);
      setBannerMessage({
        type: "success",
        text: `Opened workday for ${opened.work_date} (Workday #${opened.id}).`,
      });
      await loadWorkdayData(false);
    } catch (err) {
      setOpenFormError(
        formatWorkdayError(
          err,
          "Unable to open workday. Please try again.",
          "open",
        ),
      );
    } finally {
      setIsOpeningWorkday(false);
    }
  }

  function openCloseWorkdayModal(target: DailyWorkday) {
    if (target.status !== "OPEN") {
      setBannerMessage({
        type: "error",
        text: `Workday ${target.work_date} is already CLOSED.`,
      });
      return;
    }
    setClosingTarget(target);
    setClosingNotesInput(target.closing_notes ?? "");
    setCloseFormError(null);
  }

  async function handleCloseWorkdaySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!closingTarget || isClosingWorkday) return;

    setCloseFormError(null);
    setIsClosingWorkday(true);

    try {
      const trimmed = closingNotesInput.trim();
      const notesToSubmit = trimmed.length > 0 ? trimmed : null;
      const closed = await closeWorkday(closingTarget.id, notesToSubmit);
      setClosingTarget(null);
      setClosingNotesInput("");
      setBannerMessage({
        type: "success",
        text: `Closed workday ${closed.work_date} (Workday #${closed.id}).`,
      });
      await loadWorkdayData(false);
    } catch (err) {
      setCloseFormError(
        formatWorkdayError(
          err,
          "Unable to close workday. Please try again.",
          "close",
        ),
      );
    } finally {
      setIsClosingWorkday(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* A. Page Header */}
      <section className="ks-surface-card flex flex-col justify-between gap-4 rounded-2xl p-5 sm:flex-row sm:items-center sm:p-6">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-bold tracking-tight ks-text-primary sm:text-xl">
              Workday Management
            </h2>
            <span className="inline-flex items-center rounded-full bg-emerald-500/12 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/25">
              Africa/Addis_Ababa
            </span>
          </div>
          <p className="mt-1 text-sm ks-text-muted">
            Open daily business workdays, monitor the active workday, close
            completed workdays after reconciliation, and review recent workday
            history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
          <button
            type="button"
            onClick={() => void loadWorkdayData(false)}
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

          {!openWorkdayRecord && !isLoading && (
            <button
              type="button"
              onClick={openNewWorkdayModal}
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
              <span>Open Workday</span>
            </button>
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

      {/* B. Active Workday Section */}
      <section aria-labelledby="active-workday-heading">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3
            id="active-workday-heading"
            className="text-sm font-semibold uppercase tracking-wider ks-text-muted"
          >
            Active Workday
          </h3>
          <span className="text-xs ks-text-muted">
            Only one workday may be OPEN at a time
          </span>
        </div>

        {isLoading ? (
          <div className="ks-surface-card flex flex-col items-center justify-center rounded-2xl py-12 px-4 text-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent" />
            <p className="mt-3 text-sm font-medium ks-text-secondary">
              Checking active workday status...
            </p>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="ks-surface-card rounded-2xl border-l-4 border-l-red-500 p-6"
          >
            <p className="text-sm font-semibold text-red-600 dark:text-red-400">
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => void loadWorkdayData(true)}
              className="mt-4 inline-flex items-center rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
            >
              Retry loading workdays
            </button>
          </div>
        ) : openWorkdayRecord ? (
          <article className="ks-surface-card rounded-2xl p-5 sm:p-6">
            <div className="flex flex-col justify-between gap-4 border-b ks-border-subtle pb-5 sm:flex-row sm:items-center">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-xl font-bold tracking-tight ks-text-primary">
                    {openWorkdayRecord.work_date}
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/30">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    OPEN
                  </span>
                  <span className="ks-pill-neutral rounded-full px-2.5 py-0.5 text-xs font-medium">
                    Workday #{openWorkdayRecord.id}
                  </span>
                </div>
                <p className="text-xs ks-text-muted">
                  Opened at{" "}
                  <span className="font-medium ks-text-secondary">
                    {formatTimestampAddisAbaba(openWorkdayRecord.opened_at)}
                  </span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => openCloseWorkdayModal(openWorkdayRecord)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-amber-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 transition-colors sm:shrink-0"
              >
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
                <span>Close Workday</span>
              </button>
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
              <div className="rounded-xl border ks-border-subtle p-3.5">
                <dt className="ks-text-muted">Workday Date</dt>
                <dd className="mt-1 text-sm font-semibold ks-text-primary">
                  {openWorkdayRecord.work_date}
                </dd>
              </div>

              <div className="rounded-xl border ks-border-subtle p-3.5">
                <dt className="ks-text-muted">Workday ID</dt>
                <dd className="mt-1 text-sm font-semibold ks-text-primary">
                  #{openWorkdayRecord.id}
                </dd>
              </div>

              <div className="rounded-xl border ks-border-subtle p-3.5">
                <dt className="ks-text-muted">Opened Timestamp</dt>
                <dd className="mt-1 text-sm font-semibold ks-text-primary">
                  {formatTimestampAddisAbaba(openWorkdayRecord.opened_at)}
                </dd>
              </div>
            </dl>
          </article>
        ) : (
          <div className="ks-surface-card flex flex-col items-start justify-between gap-4 rounded-2xl p-6 sm:flex-row sm:items-center">
            <div>
              <span className="ks-pill-neutral inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold">
                No Open Workday
              </span>
              <h4 className="mt-2 text-base font-bold ks-text-primary">
                There is currently no open workday
              </h4>
              <p className="mt-1 text-sm ks-text-muted">
                Open a workday for today ({getAddisAbabaTodayString()} in
                Africa/Addis_Ababa) or a valid business date to begin daily
                operations.
              </p>
            </div>

            <button
              type="button"
              onClick={openNewWorkdayModal}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 transition-colors sm:shrink-0"
            >
              <span>Open Workday</span>
            </button>
          </div>
        )}
      </section>

      {/* E. Workday History Section */}
      <section aria-labelledby="workday-history-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3
              id="workday-history-heading"
              className="text-sm font-semibold uppercase tracking-wider ks-text-muted"
            >
              Recent Workday History
            </h3>
          </div>
          <span className="text-xs ks-text-muted">
            Showing up to 30 most recent workdays
          </span>
        </div>

        {/* Client-side Filter Controls */}
        <div className="ks-surface-card rounded-2xl p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-5">
              <label
                htmlFor="workday-date-filter"
                className="block text-xs font-medium ks-text-secondary"
              >
                Filter by date
              </label>
              <input
                id="workday-date-filter"
                type="search"
                value={dateSearch}
                onChange={(e) => setDateSearch(e.target.value)}
                placeholder="Search YYYY-MM-DD (e.g. 2026-12)..."
                className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
              />
            </div>

            <div className="sm:col-span-4">
              <label
                htmlFor="workday-status-filter"
                className="block text-xs font-medium ks-text-secondary"
              >
                Status filter
              </label>
              <select
                id="workday-status-filter"
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as HistoryStatusFilter)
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
                  value="OPEN"
                  className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                >
                  Open
                </option>
                <option
                  value="CLOSED"
                  className="bg-white text-slate-900 dark:bg-slate-900 dark:text-slate-100"
                >
                  Closed
                </option>
              </select>
            </div>

            <div className="sm:col-span-3 flex sm:justify-end">
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("all");
                  setDateSearch("");
                }}
                disabled={!hasHistoryFilters}
                className="w-full sm:w-auto rounded-xl border ks-border-subtle px-3.5 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
              >
                Clear filters
              </button>
            </div>
          </div>
        </div>

        {/* History List */}
        <div className="ks-surface-card overflow-hidden rounded-2xl">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
              <div className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-600 border-t-transparent" />
              <p className="mt-3 text-sm font-medium ks-text-secondary">
                Loading workday history...
              </p>
            </div>
          ) : workdays.length === 0 ? (
            <div className="p-10 text-center">
              <h4 className="text-base font-semibold ks-text-primary">
                No workdays recorded yet
              </h4>
              <p className="mt-1 text-sm ks-text-muted">
                Open a workday above to begin recording daily operations.
              </p>
            </div>
          ) : filteredWorkdays.length === 0 ? (
            <div className="p-10 text-center">
              <h4 className="text-base font-semibold ks-text-primary">
                No matching workdays
              </h4>
              <p className="mt-1 text-sm ks-text-muted">
                No workdays in recent history match the selected status or date
                filter.
              </p>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter("all");
                  setDateSearch("");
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
                      <th scope="col" className="px-6 py-3.5">
                        Workday Date
                      </th>
                      <th scope="col" className="px-4 py-3.5">
                        ID
                      </th>
                      <th scope="col" className="px-4 py-3.5">
                        Status
                      </th>
                      <th scope="col" className="px-4 py-3.5">
                        Opened At
                      </th>
                      <th scope="col" className="px-4 py-3.5">
                        Closed At
                      </th>
                      <th scope="col" className="px-6 py-3.5">
                        Closing Notes
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y ks-border-subtle">
                    {filteredWorkdays.map((item) => (
                      <tr
                        key={item.id}
                        className="transition-colors hover:bg-slate-500/5"
                      >
                        <td className="px-6 py-4 font-semibold ks-text-primary">
                          {item.work_date}
                        </td>
                        <td className="px-4 py-4 ks-text-muted">#{item.id}</td>
                        <td className="px-4 py-4">
                          {item.status === "OPEN" ? (
                            <span className="inline-flex items-center rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                              OPEN
                            </span>
                          ) : (
                            <span className="ks-pill-neutral inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold">
                              CLOSED
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-4 text-xs ks-text-secondary">
                          {formatTimestampAddisAbaba(item.opened_at)}
                        </td>
                        <td className="px-4 py-4 text-xs ks-text-secondary">
                          {item.closed_at
                            ? formatTimestampAddisAbaba(item.closed_at)
                            : "—"}
                        </td>
                        <td className="max-w-xs px-6 py-4 text-xs ks-text-secondary">
                          {item.closing_notes ? (
                            <span
                              className="line-clamp-2"
                              title={item.closing_notes}
                            >
                              {item.closing_notes}
                            </span>
                          ) : (
                            <span className="italic ks-text-muted">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile & Tablet Cards */}
              <div className="divide-y ks-border-subtle lg:hidden">
                {filteredWorkdays.map((item) => (
                  <article key={item.id} className="space-y-2.5 p-4 sm:p-5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-bold ks-text-primary">
                          {item.work_date}
                        </h4>
                        <p className="text-xs ks-text-muted">
                          Workday #{item.id}
                        </p>
                      </div>
                      {item.status === "OPEN" ? (
                        <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                          OPEN
                        </span>
                      ) : (
                        <span className="ks-pill-neutral rounded-full px-2.5 py-0.5 text-xs font-semibold">
                          CLOSED
                        </span>
                      )}
                    </div>

                    <dl className="space-y-1 text-xs">
                      <div className="flex justify-between gap-2">
                        <dt className="ks-text-muted">Opened:</dt>
                        <dd className="font-medium ks-text-secondary">
                          {formatTimestampAddisAbaba(item.opened_at)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="ks-text-muted">Closed:</dt>
                        <dd className="font-medium ks-text-secondary">
                          {item.closed_at
                            ? formatTimestampAddisAbaba(item.closed_at)
                            : "—"}
                        </dd>
                      </div>
                      {item.closing_notes && (
                        <div className="pt-1">
                          <dt className="ks-text-muted">Closing Notes:</dt>
                          <dd className="mt-0.5 ks-text-secondary">
                            {item.closing_notes}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </article>
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      {/* C. Open Workday Dialog */}
      {openModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="open-workday-modal-title"
        >
          <div className="ks-surface-card w-full max-w-md rounded-2xl p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b ks-border-subtle pb-4">
              <div>
                <h3
                  id="open-workday-modal-title"
                  className="text-base font-bold ks-text-primary"
                >
                  Open Workday
                </h3>
                <p className="mt-0.5 text-xs ks-text-muted">
                  Start a new workday using the Africa/Addis_Ababa business
                  date.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpenModalOpen(false);
                  setOpenFormError(null);
                }}
                disabled={isOpeningWorkday}
                aria-label="Close open workday dialog"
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
              onSubmit={(e) => void handleOpenWorkdaySubmit(e)}
              noValidate
            >
              {openFormError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-500/40 dark:text-red-300"
                >
                  {openFormError}
                </div>
              )}

              <div>
                <label
                  htmlFor="open-workday-date-input"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Business Date (YYYY-MM-DD){" "}
                  <span className="text-red-500">*</span>
                </label>
                <input
                  ref={openDateInputRef}
                  id="open-workday-date-input"
                  type="date"
                  required
                  disabled={isOpeningWorkday}
                  value={workDateInput}
                  onChange={(e) => setWorkDateInput(e.target.value)}
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <p className="mt-1 text-[11px] ks-text-muted">
                  Pre-filled with today in Africa/Addis_Ababa (
                  {getAddisAbabaTodayString()}). Strict YYYY-MM-DD calendar date
                  required.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t ks-border-subtle pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setOpenModalOpen(false);
                    setOpenFormError(null);
                  }}
                  disabled={isOpeningWorkday}
                  className="rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isOpeningWorkday}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  {isOpeningWorkday ? "Opening..." : "Confirm Open Workday"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* D. Close Workday Confirmation Dialog */}
      {closingTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="close-workday-modal-title"
        >
          <div className="ks-surface-card w-full max-w-lg rounded-2xl p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b ks-border-subtle pb-4">
              <div>
                <h3
                  id="close-workday-modal-title"
                  className="text-base font-bold ks-text-primary"
                >
                  Close Workday {closingTarget.work_date}?
                </h3>
                <p className="mt-0.5 text-xs ks-text-muted">
                  Workday #{closingTarget.id} &middot; Opened{" "}
                  {formatTimestampAddisAbaba(closingTarget.opened_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setClosingTarget(null);
                  setCloseFormError(null);
                }}
                disabled={isClosingWorkday}
                aria-label="Close confirmation dialog"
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
              className="mt-4 space-y-4"
              onSubmit={(e) => void handleCloseWorkdaySubmit(e)}
              noValidate
            >
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                <p className="font-semibold">
                  Warning: Closing a workday is permanent and irreversible.
                </p>
                <p className="mt-1">
                  Once closed, a workday cannot be reopened or modified. All
                  products with stock activity on this workday must have
                  physical-return reconciliation completed (including an
                  explanation for any non-zero discrepancy).
                </p>
              </div>

              {closeFormError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 bg-red-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-red-700 dark:border-red-500/40 dark:text-red-300"
                >
                  {closeFormError}
                </div>
              )}

              <div>
                <label
                  htmlFor="close-workday-notes-input"
                  className="block text-xs font-semibold ks-text-secondary"
                >
                  Closing Notes (Optional)
                </label>
                <textarea
                  ref={closingNotesInputRef}
                  id="close-workday-notes-input"
                  rows={3}
                  disabled={isClosingWorkday}
                  value={closingNotesInput}
                  onChange={(e) => setClosingNotesInput(e.target.value)}
                  placeholder="Optional end-of-day summary or handover notes..."
                  className="mt-1.5 block w-full rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2.5 text-sm ks-text-primary placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                />
                <p className="mt-1 text-[11px] ks-text-muted">
                  Whitespace-only or blank notes are submitted as null.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t ks-border-subtle pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setClosingTarget(null);
                    setCloseFormError(null);
                  }}
                  disabled={isClosingWorkday}
                  className="rounded-xl border ks-border-subtle px-4 py-2 text-sm font-medium ks-text-secondary hover:bg-slate-500/10 disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isClosingWorkday}
                  className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"
                >
                  {isClosingWorkday
                    ? "Closing Workday..."
                    : "Confirm Close Workday"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default WorkdaysPage;
