export type RetentionClassification =
  | "eligible"
  | "retained"
  | "requiring_review";

export interface RetentionReason {
  code: string;
  severity: "info" | "warning" | "blocker";
  message: string;
  refs?: Record<string, unknown>;
}

export interface WorkdayRecordCounts {
  movements: number;
  reconciliations: number;
  sales: number;
  sale_items: number;
  personal_contributions: number;
  customer_payments: number;
  associated_allocations: number;
  admin_remittances: number;
  settlements: number;
}

export interface CrossWorkdayDependencySummary {
  has_cross_workday_allocations: boolean;
  inbound_payment_ids: number[];
  outbound_payment_ids: number[];
}

export interface WorkdayRetentionAssessment {
  workday_id: number;
  work_date: string;
  status: string;
  closed_at: string | null;
  classification: RetentionClassification;
  reasons: RetentionReason[];
  record_counts: WorkdayRecordCounts;
  resolution_state: {
    settlement_status: string | null;
    shortage_confirmed: boolean;
    unconfirmed_discrepancy_ids: number[];
    missing_reconciliation_product_ids: number[];
    uncovered_sale_ids: number[];
    unrecovered_contribution_ids: number[];
    external_sale_contribution_ids: number[];
  };
  cross_workday: CrossWorkdayDependencySummary;
  associated_audit_log_ids: number[];
}

export interface RetentionEvaluationReport {
  timezone: "Africa/Addis_Ababa";
  boundary: "strict_lt";
  cutoff_work_date: string;
  evaluated_at: string;
  summary: {
    eligible_count: number;
    retained_count: number;
    requiring_review_count: number;
    total_audit_logs_in_scope: number;
  };
  eligible: WorkdayRetentionAssessment[];
  retained: WorkdayRetentionAssessment[];
  requiring_review: WorkdayRetentionAssessment[];
}

export interface RetentionExportResult {
  export_id: number;
  confirmation_token: string;
  snapshot_fingerprint: string;
  expires_at: string;
  filename: string;
  zip_blob: Blob;
}

export interface AcknowledgeRetentionExportResult {
  export_id: number;
  status: "EXPORTED";
  acknowledged_at: string;
  expires_at: string;
  already_acknowledged: boolean;
}

export interface DeletedCountsSummary {
  customer_payment_allocations: number;
  sale_items: number;
  personal_contributions: number;
  sales: number;
  customer_payments: number;
  admin_remittances: number;
  stock_movements: number;
  stock_reconciliations: number;
  daily_financial_settlements: number;
  daily_workdays: number;
  audit_logs: number;
}

export interface ExecuteRetentionDeletionRequest {
  export_id: number;
  confirmation_token: string;
  snapshot_fingerprint: string;
  confirm_permanent_delete: true;
}

export interface ExecuteRetentionDeletionResult {
  export_id: number;
  status: "EXECUTED";
  snapshot_fingerprint: string;
  deleted_workday_ids: number[];
  deleted_counts: DeletedCountsSummary;
  executed_at: string;
}

async function readErrorMessage(
  response: Response,
  fallback: string,
): Promise<string> {
  try {
    const payload = (await response.json()) as {
      message?: string;
      error?: string;
    };
    return payload.message ?? payload.error ?? fallback;
  } catch {
    return fallback;
  }
}

function parseFilenameFromDisposition(headerValue: string | null): string {
  if (!headerValue) {
    return "retention-audit-export.zip";
  }
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(headerValue);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]).replace(/[/\\]/g, "_");
    } catch {
      // Fall through to quoted filename match.
    }
  }
  const quotedMatch = /filename="([^"]+)"/i.exec(headerValue);
  const rawName = quotedMatch?.[1] ?? "retention-audit-export.zip";
  return rawName.replace(/[/\\]/g, "_").trim() || "retention-audit-export.zip";
}

export async function fetchRetentionPreview(
  asOf?: string,
  signal?: AbortSignal,
): Promise<RetentionEvaluationReport> {
  const params = new URLSearchParams();
  if (asOf) {
    params.set("asOf", asOf);
  }

  const query = params.toString();
  const url = query
    ? `/api/v1/retention/preview?${query}`
    : "/api/v1/retention/preview";

  const response = await fetch(url, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    signal,
    headers: {
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(
      await readErrorMessage(
        response,
        `Failed to load retention preview (${response.status}).`,
      ),
    );
  }

  return (await response.json()) as RetentionEvaluationReport;
}

export async function exportRetentionZip(
  workdayIds: number[],
): Promise<RetentionExportResult> {
  const response = await fetch("/api/v1/retention/export", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/zip, application/json",
    },
    body: JSON.stringify({ workday_ids: workdayIds }),
  });

  if (!response.ok) {
    throw new Error(
      await readErrorMessage(
        response,
        `Failed to generate retention ZIP export (${response.status}).`,
      ),
    );
  }

  const exportIdRaw = response.headers.get("X-Retention-Export-Id");
  const exportId = Number(exportIdRaw);
  const confirmationToken =
    response.headers.get("X-Retention-Confirmation-Token")?.trim() ?? "";
  const snapshotFingerprint =
    response.headers.get("X-Retention-Snapshot-Fingerprint")?.trim() ?? "";
  const expiresAt =
    response.headers.get("X-Retention-Expires-At")?.trim() ?? "";

  if (
    !Number.isSafeInteger(exportId) ||
    exportId <= 0 ||
    !confirmationToken ||
    !snapshotFingerprint ||
    !expiresAt
  ) {
    throw new Error(
      "ZIP export response is missing required retention metadata headers.",
    );
  }

  const zipBlob = await response.blob();
  if (zipBlob.size === 0) {
    throw new Error("Downloaded retention ZIP archive was empty.");
  }

  const filename = parseFilenameFromDisposition(
    response.headers.get("Content-Disposition"),
  );

  return {
    export_id: exportId,
    confirmation_token: confirmationToken,
    snapshot_fingerprint: snapshotFingerprint,
    expires_at: expiresAt,
    filename,
    zip_blob: zipBlob,
  };
}

export async function acknowledgeRetentionExport(
  exportId: number,
  confirmationToken: string,
): Promise<AcknowledgeRetentionExportResult> {
  const response = await fetch(
    `/api/v1/retention/exports/${encodeURIComponent(String(exportId))}/acknowledge`,
    {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ confirmation_token: confirmationToken }),
    },
  );

  if (!response.ok) {
    throw new Error(
      await readErrorMessage(
        response,
        `Failed to acknowledge retention export (${response.status}).`,
      ),
    );
  }

  return (await response.json()) as AcknowledgeRetentionExportResult;
}

export async function executeRetentionDeletion(
  payload: ExecuteRetentionDeletionRequest,
): Promise<ExecuteRetentionDeletionResult> {
  const response = await fetch("/api/v1/retention/delete", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(
      await readErrorMessage(
        response,
        `Failed to execute permanent retention deletion (${response.status}).`,
      ),
    );
  }

  return (await response.json()) as ExecuteRetentionDeletionResult;
}
