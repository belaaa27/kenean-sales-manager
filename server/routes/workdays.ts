import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { ServiceError } from "../services/catalogService.js";
import {
  closeWorkday,
  getOpenWorkday,
  listWorkdays,
  openWorkday,
} from "../services/workdayStockService.js";

const router = Router();
router.use(requireAuth);

function parsePositiveIntId(
  rawId: string | string[] | undefined,
  label: string,
): number {
  let normalizedId: string | undefined;

  if (typeof rawId === "string") {
    normalizedId = rawId;
  } else if (Array.isArray(rawId)) {
    if (rawId.length !== 1 || typeof rawId[0] !== "string") {
      throw new ServiceError(`Invalid ${label}`, 400);
    }
    normalizedId = rawId[0];
  }

  const parsed = Number(normalizedId);
  if (!normalizedId || !Number.isInteger(parsed) || parsed <= 0) {
    throw new ServiceError(`Invalid ${label}`, 400);
  }
  return parsed;
}

function getAuthenticatedUserId(req: Request): number {
  const userId = req.session?.userId;
  if (!userId || !Number.isInteger(userId) || userId <= 0) {
    throw new ServiceError("Authentication required", 401);
  }
  return userId;
}

router.get(
  "/open",
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const workday = await getOpenWorkday();
      res.status(200).json({ workday });
    } catch (err) {
      next(err);
    }
  },
);

router.get("/", async (req: Request, res: Response, next: NextFunction) => {
  try {
    let limit = 30;
    if (req.query.limit !== undefined) {
      const parsedLimit = Number(req.query.limit);
      if (
        !Number.isInteger(parsedLimit) ||
        parsedLimit <= 0 ||
        parsedLimit > 200
      ) {
        throw new ServiceError(
          "limit must be an integer between 1 and 200",
          400,
        );
      }
      limit = parsedLimit;
    }

    const workdays = await listWorkdays(limit);
    res.status(200).json({ workdays });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/open",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      if (body.work_date !== undefined && typeof body.work_date !== "string") {
        throw new ServiceError("work_date must be a YYYY-MM-DD string", 400);
      }

      const workday = await openWorkday(userId, body.work_date);
      res.status(201).json({ workday });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/:id/close",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const workdayId = parsePositiveIntId(req.params.id, "workday id");
      const body = (req.body ?? {}) as Record<string, unknown>;

      if (
        body.closing_notes !== undefined &&
        body.closing_notes !== null &&
        typeof body.closing_notes !== "string"
      ) {
        throw new ServiceError("closing_notes must be a string or null", 400);
      }

      const workday = await closeWorkday(
        workdayId,
        userId,
        body.closing_notes as string | null | undefined,
      );
      res.status(200).json({ workday });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
