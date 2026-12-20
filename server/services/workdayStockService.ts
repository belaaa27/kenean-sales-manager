import { Transaction } from "sequelize";
import { sequelize } from "../config/database.js";
import {
  DailyWorkday,
  Product,
  ProductUnit,
  Sale,
  SaleItem,
  StockMovement,
  StockReconciliation,
  recordAuditLog,
  type StockMovementDirection,
  type StockMovementType,
} from "../models/index.js";
import {
  addDecimals,
  formatQty,
  multiplyDecimal,
  subtractDecimal,
  toMoneyDecimal,
} from "./money.js";
import {
  assertValidDateString,
  getBusinessDateString,
} from "../utils/businessDate.js";
import { ServiceError } from "./catalogService.js";

/**
 * Aggregates base_qty_deducted from sale_items belonging to RECORDED
 * (non-voided) sales for the specified workday and product.
 * Never creates StockMovement rows.
 */
export async function getSoldBaseQtyForWorkday(
  workdayId: number,
  productId: number,
  transaction?: Transaction,
): Promise<string> {
  const soldItems = await SaleItem.findAll({
    where: { product_id: productId },
    include: [
      {
        model: Sale,
        as: "sale",
        required: true,
        where: {
          workday_id: workdayId,
          sale_status: "RECORDED",
        },
        attributes: [],
      },
    ],
    attributes: ["base_qty_deducted"],
    transaction,
  });

  if (soldItems.length === 0) {
    return "0.000";
  }

  return formatQty(
    addDecimals(soldItems.map((item) => item.base_qty_deducted)),
    3,
  );
}

function parsePositiveQty(value: string | number, fieldName: string): string {
  const formatted = formatQty(value, 3);
  if (Number(formatted) <= 0) {
    throw new ServiceError(`${fieldName} must be greater than 0`, 400);
  }
  return formatted;
}

function parseNonNegativeQty(
  value: string | number,
  fieldName: string,
): string {
  const formatted = formatQty(value, 3);
  if (Number(formatted) < 0) {
    throw new ServiceError(`${fieldName} cannot be negative`, 400);
  }
  return formatted;
}

// ============================================================================
// WORKDAY LIFECYCLE
// ============================================================================

export async function getOpenWorkday(): Promise<DailyWorkday | null> {
  return DailyWorkday.findOne({
    where: { status: "OPEN" },
    order: [["work_date", "DESC"]],
  });
}

export async function listWorkdays(limit = 30): Promise<DailyWorkday[]> {
  return DailyWorkday.findAll({
    order: [["work_date", "DESC"]],
    limit,
  });
}

export async function openWorkday(
  userId: number,
  requestedWorkDate?: string,
): Promise<DailyWorkday> {
  const workDate = requestedWorkDate ?? getBusinessDateString();
  assertValidDateString(workDate);

  return sequelize.transaction(async (transaction: Transaction) => {
    const existingOpen = await DailyWorkday.findOne({
      where: { status: "OPEN" },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (existingOpen) {
      throw new ServiceError(
        `Workday ${existingOpen.work_date} is still OPEN. Close it before opening a new workday.`,
        409,
      );
    }

    const existingDate = await DailyWorkday.findOne({
      where: { work_date: workDate },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (existingDate) {
      throw new ServiceError(
        `A workday already exists for business date ${workDate} (${existingDate.status}).`,
        409,
      );
    }

    const now = new Date();

    const workday = await DailyWorkday.create(
      {
        work_date: workDate,
        status: "OPEN",
        opened_at: now,
      },
      { transaction },
    );

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "daily_workday",
        entity_id: String(workday.id),
        action: "OPEN",
        before_state: null,
        after_state: {
          work_date: workday.work_date,
          status: workday.status,
          opened_at: workday.opened_at.toISOString(),
        },
      },
      transaction,
    );

    return workday;
  });
}

// ============================================================================
// STOCK MOVEMENTS (MORNING LOAD & APPROVED ADJUSTMENTS)
// ============================================================================

export interface RecordStockMovementInput {
  workday_id: number;
  product_id: number;
  product_unit_id?: number | null;
  movement_type: StockMovementType;
  direction?: StockMovementDirection;
  entered_qty: string | number;
  reason?: string | null;
}

export async function recordStockMovement(
  input: RecordStockMovementInput,
  userId: number,
): Promise<StockMovement> {
  const enteredQty = parsePositiveQty(input.entered_qty, "entered_qty");

  let resolvedDirection: StockMovementDirection;

  if (input.movement_type === "MORNING_LOAD") {
    if (input.direction && input.direction !== "IN") {
      throw new ServiceError("MORNING_LOAD must have direction IN", 400);
    }
    resolvedDirection = "IN";
  } else if (
    input.movement_type === "ADJUSTMENT_DAMAGED" ||
    input.movement_type === "ADJUSTMENT_LOST"
  ) {
    if (input.direction && input.direction !== "OUT") {
      throw new ServiceError(
        `${input.movement_type} must have direction OUT`,
        400,
      );
    }
    resolvedDirection = "OUT";
  } else if (input.movement_type === "ADJUSTMENT_OTHER") {
    if (input.direction !== "IN" && input.direction !== "OUT") {
      throw new ServiceError(
        "ADJUSTMENT_OTHER must explicitly specify direction as IN or OUT",
        400,
      );
    }
    resolvedDirection = input.direction;
  } else {
    throw new ServiceError("Invalid stock movement_type", 400);
  }

  const trimmedReason =
    typeof input.reason === "string" && input.reason.trim()
      ? input.reason.trim()
      : null;

  if (input.movement_type !== "MORNING_LOAD" && !trimmedReason) {
    throw new ServiceError(
      `reason is required for ${input.movement_type}`,
      400,
    );
  }

  return sequelize.transaction(async (transaction: Transaction) => {
    const workday = await DailyWorkday.findByPk(input.workday_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }

    if (workday.status !== "OPEN") {
      throw new ServiceError(
        "Cannot record stock movements on a CLOSED workday",
        409,
      );
    }

    const product = await Product.findByPk(input.product_id, { transaction });

    if (!product || !product.is_active) {
      throw new ServiceError("Active product not found", 404);
    }

    let baseQty: string;
    let productUnitId: number | null = null;

    if (input.product_unit_id !== undefined && input.product_unit_id !== null) {
      const unit = await ProductUnit.findByPk(input.product_unit_id, {
        transaction,
      });

      if (!unit || !unit.is_active || unit.product_id !== product.id) {
        throw new ServiceError(
          "Active product unit does not belong to this product",
          400,
        );
      }

      productUnitId = unit.id;

      baseQty = formatQty(
        multiplyDecimal(enteredQty, unit.conversion_factor),
        3,
      );
    } else {
      baseQty = enteredQty;
    }

    if (Number(baseQty) <= 0) {
      throw new ServiceError("Converted base_qty must be greater than 0", 400);
    }

    const movement = await StockMovement.create(
      {
        workday_id: workday.id,
        product_id: product.id,
        product_unit_id: productUnitId,
        movement_type: input.movement_type,
        direction: resolvedDirection,
        entered_qty: enteredQty,
        base_qty: baseQty,
        reason: trimmedReason,
        recorded_at: new Date(),
      },
      { transaction },
    );

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "stock_movement",
        entity_id: String(movement.id),
        action: "CREATE",
        before_state: null,
        after_state: {
          workday_id: movement.workday_id,
          product_id: movement.product_id,
          product_unit_id: movement.product_unit_id,
          movement_type: movement.movement_type,
          direction: movement.direction,
          entered_qty: movement.entered_qty,
          base_qty: movement.base_qty,
          reason: movement.reason,
        },
      },
      transaction,
    );

    return movement;
  });
}

export async function listWorkdayMovements(
  workdayId: number,
): Promise<StockMovement[]> {
  return StockMovement.findAll({
    where: { workday_id: workdayId },
    include: [
      { model: Product, as: "product" },
      { model: ProductUnit, as: "productUnit", required: false },
    ],
    order: [
      ["recorded_at", "ASC"],
      ["id", "ASC"],
    ],
  });
}

// ============================================================================
// STOCK CALCULATION, PHYSICAL RETURN RECONCILIATION & WORKDAY CLOSE
// ============================================================================

export interface ProductStockSummary {
  product_id: number;
  product_name: string;
  base_unit_name: string;
  loaded_base_qty: string;
  sold_base_qty: string;
  approved_losses_base_qty: string;
  approved_gains_base_qty: string;
  net_adjusted_base_qty: string;
  expected_return_base_qty: string;
  reconciliation: StockReconciliation | null;
}

async function computeProductStockTotals(
  workdayId: number,
  productId: number,
  transaction?: Transaction,
): Promise<{
  loaded_base_qty: string;
  sold_base_qty: string;
  approved_losses_base_qty: string;
  approved_gains_base_qty: string;
  net_adjusted_base_qty: string;
  expected_return_base_qty: string;
}> {
  const movements = await StockMovement.findAll({
    where: { workday_id: workdayId, product_id: productId },
    transaction,
  });

  const loads: string[] = [];
  const losses: string[] = [];
  const gains: string[] = [];

  for (const m of movements) {
    if (m.movement_type === "MORNING_LOAD") {
      loads.push(m.base_qty);
    } else if (m.direction === "OUT") {
      losses.push(m.base_qty);
    } else if (m.direction === "IN") {
      gains.push(m.base_qty);
    }
  }

  const loadedDec = addDecimals(loads);
  const lossesDec = addDecimals(losses);
  const gainsDec = addDecimals(gains);

  const soldStr = await getSoldBaseQtyForWorkday(
    workdayId,
    productId,
    transaction,
  );

  const soldDec = toMoneyDecimal(soldStr);

  // Net adjustment = approved gains - approved losses
  const netAdjustedDec = subtractDecimal(gainsDec, lossesDec);

  // Expected return = loaded - sold - approved losses + approved gains
  const expectedReturnDec = subtractDecimal(loadedDec, soldDec).plus(
    netAdjustedDec,
  );

  return {
    loaded_base_qty: formatQty(loadedDec, 3),
    sold_base_qty: formatQty(soldDec, 3),
    approved_losses_base_qty: formatQty(lossesDec, 3),
    approved_gains_base_qty: formatQty(gainsDec, 3),
    net_adjusted_base_qty: formatQty(netAdjustedDec, 3),
    expected_return_base_qty: formatQty(expectedReturnDec, 3),
  };
}

export async function getWorkdayStockSummary(
  workdayId: number,
): Promise<ProductStockSummary[]> {
  const workday = await DailyWorkday.findByPk(workdayId);

  if (!workday) {
    throw new ServiceError("Workday not found", 404);
  }

  const [movements, reconciliations, recordedSaleItems] = await Promise.all([
    StockMovement.findAll({ where: { workday_id: workdayId } }),
    StockReconciliation.findAll({ where: { workday_id: workdayId } }),
    SaleItem.findAll({
      include: [
        {
          model: Sale,
          as: "sale",
          required: true,
          where: {
            workday_id: workdayId,
            sale_status: "RECORDED",
          },
          attributes: [],
        },
      ],
      attributes: ["product_id"],
    }),
  ]);

  const productIds = new Set<number>();

  for (const m of movements) productIds.add(m.product_id);
  for (const r of reconciliations) productIds.add(r.product_id);
  for (const si of recordedSaleItems) productIds.add(si.product_id);

  if (productIds.size === 0) {
    return [];
  }

  const products = await Product.findAll({
    where: { id: Array.from(productIds) },
    order: [["name", "ASC"]],
  });

  const reconByProduct = new Map<number, StockReconciliation>();

  for (const r of reconciliations) {
    reconByProduct.set(r.product_id, r);
  }

  const summaries: ProductStockSummary[] = [];

  for (const product of products) {
    const totals = await computeProductStockTotals(workdayId, product.id);

    summaries.push({
      product_id: product.id,
      product_name: product.name,
      base_unit_name: product.base_unit_name,
      ...totals,
      reconciliation: reconByProduct.get(product.id) ?? null,
    });
  }

  return summaries;
}

export interface RecordPhysicalReturnInput {
  workday_id: number;
  product_id: number;
  product_unit_id?: number | null;
  physical_return_entered_qty: string | number;
  explanation?: string | null;
}

/**
 * Records or updates the end-of-day physical return count in
 * StockReconciliation (never in StockMovement), recalculating expected
 * return and discrepancy.
 */
export async function recordPhysicalReturnReconciliation(
  input: RecordPhysicalReturnInput,
  userId: number,
): Promise<StockReconciliation> {
  const enteredQty = parseNonNegativeQty(
    input.physical_return_entered_qty,
    "physical_return_entered_qty",
  );

  const trimmedExplanation =
    typeof input.explanation === "string" && input.explanation.trim()
      ? input.explanation.trim()
      : null;

  return sequelize.transaction(async (transaction: Transaction) => {
    const workday = await DailyWorkday.findByPk(input.workday_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }

    if (workday.status !== "OPEN") {
      throw new ServiceError(
        "Cannot update reconciliation on a CLOSED workday",
        409,
      );
    }

    const product = await Product.findByPk(input.product_id, { transaction });

    if (!product) {
      throw new ServiceError("Product not found", 404);
    }

    let physicalReturnBaseQty: string;

    if (input.product_unit_id !== undefined && input.product_unit_id !== null) {
      const unit = await ProductUnit.findByPk(input.product_unit_id, {
        transaction,
      });

      if (!unit || unit.product_id !== product.id) {
        throw new ServiceError(
          "Product unit does not belong to this product",
          400,
        );
      }

      physicalReturnBaseQty = formatQty(
        multiplyDecimal(enteredQty, unit.conversion_factor),
        3,
      );
    } else {
      physicalReturnBaseQty = enteredQty;
    }

    const totals = await computeProductStockTotals(
      workday.id,
      product.id,
      transaction,
    );

    // Discrepancy = physical return - expected return
    const discrepancyBaseQty = formatQty(
      subtractDecimal(physicalReturnBaseQty, totals.expected_return_base_qty),
      3,
    );

    if (discrepancyBaseQty !== "0.000" && !trimmedExplanation) {
      throw new ServiceError(
        `An explanation is required when physical return (${physicalReturnBaseQty}) differs from expected return (${totals.expected_return_base_qty}).`,
        400,
      );
    }

    const existing = await StockReconciliation.findOne({
      where: { workday_id: workday.id, product_id: product.id },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (existing) {
      const beforeState = {
        loaded_base_qty: existing.loaded_base_qty,
        sold_base_qty: existing.sold_base_qty,
        net_adjusted_base_qty: existing.net_adjusted_base_qty,
        expected_return_base_qty: existing.expected_return_base_qty,
        physical_return_base_qty: existing.physical_return_base_qty,
        discrepancy_base_qty: existing.discrepancy_base_qty,
        explanation: existing.explanation,
      };

      existing.loaded_base_qty = totals.loaded_base_qty;
      existing.sold_base_qty = totals.sold_base_qty;
      existing.net_adjusted_base_qty = totals.net_adjusted_base_qty;
      existing.expected_return_base_qty = totals.expected_return_base_qty;
      existing.physical_return_base_qty = physicalReturnBaseQty;
      existing.discrepancy_base_qty = discrepancyBaseQty;
      existing.explanation = trimmedExplanation;

      await existing.save({ transaction });

      await recordAuditLog(
        {
          user_id: userId,
          entity_type: "stock_reconciliation",
          entity_id: String(existing.id),
          action: "UPDATE",
          before_state: beforeState,
          after_state: {
            loaded_base_qty: existing.loaded_base_qty,
            sold_base_qty: existing.sold_base_qty,
            net_adjusted_base_qty: existing.net_adjusted_base_qty,
            expected_return_base_qty: existing.expected_return_base_qty,
            physical_return_base_qty: existing.physical_return_base_qty,
            discrepancy_base_qty: existing.discrepancy_base_qty,
            explanation: existing.explanation,
          },
        },
        transaction,
      );

      return existing;
    }

    const created = await StockReconciliation.create(
      {
        workday_id: workday.id,
        product_id: product.id,
        loaded_base_qty: totals.loaded_base_qty,
        sold_base_qty: totals.sold_base_qty,
        net_adjusted_base_qty: totals.net_adjusted_base_qty,
        expected_return_base_qty: totals.expected_return_base_qty,
        physical_return_base_qty: physicalReturnBaseQty,
        discrepancy_base_qty: discrepancyBaseQty,
        explanation: trimmedExplanation,
      },
      { transaction },
    );

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "stock_reconciliation",
        entity_id: String(created.id),
        action: "CREATE",
        before_state: null,
        after_state: {
          workday_id: created.workday_id,
          product_id: created.product_id,
          loaded_base_qty: created.loaded_base_qty,
          sold_base_qty: created.sold_base_qty,
          net_adjusted_base_qty: created.net_adjusted_base_qty,
          expected_return_base_qty: created.expected_return_base_qty,
          physical_return_base_qty: created.physical_return_base_qty,
          discrepancy_base_qty: created.discrepancy_base_qty,
          explanation: created.explanation,
        },
      },
      transaction,
    );

    return created;
  });
}

// ============================================================================
// WORKDAY CLOSING
// ============================================================================

export async function closeWorkday(
  workdayId: number,
  userId: number,
  closingNotes?: string | null,
): Promise<DailyWorkday> {
  const trimmedNotes =
    typeof closingNotes === "string" && closingNotes.trim()
      ? closingNotes.trim()
      : null;

  return sequelize.transaction(async (transaction: Transaction) => {
    const workday = await DailyWorkday.findByPk(workdayId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }

    if (workday.status === "CLOSED") {
      throw new ServiceError("Workday is already CLOSED", 409);
    }

    const [movements, reconciliations, recordedSaleItems] = await Promise.all([
      StockMovement.findAll({ where: { workday_id: workday.id }, transaction }),
      StockReconciliation.findAll({
        where: { workday_id: workday.id },
        lock: transaction.LOCK.UPDATE,
        transaction,
      }),
      SaleItem.findAll({
        include: [
          {
            model: Sale,
            as: "sale",
            required: true,
            where: {
              workday_id: workday.id,
              sale_status: "RECORDED",
            },
            attributes: [],
          },
        ],
        attributes: ["product_id"],
        transaction,
      }),
    ]);

    // Union of products with stock movements, reconciliations, or RECORDED sales
    const activeProductIds = new Set<number>();

    for (const m of movements) activeProductIds.add(m.product_id);
    for (const r of reconciliations) activeProductIds.add(r.product_id);
    for (const si of recordedSaleItems) activeProductIds.add(si.product_id);

    const reconByProduct = new Map<number, StockReconciliation>();

    for (const r of reconciliations) {
      reconByProduct.set(r.product_id, r);
    }

    for (const productId of activeProductIds) {
      const recon = reconByProduct.get(productId);

      if (!recon) {
        throw new ServiceError(
          `Cannot close workday: missing physical return reconciliation for product ID ${productId}.`,
          400,
        );
      }

      const totals = await computeProductStockTotals(
        workday.id,
        productId,
        transaction,
      );

      const discrepancyBaseQty = formatQty(
        subtractDecimal(
          recon.physical_return_base_qty,
          totals.expected_return_base_qty,
        ),
        3,
      );

      if (
        discrepancyBaseQty !== "0.000" &&
        (!recon.explanation || !recon.explanation.trim())
      ) {
        throw new ServiceError(
          `Cannot close workday: product ID ${productId} has an unexplained discrepancy of ${discrepancyBaseQty}.`,
          400,
        );
      }

      recon.loaded_base_qty = totals.loaded_base_qty;
      recon.sold_base_qty = totals.sold_base_qty;
      recon.net_adjusted_base_qty = totals.net_adjusted_base_qty;
      recon.expected_return_base_qty = totals.expected_return_base_qty;
      recon.discrepancy_base_qty = discrepancyBaseQty;

      await recon.save({ transaction });
    }

    const beforeState = {
      status: workday.status,
      closed_at: workday.closed_at,
      closing_notes: workday.closing_notes,
    };

    workday.status = "CLOSED";
    workday.closed_at = new Date();
    workday.closing_notes = trimmedNotes;

    await workday.save({ transaction });

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "daily_workday",
        entity_id: String(workday.id),
        action: "CLOSE",
        before_state: beforeState,
        after_state: {
          status: workday.status,
          closed_at: workday.closed_at.toISOString(),
          closing_notes: workday.closing_notes,
        },
      },
      transaction,
    );

    return workday;
  });
}

// ============================================================================
// STOCK DISCREPANCY RESOLUTION CONFIRMATION
// ============================================================================

function normalizeDiscrepancyResolutionNote(
  note?: string | null,
): string | null {
  if (typeof note !== "string") {
    return null;
  }

  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function assertValidResolutionUserId(userId: number): void {
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new ServiceError("Invalid authenticated user ID", 401);
  }
}

/**
 * Records Kenean's confirmation that a nonzero stock discrepancy
 * was investigated and resolved outside the application.
 *
 * This does not modify the original stock quantities or explanation.
 * Repeating the action updates the confirmation note and creates
 * an UPDATE audit event.
 */
export async function confirmStockDiscrepancyResolution(
  reconciliationId: number,
  userId: number,
  note?: string | null,
): Promise<StockReconciliation> {
  if (!Number.isSafeInteger(reconciliationId) || reconciliationId <= 0) {
    throw new ServiceError("Invalid reconciliation ID", 400);
  }

  assertValidResolutionUserId(userId);

  const normalizedNote = normalizeDiscrepancyResolutionNote(note);

  return sequelize.transaction(async (transaction: Transaction) => {
    const reconciliation = await StockReconciliation.findByPk(
      reconciliationId,
      {
        lock: transaction.LOCK.UPDATE,
        transaction,
      },
    );

    if (!reconciliation) {
      throw new ServiceError("Stock reconciliation not found", 404);
    }

    // Stock quantity comparison: use the project's 3-decimal quantity format.
    if (formatQty(reconciliation.discrepancy_base_qty, 3) === "0.000") {
      throw new ServiceError(
        "There is no stock discrepancy to confirm as resolved",
        400,
      );
    }

    const wasPreviouslyConfirmed =
      reconciliation.discrepancy_resolution_confirmed_at !== null;

    const beforeState = {
      workday_id: reconciliation.workday_id,
      product_id: reconciliation.product_id,
      discrepancy_base_qty: reconciliation.discrepancy_base_qty,
      explanation: reconciliation.explanation,
      discrepancy_resolution_confirmed_at:
        reconciliation.discrepancy_resolution_confirmed_at,
      discrepancy_resolution_confirmed_by:
        reconciliation.discrepancy_resolution_confirmed_by,
      discrepancy_resolution_note: reconciliation.discrepancy_resolution_note,
    };

    reconciliation.discrepancy_resolution_confirmed_at = new Date();
    reconciliation.discrepancy_resolution_confirmed_by = userId;
    reconciliation.discrepancy_resolution_note = normalizedNote;

    await reconciliation.save({ transaction });

    const afterState = {
      workday_id: reconciliation.workday_id,
      product_id: reconciliation.product_id,
      discrepancy_base_qty: reconciliation.discrepancy_base_qty,
      explanation: reconciliation.explanation,
      discrepancy_resolution_confirmed_at:
        reconciliation.discrepancy_resolution_confirmed_at,
      discrepancy_resolution_confirmed_by:
        reconciliation.discrepancy_resolution_confirmed_by,
      discrepancy_resolution_note: reconciliation.discrepancy_resolution_note,
    };

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "stock_reconciliation",
        entity_id: String(reconciliation.id),
        action: wasPreviouslyConfirmed
          ? "UPDATE_DISCREPANCY_RESOLUTION"
          : "CONFIRM_DISCREPANCY_RESOLUTION",
        before_state: beforeState,
        after_state: afterState,
      },
      transaction,
    );

    return reconciliation;
  });
}

/**
 * Withdraws a previously recorded discrepancy resolution confirmation.
 *
 * The original discrepancy and explanation remain unchanged.
 * The withdrawal reason is recorded in the audit log.
 */
export async function withdrawStockDiscrepancyResolution(
  reconciliationId: number,
  userId: number,
  reason?: string | null,
): Promise<StockReconciliation> {
  if (!Number.isSafeInteger(reconciliationId) || reconciliationId <= 0) {
    throw new ServiceError("Invalid reconciliation ID", 400);
  }

  assertValidResolutionUserId(userId);

  const normalizedReason = normalizeDiscrepancyResolutionNote(reason);

  return sequelize.transaction(async (transaction: Transaction) => {
    const reconciliation = await StockReconciliation.findByPk(
      reconciliationId,
      {
        lock: transaction.LOCK.UPDATE,
        transaction,
      },
    );

    if (!reconciliation) {
      throw new ServiceError("Stock reconciliation not found", 404);
    }

    if (reconciliation.discrepancy_resolution_confirmed_at === null) {
      throw new ServiceError(
        "There is no discrepancy resolution confirmation to withdraw",
        409,
      );
    }

    const beforeState = {
      workday_id: reconciliation.workday_id,
      product_id: reconciliation.product_id,
      discrepancy_base_qty: reconciliation.discrepancy_base_qty,
      explanation: reconciliation.explanation,
      discrepancy_resolution_confirmed_at:
        reconciliation.discrepancy_resolution_confirmed_at,
      discrepancy_resolution_confirmed_by:
        reconciliation.discrepancy_resolution_confirmed_by,
      discrepancy_resolution_note: reconciliation.discrepancy_resolution_note,
    };

    reconciliation.discrepancy_resolution_confirmed_at = null;
    reconciliation.discrepancy_resolution_confirmed_by = null;
    reconciliation.discrepancy_resolution_note = null;

    await reconciliation.save({ transaction });

    const afterState = {
      workday_id: reconciliation.workday_id,
      product_id: reconciliation.product_id,
      discrepancy_base_qty: reconciliation.discrepancy_base_qty,
      explanation: reconciliation.explanation,
      discrepancy_resolution_confirmed_at:
        reconciliation.discrepancy_resolution_confirmed_at,
      discrepancy_resolution_confirmed_by:
        reconciliation.discrepancy_resolution_confirmed_by,
      discrepancy_resolution_note: reconciliation.discrepancy_resolution_note,
      withdrawal_reason: normalizedReason,
    };

    await recordAuditLog(
      {
        user_id: userId,
        entity_type: "stock_reconciliation",
        entity_id: String(reconciliation.id),
        action: "WITHDRAW_DISCREPANCY_RESOLUTION",
        before_state: beforeState,
        after_state: afterState,
      },
      transaction,
    );

    return reconciliation;
  });
}
