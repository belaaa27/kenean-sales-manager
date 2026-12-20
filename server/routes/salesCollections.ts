import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import { ServiceError } from "../services/catalogService.js";
import {
  createSale,
  getSaleBalanceSummary,
  voidSale,
  type CreateSaleItemInput,
} from "../services/salesService.js";
import {
  getPaymentWithAllocations,
  recordCustomerPayment,
  type PaymentAllocationInput,
} from "../services/customerPaymentService.js";
import {
  getCustomerDebtToKenean,
  getPersonalContributionRecoveryStatus,
  recordPersonalContribution,
  voidPersonalContribution,
} from "../services/personalContributionService.js";
import {
  listWorkdayAdminRemittances,
  recordAdminRemittance,
} from "../services/adminRemittanceService.js";
import {
  computeDailyFinancialSummary,
  configureWorkdayFinancialDeadline,
  confirmWorkdayShortageResolution,
  finalizeWorkdayFinancialSettlement,
  withdrawWorkdayShortageResolution,
} from "../services/financialSettlementService.js";
import {
  CustomerPayment,
  PersonalContribution,
  Sale,
  type PaymentAllocationType,
  type PaymentTransferMethod,
} from "../models/index.js";

const router = Router();
router.use(requireAuth);

const ALLOWED_METHODS = new Set<PaymentTransferMethod>([
  "CASH",
  "MOBILE_MONEY",
  "BANK_TRANSFER",
  "OTHER",
]);

const ALLOWED_ALLOCATION_TYPES = new Set<PaymentAllocationType>([
  "SALE_UNCOVERED",
  "PERSONAL_CONTRIBUTION_RECOVERY",
]);

function getAuthenticatedUserId(req: Request): number {
  const userId = req.session?.userId;
  if (typeof userId !== "number" || !Number.isInteger(userId) || userId <= 0) {
    throw new ServiceError("Authentication required", 401);
  }
  return userId;
}

function parsePositiveInt(raw: unknown, label: string): number {
  const normalized = Array.isArray(raw)
    ? raw.length === 1
      ? raw[0]
      : undefined
    : raw;
  const parsed = Number(normalized);
  if (
    normalized === undefined ||
    normalized === null ||
    normalized === "" ||
    typeof normalized === "boolean" ||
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

function parseOptionalFilterPositiveInt(
  raw: unknown,
  label: string,
): number | undefined {
  if (raw === undefined || raw === null || raw === "") {
    return undefined;
  }
  return parsePositiveInt(raw, label);
}

function parseListLimit(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") {
    return 50;
  }
  const normalized = Array.isArray(raw)
    ? raw.length === 1
      ? raw[0]
      : undefined
    : raw;
  const parsed = Number(normalized);
  if (
    normalized === undefined ||
    normalized === null ||
    normalized === "" ||
    typeof normalized === "boolean" ||
    !Number.isInteger(parsed) ||
    parsed <= 0 ||
    parsed > 200
  ) {
    throw new ServiceError("limit must be an integer between 1 and 200", 400);
  }
  return parsed;
}

function parseDecimalInput(raw: unknown, label: string): string | number {
  if (
    raw === undefined ||
    raw === null ||
    (typeof raw === "string" && raw.trim() === "") ||
    (typeof raw !== "string" && typeof raw !== "number")
  ) {
    throw new ServiceError(`${label} is required`, 400);
  }
  return raw;
}

function parseOptionalDecimalInput(
  raw: unknown,
  label: string,
): string | number | undefined {
  if (raw === undefined || raw === null || raw === "") {
    return undefined;
  }
  if (typeof raw !== "string" && typeof raw !== "number") {
    throw new ServiceError(`${label} must be a decimal string or number`, 400);
  }
  return raw;
}

function parseOptionalString(
  raw: unknown,
  label: string,
): string | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new ServiceError(`${label} must be a string or null`, 400);
  }
  return raw;
}

function parseOptionalDate(raw: unknown, label: string): Date | undefined {
  if (raw === undefined || raw === null || raw === "") {
    return undefined;
  }
  if (typeof raw !== "string" && !(raw instanceof Date)) {
    throw new ServiceError(`${label} must be a valid ISO date string`, 400);
  }
  const date = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new ServiceError(`Invalid ${label} timestamp`, 400);
  }
  return date;
}

function parseMethod(raw: unknown, label: string): PaymentTransferMethod {
  if (
    typeof raw !== "string" ||
    !ALLOWED_METHODS.has(raw as PaymentTransferMethod)
  ) {
    throw new ServiceError(
      `${label} must be one of CASH, MOBILE_MONEY, BANK_TRANSFER, OTHER`,
      400,
    );
  }
  return raw as PaymentTransferMethod;
}

// ============================================================================
// SALES
// ============================================================================

router.get(
  "/sales",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const workdayId = parseOptionalFilterPositiveInt(
        req.query.workdayId,
        "workdayId",
      );
      const customerId = parseOptionalFilterPositiveInt(
        req.query.customerId,
        "customerId",
      );
      const limit = parseListLimit(req.query.limit);

      const where: Record<string, unknown> = {
        recorded_by_user_id: userId,
      };
      if (workdayId !== undefined) {
        where.workday_id = workdayId;
      }
      if (customerId !== undefined) {
        where.customer_id = customerId;
      }

      const sales = await Sale.findAll({
        where,
        order: [["id", "DESC"]],
        limit,
      });

      res.status(200).json({ sales });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/sales",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      const workdayId = parsePositiveInt(body.workday_id, "workday_id");
      const customerId = parsePositiveInt(body.customer_id, "customer_id");
      const notes = parseOptionalString(body.notes, "notes");
      const recordedAt = parseOptionalDate(body.recorded_at, "recorded_at");

      if (!Array.isArray(body.items) || body.items.length === 0) {
        throw new ServiceError("items must be a non-empty array", 400);
      }

      const items: CreateSaleItemInput[] = body.items.map((entry, idx) => {
        if (!entry || typeof entry !== "object") {
          throw new ServiceError(`items[${idx}] must be an object`, 400);
        }
        const item = entry as Record<string, unknown>;
        const productId = parsePositiveInt(
          item.product_id,
          `items[${idx}].product_id`,
        );
        const productUnitId = parseOptionalPositiveInt(
          item.product_unit_id,
          `items[${idx}].product_unit_id`,
        );
        const enteredQty = parseDecimalInput(
          item.entered_qty,
          `items[${idx}].entered_qty`,
        );
        const unitPrice = parseOptionalDecimalInput(
          item.unit_price,
          `items[${idx}].unit_price`,
        );
        if (
          item.is_price_override !== undefined &&
          typeof item.is_price_override !== "boolean"
        ) {
          throw new ServiceError(
            `items[${idx}].is_price_override must be a boolean`,
            400,
          );
        }
        const overrideReason = parseOptionalString(
          item.price_override_reason,
          `items[${idx}].price_override_reason`,
        );

        return {
          product_id: productId,
          product_unit_id: productUnitId,
          entered_qty: enteredQty,
          unit_price: unitPrice,
          is_price_override: item.is_price_override as boolean | undefined,
          price_override_reason: overrideReason,
        };
      });

      const result = await createSale(
        {
          workday_id: workdayId,
          customer_id: customerId,
          items,
          notes,
          recorded_at: recordedAt,
        },
        userId,
      );

      res.status(201).json({ sale: result.sale, items: result.items });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/sales/:id/balance",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      getAuthenticatedUserId(req);
      const saleId = parsePositiveInt(req.params.id, "sale id");
      const balance = await getSaleBalanceSummary(saleId);
      res.status(200).json({ balance });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/sales/:id/void",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const saleId = parsePositiveInt(req.params.id, "sale id");
      const body = (req.body ?? {}) as Record<string, unknown>;

      if (typeof body.reason !== "string" || !body.reason.trim()) {
        throw new ServiceError("reason is required to void a sale", 400);
      }

      const sale = await voidSale(saleId, body.reason, userId);
      res.status(200).json({ sale });
    } catch (err) {
      next(err);
    }
  },
);

// ============================================================================
// CUSTOMER PAYMENTS & ALLOCATIONS
// ============================================================================

router.get(
  "/customer-payments",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const customerId = parseOptionalFilterPositiveInt(
        req.query.customerId,
        "customerId",
      );
      const receivedWorkdayId = parseOptionalFilterPositiveInt(
        req.query.receivedWorkdayId,
        "receivedWorkdayId",
      );
      const limit = parseListLimit(req.query.limit);

      const where: Record<string, unknown> = {
        recorded_by_user_id: userId,
      };
      if (customerId !== undefined) {
        where.customer_id = customerId;
      }
      if (receivedWorkdayId !== undefined) {
        where.received_workday_id = receivedWorkdayId;
      }

      const payments = await CustomerPayment.findAll({
        where,
        order: [["id", "DESC"]],
        limit,
      });

      res.status(200).json({ payments });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/customer-payments",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      const customerId = parsePositiveInt(body.customer_id, "customer_id");
      const receivedWorkdayId = parsePositiveInt(
        body.received_workday_id,
        "received_workday_id",
      );
      if (
        typeof body.idempotency_key !== "string" ||
        !body.idempotency_key.trim()
      ) {
        throw new ServiceError("idempotency_key is required", 400);
      }

      const paymentMethod = parseMethod(body.payment_method, "payment_method");
      const amount = parseDecimalInput(body.amount, "amount");
      const referenceNote = parseOptionalString(
        body.reference_note,
        "reference_note",
      );
      const receivedAt = parseOptionalDate(body.received_at, "received_at");

      if (!Array.isArray(body.allocations) || body.allocations.length === 0) {
        throw new ServiceError("allocations must be a non-empty array", 400);
      }

      const allocations: PaymentAllocationInput[] = body.allocations.map(
        (entry, idx) => {
          if (!entry || typeof entry !== "object") {
            throw new ServiceError(
              `allocations[${idx}] must be an object`,
              400,
            );
          }
          const alloc = entry as Record<string, unknown>;
          if (
            typeof alloc.allocation_type !== "string" ||
            !ALLOWED_ALLOCATION_TYPES.has(
              alloc.allocation_type as PaymentAllocationType,
            )
          ) {
            throw new ServiceError(
              `allocations[${idx}].allocation_type must be SALE_UNCOVERED or PERSONAL_CONTRIBUTION_RECOVERY`,
              400,
            );
          }

          return {
            allocation_type: alloc.allocation_type as PaymentAllocationType,
            sale_id: parseOptionalPositiveInt(
              alloc.sale_id,
              `allocations[${idx}].sale_id`,
            ),
            personal_contribution_id: parseOptionalPositiveInt(
              alloc.personal_contribution_id,
              `allocations[${idx}].personal_contribution_id`,
            ),
            allocated_amount: parseDecimalInput(
              alloc.allocated_amount,
              `allocations[${idx}].allocated_amount`,
            ),
          };
        },
      );

      const result = await recordCustomerPayment(
        {
          customer_id: customerId,
          received_workday_id: receivedWorkdayId,
          idempotency_key: body.idempotency_key,
          payment_method: paymentMethod,
          amount,
          reference_note: referenceNote,
          received_at: receivedAt,
          allocations,
        },
        userId,
      );

      res.status(result.idempotentReplay ? 200 : 201).json({
        payment: result.payment,
        allocations: result.allocations,
        idempotent_replay: result.idempotentReplay,
      });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/customer-payments/:id",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      getAuthenticatedUserId(req);
      const paymentId = parsePositiveInt(req.params.id, "payment id");
      const bundle = await getPaymentWithAllocations(paymentId);
      res.status(200).json({
        payment: bundle.payment,
        allocations: bundle.allocations,
      });
    } catch (err) {
      next(err);
    }
  },
);

// ============================================================================
// PERSONAL CONTRIBUTIONS & RECOVERY / DEBT
// ============================================================================

router.get(
  "/personal-contributions",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const customerId = parseOptionalFilterPositiveInt(
        req.query.customerId,
        "customerId",
      );
      const workdayId = parseOptionalFilterPositiveInt(
        req.query.workdayId,
        "workdayId",
      );
      const saleId = parseOptionalFilterPositiveInt(req.query.saleId, "saleId");
      const limit = parseListLimit(req.query.limit);

      const where: Record<string, unknown> = {
        recorded_by_user_id: userId,
      };
      if (customerId !== undefined) {
        where.customer_id = customerId;
      }
      if (workdayId !== undefined) {
        where.workday_id = workdayId;
      }
      if (saleId !== undefined) {
        where.sale_id = saleId;
      }

      const contributions = await PersonalContribution.findAll({
        where,
        order: [["id", "DESC"]],
        limit,
      });

      res.status(200).json({ contributions });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/personal-contributions",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      const workdayId = parsePositiveInt(body.workday_id, "workday_id");
      const customerId = parsePositiveInt(body.customer_id, "customer_id");
      const saleId = parsePositiveInt(body.sale_id, "sale_id");
      const contributedAmount = parseDecimalInput(
        body.contributed_amount,
        "contributed_amount",
      );
      const notes = parseOptionalString(body.notes, "notes");
      const contributedAt = parseOptionalDate(
        body.contributed_at,
        "contributed_at",
      );

      const contribution = await recordPersonalContribution(
        {
          workday_id: workdayId,
          customer_id: customerId,
          sale_id: saleId,
          contributed_amount: contributedAmount,
          notes,
          contributed_at: contributedAt,
        },
        userId,
      );

      res.status(201).json({ contribution });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/personal-contributions/:id/recovery",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      getAuthenticatedUserId(req);
      const contributionId = parsePositiveInt(req.params.id, "contribution id");
      const recovery =
        await getPersonalContributionRecoveryStatus(contributionId);
      res.status(200).json({ recovery });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/personal-contributions/:id/void",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const contributionId = parsePositiveInt(req.params.id, "contribution id");
      const body = (req.body ?? {}) as Record<string, unknown>;

      if (typeof body.reason !== "string" || !body.reason.trim()) {
        throw new ServiceError(
          "reason is required to void a personal contribution",
          400,
        );
      }

      const contribution = await voidPersonalContribution(
        contributionId,
        body.reason,
        userId,
      );
      res.status(200).json({ contribution });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/customers/:customerId/debt-to-kenean",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      getAuthenticatedUserId(req);
      const customerId = parsePositiveInt(req.params.customerId, "customer id");
      const debt = await getCustomerDebtToKenean(customerId);
      res.status(200).json({ debt });
    } catch (err) {
      next(err);
    }
  },
);

// ============================================================================
// ADMIN REMITTANCES
// ============================================================================

router.post(
  "/admin-remittances",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      const workdayId = parsePositiveInt(body.workday_id, "workday_id");
      const transferMethod = parseMethod(
        body.transfer_method,
        "transfer_method",
      );
      const amount = parseDecimalInput(body.amount, "amount");
      const referenceNote = parseOptionalString(
        body.reference_note,
        "reference_note",
      );
      const transferredAt = parseOptionalDate(
        body.transferred_at,
        "transferred_at",
      );

      const remittance = await recordAdminRemittance(
        {
          workday_id: workdayId,
          transfer_method: transferMethod,
          amount,
          reference_note: referenceNote,
          transferred_at: transferredAt,
        },
        userId,
      );

      res.status(201).json({ remittance });
    } catch (err) {
      next(err);
    }
  },
);

router.get(
  "/admin-remittances",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      getAuthenticatedUserId(req);
      const workdayId = parsePositiveInt(req.query.workdayId, "workdayId");
      const remittances = await listWorkdayAdminRemittances(workdayId);
      res.status(200).json({ workday_id: workdayId, remittances });
    } catch (err) {
      next(err);
    }
  },
);

// ============================================================================
// FINANCIAL SETTLEMENTS
// ============================================================================

router.get(
  "/financial-settlements/summary",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      getAuthenticatedUserId(req);
      const workdayId = parsePositiveInt(req.query.workdayId, "workdayId");
      const summary = await computeDailyFinancialSummary(workdayId);
      res.status(200).json({ workday_id: workdayId, summary });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/financial-settlements/:workdayId/deadline",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const workdayId = parsePositiveInt(req.params.workdayId, "workday id");
      const body = (req.body ?? {}) as Record<string, unknown>;

      const deadlineDate = parseOptionalDate(
        body.financial_deadline_at,
        "financial_deadline_at",
      );
      if (!deadlineDate) {
        throw new ServiceError("financial_deadline_at is required", 400);
      }

      const settlement = await configureWorkdayFinancialDeadline(
        workdayId,
        deadlineDate,
        userId,
      );
      res.status(200).json({ settlement });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/financial-settlements/:workdayId/finalize",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const workdayId = parsePositiveInt(req.params.workdayId, "workday id");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const evaluatedAt = parseOptionalDate(body.evaluated_at, "evaluated_at");

      const settlement = await finalizeWorkdayFinancialSettlement(
        workdayId,
        userId,
        evaluatedAt,
      );
      res.status(200).json({ settlement });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/financial-settlements/:workdayId/resolution",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const workdayId = parsePositiveInt(req.params.workdayId, "workday id");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const note = parseOptionalString(body.note, "note");

      const settlement = await confirmWorkdayShortageResolution(
        workdayId,
        userId,
        note,
      );
      res.status(200).json({ settlement });
    } catch (err) {
      next(err);
    }
  },
);

router.post(
  "/financial-settlements/:workdayId/resolution/withdraw",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const userId = getAuthenticatedUserId(req);
      const workdayId = parsePositiveInt(req.params.workdayId, "workday id");
      const body = (req.body ?? {}) as Record<string, unknown>;
      const reason = parseOptionalString(body.reason, "reason");

      const settlement = await withdrawWorkdayShortageResolution(
        workdayId,
        userId,
        reason,
      );
      res.status(200).json({ settlement });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
