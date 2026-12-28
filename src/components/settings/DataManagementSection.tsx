import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  acknowledgeRetentionExport,
  executeRetentionDeletion,
  exportRetentionZip,
  fetchRetentionPreview,
  type AcknowledgeRetentionExportResult,
  type ExecuteRetentionDeletionResult,
  type RetentionClassification,
  type RetentionEvaluationReport,
  type RetentionExportResult,
  type WorkdayRetentionAssessment,
} from "../../api/retention";

type BucketFilter = "all" | RetentionClassification;

const REQUIRED_DELETE_PHRASE = "DELETE";

function formatEvaluatedTimestamp(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Addis_Ababa",
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(parsed);
}

function classificationBadgeClasses(
  classification: RetentionClassification,
): string {
  switch (classification) {
    case "eligible":
      return "bg-emerald-500/12 text-emerald-700 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-300";
    case "retained":
      return "bg-sky-500/12 text-sky-700 ring-1 ring-inset ring-sky-500/25 dark:text-sky-300";
    case "requiring_review":
      return "bg-amber-500/12 text-amber-800 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300";
  }
}

function severityClasses(severity: "info" | "warning" | "blocker"): string {
  switch (severity) {
    case "blocker":
      return "border-rose-200 bg-rose-50/80 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200";
    case "warning":
      return "border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200";
    case "info":
      return "border ks-border-subtle bg-slate-500/5 ks-text-secondary";
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = window.URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => {
      window.URL.revokeObjectURL(objectUrl);
    }, 1000);
  }
}

function isExportExpired(expiresAtIso: string, nowMs: number): boolean {
  const parsed = Date.parse(expiresAtIso);
  if (Number.isNaN(parsed)) return false;
  return nowMs >= parsed;
}

function WorkdayAssessmentCard({
  item,
  selected,
  disabledForExport,
  onToggleSelect,
}: {
  item: WorkdayRetentionAssessment;
  selected: boolean;
  disabledForExport: boolean;
  onToggleSelect: (workdayId: number) => void;
}) {
  const isRetained = item.classification === "retained";
  const isReviewBatchCandidate = item.classification === "requiring_review";
  const hasBlockersOrWarnings = item.reasons.some(
    (r) => r.severity === "blocker" || r.severity === "warning",
  );

  const selectionRingClass = selected
    ? isReviewBatchCandidate
      ? "ring-2 ring-amber-500/60"
      : "ring-2 ring-emerald-500/50"
    : "";

  return (
    <article
      className={`ks-surface-card rounded-2xl p-4 sm:p-5 transition-colors ${selectionRingClass}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-3">
          <label className="mt-0.5 inline-flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={selected}
              disabled={isRetained || disabledForExport}
              onChange={() => onToggleSelect(item.workday_id)}
              aria-label={`Select workday ${item.work_date} for retention export`}
              className="h-4 w-4 rounded border-slate-400 text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
            />
          </label>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-semibold ks-text-primary">
                {item.work_date}
              </h4>
              <span className="text-xs ks-text-muted">
                Workday #{item.workday_id}
              </span>
              <span className="rounded-md border ks-border-subtle bg-slate-500/10 px-2 py-0.5 text-xs font-medium ks-text-secondary">
                {item.status}
              </span>
              {isRetained && (
                <span className="text-[11px] ks-text-muted">
                  Excluded (within retention window)
                </span>
              )}
              {selected && isReviewBatchCandidate && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-inset ring-amber-500/30 dark:text-amber-200">
                  Batch dependency check
                </span>
              )}
              {selected && item.classification === "eligible" && (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-500/30 dark:text-emerald-200">
                  Eligible selected
                </span>
              )}
            </div>
            <p className="mt-1 text-xs ks-text-muted">
              Closed:{" "}
              {item.closed_at ? formatEvaluatedTimestamp(item.closed_at) : "—"}
            </p>
          </div>
        </div>

        <span
          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${classificationBadgeClasses(item.classification)}`}
        >
          {item.classification.replace("_", " ")}
        </span>
      </div>

      {/* Reasons */}
      <div className="mt-3 space-y-1.5">
        {item.reasons.map((reason, idx) => (
          <div
            key={`${item.workday_id}-${reason.code}-${idx}`}
            className={`rounded-xl border px-3 py-2 text-xs ${severityClasses(reason.severity)}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{reason.code}</span>
              <span className="uppercase tracking-wide opacity-75">
                {reason.severity}
              </span>
            </div>
            <p className="mt-0.5 leading-relaxed">{reason.message}</p>
          </div>
        ))}
      </div>

      {/* Record counts & audit scope */}
      <dl className="mt-3 grid grid-cols-2 gap-2 border-t ks-border-subtle pt-3 text-xs sm:grid-cols-5">
        <div>
          <dt className="ks-text-muted">Sales</dt>
          <dd className="font-semibold ks-text-primary">
            {item.record_counts.sales}
          </dd>
        </div>
        <div>
          <dt className="ks-text-muted">Payments</dt>
          <dd className="font-semibold ks-text-primary">
            {item.record_counts.customer_payments}
          </dd>
        </div>
        <div>
          <dt className="ks-text-muted">Contributions</dt>
          <dd className="font-semibold ks-text-primary">
            {item.record_counts.personal_contributions}
          </dd>
        </div>
        <div>
          <dt className="ks-text-muted">Movements</dt>
          <dd className="font-semibold ks-text-primary">
            {item.record_counts.movements}
          </dd>
        </div>
        <div>
          <dt className="ks-text-muted">Audit Logs</dt>
          <dd className="font-semibold ks-text-primary">
            {item.associated_audit_log_ids.length}
          </dd>
        </div>
      </dl>

      {/* Resolution / cross-workday details when present */}
      {(hasBlockersOrWarnings ||
        item.cross_workday.has_cross_workday_allocations ||
        item.resolution_state.external_sale_contribution_ids.length > 0) && (
        <div className="mt-3 flex flex-wrap gap-2 border-t ks-border-subtle pt-2.5 text-[11px] ks-text-muted">
          <span>
            Settlement:{" "}
            <strong className="font-semibold ks-text-primary">
              {item.resolution_state.settlement_status ?? "none"}
            </strong>
          </span>
          {item.resolution_state.uncovered_sale_ids.length > 0 && (
            <span>
              · Uncovered sales:{" "}
              {item.resolution_state.uncovered_sale_ids.length}
            </span>
          )}
          {item.resolution_state.unrecovered_contribution_ids.length > 0 && (
            <span>
              · Unrecovered contributions:{" "}
              {item.resolution_state.unrecovered_contribution_ids.length}
            </span>
          )}
          {item.resolution_state.unconfirmed_discrepancy_ids.length > 0 && (
            <span>
              · Unconfirmed discrepancies:{" "}
              {item.resolution_state.unconfirmed_discrepancy_ids.length}
            </span>
          )}
          {item.cross_workday.has_cross_workday_allocations && (
            <span>
              · External payment links (in:{" "}
              {item.cross_workday.inbound_payment_ids.length}, out:{" "}
              {item.cross_workday.outbound_payment_ids.length})
            </span>
          )}
        </div>
      )}
    </article>
  );
}

export function DataManagementSection() {
  const [report, setReport] = useState<RetentionEvaluationReport | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<BucketFilter>("all");

  const [selectedWorkdayIds, setSelectedWorkdayIds] = useState<number[]>([]);
  const [exportedWorkdayAssessments, setExportedWorkdayAssessments] = useState<
    WorkdayRetentionAssessment[]
  >([]);
  const [exporting, setExporting] = useState<boolean>(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [activeExport, setActiveExport] =
    useState<RetentionExportResult | null>(null);
  const [exportExpired, setExportExpired] = useState<boolean>(false);

  const [savedConfirmed, setSavedConfirmed] = useState<boolean>(false);
  const [acknowledging, setAcknowledging] = useState<boolean>(false);
  const [ackError, setAckError] = useState<string | null>(null);
  const [ackResult, setAckResult] =
    useState<AcknowledgeRetentionExportResult | null>(null);

  const [deleteCheckboxConfirmed, setDeleteCheckboxConfirmed] =
    useState<boolean>(false);
  const [deletePhraseInput, setDeletePhraseInput] = useState<string>("");
  const [deleting, setDeleting] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletionResult, setDeletionResult] =
    useState<ExecuteRetentionDeletionResult | null>(null);

  const deleteInFlightRef = useRef<boolean>(false);

  const syncSelectionWithSelectable = useCallback(
    (data: RetentionEvaluationReport) => {
      const selectableIds = new Set([
        ...data.eligible.map((item) => item.workday_id),
        ...data.requiring_review.map((item) => item.workday_id),
      ]);
      setSelectedWorkdayIds((prev) =>
        prev.filter((id) => selectableIds.has(id)),
      );
    },
    [],
  );

  const runPreviewFetch = useCallback(
    async (mode: "initial" | "refresh", signal?: AbortSignal) => {
      if (mode === "refresh") {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const data = await fetchRetentionPreview(undefined, signal);
        if (signal?.aborted) return;
        setReport(data);
        syncSelectionWithSelectable(data);
      } catch (err) {
        if (signal?.aborted) return;
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load retention preview.",
        );
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [syncSelectionWithSelectable],
  );

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    void (async () => {
      try {
        const data = await fetchRetentionPreview(undefined, controller.signal);
        if (!active || controller.signal.aborted) return;
        setReport(data);
        syncSelectionWithSelectable(data);
        setError(null);
      } catch (err) {
        if (!active || controller.signal.aborted) return;
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load retention preview.",
        );
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [syncSelectionWithSelectable]);

  // Track export expiration via a timer and event checks rather than Date.now() during render.
  useEffect(() => {
    if (!activeExport) {
      return;
    }

    const expiresAtMs = Date.parse(activeExport.expires_at);
    if (Number.isNaN(expiresAtMs)) {
      return;
    }

    const remainingMs = expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      const expireNowTimer = window.setTimeout(() => {
        setExportExpired(true);
      }, 0);
      return () => window.clearTimeout(expireNowTimer);
    }

    const timeoutId = window.setTimeout(() => {
      setExportExpired(true);
    }, remainingMs);

    return () => window.clearTimeout(timeoutId);
  }, [activeExport]);

  const eligibleAssessments = useMemo(() => report?.eligible ?? [], [report]);
  const reviewAssessments = useMemo(
    () => report?.requiring_review ?? [],
    [report],
  );
  const selectableAssessments = useMemo(
    () => [...eligibleAssessments, ...reviewAssessments],
    [eligibleAssessments, reviewAssessments],
  );
  const selectableIdSet = useMemo(
    () => new Set(selectableAssessments.map((w) => w.workday_id)),
    [selectableAssessments],
  );

  const selectedAssessments = useMemo(
    () =>
      selectableAssessments.filter((w) =>
        selectedWorkdayIds.includes(w.workday_id),
      ),
    [selectableAssessments, selectedWorkdayIds],
  );

  const selectedEligibleCount = useMemo(
    () =>
      selectedAssessments.filter((w) => w.classification === "eligible").length,
    [selectedAssessments],
  );

  const selectedReviewCount = useMemo(
    () =>
      selectedAssessments.filter((w) => w.classification === "requiring_review")
        .length,
    [selectedAssessments],
  );

  const selectedAuditLogCount = useMemo(() => {
    const uniqueIds = new Set<number>();
    for (const item of selectedAssessments) {
      for (const id of item.associated_audit_log_ids) {
        uniqueIds.add(id);
      }
    }
    return uniqueIds.size;
  }, [selectedAssessments]);

  const deletionBatchAssessments = useMemo(
    () =>
      exportedWorkdayAssessments.length > 0
        ? exportedWorkdayAssessments
        : selectedAssessments,
    [exportedWorkdayAssessments, selectedAssessments],
  );

  const deletionBatchTotals = useMemo(() => {
    const auditIds = new Set<number>();
    const totals = {
      workdays: deletionBatchAssessments.length,
      sales: 0,
      sale_items: 0,
      personal_contributions: 0,
      customer_payments: 0,
      associated_allocations: 0,
      admin_remittances: 0,
      movements: 0,
      reconciliations: 0,
      settlements: 0,
      audit_logs: 0,
    };
    for (const item of deletionBatchAssessments) {
      totals.sales += item.record_counts.sales;
      totals.sale_items += item.record_counts.sale_items;
      totals.personal_contributions +=
        item.record_counts.personal_contributions;
      totals.customer_payments += item.record_counts.customer_payments;
      totals.associated_allocations +=
        item.record_counts.associated_allocations;
      totals.admin_remittances += item.record_counts.admin_remittances;
      totals.movements += item.record_counts.movements;
      totals.reconciliations += item.record_counts.reconciliations;
      totals.settlements += item.record_counts.settlements;
      for (const id of item.associated_audit_log_ids) {
        auditIds.add(id);
      }
    }
    totals.audit_logs = auditIds.size;
    return totals;
  }, [deletionBatchAssessments]);

  const toggleWorkdaySelection = useCallback(
    (workdayId: number) => {
      if (!selectableIdSet.has(workdayId)) return;
      setSelectedWorkdayIds((prev) =>
        prev.includes(workdayId)
          ? prev.filter((id) => id !== workdayId)
          : [...prev, workdayId].sort((a, b) => a - b),
      );
      setExportError(null);
    },
    [selectableIdSet],
  );

  const handleSelectAllEligible = useCallback(() => {
    setSelectedWorkdayIds(eligibleAssessments.map((item) => item.workday_id));
    setExportError(null);
  }, [eligibleAssessments]);

  const handleSelectEligibleAndReview = useCallback(() => {
    setSelectedWorkdayIds(
      selectableAssessments
        .map((item) => item.workday_id)
        .sort((a, b) => a - b),
    );
    setExportError(null);
  }, [selectableAssessments]);

  const handleClearSelection = useCallback(() => {
    setSelectedWorkdayIds([]);
    setExportError(null);
  }, []);

  const handleExportZip = useCallback(async () => {
    if (selectedWorkdayIds.length === 0) {
      setExportError(
        "Select at least one eligible or review-eligible workday before exporting.",
      );
      return;
    }

    const snapshotBatch = selectedAssessments.map((item) => ({
      ...item,
      record_counts: { ...item.record_counts },
      associated_audit_log_ids: [...item.associated_audit_log_ids],
    }));

    setExporting(true);
    setExportError(null);
    setAckError(null);
    setAckResult(null);
    setSavedConfirmed(false);
    setDeleteError(null);
    setDeletionResult(null);
    setDeleteCheckboxConfirmed(false);
    setDeletePhraseInput("");

    try {
      const exported = await exportRetentionZip(selectedWorkdayIds);
      try {
        triggerBlobDownload(exported.zip_blob, exported.filename);
      } catch {
        setExportError(
          `Export #${exported.export_id} was generated, but automatic browser download failed. Use "Download ZIP Again" below.`,
        );
      }
      setActiveExport(exported);
      setExportedWorkdayAssessments(snapshotBatch);
      setExportExpired(isExportExpired(exported.expires_at, Date.now()));
    } catch (err) {
      // Clear any prior export/acknowledgement state if the new batch export failed
      // so stale acknowledgement state cannot be associated with the rejected batch.
      setActiveExport(null);
      setAckResult(null);
      setSavedConfirmed(false);
      setExportedWorkdayAssessments([]);
      setExportError(
        err instanceof Error
          ? err.message
          : "Unable to export retention ZIP archive.",
      );
    } finally {
      setExporting(false);
    }
  }, [selectedAssessments, selectedWorkdayIds]);

  const handleRedownloadZip = useCallback(() => {
    if (!activeExport) return;
    setExportError(null);
    const expiredNow = isExportExpired(activeExport.expires_at, Date.now());
    setExportExpired(expiredNow);
    try {
      triggerBlobDownload(activeExport.zip_blob, activeExport.filename);
    } catch {
      setExportError(
        "Unable to trigger ZIP download in this browser. Refresh preview and generate a new export.",
      );
    }
  }, [activeExport]);

  const handleAcknowledgeExport = useCallback(async () => {
    if (!activeExport) return;

    if (!savedConfirmed) {
      setAckError(
        "Confirm that you have safely saved the downloaded ZIP file before acknowledging.",
      );
      return;
    }

    const expiredNow = isExportExpired(activeExport.expires_at, Date.now());
    setExportExpired(expiredNow);
    if (expiredNow) {
      setAckError(
        "This export has expired (30-minute window). Generate a fresh ZIP export.",
      );
      return;
    }

    setAcknowledging(true);
    setAckError(null);

    try {
      const result = await acknowledgeRetentionExport(
        activeExport.export_id,
        activeExport.confirmation_token,
      );
      setAckResult(result);
    } catch (err) {
      setAckError(
        err instanceof Error
          ? err.message
          : "Unable to record export save acknowledgement.",
      );
    } finally {
      setAcknowledging(false);
    }
  }, [activeExport, savedConfirmed]);

  const isDeletionReady =
    activeExport !== null &&
    ackResult !== null &&
    !exportExpired &&
    deleteCheckboxConfirmed &&
    deletePhraseInput.trim() === REQUIRED_DELETE_PHRASE &&
    !deleting;

  const handleExecutePermanentDeletion = useCallback(async () => {
    if (deleteInFlightRef.current || deleting) {
      return;
    }

    if (!activeExport) {
      setDeleteError("Generate and acknowledge a retention ZIP export first.");
      return;
    }

    if (!ackResult) {
      setDeleteError(
        "Export save acknowledgement is required before permanent deletion.",
      );
      return;
    }

    const expiredNow = isExportExpired(activeExport.expires_at, Date.now());
    setExportExpired(expiredNow);
    if (expiredNow) {
      setDeleteError(
        "This export has expired. Refresh preview and generate a fresh ZIP export.",
      );
      return;
    }

    if (
      !deleteCheckboxConfirmed ||
      deletePhraseInput.trim() !== REQUIRED_DELETE_PHRASE
    ) {
      setDeleteError(
        `Check the irreversible-deletion confirmation box and type ${REQUIRED_DELETE_PHRASE} to proceed.`,
      );
      return;
    }

    deleteInFlightRef.current = true;
    setDeleting(true);
    setDeleteError(null);

    try {
      const result = await executeRetentionDeletion({
        export_id: activeExport.export_id,
        confirmation_token: activeExport.confirmation_token,
        snapshot_fingerprint: activeExport.snapshot_fingerprint,
        confirm_permanent_delete: true,
      });

      setDeletionResult(result);
      setActiveExport(null);
      setAckResult(null);
      setSavedConfirmed(false);
      setExportedWorkdayAssessments([]);
      setDeleteCheckboxConfirmed(false);
      setDeletePhraseInput("");
      setSelectedWorkdayIds((prev) =>
        prev.filter((id) => !result.deleted_workday_ids.includes(id)),
      );

      await runPreviewFetch("refresh");
    } catch (err) {
      setDeleteError(
        err instanceof Error
          ? err.message
          : "Permanent deletion failed. No records were committed.",
      );
    } finally {
      setDeleting(false);
      deleteInFlightRef.current = false;
    }
  }, [
    ackResult,
    activeExport,
    deleteCheckboxConfirmed,
    deletePhraseInput,
    deleting,
    runPreviewFetch,
  ]);

  const visibleAssessments = useMemo(() => {
    if (!report) return [];
    if (filter === "eligible") return report.eligible;
    if (filter === "retained") return report.retained;
    if (filter === "requiring_review") return report.requiring_review;
    return [...report.eligible, ...report.requiring_review, ...report.retained];
  }, [report, filter]);

  const workflowBusy =
    loading || refreshing || exporting || acknowledging || deleting;

  return (
    <section
      aria-labelledby="retention-heading"
      className="ks-surface-card space-y-6 rounded-2xl p-5 sm:p-6"
    >
      <div className="flex flex-col gap-3 border-b ks-border-subtle pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2
            id="retention-heading"
            className="text-lg font-bold tracking-tight ks-text-primary"
          >
            Data Management &amp; Retention
          </h2>
          <p className="mt-1 text-sm ks-text-muted">
            Preview eligible workdays (
            <code className="rounded border ks-border-subtle bg-slate-500/10 px-1.5 py-0.5 text-xs ks-text-secondary">
              work_date &lt; cutoff
            </code>{" "}
            in Africa/Addis_Ababa), select eligible or review-bucket workdays
            for batch dependency evaluation during ZIP export (
            <code className="rounded border ks-border-subtle bg-slate-500/10 px-1.5 py-0.5 text-xs ks-text-secondary">
              manifest.json
            </code>{" "}
            &amp;{" "}
            <code className="rounded border ks-border-subtle bg-slate-500/10 px-1.5 py-0.5 text-xs ks-text-secondary">
              audit-logs.json
            </code>
            ), acknowledge saving it, and permanently delete only after
            server-side snapshot revalidation.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void runPreviewFetch("refresh")}
          disabled={workflowBusy}
          className="inline-flex items-center justify-center rounded-xl border ks-border-subtle bg-transparent px-3.5 py-2 text-sm font-medium ks-text-secondary transition-colors hover:bg-slate-500/10 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
        >
          {refreshing ? "Refreshing…" : "Refresh Preview"}
        </button>
      </div>

      {loading && !report && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="ks-surface-card h-20 animate-pulse rounded-2xl"
            />
          ))}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void runPreviewFetch("initial")}
            className="rounded-xl bg-rose-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-800"
          >
            Retry
          </button>
        </div>
      )}

      {report && (
        <>
          {/* Summary cards */}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="ks-surface-card rounded-2xl p-3.5">
              <dt className="text-xs font-medium ks-text-muted">Cutoff Date</dt>
              <dd className="mt-1 text-base font-bold ks-text-primary">
                {report.cutoff_work_date}
              </dd>
            </div>
            <div className="ks-surface-card rounded-2xl p-3.5">
              <dt className="text-xs font-medium ks-text-muted">
                Evaluated At
              </dt>
              <dd className="mt-1 text-xs font-semibold ks-text-primary">
                {formatEvaluatedTimestamp(report.evaluated_at)}
              </dd>
            </div>
            <div className="ks-surface-card rounded-2xl p-3.5">
              <dt className="text-xs font-medium ks-text-muted">Eligible</dt>
              <dd className="mt-1 text-base font-bold text-emerald-700 dark:text-emerald-300">
                {report.summary.eligible_count}
              </dd>
            </div>
            <div className="ks-surface-card rounded-2xl p-3.5">
              <dt className="text-xs font-medium ks-text-muted">Retained</dt>
              <dd className="mt-1 text-base font-bold text-sky-700 dark:text-sky-300">
                {report.summary.retained_count}
              </dd>
            </div>
            <div className="ks-surface-card rounded-2xl p-3.5">
              <dt className="text-xs font-medium ks-text-muted">
                Requiring Review
              </dt>
              <dd className="mt-1 text-base font-bold text-amber-800 dark:text-amber-300">
                {report.summary.requiring_review_count}
              </dd>
            </div>
            <div className="ks-surface-card rounded-2xl p-3.5">
              <dt className="text-xs font-medium ks-text-muted">
                Audit Logs in Scope
              </dt>
              <dd className="mt-1 text-base font-bold ks-text-primary">
                {report.summary.total_audit_logs_in_scope}
              </dd>
            </div>
          </dl>

          {/* Selection, ZIP Export & Save Acknowledgement */}
          <div className="ks-surface-card space-y-4 rounded-2xl p-4 sm:p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold ks-text-primary">
                  Export Selected Workdays (ZIP)
                </h3>
                <p className="text-xs ks-text-muted">
                  Selected:{" "}
                  <strong className="ks-text-primary">
                    {selectedAssessments.length}
                  </strong>{" "}
                  ({selectedEligibleCount} eligible, {selectedReviewCount}{" "}
                  requiring review for batch check) · Deduplicated audit logs in
                  selection:{" "}
                  <strong className="ks-text-primary">
                    {selectedAuditLogCount}
                  </strong>
                </p>
                {selectedAssessments.length > 0 && (
                  <p className="text-xs ks-text-secondary">
                    Batch:{" "}
                    {selectedAssessments
                      .map((w) =>
                        w.classification === "requiring_review"
                          ? `${w.work_date} (#${w.workday_id}, review)`
                          : `${w.work_date} (#${w.workday_id})`,
                      )
                      .join(", ")}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSelectAllEligible}
                  disabled={eligibleAssessments.length === 0 || workflowBusy}
                  className="rounded-xl border ks-border-subtle px-3 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Select All Eligible ({eligibleAssessments.length})
                </button>
                <button
                  type="button"
                  onClick={handleSelectEligibleAndReview}
                  disabled={selectableAssessments.length === 0 || workflowBusy}
                  className="rounded-xl border ks-border-subtle px-3 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Select Eligible + Review ({selectableAssessments.length})
                </button>
                <button
                  type="button"
                  onClick={handleClearSelection}
                  disabled={selectedWorkdayIds.length === 0 || workflowBusy}
                  className="rounded-xl border ks-border-subtle px-3 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportZip()}
                  disabled={selectedWorkdayIds.length === 0 || workflowBusy}
                  className="ks-control-active rounded-xl px-4 py-2 text-xs font-semibold transition-opacity disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                >
                  {exporting
                    ? "Generating ZIP…"
                    : `Export Selected ZIP (${selectedWorkdayIds.length})`}
                </button>
              </div>
            </div>

            {exportError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
              >
                {exportError}
              </div>
            )}

            {/* Save Acknowledgement Workflow Panel */}
            {activeExport && (
              <div className="space-y-3 border-t ks-border-subtle pt-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold ks-text-primary">
                        Export #{activeExport.export_id}
                      </span>
                      <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                        EXPORTED
                      </span>
                      {ackResult ? (
                        <span className="rounded-full bg-sky-500/12 px-2 py-0.5 font-medium text-sky-700 dark:text-sky-300">
                          Save Acknowledged
                        </span>
                      ) : exportExpired ? (
                        <span className="rounded-full bg-rose-500/12 px-2 py-0.5 font-medium text-rose-700 dark:text-rose-300">
                          Expired
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-500/12 px-2 py-0.5 font-medium text-amber-800 dark:text-amber-300">
                          Awaiting Save Acknowledgement
                        </span>
                      )}
                    </div>
                    <p className="ks-text-secondary">
                      File:{" "}
                      <code className="rounded border ks-border-subtle bg-slate-500/10 px-1.5 py-0.5">
                        {activeExport.filename}
                      </code>{" "}
                      · Expires:{" "}
                      <strong className="ks-text-primary">
                        {formatEvaluatedTimestamp(activeExport.expires_at)}
                      </strong>
                    </p>
                    <p className="break-all font-mono text-[11px] ks-text-muted">
                      Fingerprint: {activeExport.snapshot_fingerprint}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleRedownloadZip}
                    disabled={deleting}
                    className="rounded-xl border ks-border-subtle px-3 py-1.5 text-xs font-medium ks-text-secondary hover:bg-slate-500/10 disabled:opacity-50"
                  >
                    Download ZIP Again
                  </button>
                </div>

                {ackResult ? (
                  <p className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200">
                    Save acknowledgement recorded at{" "}
                    <strong>
                      {formatEvaluatedTimestamp(ackResult.acknowledged_at)}
                    </strong>{" "}
                    (status remains {ackResult.status}; no records were
                    deleted).
                  </p>
                ) : (
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <label className="flex cursor-pointer items-start gap-2.5 text-xs ks-text-secondary">
                      <input
                        type="checkbox"
                        checked={savedConfirmed}
                        disabled={acknowledging || exportExpired || deleting}
                        onChange={(e) => {
                          setSavedConfirmed(e.target.checked);
                          setAckError(null);
                        }}
                        className="mt-0.5 h-4 w-4 rounded border-slate-400 text-emerald-600 focus:ring-emerald-500 disabled:opacity-50"
                      />
                      <span>
                        I confirm that I have downloaded and safely saved{" "}
                        <strong className="ks-text-primary">
                          {activeExport.filename}
                        </strong>{" "}
                        outside this application.
                      </span>
                    </label>

                    <button
                      type="button"
                      onClick={() => void handleAcknowledgeExport()}
                      disabled={
                        !savedConfirmed ||
                        acknowledging ||
                        exportExpired ||
                        deleting
                      }
                      className="shrink-0 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600"
                    >
                      {acknowledging
                        ? "Recording…"
                        : "Acknowledge Saved Export"}
                    </button>
                  </div>
                )}

                {ackError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                  >
                    {ackError}
                  </div>
                )}

                {/* Permanent Deletion Gate (only active for an acknowledged, unexpired export) */}
                <div className="space-y-3 rounded-2xl border border-rose-300/70 bg-rose-500/5 p-4 dark:border-rose-500/35">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-rose-800 dark:text-rose-300">
                      Permanent Deletion (Irreversible)
                    </h4>
                    <span className="text-[11px] ks-text-muted">
                      Master catalog, customers, users &amp; export logs are
                      never deleted
                    </span>
                  </div>

                  <p className="text-xs leading-relaxed ks-text-secondary">
                    This action permanently deletes the selected workday
                    operational records and their exported associated audit
                    logs. It{" "}
                    <strong className="text-rose-800 dark:text-rose-300">
                      cannot be undone
                    </strong>
                    . The backend re-checks eligibility, cross-workday
                    dependencies, expiration, and snapshot fingerprint before
                    committing.
                  </p>

                  {deletionBatchAssessments.length > 0 && (
                    <div className="space-y-2 rounded-xl border ks-border-subtle bg-slate-500/5 p-3 text-xs">
                      <p className="font-semibold ks-text-primary">
                        Exported Batch Scope ({deletionBatchTotals.workdays}{" "}
                        workday(s)):{" "}
                        {deletionBatchAssessments
                          .map((w) => `${w.work_date} (#${w.workday_id})`)
                          .join(", ")}
                      </p>
                      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
                        <div>
                          <dt className="ks-text-muted">Sales</dt>
                          <dd className="font-semibold ks-text-primary">
                            {deletionBatchTotals.sales}
                          </dd>
                        </div>
                        <div>
                          <dt className="ks-text-muted">Sale Items</dt>
                          <dd className="font-semibold ks-text-primary">
                            {deletionBatchTotals.sale_items}
                          </dd>
                        </div>
                        <div>
                          <dt className="ks-text-muted">Payments</dt>
                          <dd className="font-semibold ks-text-primary">
                            {deletionBatchTotals.customer_payments}
                          </dd>
                        </div>
                        <div>
                          <dt className="ks-text-muted">Allocations</dt>
                          <dd className="font-semibold ks-text-primary">
                            {deletionBatchTotals.associated_allocations}
                          </dd>
                        </div>
                        <div>
                          <dt className="ks-text-muted">Contributions</dt>
                          <dd className="font-semibold ks-text-primary">
                            {deletionBatchTotals.personal_contributions}
                          </dd>
                        </div>
                        <div>
                          <dt className="ks-text-muted">Audit Logs</dt>
                          <dd className="font-semibold ks-text-primary">
                            {deletionBatchTotals.audit_logs}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  )}

                  {!ackResult ? (
                    <p className="text-xs ks-text-muted">
                      Complete the save-acknowledgement step above to unlock
                      permanent deletion controls.
                    </p>
                  ) : exportExpired ? (
                    <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                      Export expired. Refresh preview and generate a fresh ZIP
                      export before deleting.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      <label className="flex cursor-pointer items-start gap-2.5 text-xs ks-text-secondary">
                        <input
                          type="checkbox"
                          checked={deleteCheckboxConfirmed}
                          disabled={deleting}
                          onChange={(e) => {
                            setDeleteCheckboxConfirmed(e.target.checked);
                            setDeleteError(null);
                          }}
                          className="mt-0.5 h-4 w-4 rounded border-rose-400 text-rose-700 focus:ring-rose-600 disabled:opacity-50"
                        />
                        <span>
                          I understand that permanent deletion for Export #
                          {activeExport.export_id} cannot be undone and that I
                          have verified the exported ZIP archive.
                        </span>
                      </label>

                      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                        <label className="block flex-1 text-xs ks-text-secondary">
                          <span className="font-medium ks-text-primary">
                            Type {REQUIRED_DELETE_PHRASE} to confirm
                          </span>
                          <input
                            type="text"
                            value={deletePhraseInput}
                            disabled={deleting}
                            onChange={(e) => {
                              setDeletePhraseInput(e.target.value);
                              setDeleteError(null);
                            }}
                            placeholder={REQUIRED_DELETE_PHRASE}
                            autoComplete="off"
                            className="mt-1 w-full max-w-xs rounded-xl border ks-border-subtle bg-transparent px-3 py-2 text-xs font-semibold tracking-wider ks-text-primary focus:border-rose-500 focus:outline-none disabled:opacity-50"
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => void handleExecutePermanentDeletion()}
                          disabled={!isDeletionReady}
                          className="shrink-0 rounded-xl bg-rose-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
                        >
                          {deleting
                            ? "Deleting Permanently…"
                            : "Permanently Delete Exported Batch"}
                        </button>
                      </div>
                    </div>
                  )}

                  {deleteError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200"
                    >
                      {deleteError}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Deletion Result Summary */}
            {deletionResult && (
              <div
                role="status"
                className="space-y-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-900 dark:text-emerald-200"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold">
                    Permanent Deletion Completed — Export #
                    {deletionResult.export_id} ({deletionResult.status})
                  </span>
                  <span className="ks-text-muted">
                    Executed:{" "}
                    {formatEvaluatedTimestamp(deletionResult.executed_at)}
                  </span>
                </div>
                <p>
                  Deleted workdays:{" "}
                  <strong>
                    {deletionResult.deleted_workday_ids.length > 0
                      ? deletionResult.deleted_workday_ids
                          .map((id) => `#${id}`)
                          .join(", ")
                      : "None"}
                  </strong>
                </p>
                <dl className="grid grid-cols-2 gap-2 border-t border-emerald-500/20 pt-2 sm:grid-cols-4 lg:grid-cols-6">
                  <div>
                    <dt className="opacity-80">Workdays</dt>
                    <dd className="font-bold">
                      {deletionResult.deleted_counts.daily_workdays}
                    </dd>
                  </div>
                  <div>
                    <dt className="opacity-80">Sales</dt>
                    <dd className="font-bold">
                      {deletionResult.deleted_counts.sales}
                    </dd>
                  </div>
                  <div>
                    <dt className="opacity-80">Payments</dt>
                    <dd className="font-bold">
                      {deletionResult.deleted_counts.customer_payments}
                    </dd>
                  </div>
                  <div>
                    <dt className="opacity-80">Allocations</dt>
                    <dd className="font-bold">
                      {
                        deletionResult.deleted_counts
                          .customer_payment_allocations
                      }
                    </dd>
                  </div>
                  <div>
                    <dt className="opacity-80">Contributions</dt>
                    <dd className="font-bold">
                      {deletionResult.deleted_counts.personal_contributions}
                    </dd>
                  </div>
                  <div>
                    <dt className="opacity-80">Audit Logs</dt>
                    <dd className="font-bold">
                      {deletionResult.deleted_counts.audit_logs}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
          </div>

          {/* Filter tabs */}
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["all", "All"],
                ["eligible", `Eligible (${report.summary.eligible_count})`],
                ["retained", `Retained (${report.summary.retained_count})`],
                [
                  "requiring_review",
                  `Requiring Review (${report.summary.requiring_review_count})`,
                ],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${
                  filter === key
                    ? "ks-control-active"
                    : "border ks-border-subtle bg-transparent ks-text-secondary hover:bg-slate-500/10"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Workday list or empty state */}
          {visibleAssessments.length === 0 ? (
            <div className="ks-surface-card rounded-2xl border-dashed px-4 py-8 text-center text-sm ks-text-muted">
              No workdays match the selected retention filter.
            </div>
          ) : (
            <div className="space-y-3">
              {visibleAssessments.map((item) => (
                <WorkdayAssessmentCard
                  key={item.workday_id}
                  item={item}
                  selected={selectedWorkdayIds.includes(item.workday_id)}
                  disabledForExport={workflowBusy}
                  onToggleSelect={toggleWorkdaySelection}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
