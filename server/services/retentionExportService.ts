import * as crypto from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { Op, type Transaction } from "sequelize";

import { sequelize } from "../config/database.js";
import {
  AdminRemittance,
  AuditLog,
  CustomerPayment,
  CustomerPaymentAllocation,
  DailyFinancialSettlement,
  DailyWorkday,
  PersonalContribution,
  Sale,
  SaleItem,
  StockCleanupLog,
  StockMovement,
  StockReconciliation,
  recordAuditLog,
} from "../models/index.js";

import { ServiceError } from "./catalogService.js";
import { assertValidAuthenticatedUserId } from "./salesService.js";
import {
  evaluateRetentionWorkdays,
  type WorkdayRetentionAssessment,
} from "./retentionEligibilityService.js";

export const RETENTION_EXPORT_TTL_MS = 30 * 60 * 1000;

const SENSITIVE_KEY_PATTERN =
  /(password|pass_hash|passwd|secret|token|api_?key|apikey|authorization|cookie|session|sid|private_?key|salt|credential)/i;

export interface ExportRetentionZipInput {
  workdayIds: number[];
}

export interface SanitizedAuditLogRecord {
  id: number;
  user_id: number | null;
  entity_type: string;
  entity_id: string;
  action: string;
  before_state: unknown;
  after_state: unknown;
  created_at: string;
}

export interface RetentionZipExportResult {
  export_id: number;
  confirmation_token: string;
  snapshot_fingerprint: string;
  cutoff_work_date: string;
  exported_at: string;
  expires_at: string;
  workday_ids: number[];
  audit_log_count: number;
  filename: string;
  zip_buffer: Buffer;
}

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function toIsoString(value: Date | string): string {
  if (value === null || value === undefined) {
    throw new ServiceError(
      "Invalid date encountered while preparing export.",
      500,
    );
  }

  const parsed = value instanceof Date ? value : new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    throw new ServiceError(
      "Invalid date encountered while preparing export.",
      500,
    );
  }

  return parsed.toISOString();
}

/**
 * Recursively removes sensitive properties from audit payloads.
 * Date objects are converted to ISO strings before generic object handling.
 */
export function sanitizeAuditValue(value: unknown, depth = 0): unknown {
  if (depth > 12) {
    return "[TRUNCATED]";
  }

  if (value === null || value === undefined) {
    return value;
  }

  if (value instanceof Date) {
    return toIsoString(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item, depth + 1));
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sanitized: Record<string, unknown> = {};

    for (const key of Object.keys(record).sort()) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitized[key] = "[REDACTED]";
      } else {
        sanitized[key] = sanitizeAuditValue(record[key], depth + 1);
      }
    }

    return sanitized;
  }

  if (typeof value === "bigint") {
    return value.toString();
  }

  return value;
}

/**
 * Normalizes values before hashing.
 * Object keys are sorted and dates are converted to ISO strings.
 * This makes the canonical JSON deterministic.
 */
function canonicalize(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (value instanceof Date) {
    return toIsoString(value);
  }

  if (typeof value === "bigint") {
    return value.toString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const normalized: Record<string, unknown> = {};

    for (const key of Object.keys(record).sort()) {
      normalized[key] = canonicalize(record[key]);
    }

    return normalized;
  }

  return value;
}

function serializeModelRows(rows: Array<{ toJSON(): object }>): unknown[] {
  return rows.map((row) => canonicalize(row.toJSON()));
}

function normalizeWorkdayIds(workdayIds: number[]): number[] {
  if (!Array.isArray(workdayIds) || workdayIds.length === 0) {
    throw new ServiceError(
      "At least one workday_id is required for retention export.",
      400,
    );
  }

  const unique = new Set<number>();

  for (const id of workdayIds) {
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new ServiceError(
        "workday_ids must contain positive integers.",
        400,
      );
    }

    unique.add(id);
  }

  return Array.from(unique).sort((a, b) => a - b);
}

function uniqueRowsById<T extends { id: number }>(rows: T[]): T[] {
  const unique = new Map<number, T>();

  for (const row of rows) {
    unique.set(row.id, row);
  }

  return Array.from(unique.values()).sort((a, b) => a.id - b.id);
}

/**
 * Builds the canonical snapshot used by both export and Phase 4 deletion.
 *
 * It includes:
 * - All selected workday records.
 * - External contributions linked to selected sales.
 * - Allocations linked to selected sales or contributions.
 * - Customer payments received in other workdays when they are linked
 *   to selected sales or contributions.
 * - Relevant audit logs.
 *
 * All model attributes are included in the fingerprint. This avoids
 * accidentally omitting important fields such as explanations, notes,
 * financial values, resolution confirmations, statuses, and timestamps.
 */
export async function buildCanonicalRetentionSnapshot(params: {
  workdayIds: number[];
  timezone: string;
  boundary: string;
  cutoffWorkDate: string;
  assessments: WorkdayRetentionAssessment[];
  auditLogs: SanitizedAuditLogRecord[];
  transaction?: Transaction;
}): Promise<{
  auditLogIds: number[];
  snapshotFingerprint: string;
}> {
  const { workdayIds, assessments, auditLogs, transaction } = params;

  const [
    workdays,
    settlements,
    reconciliations,
    movements,
    sales,
    contributions,
    payments,
    remittances,
  ] = await Promise.all([
    DailyWorkday.findAll({
      where: { id: workdayIds },
      order: [["id", "ASC"]],
      transaction,
    }),

    DailyFinancialSettlement.findAll({
      where: { workday_id: workdayIds },
      order: [["id", "ASC"]],
      transaction,
    }),

    StockReconciliation.findAll({
      where: { workday_id: workdayIds },
      order: [["id", "ASC"]],
      transaction,
    }),

    StockMovement.findAll({
      where: { workday_id: workdayIds },
      order: [["id", "ASC"]],
      transaction,
    }),

    Sale.findAll({
      where: { workday_id: workdayIds },
      order: [["id", "ASC"]],
      transaction,
    }),

    PersonalContribution.findAll({
      where: { workday_id: workdayIds },
      order: [["id", "ASC"]],
      transaction,
    }),

    CustomerPayment.findAll({
      where: { received_workday_id: workdayIds },
      order: [["id", "ASC"]],
      transaction,
    }),

    AdminRemittance.findAll({
      where: { workday_id: workdayIds },
      order: [["id", "ASC"]],
      transaction,
    }),
  ]);

  if (workdays.length !== workdayIds.length) {
    throw new ServiceError(
      "One or more selected workdays could not be found while building the export snapshot.",
      409,
    );
  }

  const saleIds = sales.map((sale) => sale.id);

  /*
   * Include contributions from other workdays when they are linked
   * to sales selected for cleanup.
   */
  const externalLinkedContributions =
    saleIds.length > 0
      ? await PersonalContribution.findAll({
          where: {
            sale_id: saleIds,
            workday_id: { [Op.notIn]: workdayIds },
          },
          order: [["id", "ASC"]],
          transaction,
        })
      : [];

  const allContributions = uniqueRowsById([
    ...contributions,
    ...externalLinkedContributions,
  ]);

  const allContributionIds = allContributions.map(
    (contribution) => contribution.id,
  );

  const selectedPaymentIds = payments.map((payment) => payment.id);

  /*
   * Include allocations connected through:
   * - Selected sales.
   * - Selected or externally linked contributions.
   * - Payments received in selected workdays.
   */
  const allocationConditions = [
    ...(saleIds.length > 0 ? [{ sale_id: { [Op.in]: saleIds } }] : []),

    ...(allContributionIds.length > 0
      ? [
          {
            personal_contribution_id: {
              [Op.in]: allContributionIds,
            },
          },
        ]
      : []),

    ...(selectedPaymentIds.length > 0
      ? [
          {
            customer_payment_id: {
              [Op.in]: selectedPaymentIds,
            },
          },
        ]
      : []),
  ];

  const allocations =
    allocationConditions.length > 0
      ? await CustomerPaymentAllocation.findAll({
          where: {
            [Op.or]: allocationConditions,
          },
          order: [["id", "ASC"]],
          transaction,
        })
      : [];

  /*
   * Include payment headers even when the payment was received
   * in a different workday from the selected workday.
   */
  const allPaymentIds = Array.from(
    new Set([
      ...selectedPaymentIds,
      ...allocations.map((allocation) => allocation.customer_payment_id),
    ]),
  ).sort((a, b) => a - b);

  const allPayments =
    allPaymentIds.length > 0
      ? await CustomerPayment.findAll({
          where: {
            id: { [Op.in]: allPaymentIds },
          },
          order: [["id", "ASC"]],
          transaction,
        })
      : [];

  const sortedAuditLogs = [...auditLogs].sort((a, b) => a.id - b.id);

  const auditLogIds = sortedAuditLogs.map((log) => log.id);

  const canonical = canonicalize({
    schema_version: 3,
    cleanup_scope: "RETENTION_WORKDAY",

    timezone: params.timezone,
    boundary: params.boundary,
    cutoff_work_date: params.cutoffWorkDate,

    assessments: [...assessments].sort((a, b) => a.workday_id - b.workday_id),

    workdays: serializeModelRows(workdays),
    settlements: serializeModelRows(settlements),
    reconciliations: serializeModelRows(reconciliations),
    movements: serializeModelRows(movements),
    sales: serializeModelRows(sales),
    sale_items: serializeModelRows(
      saleIds.length > 0
        ? await SaleItem.findAll({
            where: {
              sale_id: { [Op.in]: saleIds },
            },
            order: [["id", "ASC"]],
            transaction,
          })
        : [],
    ),

    // Includes both selected and externally linked contributions.
    contributions: serializeModelRows(allContributions),

    // Includes payments received in other workdays when allocated
    // to selected sales or contributions.
    payments: serializeModelRows(allPayments),

    allocations: serializeModelRows(allocations),
    remittances: serializeModelRows(remittances),

    // These are already sanitized and sorted.
    audit_logs: sortedAuditLogs,
  });

  const snapshotFingerprint = crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");

  return {
    auditLogIds,
    snapshotFingerprint,
  };
}

export async function exportRetentionAuditZip(
  input: ExportRetentionZipInput,
  userId: number,
): Promise<RetentionZipExportResult> {
  const actorId = assertValidAuthenticatedUserId(userId);
  const requestedIds = normalizeWorkdayIds(input.workdayIds);

  /*
   * STEP 1:
   * Evaluate eligibility, retrieve associated audit logs, and build
   * the canonical fingerprint inside one database transaction.
   */
  const txSnapshot = await sequelize.transaction(
    async (transaction: Transaction) => {
      const evaluated = await evaluateRetentionWorkdays({
        workdayIds: requestedIds,
        transaction,
        lockWorkdays: true,
      });

      const assessmentsById = new Map<number, WorkdayRetentionAssessment>();

      for (const assessment of evaluated.eligible) {
        assessmentsById.set(assessment.workday_id, assessment);
      }

      for (const assessment of evaluated.retained) {
        assessmentsById.set(assessment.workday_id, assessment);
      }

      for (const assessment of evaluated.requiring_review) {
        assessmentsById.set(assessment.workday_id, assessment);
      }

      for (const id of requestedIds) {
        const assessment = assessmentsById.get(id);

        if (!assessment) {
          throw new ServiceError(`Workday ${id} not found.`, 404);
        }

        if (assessment.classification !== "eligible") {
          throw new ServiceError(
            `Workday ${id} (${assessment.work_date}) is ${assessment.classification} and cannot be exported.`,
            409,
          );
        }
      }

      const selectedAssessments = requestedIds.map(
        (id) => assessmentsById.get(id)!,
      );

      const scopedAuditIdSet = new Set<number>();

      for (const assessment of selectedAssessments) {
        for (const logId of assessment.associated_audit_log_ids) {
          scopedAuditIdSet.add(logId);
        }
      }

      const scopedAuditLogIds = Array.from(scopedAuditIdSet).sort(
        (a, b) => a - b,
      );

      const auditRows =
        scopedAuditLogIds.length > 0
          ? await AuditLog.findAll({
              where: {
                id: { [Op.in]: scopedAuditLogIds },
              },
              order: [["id", "ASC"]],
              transaction,
            })
          : [];

      const retrievedIds = new Set(auditRows.map((row) => row.id));

      const missingAuditIds = scopedAuditLogIds.filter(
        (id) => !retrievedIds.has(id),
      );

      if (missingAuditIds.length > 0) {
        throw new ServiceError(
          `Incomplete audit log retrieval. Missing IDs: ${missingAuditIds.join(", ")}`,
          409,
        );
      }

      const sanitizedAuditLogs: SanitizedAuditLogRecord[] = auditRows.map(
        (row) => ({
          id: row.id,
          user_id: row.user_id,
          entity_type: row.entity_type,
          entity_id: String(row.entity_id),
          action: row.action,
          before_state: sanitizeAuditValue(row.before_state),
          after_state: sanitizeAuditValue(row.after_state),
          created_at: toIsoString(row.created_at),
        }),
      );

      const { snapshotFingerprint } = await buildCanonicalRetentionSnapshot({
        workdayIds: requestedIds,
        timezone: evaluated.timezone,
        boundary: evaluated.boundary,
        cutoffWorkDate: evaluated.cutoff_work_date,
        assessments: selectedAssessments,
        auditLogs: sanitizedAuditLogs,
        transaction,
      });

      return {
        evaluated,
        selectedAssessments,
        scopedAuditLogIds,
        sanitizedAuditLogs,
        snapshotFingerprint,
      };
    },
  );

  /*
   * STEP 2:
   * Build the ZIP outside the database transaction.
   * It contains exactly two files.
   */
  const manifest = {
    schema_version: 3,
    cleanup_scope: "RETENTION_WORKDAY",

    timezone: txSnapshot.evaluated.timezone,
    boundary: txSnapshot.evaluated.boundary,
    cutoff_work_date: txSnapshot.evaluated.cutoff_work_date,
    evaluated_at: txSnapshot.evaluated.evaluated_at,

    snapshot_fingerprint: txSnapshot.snapshotFingerprint,

    selected_workday_ids: requestedIds,
    audit_log_count: txSnapshot.sanitizedAuditLogs.length,

    workdays: txSnapshot.selectedAssessments.map((assessment) => ({
      workday_id: assessment.workday_id,
      work_date: assessment.work_date,
      closed_at: assessment.closed_at,
      record_counts: assessment.record_counts,
      resolution_state: assessment.resolution_state,
      associated_audit_log_ids: assessment.associated_audit_log_ids,
    })),
  };

  let zipBuffer: Buffer;

  try {
    const zipped = zipSync(
      {
        "manifest.json": strToU8(JSON.stringify(manifest, null, 2)),

        "audit-logs.json": strToU8(
          JSON.stringify(txSnapshot.sanitizedAuditLogs, null, 2),
        ),
      },
      { level: 6 },
    );

    zipBuffer = Buffer.from(zipped);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown ZIP error";

    throw new ServiceError(
      `Failed to generate retention audit ZIP: ${message}`,
      500,
    );
  }

  /*
   * STEP 3:
   * Create the short-lived export record after the ZIP is ready.
   * This does not delete or modify operational records.
   */
  const exportedAt = new Date();

  const expiresAt = new Date(exportedAt.getTime() + RETENTION_EXPORT_TTL_MS);

  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = hashToken(rawToken);

  const cleanupLog = await sequelize.transaction(
    async (transaction: Transaction) => {
      const created = await StockCleanupLog.create(
        {
          user_id: actorId,
          cleanup_scope: "RETENTION_WORKDAY",

          confirmation_token_hash: tokenHash,
          target_workday_ids: requestedIds,

          cutoff_work_date: txSnapshot.evaluated.cutoff_work_date,

          deleted_movements_count: 0,

          snapshot_fingerprint: txSnapshot.snapshotFingerprint,

          status: "EXPORTED",
          exported_at: exportedAt,
          executed_at: null,
        },
        { transaction },
      );

      await recordAuditLog(
        {
          user_id: actorId,
          entity_type: "stock_cleanup_log",
          entity_id: String(created.id),
          action: "EXPORT",

          before_state: null,

          after_state: {
            cleanup_scope: "RETENTION_WORKDAY",
            target_workday_ids: requestedIds,

            cutoff_work_date: txSnapshot.evaluated.cutoff_work_date,

            snapshot_fingerprint: txSnapshot.snapshotFingerprint,

            audit_log_ids: txSnapshot.scopedAuditLogIds,

            exported_at: exportedAt.toISOString(),
            expires_at: expiresAt.toISOString(),
          },
        },
        transaction,
      );

      return created;
    },
  );

  return {
    export_id: cleanupLog.id,

    confirmation_token: rawToken,

    snapshot_fingerprint: txSnapshot.snapshotFingerprint,

    cutoff_work_date: txSnapshot.evaluated.cutoff_work_date,

    exported_at: exportedAt.toISOString(),
    expires_at: expiresAt.toISOString(),

    workday_ids: requestedIds,

    audit_log_count: txSnapshot.sanitizedAuditLogs.length,

    filename: `retention-audit-export-${txSnapshot.evaluated.cutoff_work_date}.zip`,

    zip_buffer: zipBuffer,
  };
}
