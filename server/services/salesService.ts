import { Transaction } from "sequelize";
import { sequelize } from "../config/database.js";
import {
  Customer,
  CustomerPaymentAllocation,
  DailyWorkday,
  PersonalContribution,
  Product,
  ProductUnit,
  Sale,
  SaleItem,
  recordAuditLog,
} from "../models/index.js";
import {
  addDecimals,
  formatMoney,
  formatQty,
  multiplyDecimal,
  subtractDecimal,
  toMoneyDecimal,
} from "./money.js";
import { ServiceError } from "./catalogService.js";

export interface CreateSaleItemInput {
  product_id: number;
  product_unit_id?: number | null;
  entered_qty: string | number;
  unit_price?: string | number;
  is_price_override?: boolean;
  price_override_reason?: string | null;
}

export interface CreateSaleInput {
  workday_id: number;
  customer_id: number;
  items: CreateSaleItemInput[];
  notes?: string | null;
  recorded_at?: Date;
}

export interface SaleBalanceSummary {
  sale_id: number;
  customer_id: number;
  workday_id: number;
  sale_status: "RECORDED" | "VOIDED";
  total_amount: string;
  allocated_sale_paid: string;
  active_personal_contributions: string;
  remaining_uncovered_amount: string;
}

export function assertValidAuthenticatedUserId(userId: number): number {
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new ServiceError("Authentication required", 401);
  }
  return userId;
}

function parsePositiveDecimalString(
  raw: string | number,
  fieldName: string,
  decimals: number,
): string {
  if (
    raw === undefined ||
    raw === null ||
    (typeof raw === "string" && raw.trim() === "")
  ) {
    throw new ServiceError(`${fieldName} is required`, 400);
  }
  const dec = toMoneyDecimal(raw);
  if (dec.lte(0)) {
    throw new ServiceError(`${fieldName} must be greater than 0`, 400);
  }
  return formatQty(dec, decimals);
}

function parseNonNegativeMoneyString(
  raw: string | number,
  fieldName: string,
): string {
  if (
    raw === undefined ||
    raw === null ||
    (typeof raw === "string" && raw.trim() === "")
  ) {
    throw new ServiceError(`${fieldName} is required`, 400);
  }
  const dec = toMoneyDecimal(raw);
  if (dec.lt(0)) {
    throw new ServiceError(
      `${fieldName} must be greater than or equal to 0`,
      400,
    );
  }
  return formatMoney(dec);
}

function normalizeOptionalNotes(notes?: string | null): string | null {
  if (notes === undefined || notes === null) {
    return null;
  }
  if (typeof notes !== "string") {
    throw new ServiceError("notes must be a string or null", 400);
  }
  const trimmed = notes.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Computes available stock for a product on a workday inside a transaction:
 * morning_loads + approved_stock_gains - approved_stock_losses - previously_recorded_sales.
 * Never creates StockMovement rows for sales.
 */
export async function computeAvailableStockForWorkdayProduct(
  workdayId: number,
  productId: number,
  transaction: Transaction,
): Promise<string> {
  const { StockMovement } = await import("../models/index.js");
  const { getSoldBaseQtyForWorkday } = await import("./workdayStockService.js");

  const movements = await StockMovement.findAll({
    where: { workday_id: workdayId, product_id: productId },
    transaction,
  });

  const loads: string[] = [];
  const gains: string[] = [];
  const losses: string[] = [];

  for (const m of movements) {
    if (m.movement_type === "MORNING_LOAD") {
      loads.push(m.base_qty);
    } else if (m.direction === "IN") {
      gains.push(m.base_qty);
    } else if (m.direction === "OUT") {
      losses.push(m.base_qty);
    }
  }

  const loadedDec = addDecimals(loads);
  const gainsDec = addDecimals(gains);
  const lossesDec = addDecimals(losses);
  const soldStr = await getSoldBaseQtyForWorkday(
    workdayId,
    productId,
    transaction,
  );
  const soldDec = toMoneyDecimal(soldStr);

  const availableDec = subtractDecimal(loadedDec, lossesDec)
    .plus(gainsDec)
    .minus(soldDec);

  return formatQty(availableDec, 3);
}

export async function createSale(
  input: CreateSaleInput,
  userId: number,
): Promise<{ sale: Sale; items: SaleItem[] }> {
  const actorId = assertValidAuthenticatedUserId(userId);

  if (
    !Number.isInteger(input.workday_id) ||
    input.workday_id <= 0 ||
    !Number.isInteger(input.customer_id) ||
    input.customer_id <= 0
  ) {
    throw new ServiceError(
      "Valid workday_id and customer_id are required",
      400,
    );
  }

  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new ServiceError("At least one sale item is required", 400);
  }

  const normalizedNotes = normalizeOptionalNotes(input.notes);
  const recordedAt = input.recorded_at ?? new Date();

  return sequelize.transaction(async (transaction: Transaction) => {
    // 1. Acquire DailyWorkday row lock first to serialize workday mutations and prevent post-close sales
    const workday = await DailyWorkday.findByPk(input.workday_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }
    if (workday.status !== "OPEN") {
      throw new ServiceError("Cannot record sales on a CLOSED workday", 409);
    }

    // 2. Validate active customer
    const customer = await Customer.findByPk(input.customer_id, {
      transaction,
    });
    if (!customer) {
      throw new ServiceError("Customer not found", 404);
    }
    if (!customer.is_active) {
      throw new ServiceError(
        "Cannot record a sale for an inactive customer",
        400,
      );
    }

    // 3. Validate each line item, compute base quantities & rounded line totals, and track per-product demand
    const requestedBaseQtyByProduct = new Map<number, string>();
    const preparedItems: Array<{
      product_id: number;
      product_unit_id: number | null;
      entered_qty: string;
      conversion_factor: string;
      base_qty_deducted: string;
      unit_price: string;
      line_total: string;
      is_price_override: boolean;
      price_override_reason: string | null;
      audit_default_price: string | null;
    }> = [];

    for (let idx = 0; idx < input.items.length; idx++) {
      const rawItem = input.items[idx];
      if (!Number.isInteger(rawItem.product_id) || rawItem.product_id <= 0) {
        throw new ServiceError(
          `Invalid product_id on sale item #${idx + 1}`,
          400,
        );
      }

      const product = await Product.findByPk(rawItem.product_id, {
        transaction,
      });
      if (!product) {
        throw new ServiceError(`Product ${rawItem.product_id} not found`, 404);
      }
      if (!product.is_active) {
        throw new ServiceError(`Product "${product.name}" is inactive`, 400);
      }

      const enteredQty = parsePositiveDecimalString(
        rawItem.entered_qty,
        `items[${idx}].entered_qty`,
        3,
      );

      let productUnitId: number | null = null;
      let conversionFactor = "1.0000";
      let defaultPrice: string | null = null;

      if (
        rawItem.product_unit_id !== undefined &&
        rawItem.product_unit_id !== null
      ) {
        if (
          !Number.isInteger(rawItem.product_unit_id) ||
          rawItem.product_unit_id <= 0
        ) {
          throw new ServiceError(
            `Invalid product_unit_id on sale item #${idx + 1}`,
            400,
          );
        }

        const unit = await ProductUnit.findByPk(rawItem.product_unit_id, {
          transaction,
        });
        if (!unit || unit.product_id !== product.id) {
          throw new ServiceError(
            `Product unit ${rawItem.product_unit_id} does not belong to product "${product.name}"`,
            400,
          );
        }
        if (!unit.is_active) {
          throw new ServiceError(
            `Product unit "${unit.unit_name}" is inactive`,
            400,
          );
        }

        productUnitId = unit.id;
        conversionFactor = formatQty(toMoneyDecimal(unit.conversion_factor), 4);
        defaultPrice = formatMoney(unit.default_price);
      }

      const actualUnitPrice =
        rawItem.unit_price !== undefined && rawItem.unit_price !== null
          ? parseNonNegativeMoneyString(
              rawItem.unit_price,
              `items[${idx}].unit_price`,
            )
          : defaultPrice !== null
            ? defaultPrice
            : (() => {
                throw new ServiceError(
                  `Explicit unit_price is required for base-unit sale item #${idx + 1}`,
                  400,
                );
              })();

      const differsFromDefault =
        defaultPrice !== null && actualUnitPrice !== defaultPrice;
      const isPriceOverride =
        Boolean(rawItem.is_price_override) || differsFromDefault;

      const trimmedOverrideReason =
        typeof rawItem.price_override_reason === "string" &&
        rawItem.price_override_reason.trim()
          ? rawItem.price_override_reason.trim()
          : null;

      if (isPriceOverride && !trimmedOverrideReason) {
        throw new ServiceError(
          `price_override_reason is required when overriding the price on sale item #${idx + 1}`,
          400,
        );
      }

      const baseQtyDeducted =
        productUnitId !== null
          ? formatQty(multiplyDecimal(enteredQty, conversionFactor), 3)
          : enteredQty;

      if (toMoneyDecimal(baseQtyDeducted).lte(0)) {
        throw new ServiceError(
          `Converted base_qty_deducted must be greater than 0 on sale item #${idx + 1}`,
          400,
        );
      }

      const lineTotal = formatMoney(
        multiplyDecimal(enteredQty, actualUnitPrice),
      );

      const priorRequested =
        requestedBaseQtyByProduct.get(product.id) ?? "0.000";
      const nextRequested = formatQty(
        addDecimals([priorRequested, baseQtyDeducted]),
        3,
      );
      requestedBaseQtyByProduct.set(product.id, nextRequested);

      preparedItems.push({
        product_id: product.id,
        product_unit_id: productUnitId,
        entered_qty: enteredQty,
        conversion_factor: conversionFactor,
        base_qty_deducted: baseQtyDeducted,
        unit_price: actualUnitPrice,
        line_total: lineTotal,
        is_price_override: isPriceOverride,
        price_override_reason: isPriceOverride ? trimmedOverrideReason : null,
        audit_default_price: defaultPrice,
      });
    }

    // 4. Validate available stock per product inside the locked transaction
    for (const [
      productId,
      totalRequestedBaseQty,
    ] of requestedBaseQtyByProduct.entries()) {
      const availableStock = await computeAvailableStockForWorkdayProduct(
        workday.id,
        productId,
        transaction,
      );
      if (
        toMoneyDecimal(availableStock).lt(toMoneyDecimal(totalRequestedBaseQty))
      ) {
        throw new ServiceError(
          `Insufficient available stock for product ${productId}: requested ${totalRequestedBaseQty}, available ${availableStock}`,
          400,
        );
      }
    }

    // 5. Compute sale total from rounded line totals
    const saleTotalAmount = formatMoney(
      addDecimals(preparedItems.map((item) => item.line_total)),
    );

    const sale = await Sale.create(
      {
        workday_id: workday.id,
        customer_id: customer.id,
        recorded_by_user_id: actorId,
        sale_status: "RECORDED",
        total_amount: saleTotalAmount,
        notes: normalizedNotes,
        recorded_at: recordedAt,
      },
      { transaction },
    );

    const createdItems: SaleItem[] = [];
    for (const item of preparedItems) {
      const createdItem = await SaleItem.create(
        {
          sale_id: sale.id,
          product_id: item.product_id,
          product_unit_id: item.product_unit_id,
          entered_qty: item.entered_qty,
          conversion_factor: item.conversion_factor,
          base_qty_deducted: item.base_qty_deducted,
          unit_price: item.unit_price,
          line_total: item.line_total,
          is_price_override: item.is_price_override,
          price_override_reason: item.price_override_reason,
        },
        { transaction },
      );
      createdItems.push(createdItem);

      if (item.is_price_override) {
        await recordAuditLog(
          {
            user_id: actorId,
            entity_type: "sale_item_price_override",
            entity_id: String(createdItem.id),
            action: "PRICE_OVERRIDE",
            before_state: {
              sale_id: sale.id,
              product_id: item.product_id,
              product_unit_id: item.product_unit_id,
              default_price: item.audit_default_price,
            },
            after_state: {
              sale_id: sale.id,
              product_id: item.product_id,
              product_unit_id: item.product_unit_id,
              default_price: item.audit_default_price,
              actual_price: item.unit_price,
              reason: item.price_override_reason,
              recorded_by_user_id: actorId,
            },
          },
          transaction,
        );
      }
    }

    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "sale",
        entity_id: String(sale.id),
        action: "CREATE",
        before_state: null,
        after_state: {
          workday_id: sale.workday_id,
          customer_id: sale.customer_id,
          recorded_by_user_id: sale.recorded_by_user_id,
          sale_status: sale.sale_status,
          total_amount: sale.total_amount,
          notes: sale.notes,
          recorded_at: sale.recorded_at.toISOString(),
          item_count: createdItems.length,
        },
      },
      transaction,
    );

    return { sale, items: createdItems };
  });
}

/**
 * Controlled sale voiding on an OPEN workday only when the sale has no
 * dependent payment allocations or personal contributions.
 */
export async function voidSale(
  saleId: number,
  reason: string,
  userId: number,
): Promise<Sale> {
  const actorId = assertValidAuthenticatedUserId(userId);
  if (!Number.isInteger(saleId) || saleId <= 0) {
    throw new ServiceError("Invalid saleId", 400);
  }
  if (typeof reason !== "string" || !reason.trim()) {
    throw new ServiceError("A void reason is required", 400);
  }

  return sequelize.transaction(async (transaction: Transaction) => {
    const sale = await Sale.findByPk(saleId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!sale) {
      throw new ServiceError("Sale not found", 404);
    }

    const workday = await DailyWorkday.findByPk(sale.workday_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!workday) {
      throw new ServiceError("Associated workday not found", 404);
    }
    if (workday.status !== "OPEN") {
      throw new ServiceError(
        "Cannot void a sale belonging to a CLOSED workday",
        409,
      );
    }

    if (sale.sale_status === "VOIDED") {
      throw new ServiceError("Sale is already VOIDED", 409);
    }

    const [existingAllocations, existingContributions] = await Promise.all([
      CustomerPaymentAllocation.count({
        where: { sale_id: sale.id },
        transaction,
      }),
      PersonalContribution.count({
        where: { sale_id: sale.id },
        transaction,
      }),
    ]);

    if (existingAllocations > 0 || existingContributions > 0) {
      throw new ServiceError(
        "Cannot void a sale that already has payment allocations or personal contributions",
        409,
      );
    }

    const beforeState = {
      sale_status: sale.sale_status,
      total_amount: sale.total_amount,
      notes: sale.notes,
    };

    const nextNotes = sale.notes
      ? `${sale.notes}\n[VOIDED]: ${reason.trim()}`
      : `[VOIDED]: ${reason.trim()}`;

    sale.sale_status = "VOIDED";
    sale.notes = nextNotes;
    await sale.save({ transaction });

    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "sale",
        entity_id: String(sale.id),
        action: "VOID",
        before_state: beforeState,
        after_state: {
          sale_status: sale.sale_status,
          total_amount: sale.total_amount,
          notes: sale.notes,
          void_reason: reason.trim(),
        },
      },
      transaction,
    );

    return sale;
  });
}

export async function getSaleBalanceSummary(
  saleId: number,
  transaction?: Transaction,
): Promise<SaleBalanceSummary> {
  if (!Number.isInteger(saleId) || saleId <= 0) {
    throw new ServiceError("Invalid saleId", 400);
  }

  const sale = await Sale.findByPk(saleId, {
    lock: transaction ? transaction.LOCK.UPDATE : undefined,
    transaction,
  });
  if (!sale) {
    throw new ServiceError("Sale not found", 404);
  }

  const [allocations, contributions] = await Promise.all([
    CustomerPaymentAllocation.findAll({
      where: {
        sale_id: sale.id,
        allocation_type: "SALE_UNCOVERED",
      },
      transaction,
    }),
    PersonalContribution.findAll({
      where: {
        sale_id: sale.id,
        status: "ACTIVE",
      },
      transaction,
    }),
  ]);

  const allocatedPaid = formatMoney(
    addDecimals(allocations.map((a) => a.allocated_amount)),
  );
  const activeContributions = formatMoney(
    addDecimals(contributions.map((c) => c.contributed_amount)),
  );

  const rawRemaining = subtractDecimal(
    subtractDecimal(sale.total_amount, allocatedPaid),
    activeContributions,
  );
  const remainingUncovered = rawRemaining.lt(0)
    ? "0.00"
    : formatMoney(rawRemaining);

  return {
    sale_id: sale.id,
    customer_id: sale.customer_id,
    workday_id: sale.workday_id,
    sale_status: sale.sale_status,
    total_amount: formatMoney(sale.total_amount),
    allocated_sale_paid: allocatedPaid,
    active_personal_contributions: activeContributions,
    remaining_uncovered_amount: remainingUncovered,
  };
}
