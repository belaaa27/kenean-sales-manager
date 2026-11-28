import * as crypto from "node:crypto";
import { Op, Transaction } from "sequelize";
import { sequelize } from "../config/database.js";
import {
  DailyWorkday,
  Product,
  ProductUnit,
  StockCleanupLog,
  StockMovement,
  StockReconciliation,
  recordAuditLog,
} from "../models/index.js";
import { getCleanupCutoffDate } from "../utils/businessDate.js";
import { ServiceError } from "./catalogService.js";

const EXPORT_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes

function hashConfirmationToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export interface EligibleCleanupWorkday {
  workday_id: number;
  work_date: string;
  closed_at: string | null;
  movements_count: number;
  reconciliations_count: number;
  has_complete_reconciliations: boolean;
}

export interface CleanupEligibilityPreview {
  cutoff_work_date: string;
  eligible_workdays: EligibleCleanupWorkday[];
  total_eligible_movements: number;
}

/**
 * Evaluates closed workdays whose work_date is <= today (Africa/Addis_Ababa) minus 10 days,
 * still have stock_movements rows, and possess complete stock_reconciliations snapshots
 * for every product present in those movements.
 */
async function findEligibleWorkdaysInternal(
  cutoffWorkDate: string,
  transaction?: Transaction,
): Promise<{
  eligible: EligibleCleanupWorkday[];
  totalMovements: number;
}> {
  const candidateWorkdays = await DailyWorkday.findAll({
    where: {
      status: "CLOSED",
      work_date: { [Op.lte]: cutoffWorkDate },
    },
    order: [["work_date", "ASC"]],
    transaction,
  });

  const eligible: EligibleCleanupWorkday[] = [];
  let totalMovements = 0;

  for (const workday of candidateWorkdays) {
    const [movements, reconciliations] = await Promise.all([
      StockMovement.findAll({
        attributes: ["id", "product_id"],
        where: { workday_id: workday.id },
        transaction,
      }),
      StockReconciliation.findAll({
        attributes: ["id", "product_id"],
        where: { workday_id: workday.id },
        transaction,
      }),
    ]);

    if (movements.length === 0) {
      continue;
    }

    const reconciledProducts = new Set<number>(
      reconciliations.map((r) => r.product_id),
    );
    const hasCompleteReconciliations = movements.every((m) =>
      reconciledProducts.has(m.product_id),
    );

    if (!hasCompleteReconciliations) {
      continue;
    }

    eligible.push({
      workday_id: workday.id,
      work_date: workday.work_date,
      closed_at: workday.closed_at ? workday.closed_at.toISOString() : null,
      movements_count: movements.length,
      reconciliations_count: reconciliations.length,
      has_complete_reconciliations: true,
    });
    totalMovements += movements.length;
  }

  return { eligible, totalMovements };
}

export async function previewEligibleStockCleanup(): Promise<CleanupEligibilityPreview> {
  const cutoffWorkDate = getCleanupCutoffDate();
  const { eligible, totalMovements } =
    await findEligibleWorkdaysInternal(cutoffWorkDate);

  return {
    cutoff_work_date: cutoffWorkDate,
    eligible_workdays: eligible,
    total_eligible_movements: totalMovements,
  };
}

export interface StockCleanupExportResult {
  confirmation_token: string;
  expires_at: string;
  cutoff_work_date: string;
  eligible_workdays: EligibleCleanupWorkday[];
  total_eligible_movements: number;
  backup_payload: {
    exported_at: string;
    timezone: "Africa/Addis_Ababa";
    cutoff_work_date: string;
    workdays: Array<{
      workday: Record<string, unknown>;
      reconciliations: Array<Record<string, unknown>>;
      movements: Array<Record<string, unknown>>;
    }>;
  };
}

/**
 * Generates a complete JSON backup of eligible stock_movements and their preserved
 * stock_reconciliations snapshots, and issues a single-use hashed confirmation token
 * recorded in stock_cleanup_logs.
 */
export async function exportEligibleStockCleanup(
  userId: number,
): Promise<StockCleanupExportResult> {
  const now = new Date();
  const cutoffWorkDate = getCleanupCutoffDate(now);

  return sequelize.transaction(async (transaction: Transaction) => {
    const { eligible, totalMovements } = await findEligibleWorkdaysInternal(
      cutoffWorkDate,
      transaction,
    );

    if (eligible.length === 0 || totalMovements === 0) {
      throw new ServiceError(
        "No closed workdays at least 10 days old with complete reconciliations are eligible for cleanup.",
        400,
      );
    }

    const targetWorkdayIds = eligible.map((w) => w.workday_id);

    const [workdays, reconciliations, movements] = await Promise.all([
      DailyWorkday.findAll({
        where: { id: targetWorkdayIds },
        order: [["work_date", "ASC"]],
        transaction,
      }),
      StockReconciliation.findAll({
        where: { workday_id: targetWorkdayIds },
        include: [
          {
            model: Product,
            as: "product",
            attributes: ["id", "name", "base_unit_name"],
          },
        ],
        order: [
          ["workday_id", "ASC"],
          ["product_id", "ASC"],
        ],
        transaction,
      }),
      StockMovement.findAll({
        where: { workday_id: targetWorkdayIds },
        include: [
          {
            model: Product,
            as: "product",
            attributes: ["id", "name", "base_unit_name"],
          },
          {
            model: ProductUnit,
            as: "productUnit",
            required: false,
            attributes: ["id", "unit_name", "conversion_factor"],
          },
        ],
        order: [
          ["workday_id", "ASC"],
          ["recorded_at", "ASC"],
          ["id", "ASC"],
        ],
        transaction,
      }),
    ]);

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashConfirmationToken(rawToken);
    const expiresAt = new Date(now.getTime() + EXPORT_TOKEN_TTL_MS);

    const cleanupLog = await StockCleanupLog.create(
      {
        user_id: userId,
        confirmation_token_hash: tokenHash,
        target_workday_ids: targetWorkdayIds,
        cutoff_work_date: cutoffWorkDate,
        deleted_movements_count: 0,
        status: "EXPORTED",
        exported_at: now,
        executed_at: null,
      },
      { transaction },
    );

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "stock_cleanup_log",
        entity_id: String(cleanupLog.id),
        action: "EXPORT",
        before_state: null,
        after_state: {
          target_workday_ids: targetWorkdayIds,
          cutoff_work_date: cutoffWorkDate,
          eligible_movements_count: totalMovements,
        },
      },
      transaction,
    );

    const backupWorkdays = workdays.map((wd) => ({
      workday: wd.toJSON() as unknown as Record<string, unknown>,
      reconciliations: reconciliations
        .filter((r) => r.workday_id === wd.id)
        .map((r) => r.toJSON() as unknown as Record<string, unknown>),
      movements: movements
        .filter((m) => m.workday_id === wd.id)
        .map((m) => m.toJSON() as unknown as Record<string, unknown>),
    }));

    return {
      confirmation_token: rawToken,
      expires_at: expiresAt.toISOString(),
      cutoff_work_date: cutoffWorkDate,
      eligible_workdays: eligible,
      total_eligible_movements: totalMovements,
      backup_payload: {
        exported_at: now.toISOString(),
        timezone: "Africa/Addis_Ababa",
        cutoff_work_date: cutoffWorkDate,
        workdays: backupWorkdays,
      },
    };
  });
}

export interface ExecuteStockCleanupResult {
  cleanup_log_id: number;
  cleaned_workday_ids: number[];
  deleted_movements_count: number;
  executed_at: string;
}

/**
 * Executes transactional deletion of eligible stock_movements rows ONLY after:
 * 1. Verifying a valid, unexpired, single-use EXPORTED confirmation token owned by the user.
 * 2. Locking target workdays and re-verifying CLOSED status, >= 10-day age in Africa/Addis_Ababa,
 *    and presence of complete StockReconciliation snapshots inside the transaction.
 * 3. Preserving daily_workdays, stock_reconciliations, and audit_logs untouched.
 */
export async function executeStockCleanup(
  confirmationToken: string,
  userId: number,
): Promise<ExecuteStockCleanupResult> {
  if (typeof confirmationToken !== "string" || !confirmationToken.trim()) {
    throw new ServiceError(
      "A valid export confirmation_token is required before cleanup.",
      400,
    );
  }

  const tokenHash = hashConfirmationToken(confirmationToken.trim());
  const now = new Date();
  const currentCutoffDate = getCleanupCutoffDate(now);

  return sequelize.transaction(async (transaction: Transaction) => {
    const cleanupLog = await StockCleanupLog.findOne({
      where: { confirmation_token_hash: tokenHash },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!cleanupLog) {
      throw new ServiceError(
        "Invalid or unrecognized cleanup confirmation token.",
        403,
      );
    }

    if (cleanupLog.user_id !== userId) {
      throw new ServiceError(
        "Confirmation token does not belong to the current user.",
        403,
      );
    }

    if (cleanupLog.status === "EXECUTED") {
      throw new ServiceError(
        "This cleanup export token has already been executed.",
        409,
      );
    }

    if (
      now.getTime() - cleanupLog.exported_at.getTime() >
      EXPORT_TOKEN_TTL_MS
    ) {
      throw new ServiceError(
        "Cleanup confirmation token has expired. Please generate a fresh backup export.",
        409,
      );
    }

    const targetIds = Array.isArray(cleanupLog.target_workday_ids)
      ? cleanupLog.target_workday_ids
          .map(Number)
          .filter((id) => Number.isInteger(id) && id > 0)
      : [];

    if (targetIds.length === 0) {
      throw new ServiceError(
        "Cleanup export contains no target workdays.",
        400,
      );
    }

    // Lock the candidate workdays and re-verify every invariant inside the transaction
    const workdays = await DailyWorkday.findAll({
      where: { id: targetIds },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    const verifiedWorkdayIds: number[] = [];

    for (const workday of workdays) {
      if (workday.status !== "CLOSED") {
        continue;
      }
      if (workday.work_date > currentCutoffDate) {
        continue;
      }

      const [movements, reconciliations] = await Promise.all([
        StockMovement.findAll({
          attributes: ["id", "product_id"],
          where: { workday_id: workday.id },
          transaction,
        }),
        StockReconciliation.findAll({
          attributes: ["id", "product_id"],
          where: { workday_id: workday.id },
          transaction,
        }),
      ]);

      if (movements.length === 0) {
        continue;
      }

      const reconciledProducts = new Set<number>(
        reconciliations.map((r) => r.product_id),
      );
      const allProductsReconciled = movements.every((m) =>
        reconciledProducts.has(m.product_id),
      );

      if (!allProductsReconciled) {
        continue;
      }

      verifiedWorkdayIds.push(workday.id);
    }

    let deletedCount = 0;
    if (verifiedWorkdayIds.length > 0) {
      deletedCount = await StockMovement.destroy({
        where: { workday_id: verifiedWorkdayIds },
        transaction,
      });
    }

    cleanupLog.status = "EXECUTED";
    cleanupLog.deleted_movements_count = deletedCount;
    cleanupLog.executed_at = now;
    await cleanupLog.save({ transaction });

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "stock_cleanup_log",
        entity_id: String(cleanupLog.id),
        action: "EXECUTE",
        before_state: {
          status: "EXPORTED",
          target_workday_ids: targetIds,
        },
        after_state: {
          status: "EXECUTED",
          verified_workday_ids: verifiedWorkdayIds,
          cutoff_work_date: currentCutoffDate,
          deleted_movements_count: deletedCount,
          executed_at: now.toISOString(),
        },
      },
      transaction,
    );

    return {
      cleanup_log_id: cleanupLog.id,
      cleaned_workday_ids: verifiedWorkdayIds,
      deleted_movements_count: deletedCount,
      executed_at: now.toISOString(),
    };
  });
}
