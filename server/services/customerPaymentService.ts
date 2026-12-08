import { Transaction, UniqueConstraintError } from "sequelize";
import { sequelize } from "../config/database.js";
import {
  Customer,
  CustomerPayment,
  CustomerPaymentAllocation,
  DailyWorkday,
  PersonalContribution,
  Sale,
  recordAuditLog,
  type PaymentAllocationType,
  type PaymentTransferMethod,
} from "../models/index.js";
import {
  addDecimals,
  formatMoney,
  subtractDecimal,
  toMoneyDecimal,
} from "./money.js";
import { ServiceError } from "./catalogService.js";
import { assertValidAuthenticatedUserId } from "./salesService.js";

export interface PaymentAllocationInput {
  allocation_type: PaymentAllocationType;
  sale_id?: number | null;
  personal_contribution_id?: number | null;
  allocated_amount: string | number;
}

export interface RecordCustomerPaymentInput {
  customer_id: number;
  received_workday_id: number;
  idempotency_key: string;
  payment_method: PaymentTransferMethod;
  amount: string | number;
  reference_note?: string | null;
  received_at?: Date;
  allocations: PaymentAllocationInput[];
}

const ALLOWED_PAYMENT_METHODS = new Set<PaymentTransferMethod>([
  "CASH",
  "MOBILE_MONEY",
  "BANK_TRANSFER",
  "OTHER",
]);

function normalizeIdempotencyKey(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new ServiceError("idempotency_key is required", 400);
  }
  const trimmed = raw.trim();
  if (trimmed.length > 64) {
    throw new ServiceError(
      "idempotency_key must not exceed 64 characters",
      400,
    );
  }
  return trimmed;
}

function parsePositiveMoney(raw: string | number, fieldName: string): string {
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
  return formatMoney(dec);
}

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

export async function getPaymentWithAllocations(
  paymentId: number,
  transaction?: Transaction,
): Promise<{
  payment: CustomerPayment;
  allocations: CustomerPaymentAllocation[];
}> {
  const payment = await CustomerPayment.findByPk(paymentId, { transaction });
  if (!payment) {
    throw new ServiceError("Customer payment not found", 404);
  }

  const allocations = await CustomerPaymentAllocation.findAll({
    where: { customer_payment_id: payment.id },
    order: [["id", "ASC"]],
    transaction,
  });

  return { payment, allocations };
}

export async function recordCustomerPayment(
  input: RecordCustomerPaymentInput,
  userId: number,
): Promise<{
  payment: CustomerPayment;
  allocations: CustomerPaymentAllocation[];
  idempotentReplay: boolean;
}> {
  const actorId = assertValidAuthenticatedUserId(userId);
  const idempotencyKey = normalizeIdempotencyKey(input.idempotency_key);

  if (!Number.isInteger(input.customer_id) || input.customer_id <= 0) {
    throw new ServiceError("Valid customer_id is required", 400);
  }
  if (
    !Number.isInteger(input.received_workday_id) ||
    input.received_workday_id <= 0
  ) {
    throw new ServiceError("Valid received_workday_id is required", 400);
  }
  if (!ALLOWED_PAYMENT_METHODS.has(input.payment_method)) {
    throw new ServiceError("Invalid payment_method", 400);
  }

  const paymentAmount = parsePositiveMoney(input.amount, "amount");
  const referenceNote = normalizeReferenceNote(input.reference_note);
  const receivedAt = input.received_at ?? new Date();

  if (!Array.isArray(input.allocations) || input.allocations.length === 0) {
    throw new ServiceError(
      "At least one allocation is required; partial or unallocated payments are not allowed",
      400,
    );
  }

  const normalizedAllocations: Array<{
    allocation_type: PaymentAllocationType;
    sale_id: number | null;
    personal_contribution_id: number | null;
    allocated_amount: string;
  }> = input.allocations.map((alloc, idx) => {
    const allocAmount = parsePositiveMoney(
      alloc.allocated_amount,
      `allocations[${idx}].allocated_amount`,
    );

    if (alloc.allocation_type === "SALE_UNCOVERED") {
      const hasSale =
        typeof alloc.sale_id === "number" &&
        Number.isInteger(alloc.sale_id) &&
        alloc.sale_id > 0;
      const hasContribution =
        alloc.personal_contribution_id !== undefined &&
        alloc.personal_contribution_id !== null;

      if (!hasSale || hasContribution) {
        throw new ServiceError(
          `allocations[${idx}] with SALE_UNCOVERED must specify sale_id and must not specify personal_contribution_id`,
          400,
        );
      }

      return {
        allocation_type: "SALE_UNCOVERED",
        sale_id: alloc.sale_id!,
        personal_contribution_id: null,
        allocated_amount: allocAmount,
      };
    }

    if (alloc.allocation_type === "PERSONAL_CONTRIBUTION_RECOVERY") {
      const hasContribution =
        typeof alloc.personal_contribution_id === "number" &&
        Number.isInteger(alloc.personal_contribution_id) &&
        alloc.personal_contribution_id > 0;
      const hasSale = alloc.sale_id !== undefined && alloc.sale_id !== null;

      if (!hasContribution || hasSale) {
        throw new ServiceError(
          `allocations[${idx}] with PERSONAL_CONTRIBUTION_RECOVERY must specify personal_contribution_id and must not specify sale_id`,
          400,
        );
      }

      return {
        allocation_type: "PERSONAL_CONTRIBUTION_RECOVERY",
        sale_id: null,
        personal_contribution_id: alloc.personal_contribution_id!,
        allocated_amount: allocAmount,
      };
    }

    throw new ServiceError(
      `Invalid allocation_type at allocations[${idx}]`,
      400,
    );
  });

  // Enforce mandatory full allocation: sum(allocations) === payment.amount
  const totalAllocated = formatMoney(
    addDecimals(normalizedAllocations.map((a) => a.allocated_amount)),
  );
  if (totalAllocated !== paymentAmount) {
    throw new ServiceError(
      `Total allocated amount (${totalAllocated}) must equal payment amount (${paymentAmount})`,
      400,
    );
  }

  // Fast idempotency check before acquiring locks
  const preExisting = await CustomerPayment.findOne({
    where: { idempotency_key: idempotencyKey },
  });
  if (preExisting) {
    const existingBundle = await getPaymentWithAllocations(preExisting.id);
    return {
      payment: existingBundle.payment,
      allocations: existingBundle.allocations,
      idempotentReplay: true,
    };
  }

  try {
    return await sequelize.transaction(async (transaction: Transaction) => {
      // Consistent lock order:
      // 1. Received workday (must be OPEN)
      // 2. Customer
      // 3. Sorted target Sale IDs
      // 4. Sorted target PersonalContribution IDs
      const receivedWorkday = await DailyWorkday.findByPk(
        input.received_workday_id,
        {
          lock: transaction.LOCK.UPDATE,
          transaction,
        },
      );
      if (!receivedWorkday) {
        throw new ServiceError("Received workday not found", 404);
      }
      if (receivedWorkday.status !== "OPEN") {
        throw new ServiceError(
          "Customer payments can only be recorded against an OPEN workday",
          409,
        );
      }

      const customer = await Customer.findByPk(input.customer_id, {
        lock: transaction.LOCK.UPDATE,
        transaction,
      });
      if (!customer) {
        throw new ServiceError("Customer not found", 404);
      }

      const saleIds = Array.from(
        new Set(
          normalizedAllocations
            .map((a) => a.sale_id)
            .filter((id): id is number => id !== null),
        ),
      ).sort((a, b) => a - b);

      const contributionIds = Array.from(
        new Set(
          normalizedAllocations
            .map((a) => a.personal_contribution_id)
            .filter((id): id is number => id !== null),
        ),
      ).sort((a, b) => a - b);

      const salesById = new Map<number, Sale>();
      for (const sId of saleIds) {
        const sale = await Sale.findByPk(sId, {
          lock: transaction.LOCK.UPDATE,
          transaction,
        });
        if (!sale) {
          throw new ServiceError(`Sale ${sId} not found`, 404);
        }
        if (sale.sale_status !== "RECORDED") {
          throw new ServiceError(
            `Cannot allocate payment to sale ${sId} with status ${sale.sale_status}`,
            409,
          );
        }
        if (sale.customer_id !== customer.id) {
          throw new ServiceError(
            `Payment customer ${customer.id} does not match sale ${sId} customer ${sale.customer_id}`,
            400,
          );
        }
        salesById.set(sId, sale);
      }

      const contributionsById = new Map<number, PersonalContribution>();
      for (const cId of contributionIds) {
        const contribution = await PersonalContribution.findByPk(cId, {
          lock: transaction.LOCK.UPDATE,
          transaction,
        });
        if (!contribution) {
          throw new ServiceError(`Personal contribution ${cId} not found`, 404);
        }
        if (contribution.status !== "ACTIVE") {
          throw new ServiceError(
            `Cannot recover inactive personal contribution ${cId}`,
            409,
          );
        }
        if (contribution.customer_id !== customer.id) {
          throw new ServiceError(
            `Payment customer ${customer.id} does not match personal contribution ${cId} customer ${contribution.customer_id}`,
            400,
          );
        }
        contributionsById.set(cId, contribution);
      }

      // Compute current uncovered amounts on target sales
      const plannedSaleAllocById = new Map<number, string>();
      for (const alloc of normalizedAllocations) {
        if (
          alloc.allocation_type === "SALE_UNCOVERED" &&
          alloc.sale_id !== null
        ) {
          const prev = plannedSaleAllocById.get(alloc.sale_id) ?? "0.00";
          plannedSaleAllocById.set(
            alloc.sale_id,
            formatMoney(addDecimals([prev, alloc.allocated_amount])),
          );
        }
      }

      for (const [sId, requestedSaleAlloc] of plannedSaleAllocById.entries()) {
        const sale = salesById.get(sId)!;
        const [priorAllocations, activeContributions] = await Promise.all([
          CustomerPaymentAllocation.findAll({
            where: {
              sale_id: sId,
              allocation_type: "SALE_UNCOVERED",
            },
            transaction,
          }),
          PersonalContribution.findAll({
            where: {
              sale_id: sId,
              status: "ACTIVE",
            },
            transaction,
          }),
        ]);

        const priorPaid = addDecimals(
          priorAllocations.map((a) => a.allocated_amount),
        );
        const coveredByKenean = addDecimals(
          activeContributions.map((c) => c.contributed_amount),
        );
        const remainingUncovered = subtractDecimal(
          subtractDecimal(sale.total_amount, priorPaid),
          coveredByKenean,
        );

        if (toMoneyDecimal(requestedSaleAlloc).gt(remainingUncovered)) {
          throw new ServiceError(
            `Allocation (${requestedSaleAlloc}) exceeds remaining uncovered balance (${formatMoney(remainingUncovered)}) for sale ${sId}`,
            400,
          );
        }
      }

      // Compute current unrecovered amounts on target personal contributions
      const plannedRecoveryById = new Map<number, string>();
      for (const alloc of normalizedAllocations) {
        if (
          alloc.allocation_type === "PERSONAL_CONTRIBUTION_RECOVERY" &&
          alloc.personal_contribution_id !== null
        ) {
          const prev =
            plannedRecoveryById.get(alloc.personal_contribution_id) ?? "0.00";
          plannedRecoveryById.set(
            alloc.personal_contribution_id,
            formatMoney(addDecimals([prev, alloc.allocated_amount])),
          );
        }
      }

      for (const [cId, requestedRecovery] of plannedRecoveryById.entries()) {
        const contribution = contributionsById.get(cId)!;
        const priorRecoveries = await CustomerPaymentAllocation.findAll({
          where: {
            personal_contribution_id: cId,
            allocation_type: "PERSONAL_CONTRIBUTION_RECOVERY",
          },
          transaction,
        });

        const alreadyRecovered = addDecimals(
          priorRecoveries.map((a) => a.allocated_amount),
        );
        const unrecoveredBalance = subtractDecimal(
          contribution.contributed_amount,
          alreadyRecovered,
        );

        if (toMoneyDecimal(requestedRecovery).gt(unrecoveredBalance)) {
          throw new ServiceError(
            `Recovery allocation (${requestedRecovery}) exceeds unrecovered contribution balance (${formatMoney(unrecoveredBalance)}) for contribution ${cId}`,
            400,
          );
        }
      }

      const payment = await CustomerPayment.create(
        {
          customer_id: customer.id,
          received_workday_id: receivedWorkday.id,
          recorded_by_user_id: actorId,
          idempotency_key: idempotencyKey,
          payment_method: input.payment_method,
          amount: paymentAmount,
          reference_note: referenceNote,
          received_at: receivedAt,
        },
        { transaction },
      );

      const createdAllocations: CustomerPaymentAllocation[] = [];
      for (const alloc of normalizedAllocations) {
        const createdAlloc = await CustomerPaymentAllocation.create(
          {
            customer_payment_id: payment.id,
            allocation_type: alloc.allocation_type,
            sale_id: alloc.sale_id,
            personal_contribution_id: alloc.personal_contribution_id,
            allocated_amount: alloc.allocated_amount,
          },
          { transaction },
        );
        createdAllocations.push(createdAlloc);
      }

      await recordAuditLog(
        {
          user_id: actorId,
          entity_type: "customer_payment",
          entity_id: String(payment.id),
          action: "CREATE",
          before_state: null,
          after_state: {
            customer_id: payment.customer_id,
            received_workday_id: payment.received_workday_id,
            recorded_by_user_id: payment.recorded_by_user_id,
            idempotency_key: payment.idempotency_key,
            payment_method: payment.payment_method,
            amount: payment.amount,
            reference_note: payment.reference_note,
            received_at: payment.received_at.toISOString(),
            allocations: createdAllocations.map((a) => ({
              id: a.id,
              allocation_type: a.allocation_type,
              sale_id: a.sale_id,
              personal_contribution_id: a.personal_contribution_id,
              allocated_amount: a.allocated_amount,
            })),
          },
        },
        transaction,
      );

      return {
        payment,
        allocations: createdAllocations,
        idempotentReplay: false,
      };
    });
  } catch (err) {
    if (err instanceof UniqueConstraintError) {
      const existing = await CustomerPayment.findOne({
        where: { idempotency_key: idempotencyKey },
      });
      if (existing) {
        const existingBundle = await getPaymentWithAllocations(existing.id);
        return {
          payment: existingBundle.payment,
          allocations: existingBundle.allocations,
          idempotentReplay: true,
        };
      }
    }
    throw err;
  }
}
