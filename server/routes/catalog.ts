import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import {
  ServiceError,
  createCustomer,
  createProduct,
  createProductUnit,
  listCustomers,
  listProducts,
  updateCustomer,
  updateProduct,
  updateProductUnit,
} from "../services/catalogService.js";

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

function parseIncludeInactive(rawQuery: unknown): boolean {
  return rawQuery === "true" || rawQuery === "1";
}

// ============================================================================
// PRODUCTS
// ============================================================================

router.get(
  "/products",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const includeInactive = parseIncludeInactive(req.query.includeInactive);
      const products = await listProducts(includeInactive);
      res.status(200).json({ products });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/products",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const product = await createProduct(
        {
          name: body.name as string,
          category: body.category as string,
          base_unit_name: body.base_unit_name as string,
        },
        userId,
      );
      res.status(201).json({ product });
    } catch (err) {
      next(err);
    }
  },
);

router.patch(
  "/products/:id",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const productId = parsePositiveIntId(req.params.id, "product id");
      const body = (req.body ?? {}) as Record<string, unknown>;

      const product = await updateProduct(
        productId,
        {
          name: body.name as string | undefined,
          category: body.category as string | undefined,
          base_unit_name: body.base_unit_name as string | undefined,
          is_active: body.is_active as boolean | undefined,
        },
        userId,
      );
      res.status(200).json({ product });
    } catch (err) {
      next(err);
    }
  },
);

// ============================================================================
// PRODUCT SELLING UNITS
// ============================================================================

router.post(
  "/products/:id/units",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const productId = parsePositiveIntId(req.params.id, "product id");
      const body = (req.body ?? {}) as Record<string, unknown>;

      if (
        body.conversion_factor === undefined ||
        body.conversion_factor === null
      ) {
        throw new ServiceError("conversion_factor is required", 400);
      }
      if (body.default_price === undefined || body.default_price === null) {
        throw new ServiceError("default_price is required", 400);
      }

      const unit = await createProductUnit(
        {
          product_id: productId,
          unit_name: body.unit_name as string,
          conversion_factor: body.conversion_factor as string | number,
          default_price: body.default_price as string | number,
        },
        userId,
      );
      res.status(201).json({ unit });
    } catch (err) {
      next(err);
    }
  },
);

router.patch(
  "/product-units/:unitId",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const unitId = parsePositiveIntId(req.params.unitId, "product unit id");
      const body = (req.body ?? {}) as Record<string, unknown>;

      const unit = await updateProductUnit(
        unitId,
        {
          unit_name: body.unit_name as string | undefined,
          conversion_factor: body.conversion_factor as
            | string
            | number
            | undefined,
          default_price: body.default_price as string | number | undefined,
          is_active: body.is_active as boolean | undefined,
        },
        userId,
      );
      res.status(200).json({ unit });
    } catch (err) {
      next(err);
    }
  },
);

// ============================================================================
// CUSTOMERS
// ============================================================================

router.get(
  "/customers",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const includeInactive = parseIncludeInactive(req.query.includeInactive);
      const rawQ = typeof req.query.q === "string" ? req.query.q.trim() : "";
      const hasLimitParam = req.query.limit !== undefined;
      const rawLimit = hasLimitParam ? Number(req.query.limit) : undefined;

      if (
        hasLimitParam &&
        (!Number.isFinite(rawLimit) ||
          !Number.isInteger(rawLimit) ||
          (rawLimit ?? 0) <= 0)
      ) {
        throw new ServiceError("Invalid limit", 400);
      }

      const customers =
        rawQ || hasLimitParam
          ? await listCustomers({
              includeInactive,
              q: rawQ || undefined,
              limit: rawLimit,
            })
          : await listCustomers(includeInactive);

      res.status(200).json({ customers });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/customers",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      const customer = await createCustomer(
        {
          name: body.name as string,
          city: body.city as string,
          phone: body.phone as string | null | undefined,
          notes: body.notes as string | null | undefined,
        },
        userId,
      );
      res.status(201).json({ customer });
    } catch (err) {
      next(err);
    }
  },
);

router.patch(
  "/customers/:id",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const customerId = parsePositiveIntId(req.params.id, "customer id");
      const body = (req.body ?? {}) as Record<string, unknown>;

      const customer = await updateCustomer(
        customerId,
        {
          name: body.name as string | undefined,
          city: body.city as string | undefined,
          phone: body.phone as string | null | undefined,
          notes: body.notes as string | null | undefined,
          is_active: body.is_active as boolean | undefined,
        },
        userId,
      );
      res.status(200).json({ customer });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
