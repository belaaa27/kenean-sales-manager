import * as crypto from "node:crypto";
import type { Transaction } from "sequelize";
import { sequelize } from "../config/database.js";
import { StockCleanupLog, recordAuditLog } from "../models/index.js";
import { ServiceError } from "./catalogService.js";
import { RETENTION_EXPORT_TTL_MS } from "./retentionExportService.js";
import { assertValidAuthenticatedUserId } from "./salesService.js";

export interface AcknowledgeRetentionExportResult {
  export_id: number;
  status: "EXPORTED";
  acknowledged_at: string;
  expires_at: string;
  already_acknowledged: boolean;
}

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function tokensMatch(expectedHex: string, candidateHex: string): boolean {
  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const candidateBuf = Buffer.from(candidateHex, "utf8");
  if (expectedBuf.length !== candidateBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

/**
 * Records explicit user save-acknowledgement for a RETENTION_WORKDAY export.
 * Never triggers deletion and preserves status = "EXPORTED".
 */
export async function acknowledgeRetentionExport(
  exportId: number,
  confirmationToken: string,
  userId: number,
): Promise<AcknowledgeRetentionExportResult> {
  const actorId = assertValidAuthenticatedUserId(userId);

  if (!Number.isSafeInteger(exportId) || exportId <= 0) {
    throw new ServiceError("Invalid retention export ID.", 400);
  }

  if (typeof confirmationToken !== "string" || !confirmationToken.trim()) {
    throw new ServiceError("confirmation_token is required.", 400);
  }

  const candidateHash = hashToken(confirmationToken.trim());
  const now = new Date();

  return sequelize.transaction(async (transaction: Transaction) => {
    const cleanupLog = await StockCleanupLog.findByPk(exportId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!cleanupLog) {
      throw new ServiceError("Retention export record not found.", 404);
    }

    if (cleanupLog.cleanup_scope !== "RETENTION_WORKDAY") {
      throw new ServiceError(
        "Export does not belong to the retention workday workflow.",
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

    if (!tokensMatch(cleanupLog.confirmation_token_hash, candidateHash)) {
      throw new ServiceError("Invalid confirmation token.", 403);
    }

    if (cleanupLog.acknowledged_at) {
      const acknowledgedAt =
        cleanupLog.acknowledged_at instanceof Date
          ? cleanupLog.acknowledged_at
          : new Date(cleanupLog.acknowledged_at);

      return {
        export_id: cleanupLog.id,
        status: "EXPORTED",
        acknowledged_at: acknowledgedAt.toISOString(),
        expires_at: expiresAt.toISOString(),
        already_acknowledged: true,
      };
    }

    cleanupLog.acknowledged_at = now;
    await cleanupLog.save({ transaction });

    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "stock_cleanup_log",
        entity_id: String(cleanupLog.id),
        action: "ACKNOWLEDGE",
        before_state: {
          status: cleanupLog.status,
          cleanup_scope: cleanupLog.cleanup_scope,
          acknowledged_at: null,
        },
        after_state: {
          status: cleanupLog.status,
          cleanup_scope: cleanupLog.cleanup_scope,
          acknowledged_at: now.toISOString(),
          expires_at: expiresAt.toISOString(),
        },
      },
      transaction,
    );

    return {
      export_id: cleanupLog.id,
      status: "EXPORTED",
      acknowledged_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
      already_acknowledged: false,
    };
  });
}
