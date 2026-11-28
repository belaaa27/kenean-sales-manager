import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { ServiceError } from "../services/catalogService.js";
import {
  executeStockCleanup,
  exportEligibleStockCleanup,
  previewEligibleStockCleanup,
} from "../services/stockCleanupService.js";

const router = Router();
router.use(requireAuth);

function getAuthenticatedUserId(req: Request): number {
  const userId = req.session?.userId;
  if (!userId || !Number.isInteger(userId) || userId <= 0) {
    throw new ServiceError("Authentication required", 401);
  }
  return userId;
}

router.get(
  "/eligible",
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const preview = await previewEligibleStockCleanup();
      res.status(200).json(preview);
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/export",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const exportResult = await exportEligibleStockCleanup(userId);
      res.status(200).json(exportResult);
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/execute",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      if (
        typeof body.confirmation_token !== "string" ||
        !body.confirmation_token.trim()
      ) {
        throw new ServiceError(
          "confirmation_token from a completed backup export is required before executing cleanup",
          400,
        );
      }

      const result = await executeStockCleanup(body.confirmation_token, userId);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

export default router;
