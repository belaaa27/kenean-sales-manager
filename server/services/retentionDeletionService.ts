import * as crypto from "node:crypto";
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
import {
  evaluateRetentionWorkdays,
  type WorkdayRetentionAssessment,
} from "./retentionEligibilityService.js";
import {
  RETENTION_EXPORT_TTL_MS,
  buildCanonicalRetentionSnapshot,
  sanitizeAuditValue,
  type SanitizedAuditLogRecord,
} from "./retentionExportService.js";
import { assertValidAuthenticatedUserId } from "./salesService.js";

export interface ExecuteRetentionDeletionInput {
  exportId: number;
  confirmationToken: string;
  snapshotFingerprint: string;
  confirmPermanentDelete: boolean;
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

export interface ExecuteRetentionDeletionResult {
  export_id: number;
  status: "EXECUTED";
  snapshot_fingerprint: string;
  deleted_workday_ids: number[];
  deleted_counts: DeletedCountsSummary;
  executed_at: string;
}

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function hexEqual(expectedHex: string, candidateHex: string): boolean {
  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const candidateBuf = Buffer.from(candidateHex, "utf8");
  if (expectedBuf.length !== candidateBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

function toIsoString(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new ServiceError(
      "Invalid timestamp encountered during retention deletion.",
      500,
    );
  }
  return parsed.toISOString();
}

function parseStrictPositiveIntIds(raw: unknown, fieldName: string): number[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new ServiceError(
      `Export snapshot is missing valid ${fieldName}. Generate a fresh export.`,
      409,
    );
  }

  const unique = new Set<number>();
  for (const entry of raw) {
    if (
      typeof entry !== "number" ||
      !Number.isSafeInteger(entry) ||
      entry <= 0
    ) {
      throw new ServiceError(
        `Invalid ID in export snapshot ${fieldName}. Generate a fresh export.`,
        409,
      );
    }
    unique.add(entry);
  }

  return Array.from(unique).sort((a, b) => a - b);
}

function parseOptionalPositiveIntIds(
  raw: unknown,
  fieldName: string,
): number[] {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new ServiceError(
      `Invalid ${fieldName} in export audit snapshot. Generate a fresh export.`,
      409,
    );
  }

  const unique = new Set<number>();
  for (const entry of raw) {
    if (
      typeof entry !== "number" ||
      !Number.isSafeInteger(entry) ||
      entry <= 0
    ) {
      throw new ServiceError(
        `Invalid ID in export snapshot ${fieldName}. Generate a fresh export.`,
        409,
      );
    }
    unique.add(entry);
  }

  return Array.from(unique).sort((a, b) => a - b);
}

/**
 * Executes FK-safe, transactional permanent deletion for an acknowledged
 * RETENTION_WORKDAY export after full revalidation and fingerprint parity.
 *
 * Never deletes Product, ProductUnit, Customer, User, or StockCleanupLog.
 * Never repurposes StockCleanupLog.deleted_movements_count.
 */
export async function executeRetentionDeletion(
  input: ExecuteRetentionDeletionInput,
  userId: number,
): Promise<ExecuteRetentionDeletionResult> {
  const actorId = assertValidAuthenticatedUserId(userId);

  if (!Number.isSafeInteger(input.exportId) || input.exportId <= 0) {
    throw new ServiceError("Invalid retention export ID.", 400);
  }

  if (
    typeof input.confirmationToken !== "string" ||
    !input.confirmationToken.trim()
  ) {
    throw new ServiceError("confirmation_token is required.", 400);
  }

  const normalizedFingerprint =
    typeof input.snapshotFingerprint === "string"
      ? input.snapshotFingerprint.trim().toLowerCase()
      : "";

  if (!/^[a-f0-9]{64}$/.test(normalizedFingerprint)) {
    throw new ServiceError("A valid snapshot_fingerprint is required.", 400);
  }

  if (input.confirmPermanentDelete !== true) {
    throw new ServiceError(
      "Explicit permanent deletion authorization (confirm_permanent_delete: true) is required.",
      400,
    );
  }

  const candidateTokenHash = hashToken(input.confirmationToken.trim());
  const now = new Date();

  return sequelize.transaction(async (transaction: Transaction) => {
    // 1. Lock the retention export record first.
    const cleanupLog = await StockCleanupLog.findByPk(input.exportId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!cleanupLog) {
      throw new ServiceError("Retention export record not found.", 404);
    }

    if (cleanupLog.cleanup_scope !== "RETENTION_WORKDAY") {
      throw new ServiceError(
        "Export does not belong to the RETENTION_WORKDAY workflow.",
        409,
      );
    }

    if (cleanupLog.user_id !== actorId) {
      throw new ServiceError(
        "Export does not belong to the authenticated user.",
        403,
      );
    }

    if (cleanupLog.status === "EXECUTED") {
      throw new ServiceError(
        "Retention export has already been executed.",
        409,
      );
    }

    if (cleanupLog.status !== "EXPORTED") {
      throw new ServiceError(
        `Retention export status '${cleanupLog.status}' is not eligible for deletion.`,
        409,
      );
    }

    const exportedAt =
      cleanupLog.exported_at instanceof Date
        ? cleanupLog.exported_at
        : new Date(cleanupLog.exported_at);
    const expiresAt = new Date(exportedAt.getTime() + RETENTION_EXPORT_TTL_MS);

    if (now.getTime() >= expiresAt.getTime()) {
      throw new ServiceError(
        "Retention export has expired. Generate a fresh ZIP export.",
        409,
      );
    }

    if (!cleanupLog.acknowledged_at) {
      throw new ServiceError(
        "Export save acknowledgement is required before permanent deletion.",
        409,
      );
    }

    if (
      !cleanupLog.snapshot_fingerprint ||
      !hexEqual(cleanupLog.snapshot_fingerprint, normalizedFingerprint)
    ) {
      throw new ServiceError(
        "Provided snapshot_fingerprint does not match the exported snapshot.",
        409,
      );
    }

    if (!hexEqual(cleanupLog.confirmation_token_hash, candidateTokenHash)) {
      throw new ServiceError("Invalid confirmation token.", 403);
    }

    // 2. Load and verify the EXPORT audit snapshot metadata.
    const exportAuditLog = await AuditLog.findOne({
      where: {
        entity_type: "stock_cleanup_log",
        entity_id: String(cleanupLog.id),
        action: "EXPORT",
      },
      order: [["id", "DESC"]],
      transaction,
    });

    if (!exportAuditLog || !exportAuditLog.after_state) {
      throw new ServiceError(
        "Retention export audit snapshot is missing. Generate a fresh ZIP export.",
        409,
      );
    }

    const afterState = exportAuditLog.after_state as Record<string, unknown>;
    const targetWorkdayIds = parseStrictPositiveIntIds(
      cleanupLog.target_workday_ids,
      "target_workday_ids",
    );
    const auditWorkdayIds = parseStrictPositiveIntIds(
      afterState.target_workday_ids,
      "audit target_workday_ids",
    );

    if (
      targetWorkdayIds.length !== auditWorkdayIds.length ||
      targetWorkdayIds.some((id, idx) => id !== auditWorkdayIds[idx])
    ) {
      throw new ServiceError(
        "Target workdays do not match the export audit snapshot. Generate a fresh ZIP export.",
        409,
      );
    }

    const auditFingerprint =
      typeof afterState.snapshot_fingerprint === "string"
        ? afterState.snapshot_fingerprint.trim().toLowerCase()
        : "";

    if (
      !auditFingerprint ||
      !hexEqual(auditFingerprint, cleanupLog.snapshot_fingerprint)
    ) {
      throw new ServiceError(
        "Export log fingerprint does not match the export audit snapshot.",
        409,
      );
    }

    const exportedAuditLogIds = parseOptionalPositiveIntIds(
      afterState.audit_log_ids,
      "audit_log_ids",
    );

    // 3. Lock and re-evaluate eligibility inside the transaction.
    const evaluated = await evaluateRetentionWorkdays({
      workdayIds: targetWorkdayIds,
      transaction,
      lockWorkdays: true,
    });

    if (
      evaluated.retained.length > 0 ||
      evaluated.requiring_review.length > 0 ||
      evaluated.eligible.length !== targetWorkdayIds.length
    ) {
      throw new ServiceError(
        "One or more selected workdays are no longer eligible for permanent deletion. Refresh preview and generate a fresh export.",
        409,
      );
    }

    const assessmentsById = new Map<number, WorkdayRetentionAssessment>();
    for (const assessment of evaluated.eligible) {
      assessmentsById.set(assessment.workday_id, assessment);
    }
    const selectedAssessments = targetWorkdayIds.map((id) => {
      const assessment = assessmentsById.get(id);
      if (!assessment) {
        throw new ServiceError(
          `Workday ${id} missing from eligibility evaluation.`,
          409,
        );
      }
      return assessment;
    });

    // 4. Lock owned operational records & explicitly recheck internal/external dependencies.
    const targetWorkdaySet = new Set<number>(targetWorkdayIds);

    const [
      lockedWorkdays,
      lockedSettlements,
      lockedReconciliations,
      lockedMovements,
      lockedSales,
      lockedOwnedContributions,
      lockedOwnedPayments,
      lockedRemittances,
    ] = await Promise.all([
      DailyWorkday.findAll({
        where: { id: targetWorkdayIds },
        order: [["id", "ASC"]],
        lock: transaction.LOCK.UPDATE,
        transaction,
      }),
      DailyFinancialSettlement.findAll({
        where: { workday_id: targetWorkdayIds },
        order: [["id", "ASC"]],
        lock: transaction.LOCK.UPDATE,
        transaction,
      }),
      StockReconciliation.findAll({
        where: { workday_id: targetWorkdayIds },
        order: [["id", "ASC"]],
        lock: transaction.LOCK.UPDATE,
        transaction,
      }),
      StockMovement.findAll({
        where: { workday_id: targetWorkdayIds },
        order: [["id", "ASC"]],
        lock: transaction.LOCK.UPDATE,
        transaction,
      }),
      Sale.findAll({
        where: { workday_id: targetWorkdayIds },
        order: [["id", "ASC"]],
        lock: transaction.LOCK.UPDATE,
        transaction,
      }),
      PersonalContribution.findAll({
        where: { workday_id: targetWorkdayIds },
        order: [["id", "ASC"]],
        lock: transaction.LOCK.UPDATE,
        transaction,
      }),
      CustomerPayment.findAll({
        where: { received_workday_id: targetWorkdayIds },
        order: [["id", "ASC"]],
        lock: transaction.LOCK.UPDATE,
        transaction,
      }),
      AdminRemittance.findAll({
        where: { workday_id: targetWorkdayIds },
        order: [["id", "ASC"]],
        lock: transaction.LOCK.UPDATE,
        transaction,
      }),
    ]);

    if (lockedWorkdays.length !== targetWorkdayIds.length) {
      throw new ServiceError(
        "Workday set changed concurrently during deletion preparation.",
        409,
      );
    }

    const ownedWorkdayIds = lockedWorkdays
      .filter((w) => targetWorkdaySet.has(w.id))
      .map((w) => w.id);

    if (ownedWorkdayIds.length !== targetWorkdayIds.length) {
      throw new ServiceError(
        "Locked workdays do not match the selected retention batch.",
        409,
      );
    }

    const hasOutOfScopeRecord =
      lockedSettlements.some((s) => !targetWorkdaySet.has(s.workday_id)) ||
      lockedReconciliations.some((r) => !targetWorkdaySet.has(r.workday_id)) ||
      lockedMovements.some((m) => !targetWorkdaySet.has(m.workday_id)) ||
      lockedSales.some((s) => !targetWorkdaySet.has(s.workday_id)) ||
      lockedOwnedContributions.some(
        (c) => !targetWorkdaySet.has(c.workday_id),
      ) ||
      lockedOwnedPayments.some(
        (p) => !targetWorkdaySet.has(p.received_workday_id),
      ) ||
      lockedRemittances.some((rm) => !targetWorkdaySet.has(rm.workday_id));

    if (hasOutOfScopeRecord) {
      throw new ServiceError(
        "Locked operational records contain workdays outside the approved deletion batch.",
        409,
      );
    }

    const ownedSaleIds = lockedSales.map((s) => s.id);
    const ownedContributionIds = lockedOwnedContributions.map((c) => c.id);
    const ownedPaymentIds = lockedOwnedPayments.map((p) => p.id);

    // Check for any external contributions referencing selected sales.
    const externalSaleContributions =
      ownedSaleIds.length > 0
        ? await PersonalContribution.findAll({
            where: {
              sale_id: { [Op.in]: ownedSaleIds },
              workday_id: { [Op.notIn]: targetWorkdayIds },
            },
            attributes: ["id", "workday_id", "sale_id"],
            lock: transaction.LOCK.UPDATE,
            transaction,
          })
        : [];

    if (externalSaleContributions.length > 0) {
      throw new ServiceError(
        "External personal contributions reference selected workdays' sales; deletion aborted.",
        409,
      );
    }

    // Lock all allocations touching selected sales, owned contributions, or owned payments.
    const allocationConditions = [
      ...(ownedSaleIds.length > 0
        ? [{ sale_id: { [Op.in]: ownedSaleIds } }]
        : []),
      ...(ownedContributionIds.length > 0
        ? [{ personal_contribution_id: { [Op.in]: ownedContributionIds } }]
        : []),
      ...(ownedPaymentIds.length > 0
        ? [{ customer_payment_id: { [Op.in]: ownedPaymentIds } }]
        : []),
    ];

    const lockedAllocations =
      allocationConditions.length > 0
        ? await CustomerPaymentAllocation.findAll({
            where: { [Op.or]: allocationConditions },
            order: [["id", "ASC"]],
            lock: transaction.LOCK.UPDATE,
            transaction,
          })
        : [];

    const referencedPaymentIds = Array.from(
      new Set(lockedAllocations.map((a) => a.customer_payment_id)),
    );
    const referencedSaleIds = Array.from(
      new Set(
        lockedAllocations
          .map((a) => a.sale_id)
          .filter((id): id is number => id !== null),
      ),
    );
    const referencedContributionIds = Array.from(
      new Set(
        lockedAllocations
          .map((a) => a.personal_contribution_id)
          .filter((id): id is number => id !== null),
      ),
    );

    const [externalPayments, externalSales, externalContributions] =
      await Promise.all([
        referencedPaymentIds.length > 0
          ? CustomerPayment.findAll({
              where: {
                id: { [Op.in]: referencedPaymentIds },
                received_workday_id: { [Op.notIn]: targetWorkdayIds },
              },
              attributes: ["id", "received_workday_id"],
              transaction,
            })
          : Promise.resolve([]),
        referencedSaleIds.length > 0
          ? Sale.findAll({
              where: {
                id: { [Op.in]: referencedSaleIds },
                workday_id: { [Op.notIn]: targetWorkdayIds },
              },
              attributes: ["id", "workday_id"],
              transaction,
            })
          : Promise.resolve([]),
        referencedContributionIds.length > 0
          ? PersonalContribution.findAll({
              where: {
                id: { [Op.in]: referencedContributionIds },
                workday_id: { [Op.notIn]: targetWorkdayIds },
              },
              attributes: ["id", "workday_id"],
              transaction,
            })
          : Promise.resolve([]),
      ]);

    if (
      externalPayments.length > 0 ||
      externalSales.length > 0 ||
      externalContributions.length > 0
    ) {
      throw new ServiceError(
        "Cross-workday dependencies outside the selected workday set block deletion.",
        409,
      );
    }

    // 5. Re-fetch exact exported AuditLog IDs and rebuild canonical fingerprint.
    const auditRows =
      exportedAuditLogIds.length > 0
        ? await AuditLog.findAll({
            where: {
              id: { [Op.in]: exportedAuditLogIds },
              entity_type: { [Op.ne]: "stock_cleanup_log" },
            },
            order: [["id", "ASC"]],
            lock: transaction.LOCK.UPDATE,
            transaction,
          })
        : [];

    if (auditRows.length !== exportedAuditLogIds.length) {
      throw new ServiceError(
        "Associated audit logs changed since export; generate a fresh ZIP export before deletion.",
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

    const { snapshotFingerprint: recomputedFingerprint } =
      await buildCanonicalRetentionSnapshot({
        workdayIds: targetWorkdayIds,
        timezone: evaluated.timezone,
        boundary: evaluated.boundary,
        cutoffWorkDate: evaluated.cutoff_work_date,
        assessments: selectedAssessments,
        auditLogs: sanitizedAuditLogs,
        transaction,
      });

    if (!hexEqual(recomputedFingerprint, cleanupLog.snapshot_fingerprint)) {
      throw new ServiceError(
        "Operational records or audit logs changed after export; snapshot fingerprint mismatch. Generate a fresh export.",
        409,
      );
    }

    // 6. Execute FK-safe child-to-parent operational deletions strictly scoped
    //    to verified selected-workday entities.
    const allocationIdsToDelete = lockedAllocations.map((a) => a.id);

    const deletedAllocations =
      allocationIdsToDelete.length > 0
        ? await CustomerPaymentAllocation.destroy({
            where: { id: { [Op.in]: allocationIdsToDelete } },
            transaction,
          })
        : 0;

    const deletedSaleItems =
      ownedSaleIds.length > 0
        ? await SaleItem.destroy({
            where: { sale_id: { [Op.in]: ownedSaleIds } },
            transaction,
          })
        : 0;

    const deletedContributions =
      ownedContributionIds.length > 0
        ? await PersonalContribution.destroy({
            where: {
              id: { [Op.in]: ownedContributionIds },
              workday_id: { [Op.in]: targetWorkdayIds },
            },
            transaction,
          })
        : 0;

    const deletedSales =
      ownedSaleIds.length > 0
        ? await Sale.destroy({
            where: {
              id: { [Op.in]: ownedSaleIds },
              workday_id: { [Op.in]: targetWorkdayIds },
            },
            transaction,
          })
        : 0;

    const deletedPayments =
      ownedPaymentIds.length > 0
        ? await CustomerPayment.destroy({
            where: {
              id: { [Op.in]: ownedPaymentIds },
              received_workday_id: { [Op.in]: targetWorkdayIds },
            },
            transaction,
          })
        : 0;

    const deletedRemittances =
      lockedRemittances.length > 0
        ? await AdminRemittance.destroy({
            where: {
              id: { [Op.in]: lockedRemittances.map((r) => r.id) },
              workday_id: { [Op.in]: targetWorkdayIds },
            },
            transaction,
          })
        : 0;

    const deletedMovements =
      lockedMovements.length > 0
        ? await StockMovement.destroy({
            where: {
              id: { [Op.in]: lockedMovements.map((m) => m.id) },
              workday_id: { [Op.in]: targetWorkdayIds },
            },
            transaction,
          })
        : 0;

    const deletedReconciliations =
      lockedReconciliations.length > 0
        ? await StockReconciliation.destroy({
            where: {
              id: { [Op.in]: lockedReconciliations.map((r) => r.id) },
              workday_id: { [Op.in]: targetWorkdayIds },
            },
            transaction,
          })
        : 0;

    const deletedSettlements =
      lockedSettlements.length > 0
        ? await DailyFinancialSettlement.destroy({
            where: {
              id: { [Op.in]: lockedSettlements.map((s) => s.id) },
              workday_id: { [Op.in]: targetWorkdayIds },
            },
            transaction,
          })
        : 0;

    const deletedWorkdays = await DailyWorkday.destroy({
      where: { id: { [Op.in]: targetWorkdayIds } },
      transaction,
    });

    if (deletedWorkdays !== targetWorkdayIds.length) {
      throw new ServiceError(
        "Deleted workday count did not match target set; rolling back transaction.",
        409,
      );
    }

    // 7. Delete ONLY the exact verified AuditLog IDs captured at export time.
    const verifiedAuditIds = auditRows.map((row) => row.id);
    const deletedAuditLogs =
      verifiedAuditIds.length > 0
        ? await AuditLog.destroy({
            where: {
              id: { [Op.in]: verifiedAuditIds },
              entity_type: { [Op.ne]: "stock_cleanup_log" },
            },
            transaction,
          })
        : 0;

    if (deletedAuditLogs !== verifiedAuditIds.length) {
      throw new ServiceError(
        "Deleted audit log count did not match verified snapshot IDs; rolling back transaction.",
        409,
      );
    }

    // 8. Mark StockCleanupLog EXECUTED (leaving deleted_movements_count untouched).
    const beforeLogSnapshot = {
      status: cleanupLog.status,
      acknowledged_at: toIsoString(cleanupLog.acknowledged_at),
      executed_at: null,
    };

    cleanupLog.status = "EXECUTED";
    cleanupLog.executed_at = now;
    await cleanupLog.save({ transaction });

    const deletedCounts: DeletedCountsSummary = {
      customer_payment_allocations: deletedAllocations,
      sale_items: deletedSaleItems,
      personal_contributions: deletedContributions,
      sales: deletedSales,
      customer_payments: deletedPayments,
      admin_remittances: deletedRemittances,
      stock_movements: deletedMovements,
      stock_reconciliations: deletedReconciliations,
      daily_financial_settlements: deletedSettlements,
      daily_workdays: deletedWorkdays,
      audit_logs: deletedAuditLogs,
    };

    // 9. Record EXECUTE audit event AFTER scoped AuditLog deletion so it is never deleted.
    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "stock_cleanup_log",
        entity_id: String(cleanupLog.id),
        action: "EXECUTE",
        before_state: beforeLogSnapshot,
        after_state: {
          status: "EXECUTED",
          cleanup_scope: "RETENTION_WORKDAY",
          snapshot_fingerprint: cleanupLog.snapshot_fingerprint,
          deleted_workday_ids: targetWorkdayIds,
          deleted_counts: deletedCounts,
          executed_at: now.toISOString(),
        },
      },
      transaction,
    );

    return {
      export_id: cleanupLog.id,
      status: "EXECUTED",
      snapshot_fingerprint: cleanupLog.snapshot_fingerprint,
      deleted_workday_ids: targetWorkdayIds,
      deleted_counts: deletedCounts,
      executed_at: now.toISOString(),
    };
  });
}
