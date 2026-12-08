import { Transaction } from "sequelize";
import { sequelize } from "../config/database.js";
import {
  Customer,
  CustomerPaymentAllocation,
  DailyWorkday,
  PersonalContribution,
  Sale,
  recordAuditLog,
} from "../models/index.js";
import {
  addDecimals,
  formatMoney,
  subtractDecimal,
  toMoneyDecimal,
} from "./money.js";
import { ServiceError } from "./catalogService.js";
import {
  assertValidAuthenticatedUserId,
  getSaleBalanceSummary,
} from "./salesService.js";

export interface RecordPersonalContributionInput {
  workday_id: number;
  customer_id: number;
  sale_id: number;
  contributed_amount: string | number;
  notes?: string | null;
  contributed_at?: Date;
}

export interface CustomerDebtSummary {
  customer_id: number;
  total_active_contributed: string;
  total_recovered: string;
  customer_debt_owed_to_kenean: string;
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

export async function recordPersonalContribution(
  input: RecordPersonalContributionInput,
  userId: number,
): Promise<PersonalContribution> {
  const actorId = assertValidAuthenticatedUserId(userId);

  if (
    !Number.isInteger(input.workday_id) ||
    input.workday_id <= 0 ||
    !Number.isInteger(input.customer_id) ||
    input.customer_id <= 0 ||
    !Number.isInteger(input.sale_id) ||
    input.sale_id <= 0
  ) {
    throw new ServiceError(
      "Valid workday_id, customer_id, and sale_id are required",
      400,
    );
  }

  if (
    input.contributed_amount === undefined ||
    input.contributed_amount === null ||
    (typeof input.contributed_amount === "string" &&
      input.contributed_amount.trim() === "")
  ) {
    throw new ServiceError("contributed_amount is required", 400);
  }

  const amountDec = toMoneyDecimal(input.contributed_amount);
  if (amountDec.lte(0)) {
    throw new ServiceError("contributed_amount must be greater than 0", 400);
  }
  const contributedAmount = formatMoney(amountDec);
  const notes = normalizeOptionalNotes(input.notes);
  const contributedAt = input.contributed_at ?? new Date();

  return sequelize.transaction(async (transaction: Transaction) => {
    // Consistent lock order: DailyWorkday -> Customer -> Sale
    const workday = await DailyWorkday.findByPk(input.workday_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }

    const customer = await Customer.findByPk(input.customer_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!customer) {
      throw new ServiceError("Customer not found", 404);
    }

    const sale = await Sale.findByPk(input.sale_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!sale) {
      throw new ServiceError("Sale not found", 404);
    }

    if (sale.workday_id !== workday.id) {
      throw new ServiceError(
        `Workday ${workday.id} does not match sale ${sale.id} workday ${sale.workday_id}`,
        400,
      );
    }

    if (sale.customer_id !== customer.id) {
      throw new ServiceError(
        `Customer ${customer.id} does not match sale ${sale.id} customer ${sale.customer_id}`,
        400,
      );
    }

    if (sale.sale_status !== "RECORDED") {
      throw new ServiceError(
        `Cannot record a personal contribution for a ${sale.sale_status} sale`,
        409,
      );
    }

    const balance = await getSaleBalanceSummary(sale.id, transaction);
    if (amountDec.gt(toMoneyDecimal(balance.remaining_uncovered_amount))) {
      throw new ServiceError(
        `Contribution (${contributedAmount}) cannot exceed remaining uncovered sale amount (${balance.remaining_uncovered_amount})`,
        400,
      );
    }

    const contribution = await PersonalContribution.create(
      {
        workday_id: workday.id,
        customer_id: customer.id,
        sale_id: sale.id,
        recorded_by_user_id: actorId,
        status: "ACTIVE",
        contributed_amount: contributedAmount,
        notes,
        contributed_at: contributedAt,
      },
      { transaction },
    );

    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "personal_contribution",
        entity_id: String(contribution.id),
        action: "CREATE",
        before_state: null,
        after_state: {
          workday_id: contribution.workday_id,
          customer_id: contribution.customer_id,
          sale_id: contribution.sale_id,
          recorded_by_user_id: contribution.recorded_by_user_id,
          status: contribution.status,
          contributed_amount: contribution.contributed_amount,
          notes: contribution.notes,
          contributed_at: contribution.contributed_at.toISOString(),
        },
      },
      transaction,
    );

    return contribution;
  });
}

/**
 * Derives recovered and unrecovered amounts for a personal contribution strictly
 * from customer_payment_allocations where allocation_type = 'PERSONAL_CONTRIBUTION_RECOVERY'.
 */
export async function getPersonalContributionRecoveryStatus(
  contributionId: number,
  transaction?: Transaction,
): Promise<{
  contribution_id: number;
  customer_id: number;
  sale_id: number;
  workday_id: number;
  status: "ACTIVE" | "VOIDED";
  contributed_amount: string;
  recovered_amount: string;
  unrecovered_amount: string;
}> {
  const contribution = await PersonalContribution.findByPk(contributionId, {
    transaction,
  });
  if (!contribution) {
    throw new ServiceError("Personal contribution not found", 404);
  }

  const recoveryAllocations = await CustomerPaymentAllocation.findAll({
    where: {
      personal_contribution_id: contribution.id,
      allocation_type: "PERSONAL_CONTRIBUTION_RECOVERY",
    },
    transaction,
  });

  const recoveredStr = formatMoney(
    addDecimals(recoveryAllocations.map((a) => a.allocated_amount)),
  );
  const unrecoveredDec = subtractDecimal(
    contribution.contributed_amount,
    recoveredStr,
  );
  const unrecoveredStr = unrecoveredDec.lt(0)
    ? "0.00"
    : formatMoney(unrecoveredDec);

  return {
    contribution_id: contribution.id,
    customer_id: contribution.customer_id,
    sale_id: contribution.sale_id,
    workday_id: contribution.workday_id,
    status: contribution.status,
    contributed_amount: formatMoney(contribution.contributed_amount),
    recovered_amount: recoveredStr,
    unrecovered_amount: unrecoveredStr,
  };
}

/**
 * Calculates customer debt owed to Kenean as the sum of unrecovered ACTIVE
 * personal contributions for that customer.
 */
export async function getCustomerDebtToKenean(
  customerId: number,
  transaction?: Transaction,
): Promise<CustomerDebtSummary> {
  if (!Number.isInteger(customerId) || customerId <= 0) {
    throw new ServiceError("Invalid customerId", 400);
  }

  const customer = await Customer.findByPk(customerId, { transaction });
  if (!customer) {
    throw new ServiceError("Customer not found", 404);
  }

  const activeContributions = await PersonalContribution.findAll({
    where: {
      customer_id: customer.id,
      status: "ACTIVE",
    },
    transaction,
  });

  if (activeContributions.length === 0) {
    return {
      customer_id: customer.id,
      total_active_contributed: "0.00",
      total_recovered: "0.00",
      customer_debt_owed_to_kenean: "0.00",
    };
  }

  const contributionIds = activeContributions.map((c) => c.id);
  const recoveryAllocations = await CustomerPaymentAllocation.findAll({
    where: {
      personal_contribution_id: contributionIds,
      allocation_type: "PERSONAL_CONTRIBUTION_RECOVERY",
    },
    transaction,
  });

  const totalContributed = formatMoney(
    addDecimals(activeContributions.map((c) => c.contributed_amount)),
  );
  const totalRecovered = formatMoney(
    addDecimals(recoveryAllocations.map((a) => a.allocated_amount)),
  );
  const debtDec = subtractDecimal(totalContributed, totalRecovered);

  return {
    customer_id: customer.id,
    total_active_contributed: totalContributed,
    total_recovered: totalRecovered,
    customer_debt_owed_to_kenean: debtDec.lt(0) ? "0.00" : formatMoney(debtDec),
  };
}

export async function voidPersonalContribution(
  contributionId: number,
  reason: string,
  userId: number,
): Promise<PersonalContribution> {
  const actorId = assertValidAuthenticatedUserId(userId);
  if (!Number.isInteger(contributionId) || contributionId <= 0) {
    throw new ServiceError("Invalid contributionId", 400);
  }
  if (typeof reason !== "string" || !reason.trim()) {
    throw new ServiceError("A void reason is required", 400);
  }

  return sequelize.transaction(async (transaction: Transaction) => {
    const contribution = await PersonalContribution.findByPk(contributionId, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!contribution) {
      throw new ServiceError("Personal contribution not found", 404);
    }
    if (contribution.status === "VOIDED") {
      throw new ServiceError("Personal contribution is already VOIDED", 409);
    }

    const recoveryCount = await CustomerPaymentAllocation.count({
      where: {
        personal_contribution_id: contribution.id,
        allocation_type: "PERSONAL_CONTRIBUTION_RECOVERY",
      },
      transaction,
    });
    if (recoveryCount > 0) {
      throw new ServiceError(
        "Cannot void a personal contribution that already has recovery allocations",
        409,
      );
    }

    const beforeState = {
      status: contribution.status,
      contributed_amount: contribution.contributed_amount,
      notes: contribution.notes,
    };

    contribution.status = "VOIDED";
    contribution.notes = contribution.notes
      ? `${contribution.notes}\n[VOIDED]: ${reason.trim()}`
      : `[VOIDED]: ${reason.trim()}`;
    await contribution.save({ transaction });

    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "personal_contribution",
        entity_id: String(contribution.id),
        action: "VOID",
        before_state: beforeState,
        after_state: {
          status: contribution.status,
          contributed_amount: contribution.contributed_amount,
          notes: contribution.notes,
          void_reason: reason.trim(),
        },
      },
      transaction,
    );

    return contribution;
  });
}
