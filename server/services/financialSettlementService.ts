import { Transaction } from "sequelize";
import { sequelize } from "../config/database.js";
import {
  AdminRemittance,
  CustomerPayment,
  DailyFinancialSettlement,
  DailyWorkday,
  PersonalContribution,
  Sale,
  recordAuditLog,
} from "../models/index.js";
import {
  addDecimals,
  formatMoney,
  multiplyDecimal,
  subtractDecimal,
  toMoneyDecimal,
} from "./money.js";
import { ServiceError } from "./catalogService.js";
import { assertValidAuthenticatedUserId } from "./salesService.js";

export interface DailyFinancialSummary {
  workday_id: number;
  daily_sales_obligation: string;
  customer_payments_received_on_day: string;
  personal_contributions_total: string;
  admin_remittances_total: string;
  company_shortage_amount: string;
  penalty_rate: string;
  penalty_amount: string;
}

const BUSINESS_TIMEZONE = "Africa/Addis_Ababa";

function formatInBusinessTimezone(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(date);
}

function normalizeResolutionNote(note?: string | null): string | null {
  if (note === undefined || note === null) return null;
  if (typeof note !== "string") {
    throw new ServiceError("note must be a string or null", 400);
  }

  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function confirmWorkdayShortageResolution(
  workdayId: number,
  userId: number,
  note?: string | null,
): Promise<DailyFinancialSettlement> {
  const actorId = assertValidAuthenticatedUserId(userId);

  if (!Number.isInteger(workdayId) || workdayId <= 0) {
    throw new ServiceError("Invalid workdayId", 400);
  }

  const normalizedNote = normalizeResolutionNote(note);

  return sequelize.transaction(async (transaction: Transaction) => {
    const workday = await DailyWorkday.findByPk(workdayId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }

    const settlement = await ensureSettlementRowLocked(workday.id, transaction);

    if (settlement.settlement_status !== "SHORTAGE_PENALIZED") {
      throw new ServiceError(
        "Shortage resolution can only be confirmed for SHORTAGE_PENALIZED settlements",
        409,
      );
    }

    if (!toMoneyDecimal(settlement.company_shortage_amount).gt(0)) {
      throw new ServiceError(
        "Shortage resolution can only be confirmed when the company shortage is greater than zero",
        409,
      );
    }

    const isUpdate = settlement.shortage_resolution_confirmed_at !== null;

    const beforeState = {
      shortage_resolution_confirmed_at:
        settlement.shortage_resolution_confirmed_at
          ? new Date(settlement.shortage_resolution_confirmed_at).toISOString()
          : null,
      shortage_resolution_confirmed_by:
        settlement.shortage_resolution_confirmed_by,
      shortage_resolution_note: settlement.shortage_resolution_note,
    };

    const confirmedAt = new Date();

    settlement.shortage_resolution_confirmed_at = confirmedAt;
    settlement.shortage_resolution_confirmed_by = actorId;
    settlement.shortage_resolution_note = normalizedNote;

    await settlement.save({ transaction });

    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "daily_financial_settlement",
        entity_id: String(settlement.id),
        action: isUpdate
          ? "UPDATE_SHORTAGE_RESOLUTION"
          : "CONFIRM_SHORTAGE_RESOLUTION",
        before_state: beforeState,
        after_state: {
          workday_id: workday.id,
          settlement_status: settlement.settlement_status,
          company_shortage_amount: settlement.company_shortage_amount,
          penalty_amount: settlement.penalty_amount,
          shortage_resolution_confirmed_at: confirmedAt.toISOString(),
          shortage_resolution_confirmed_by: actorId,
          shortage_resolution_note: normalizedNote,
        },
      },
      transaction,
    );

    return settlement;
  });
}

export async function withdrawWorkdayShortageResolution(
  workdayId: number,
  userId: number,
  reason?: string | null,
): Promise<DailyFinancialSettlement> {
  const actorId = assertValidAuthenticatedUserId(userId);

  if (!Number.isInteger(workdayId) || workdayId <= 0) {
    throw new ServiceError("Invalid workdayId", 400);
  }

  const normalizedReason = normalizeResolutionNote(reason);

  return sequelize.transaction(async (transaction: Transaction) => {
    const workday = await DailyWorkday.findByPk(workdayId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });

    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }

    const settlement = await ensureSettlementRowLocked(workday.id, transaction);

    if (
      settlement.settlement_status !== "SHORTAGE_PENALIZED" ||
      !toMoneyDecimal(settlement.company_shortage_amount).gt(0)
    ) {
      throw new ServiceError(
        "Shortage resolution can only be withdrawn for a finalized settlement with a positive shortage",
        409,
      );
    }

    if (settlement.shortage_resolution_confirmed_at === null) {
      throw new ServiceError(
        "No shortage resolution confirmation exists to withdraw",
        409,
      );
    }

    const beforeState = {
      shortage_resolution_confirmed_at: new Date(
        settlement.shortage_resolution_confirmed_at,
      ).toISOString(),
      shortage_resolution_confirmed_by:
        settlement.shortage_resolution_confirmed_by,
      shortage_resolution_note: settlement.shortage_resolution_note,
    };

    settlement.shortage_resolution_confirmed_at = null;
    settlement.shortage_resolution_confirmed_by = null;
    settlement.shortage_resolution_note = null;

    await settlement.save({ transaction });

    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "daily_financial_settlement",
        entity_id: String(settlement.id),
        action: "WITHDRAW_SHORTAGE_RESOLUTION",
        before_state: beforeState,
        after_state: {
          workday_id: workday.id,
          settlement_status: settlement.settlement_status,
          company_shortage_amount: settlement.company_shortage_amount,
          penalty_amount: settlement.penalty_amount,
          shortage_resolution_confirmed_at: null,
          shortage_resolution_confirmed_by: null,
          shortage_resolution_note: null,
          withdrawal_reason: normalizedReason,
        },
      },
      transaction,
    );

    return settlement;
  });
}

/**
 * Ensures a DailyFinancialSettlement row exists for workdayId and locks it.
 * Must be called inside an active transaction after DailyWorkday lock is acquired.
 */
export async function ensureSettlementRowLocked(
  workdayId: number,
  transaction: Transaction,
): Promise<DailyFinancialSettlement> {
  let settlement = await DailyFinancialSettlement.findOne({
    where: { workday_id: workdayId },
    lock: transaction.LOCK.UPDATE,
    transaction,
  });

  if (!settlement) {
    settlement = await DailyFinancialSettlement.create(
      {
        workday_id: workdayId,
        settlement_status: "OPEN",
        financial_deadline_at: null,
        daily_sales_obligation: "0.00",
        customer_payments_received_on_day: "0.00",
        personal_contributions_total: "0.00",
        admin_remittances_total: "0.00",
        company_shortage_amount: "0.00",
        penalty_rate: "0.1000",
        penalty_amount: "0.00",
        settled_at: null,
      },
      { transaction },
    );
  }

  return settlement;
}

export async function configureWorkdayFinancialDeadline(
  workdayId: number,
  financialDeadlineAt: Date,
  userId: number,
): Promise<DailyFinancialSettlement> {
  const actorId = assertValidAuthenticatedUserId(userId);
  if (!Number.isInteger(workdayId) || workdayId <= 0) {
    throw new ServiceError("Invalid workdayId", 400);
  }
  if (
    !(financialDeadlineAt instanceof Date) ||
    Number.isNaN(financialDeadlineAt.getTime())
  ) {
    throw new ServiceError("Valid financialDeadlineAt Date is required", 400);
  }

  return sequelize.transaction(async (transaction: Transaction) => {
    const workday = await DailyWorkday.findByPk(workdayId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }

    const settlement = await ensureSettlementRowLocked(workday.id, transaction);
    if (settlement.settlement_status !== "OPEN") {
      throw new ServiceError(
        `Cannot modify deadline: settlement for workday ${workday.id} is already finalized (${settlement.settlement_status})`,
        409,
      );
    }

    const beforeState = {
      financial_deadline_at: settlement.financial_deadline_at
        ? new Date(settlement.financial_deadline_at).toISOString()
        : null,
    };

    settlement.financial_deadline_at = financialDeadlineAt;
    await settlement.save({ transaction });

    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "daily_financial_settlement",
        entity_id: String(settlement.id),
        action: "CONFIGURE_DEADLINE",
        before_state: beforeState,
        after_state: {
          workday_id: workday.id,
          financial_deadline_at: financialDeadlineAt.toISOString(),
          deadline_eat: formatInBusinessTimezone(financialDeadlineAt),
        },
      },
      transaction,
    );

    return settlement;
  });
}

export async function computeDailyFinancialSummary(
  workdayId: number,
  penaltyRateRaw = "0.1000",
  transaction?: Transaction,
): Promise<DailyFinancialSummary> {
  if (!Number.isInteger(workdayId) || workdayId <= 0) {
    throw new ServiceError("Invalid workdayId", 400);
  }

  const penaltyRateDec = toMoneyDecimal(penaltyRateRaw);
  if (penaltyRateDec.lt(0)) {
    throw new ServiceError("penalty_rate cannot be negative", 400);
  }
  const penaltyRateStr = penaltyRateDec.toDecimalPlaces(4).toFixed(4);

  const [recordedSales, dayPayments, activeContributions, dayRemittances] =
    await Promise.all([
      Sale.findAll({
        where: { workday_id: workdayId, sale_status: "RECORDED" },
        attributes: ["total_amount"],
        transaction,
      }),
      CustomerPayment.findAll({
        where: { received_workday_id: workdayId },
        attributes: ["amount"],
        transaction,
      }),
      PersonalContribution.findAll({
        where: { workday_id: workdayId, status: "ACTIVE" },
        attributes: ["contributed_amount"],
        transaction,
      }),
      AdminRemittance.findAll({
        where: { workday_id: workdayId },
        attributes: ["amount"],
        transaction,
      }),
    ]);

  const dailySalesObligationDec = addDecimals(
    recordedSales.map((s) => s.total_amount),
  );
  const customerPaymentsReceivedDec = addDecimals(
    dayPayments.map((p) => p.amount),
  );
  const personalContributionsTotalDec = addDecimals(
    activeContributions.map((c) => c.contributed_amount),
  );
  const adminRemittancesTotalDec = addDecimals(
    dayRemittances.map((r) => r.amount),
  );

  // Only recorded admin remittances reduce company shortage.
  const rawShortage = subtractDecimal(
    dailySalesObligationDec,
    adminRemittancesTotalDec,
  );
  const shortageDec = rawShortage.gt(0) ? rawShortage : toMoneyDecimal(0);
  const penaltyDec = shortageDec.gt(0)
    ? multiplyDecimal(shortageDec, penaltyRateDec)
    : toMoneyDecimal(0);

  return {
    workday_id: workdayId,
    daily_sales_obligation: formatMoney(dailySalesObligationDec),
    customer_payments_received_on_day: formatMoney(customerPaymentsReceivedDec),
    personal_contributions_total: formatMoney(personalContributionsTotalDec),
    admin_remittances_total: formatMoney(adminRemittancesTotalDec),
    company_shortage_amount: formatMoney(shortageDec),
    penalty_rate: penaltyRateStr,
    penalty_amount: formatMoney(penaltyDec),
  };
}

/**
 * Controlled manual finalization of a workday's financial settlement after
 * its configured financial_deadline_at has passed. Does not run automatically.
 */
export async function finalizeWorkdayFinancialSettlement(
  workdayId: number,
  userId: number,
  evaluatedAt: Date = new Date(),
): Promise<DailyFinancialSettlement> {
  const actorId = assertValidAuthenticatedUserId(userId);
  if (!Number.isInteger(workdayId) || workdayId <= 0) {
    throw new ServiceError("Invalid workdayId", 400);
  }
  if (!(evaluatedAt instanceof Date) || Number.isNaN(evaluatedAt.getTime())) {
    throw new ServiceError("Valid evaluatedAt Date is required", 400);
  }

  return sequelize.transaction(async (transaction: Transaction) => {
    const workday = await DailyWorkday.findByPk(workdayId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }

    const settlement = await ensureSettlementRowLocked(workday.id, transaction);

    if (settlement.settlement_status !== "OPEN") {
      throw new ServiceError(
        `Settlement for workday ${workday.id} is already finalized (${settlement.settlement_status}) and cannot be modified`,
        409,
      );
    }

    if (!settlement.financial_deadline_at) {
      throw new ServiceError(
        `Cannot finalize settlement: financial_deadline_at is not configured for workday ${workday.id}`,
        400,
      );
    }

    const deadlineMs = new Date(settlement.financial_deadline_at).getTime();
    if (evaluatedAt.getTime() < deadlineMs) {
      throw new ServiceError(
        `Cannot finalize settlement before configured financial deadline (${new Date(deadlineMs).toISOString()})`,
        400,
      );
    }

    const summary = await computeDailyFinancialSummary(
      workday.id,
      settlement.penalty_rate,
      transaction,
    );

    const beforeState = {
      settlement_status: settlement.settlement_status,
      daily_sales_obligation: settlement.daily_sales_obligation,
      customer_payments_received_on_day:
        settlement.customer_payments_received_on_day,
      personal_contributions_total: settlement.personal_contributions_total,
      admin_remittances_total: settlement.admin_remittances_total,
      company_shortage_amount: settlement.company_shortage_amount,
      penalty_rate: settlement.penalty_rate,
      penalty_amount: settlement.penalty_amount,
      settled_at: settlement.settled_at,
    };

    const hasShortage = toMoneyDecimal(summary.company_shortage_amount).gt(0);

    settlement.daily_sales_obligation = summary.daily_sales_obligation;
    settlement.customer_payments_received_on_day =
      summary.customer_payments_received_on_day;
    settlement.personal_contributions_total =
      summary.personal_contributions_total;
    settlement.admin_remittances_total = summary.admin_remittances_total;
    settlement.company_shortage_amount = summary.company_shortage_amount;
    settlement.penalty_rate = summary.penalty_rate;
    settlement.penalty_amount = summary.penalty_amount;
    settlement.settlement_status = hasShortage
      ? "SHORTAGE_PENALIZED"
      : "SETTLED";
    settlement.settled_at = evaluatedAt;

    await settlement.save({ transaction });

    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "daily_financial_settlement",
        entity_id: String(settlement.id),
        action: "FINALIZE",
        before_state: beforeState,
        after_state: {
          workday_id: workday.id,
          settlement_status: settlement.settlement_status,
          daily_sales_obligation: settlement.daily_sales_obligation,
          customer_payments_received_on_day:
            settlement.customer_payments_received_on_day,
          personal_contributions_total: settlement.personal_contributions_total,
          admin_remittances_total: settlement.admin_remittances_total,
          company_shortage_amount: settlement.company_shortage_amount,
          penalty_rate: settlement.penalty_rate,
          penalty_amount: settlement.penalty_amount,
          settled_at: settlement.settled_at.toISOString(),
          settled_at_eat: formatInBusinessTimezone(settlement.settled_at),
        },
      },
      transaction,
    );

    return settlement;
  });
}
