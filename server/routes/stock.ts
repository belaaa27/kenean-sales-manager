import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import type {
  StockMovementDirection,
  StockMovementType,
} from "../models/index.js";
import { ServiceError } from "../services/catalogService.js";
import {
  confirmStockDiscrepancyResolution,
  getWorkdayStockSummary,
  listWorkdayMovements,
  recordPhysicalReturnReconciliation,
  recordStockMovement,
  withdrawStockDiscrepancyResolution,
} from "../services/workdayStockService.js";

const router = Router();
router.use(requireAuth);

const ALLOWED_MOVEMENT_TYPES = new Set<StockMovementType>([
  "MORNING_LOAD",
  "ADJUSTMENT_DAMAGED",
  "ADJUSTMENT_LOST",
  "ADJUSTMENT_OTHER",
]);

function parsePositiveInt(raw: unknown, label: string): number {
  const parsed = Number(raw);
  if (
    raw === undefined ||
    raw === null ||
    raw === "" ||
    !Number.isInteger(parsed) ||
    parsed <= 0
  ) {
    throw new ServiceError(`Invalid ${label}`, 400);
  }
  return parsed;
}

function parseOptionalPositiveInt(raw: unknown, label: string): number | null {
  if (raw === undefined || raw === null || raw === "") {
    return null;
  }
  return parsePositiveInt(raw, label);
}

function getAuthenticatedUserId(req: Request): number {
  const userId = req.session?.userId;
  if (!userId || !Number.isInteger(userId) || userId <= 0) {
    throw new ServiceError("Authentication required", 401);
  }
  return userId;
}

router.get(
  "/movements",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const workdayId = parsePositiveInt(req.query.workdayId, "workdayId");
      const movements = await listWorkdayMovements(workdayId);
      res.status(200).json({ movements });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/reconciliation",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const workdayId = parsePositiveInt(req.query.workdayId, "workdayId");
      const summary = await getWorkdayStockSummary(workdayId);
      res.status(200).json({ workday_id: workdayId, summary });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/movements",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      const workdayId = parsePositiveInt(body.workday_id, "workday_id");
      const productId = parsePositiveInt(body.product_id, "product_id");
      const productUnitId = parseOptionalPositiveInt(
        body.product_unit_id,
        "product_unit_id",
      );

      if (
        typeof body.movement_type !== "string" ||
        !ALLOWED_MOVEMENT_TYPES.has(body.movement_type as StockMovementType)
      ) {
        throw new ServiceError(
          "movement_type must be one of MORNING_LOAD, ADJUSTMENT_DAMAGED, ADJUSTMENT_LOST, ADJUSTMENT_OTHER",
          400,
        );
      }

      if (
        body.direction !== undefined &&
        body.direction !== "IN" &&
        body.direction !== "OUT"
      ) {
        throw new ServiceError("direction must be IN or OUT", 400);
      }

      if (
        body.entered_qty === undefined ||
        body.entered_qty === null ||
        body.entered_qty === ""
      ) {
        throw new ServiceError("entered_qty is required", 400);
      }

      if (
        body.reason !== undefined &&
        body.reason !== null &&
        typeof body.reason !== "string"
      ) {
        throw new ServiceError("reason must be a string or null", 400);
      }

      const movement = await recordStockMovement(
        {
          workday_id: workdayId,
          product_id: productId,
          product_unit_id: productUnitId,
          movement_type: body.movement_type as StockMovementType,
          direction: body.direction as StockMovementDirection | undefined,
          entered_qty: body.entered_qty as string | number,
          reason: body.reason as string | null | undefined,
        },
        userId,
      );

      res.status(201).json({ movement });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/reconciliation/physical-return",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      const workdayId = parsePositiveInt(body.workday_id, "workday_id");
      const productId = parsePositiveInt(body.product_id, "product_id");
      const productUnitId = parseOptionalPositiveInt(
        body.product_unit_id,
        "product_unit_id",
      );

      if (
        body.physical_return_entered_qty === undefined ||
        body.physical_return_entered_qty === null ||
        body.physical_return_entered_qty === ""
      ) {
        throw new ServiceError("physical_return_entered_qty is required", 400);
      }

      if (
        body.explanation !== undefined &&
        body.explanation !== null &&
        typeof body.explanation !== "string"
      ) {
        throw new ServiceError("explanation must be a string or null", 400);
      }

      const reconciliation = await recordPhysicalReturnReconciliation(
        {
          workday_id: workdayId,
          product_id: productId,
          product_unit_id: productUnitId,
          physical_return_entered_qty: body.physical_return_entered_qty as
            | string
            | number,
          explanation: body.explanation as string | null | undefined,
        },
        userId,
      );

      res.status(200).json({ reconciliation });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/reconciliation/:id/resolution",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const reconciliationId = parsePositiveInt(
        req.params.id,
        "reconciliation id",
      );

      const body = (req.body ?? {}) as Record<string, unknown>;

      if (
        body.note !== undefined &&
        body.note !== null &&
        typeof body.note !== "string"
      ) {
        throw new ServiceError("note must be a string or null", 400);
      }

      const reconciliation = await confirmStockDiscrepancyResolution(
        reconciliationId,
        userId,
        body.note as string | null | undefined,
      );

      res.status(200).json({ reconciliation });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/reconciliation/:id/resolution/withdraw",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const reconciliationId = parsePositiveInt(
        req.params.id,
        "reconciliation id",
      );

      const body = (req.body ?? {}) as Record<string, unknown>;

      if (
        body.reason !== undefined &&
        body.reason !== null &&
        typeof body.reason !== "string"
      ) {
        throw new ServiceError("reason must be a string or null", 400);
      }

      const reconciliation = await withdrawStockDiscrepancyResolution(
        reconciliationId,
        userId,
        body.reason as string | null | undefined,
      );

      res.status(200).json({ reconciliation });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
