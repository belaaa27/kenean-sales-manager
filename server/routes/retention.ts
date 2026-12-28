import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";

import { requireAuth } from "../middleware/requireAuth.js";
import { ServiceError } from "../services/catalogService.js";
import { acknowledgeRetentionExport } from "../services/retentionAcknowledgementService.js";
import { executeRetentionDeletion } from "../services/retentionDeletionService.js";
import { evaluateRetentionWorkdays } from "../services/retentionEligibilityService.js";
import { exportRetentionAuditZip } from "../services/retentionExportService.js";

const router = Router();

router.use(requireAuth);

const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

function parseStrictIsoTimestamp(raw: unknown): Date {
  if (typeof raw !== "string" || !ISO_TIMESTAMP_REGEX.test(raw)) {
    throw new ServiceError(
      "asOf must be a valid ISO-8601 timestamp with timezone (e.g. 2026-12-20T00:00:00Z).",
      400,
    );
  }

  const parsed = new Date(raw);

  if (Number.isNaN(parsed.getTime())) {
    throw new ServiceError("Invalid asOf timestamp.", 400);
  }

  return parsed;
}

function getSessionUserId(req: Request): number {
  const sessionUserId = (
    req.session as unknown as { userId?: unknown } | undefined
  )?.userId;
  if (
    typeof sessionUserId !== "number" ||
    !Number.isSafeInteger(sessionUserId) ||
    sessionUserId <= 0
  ) {
    throw new ServiceError("Authentication required.", 401);
  }

  return sessionUserId;
}

function parsePositiveSafeInt(raw: unknown, fieldName: string): number {
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw <= 0) {
    throw new ServiceError(`${fieldName} must be a positive integer.`, 400);
  }
  return raw;
}

function parseNonEmptyToken(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new ServiceError("confirmation_token is required.", 400);
  }
  return raw.trim();
}

// Read-only retention preview.
router.get(
  "/preview",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      let asOf: Date | undefined;

      if (req.query.asOf !== undefined && req.query.asOf !== "") {
        asOf = parseStrictIsoTimestamp(req.query.asOf);
      }

      const report = await evaluateRetentionWorkdays({ asOf });

      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(report);
    } catch (err) {
      next(err);
    }
  },
);

// Generate a ZIP export for selected eligible workdays.
router.post(
  "/export",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getSessionUserId(req);

      const body = (req.body ?? {}) as {
        workday_ids?: unknown;
      };

      if (!Array.isArray(body.workday_ids)) {
        throw new ServiceError("workday_ids must be an array.", 400);
      }

      const workdayIds = body.workday_ids.map((id: unknown) =>
        parsePositiveSafeInt(id, "workday_ids entries"),
      );

      const exported = await exportRetentionAuditZip({ workdayIds }, userId);

      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "application/zip");

      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${exported.filename}"`,
      );

      res.setHeader("X-Retention-Export-Id", String(exported.export_id));

      res.setHeader(
        "X-Retention-Confirmation-Token",
        exported.confirmation_token,
      );

      res.setHeader(
        "X-Retention-Snapshot-Fingerprint",
        exported.snapshot_fingerprint,
      );

      res.setHeader("X-Retention-Expires-At", exported.expires_at);

      res.status(200).send(exported.zip_buffer);
    } catch (err) {
      next(err);
    }
  },
);

// Record explicit user save-acknowledgement for a retention ZIP export.
router.post(
  "/exports/:exportId/acknowledge",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getSessionUserId(req);
      const exportId = Number(req.params.exportId);

      if (!Number.isSafeInteger(exportId) || exportId <= 0) {
        throw new ServiceError("Invalid exportId parameter.", 400);
      }

      const body = (req.body ?? {}) as {
        confirmation_token?: unknown;
      };

      const confirmationToken = parseNonEmptyToken(body.confirmation_token);

      const result = await acknowledgeRetentionExport(
        exportId,
        confirmationToken,
        userId,
      );

      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

// Permanently delete an acknowledged, revalidated retention export batch.
router.post(
  "/delete",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getSessionUserId(req);

      const body = (req.body ?? {}) as {
        export_id?: unknown;
        confirmation_token?: unknown;
        snapshot_fingerprint?: unknown;
        confirm_permanent_delete?: unknown;
        confirmPermanentDelete?: unknown;
      };

      const exportId = parsePositiveSafeInt(body.export_id, "export_id");
      const confirmationToken = parseNonEmptyToken(body.confirmation_token);

      const rawFingerprint =
        typeof body.snapshot_fingerprint === "string"
          ? body.snapshot_fingerprint.trim().toLowerCase()
          : "";
      if (!SHA256_HEX_REGEX.test(rawFingerprint)) {
        throw new ServiceError(
          "snapshot_fingerprint must be a valid 64-character hex digest.",
          400,
        );
      }

      const confirmFlag =
        body.confirm_permanent_delete ?? body.confirmPermanentDelete;
      if (confirmFlag !== true) {
        throw new ServiceError(
          "confirm_permanent_delete must be true to authorize permanent deletion.",
          400,
        );
      }

      const result = await executeRetentionDeletion(
        {
          exportId,
          confirmationToken,
          snapshotFingerprint: rawFingerprint,
          confirmPermanentDelete: true,
        },
        userId,
      );

      res.setHeader("Cache-Control", "no-store");
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
