import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { ServiceError } from "../services/catalogService.js";
import { getDashboardOverview } from "../services/dashboardService.js";

const router = Router();
router.use(requireAuth);

function getAuthenticatedUserId(req: Request): number {
  const userId = req.session?.userId;
  if (typeof userId !== "number" || !Number.isInteger(userId) || userId <= 0) {
    throw new ServiceError("Authentication required", 401);
  }
  return userId;
}

router.get(
  "/overview",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      let workdayId: number | undefined;
      if (
        req.query.workdayId !== undefined &&
        req.query.workdayId !== null &&
        req.query.workdayId !== ""
      ) {
        const parsed = Number(req.query.workdayId);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          throw new ServiceError("Invalid workdayId", 400);
        }
        workdayId = parsed;
      }

      const overview = await getDashboardOverview(userId, workdayId);
      res.status(200).json({ overview });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
