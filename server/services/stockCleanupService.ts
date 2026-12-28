import * as crypto from "node:crypto";
import { Op, Transaction } from "sequelize";
import { sequelize } from "../config/database.js";
import {
  AuditLog,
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

interface CanonicalMovementSnapshotEntry {
  id: number;
  workday_id: number;
  product_id: number;
  product_unit_id: number | null;
  movement_type: string;
  direction: string;
  entered_qty: string;
  base_qty: string;
  reason: string | null;
  recorded_at: string;
}

interface ExportedMovementWorkdayPair {
  id: number;
  workday_id: number;
}

function hashConfirmationToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function buildCanonicalMovementSnapshot(
  movements: ReadonlyArray<StockMovement>,
): CanonicalMovementSnapshotEntry[] {
  const entries = movements.map((m) => {
    const id = Number(m.id);
    const workdayId = Number(m.workday_id);
    const productId = Number(m.product_id);
    const productUnitId =
      m.product_unit_id === null || m.product_unit_id === undefined
        ? null
        : Number(m.product_unit_id);

    if (
      !Number.isInteger(id) ||
      id <= 0 ||
      !Number.isInteger(workdayId) ||
      workdayId <= 0 ||
      !Number.isInteger(productId) ||
      productId <= 0 ||
      (productUnitId !== null &&
        (!Number.isInteger(productUnitId) || productUnitId <= 0))
    ) {
      throw new ServiceError(
        "Encountered invalid movement identifiers while building canonical snapshot.",
        500,
      );
    }

    const recordedAtIso =
      m.recorded_at instanceof Date
        ? m.recorded_at.toISOString()
        : new Date(m.recorded_at).toISOString();

    return {
      id,
      workday_id: workdayId,
      product_id: productId,
      product_unit_id: productUnitId,
      movement_type: String(m.movement_type),
      direction: String(m.direction),
      entered_qty: String(m.entered_qty),
      base_qty: String(m.base_qty),
      reason:
        m.reason === null || m.reason === undefined ? null : String(m.reason),
      recorded_at: recordedAtIso,
    };
  });

  entries.sort((a, b) => a.id - b.id);

  for (let i = 1; i < entries.length; i += 1) {
    if (entries[i].id === entries[i - 1].id) {
      throw new ServiceError(
        "Duplicate stock movement ID detected in snapshot.",
        500,
      );
    }
  }

  return entries;
}

function computeMovementSnapshotFingerprint(
  sortedEntries: ReadonlyArray<CanonicalMovementSnapshotEntry>,
): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(sortedEntries))
    .digest("hex");
}

function parseStrictPositiveIntIdArray(
  rawIds: unknown,
  fieldName: string,
  statusCode = 409,
): number[] {
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    throw new ServiceError(
      `Invalid or empty ${fieldName} in cleanup snapshot.`,
      statusCode,
    );
  }

  const seen = new Set<number>();

  for (const item of rawIds) {
    if (typeof item !== "number" || !Number.isInteger(item) || item <= 0) {
      throw new ServiceError(
        `Malformed positive integer entry in ${fieldName}.`,
        statusCode,
      );
    }

    if (seen.has(item)) {
      throw new ServiceError(
        `Duplicate ID detected in ${fieldName}.`,
        statusCode,
      );
    }

    seen.add(item);
  }

  return Array.from(seen).sort((a, b) => a - b);
}

function parseStrictMovementWorkdayPairs(
  rawPairs: unknown,
): ExportedMovementWorkdayPair[] {
  if (!Array.isArray(rawPairs) || rawPairs.length === 0) {
    throw new ServiceError(
      "Cleanup export audit snapshot is missing movement-workday associations.",
      409,
    );
  }

  const seenIds = new Set<number>();
  const pairs: ExportedMovementWorkdayPair[] = [];

  for (const entry of rawPairs) {
    if (typeof entry !== "object" || entry === null) {
      throw new ServiceError(
        "Malformed movement-workday association in cleanup audit snapshot.",
        409,
      );
    }

    const candidate = entry as Record<string, unknown>;
    const id = candidate.id;
    const workdayId = candidate.workday_id;

    if (
      typeof id !== "number" ||
      !Number.isInteger(id) ||
      id <= 0 ||
      typeof workdayId !== "number" ||
      !Number.isInteger(workdayId) ||
      workdayId <= 0
    ) {
      throw new ServiceError(
        "Invalid id or workday_id in cleanup audit snapshot associations.",
        409,
      );
    }

    if (seenIds.has(id)) {
      throw new ServiceError(
        "Duplicate movement ID in cleanup audit snapshot associations.",
        409,
      );
    }

    seenIds.add(id);
    pairs.push({ id, workday_id: workdayId });
  }

  pairs.sort((a, b) => a.id - b.id);
  return pairs;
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
 * Evaluates closed workdays whose work_date is <= today
 * (Africa/Addis_Ababa) minus 10 days, still have stock_movements rows,
 * and possess complete stock_reconciliations snapshots for every
 * product present in those movements.
 */
async function findEligibleWorkdaysInternal(
  cutoffWorkDate: string,
  transaction?: Transaction,
  lockWorkdays = false,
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
    lock: lockWorkdays && transaction ? transaction.LOCK.UPDATE : undefined,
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
 * Generates a complete JSON backup of eligible stock_movements and their
 * preserved stock_reconciliations snapshots.
 *
 * This is the legacy stock-movements-only cleanup workflow.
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
      true,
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

    const canonicalSnapshot = buildCanonicalMovementSnapshot(movements);

    if (
      canonicalSnapshot.length === 0 ||
      canonicalSnapshot.length !== movements.length
    ) {
      throw new ServiceError(
        "Failed to capture a deterministic movement snapshot for export.",
        500,
      );
    }

    const exportedMovementIds = canonicalSnapshot.map((entry) => entry.id);

    const exportedMovementWorkdays: ExportedMovementWorkdayPair[] =
      canonicalSnapshot.map((entry) => ({
        id: entry.id,
        workday_id: entry.workday_id,
      }));

    const exportedMovementsCount = canonicalSnapshot.length;

    const movementSnapshotFingerprint =
      computeMovementSnapshotFingerprint(canonicalSnapshot);

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashConfirmationToken(rawToken);
    const expiresAt = new Date(now.getTime() + EXPORT_TOKEN_TTL_MS);

    const cleanupLog = await StockCleanupLog.create(
      {
        user_id: userId,
        cleanup_scope: "STOCK_MOVEMENTS_ONLY",
        confirmation_token_hash: tokenHash,
        target_workday_ids: targetWorkdayIds,
        cutoff_work_date: cutoffWorkDate,
        deleted_movements_count: 0,
        snapshot_fingerprint: movementSnapshotFingerprint,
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
          eligible_movements_count: exportedMovementsCount,
          exported_movement_ids: exportedMovementIds,
          exported_movement_workdays: exportedMovementWorkdays,
          exported_movements_count: exportedMovementsCount,
          movement_ids_fingerprint: movementSnapshotFingerprint,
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
 * Executes transactional deletion of stock_movements rows ONLY after:
 * 1. Verifying a valid, unexpired, single-use EXPORTED token owned by the user.
 * 2. Verifying the cleanup log belongs to the legacy stock-only scope.
 * 3. Locking target workdays and re-verifying eligibility.
 * 4. Matching the current movement snapshot against the exported snapshot.
 *
 * DailyWorkday, StockReconciliation, and AuditLog rows are preserved.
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

    // Prevent this legacy endpoint from executing a full-retention export.
    if (cleanupLog.cleanup_scope !== "STOCK_MOVEMENTS_ONLY") {
      throw new ServiceError(
        "This export does not belong to the legacy stock-only cleanup workflow.",
        409,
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
      now.getTime() - cleanupLog.exported_at.getTime() >=
      EXPORT_TOKEN_TTL_MS
    ) {
      throw new ServiceError(
        "Cleanup confirmation token has expired. Please generate a fresh backup export.",
        409,
      );
    }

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
        "Cleanup export audit snapshot is missing. Please generate a fresh backup export.",
        409,
      );
    }

    const exportAfterState = exportAuditLog.after_state;

    const exportedMovementIds = parseStrictPositiveIntIdArray(
      exportAfterState.exported_movement_ids,
      "exported_movement_ids",
      409,
    );

    const exportedMovementWorkdays = parseStrictMovementWorkdayPairs(
      exportAfterState.exported_movement_workdays,
    );

    const rawExportedCount = exportAfterState.exported_movements_count;

    if (
      typeof rawExportedCount !== "number" ||
      !Number.isInteger(rawExportedCount) ||
      rawExportedCount <= 0 ||
      rawExportedCount !== exportedMovementIds.length ||
      exportedMovementWorkdays.length !== exportedMovementIds.length ||
      exportedMovementWorkdays.some(
        (pair, idx) => pair.id !== exportedMovementIds[idx],
      )
    ) {
      throw new ServiceError(
        "Cleanup export audit snapshot count or associations are invalid. Please generate a fresh backup export.",
        409,
      );
    }

    const expectedFingerprint =
      typeof exportAfterState.movement_ids_fingerprint === "string" &&
      exportAfterState.movement_ids_fingerprint.length === 64
        ? exportAfterState.movement_ids_fingerprint
        : "";

    if (!expectedFingerprint) {
      throw new ServiceError(
        "Cleanup export audit snapshot fingerprint is missing or invalid. Please generate a fresh backup export.",
        409,
      );
    }

    // Also verify the fingerprint saved directly on the cleanup log.
    if (cleanupLog.snapshot_fingerprint !== expectedFingerprint) {
      throw new ServiceError(
        "Cleanup log fingerprint does not match its export audit snapshot. Please generate a fresh backup export.",
        409,
      );
    }

    const targetIds = parseStrictPositiveIntIdArray(
      cleanupLog.target_workday_ids,
      "target_workday_ids",
      409,
    );

    const auditTargetIds = parseStrictPositiveIntIdArray(
      exportAfterState.target_workday_ids,
      "audit target_workday_ids",
      409,
    );

    if (
      targetIds.length !== auditTargetIds.length ||
      targetIds.some((id, idx) => id !== auditTargetIds[idx])
    ) {
      throw new ServiceError(
        "Cleanup target workdays do not match the export audit snapshot. Please generate a fresh backup export.",
        409,
      );
    }

    // Lock the candidate workdays and re-verify every invariant.
    const workdays = await DailyWorkday.findAll({
      where: { id: targetIds },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    const verifiedWorkdayIds: number[] = [];
    const currentMovements: StockMovement[] = [];

    for (const workday of workdays) {
      if (workday.status !== "CLOSED") {
        continue;
      }

      if (workday.work_date > currentCutoffDate) {
        continue;
      }

      const [movements, reconciliations] = await Promise.all([
        StockMovement.findAll({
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
      currentMovements.push(...movements);
    }

    if (
      verifiedWorkdayIds.length === 0 ||
      verifiedWorkdayIds.length !== targetIds.length
    ) {
      throw new ServiceError(
        "One or more exported workdays are no longer eligible for cleanup. Please generate a fresh backup export.",
        409,
      );
    }

    const currentCanonicalSnapshot =
      buildCanonicalMovementSnapshot(currentMovements);

    const currentFingerprint = computeMovementSnapshotFingerprint(
      currentCanonicalSnapshot,
    );

    const hasExactSnapshotMatch =
      currentCanonicalSnapshot.length === exportedMovementIds.length &&
      currentFingerprint === expectedFingerprint &&
      currentCanonicalSnapshot.every(
        (entry, idx) =>
          entry.id === exportedMovementWorkdays[idx].id &&
          entry.workday_id === exportedMovementWorkdays[idx].workday_id,
      );

    if (!hasExactSnapshotMatch) {
      throw new ServiceError(
        "Stock movements changed or were reassigned after backup export. Cleanup aborted so no unbacked-up or modified rows are deleted; please generate a fresh export.",
        409,
      );
    }

    const deletedCount = await StockMovement.destroy({
      where: {
        id: exportedMovementIds,
        workday_id: verifiedWorkdayIds,
      },
      transaction,
    });

    if (deletedCount === 0 || deletedCount !== exportedMovementIds.length) {
      throw new ServiceError(
        "Deleted stock movement count did not match the exported backup snapshot. Transaction rolled back.",
        409,
      );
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
          cleanup_scope: "STOCK_MOVEMENTS_ONLY",
          target_workday_ids: targetIds,
          exported_movements_count: exportedMovementIds.length,
          movement_ids_fingerprint: expectedFingerprint,
        },
        after_state: {
          status: "EXECUTED",
          cleanup_scope: "STOCK_MOVEMENTS_ONLY",
          verified_workday_ids: verifiedWorkdayIds,
          cutoff_work_date: currentCutoffDate,
          deleted_movements_count: deletedCount,
          deleted_movement_ids: exportedMovementIds,
          movement_ids_fingerprint: currentFingerprint,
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
