import { Transaction } from "sequelize";
import { sequelize } from "../config/database.js";
import {
  AdminRemittance,
  DailyFinancialSettlement,
  DailyWorkday,
  recordAuditLog,
  type PaymentTransferMethod,
} from "../models/index.js";
import { formatMoney, toMoneyDecimal } from "./money.js";
import { ServiceError } from "./catalogService.js";
import { assertValidAuthenticatedUserId } from "./salesService.js";
import { ensureSettlementRowLocked } from "./financialSettlementService.js";

export interface RecordAdminRemittanceInput {
  workday_id: number;
  transfer_method: PaymentTransferMethod;
  amount: string | number;
  reference_note?: string | null;
  transferred_at?: Date;
}

const ALLOWED_TRANSFER_METHODS = new Set<PaymentTransferMethod>([
  "CASH",
  "MOBILE_MONEY",
  "BANK_TRANSFER",
  "OTHER",
]);

function normalizeReferenceNote(note?: string | null): string | null {
  if (note === undefined || note === null) {
    return null;
  }
  if (typeof note !== "string") {
    throw new ServiceError("reference_note must be a string or null", 400);
  }
  const trimmed = note.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Records a manual transfer from Kenean to the admin for a workday.
 * Allowed after operational workday closure (CLOSED), provided a financial deadline
 * is configured, transferred_at has not passed the deadline, and settlement is OPEN.
 */
export async function recordAdminRemittance(
  input: RecordAdminRemittanceInput,
  userId: number,
): Promise<AdminRemittance> {
  const actorId = assertValidAuthenticatedUserId(userId);

  if (!Number.isInteger(input.workday_id) || input.workday_id <= 0) {
    throw new ServiceError("Valid workday_id is required", 400);
  }
  if (!ALLOWED_TRANSFER_METHODS.has(input.transfer_method)) {
    throw new ServiceError("Invalid transfer_method", 400);
  }
  if (
    input.amount === undefined ||
    input.amount === null ||
    (typeof input.amount === "string" && input.amount.trim() === "")
  ) {
    throw new ServiceError("amount is required", 400);
  }

  const amountDec = toMoneyDecimal(input.amount);
  if (amountDec.lte(0)) {
    throw new ServiceError("amount must be greater than 0", 400);
  }
  const formattedAmount = formatMoney(amountDec);
  const referenceNote = normalizeReferenceNote(input.reference_note);
  const transferredAt = input.transferred_at ?? new Date();
  if (Number.isNaN(transferredAt.getTime())) {
    throw new ServiceError("Invalid transferred_at timestamp", 400);
  }

  return sequelize.transaction(async (transaction: Transaction) => {
    // 1. Lock DailyWorkday first (workday may be OPEN or operationally CLOSED)
    const workday = await DailyWorkday.findByPk(input.workday_id, {
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }

    // 2. Ensure financial settlement row exists and lock it
    const settlement: DailyFinancialSettlement =
      await ensureSettlementRowLocked(workday.id, transaction);

    if (settlement.settlement_status !== "OPEN") {
      throw new ServiceError(
        `Cannot record remittance: settlement for workday ${workday.id} is already finalized (${settlement.settlement_status})`,
        409,
      );
    }

    if (!settlement.financial_deadline_at) {
      throw new ServiceError(
        `Cannot record remittance: financial_deadline_at is not configured for workday ${workday.id}`,
        400,
      );
    }

    const deadlineTime = new Date(settlement.financial_deadline_at).getTime();
    if (transferredAt.getTime() > deadlineTime) {
      throw new ServiceError(
        `Remittance timestamp (${transferredAt.toISOString()}) is past the configured financial deadline (${new Date(deadlineTime).toISOString()})`,
        400,
      );
    }

    const remittance = await AdminRemittance.create(
      {
        workday_id: workday.id,
        recorded_by_user_id: actorId,
        transfer_method: input.transfer_method,
        amount: formattedAmount,
        reference_note: referenceNote,
        transferred_at: transferredAt,
      },
      { transaction },
    );

    await recordAuditLog(
      {
        user_id: actorId,
        entity_type: "admin_remittance",
        entity_id: String(remittance.id),
        action: "CREATE",
        before_state: null,
        after_state: {
          workday_id: remittance.workday_id,
          recorded_by_user_id: remittance.recorded_by_user_id,
          transfer_method: remittance.transfer_method,
          amount: remittance.amount,
          reference_note: remittance.reference_note,
          transferred_at: remittance.transferred_at.toISOString(),
          workday_status: workday.status,
        },
      },
      transaction,
    );

    return remittance;
  });
}

export async function listWorkdayAdminRemittances(
  workdayId: number,
): Promise<AdminRemittance[]> {
  if (!Number.isInteger(workdayId) || workdayId <= 0) {
    throw new ServiceError("Invalid workdayId", 400);
  }
  return AdminRemittance.findAll({
    where: { workday_id: workdayId },
    order: [
      ["transferred_at", "ASC"],
      ["id", "ASC"],
    ],
  });
}
