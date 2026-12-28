import { Op, Transaction } from "sequelize";
import {
  AdminRemittance,
  AuditLog,
  CustomerPayment,
  CustomerPaymentAllocation,
  DailyFinancialSettlement,
  DailyWorkday,
  PersonalContribution,
  Sale,
  SaleItem,
  StockMovement,
  StockReconciliation,
} from "../models/index.js";
import {
  getBusinessDateString,
  subtractCalendarDays,
} from "../utils/businessDate.js";
import {
  addDecimals,
  formatMoney,
  formatQty,
  subtractDecimal,
  toMoneyDecimal,
} from "./money.js";

export type RetentionClassification =
  | "eligible"
  | "retained"
  | "requiring_review";

export interface RetentionReason {
  code: string;
  severity: "info" | "warning" | "blocker";
  message: string;
  refs?: Record<string, unknown>;
}

export interface WorkdayRecordCounts {
  movements: number;
  reconciliations: number;
  sales: number;
  sale_items: number;
  personal_contributions: number;
  customer_payments: number;
  associated_allocations: number;
  admin_remittances: number;
  settlements: number;
}

export interface CrossWorkdayDependencySummary {
  has_cross_workday_allocations: boolean;
  inbound_payment_ids: number[];
  outbound_payment_ids: number[];
}

export interface WorkdayRetentionAssessment {
  workday_id: number;
  work_date: string;
  status: string;
  closed_at: string | null;
  classification: RetentionClassification;
  reasons: RetentionReason[];
  record_counts: WorkdayRecordCounts;
  resolution_state: {
    settlement_status: string | null;
    shortage_confirmed: boolean;
    unconfirmed_discrepancy_ids: number[];
    missing_reconciliation_product_ids: number[];
    uncovered_sale_ids: number[];
    unrecovered_contribution_ids: number[];
    external_sale_contribution_ids: number[];
  };
  cross_workday: CrossWorkdayDependencySummary;
  associated_audit_log_ids: number[];
}

export interface RetentionEvaluationReport {
  timezone: "Africa/Addis_Ababa";
  boundary: "strict_lt";
  cutoff_work_date: string;
  evaluated_at: string;
  summary: {
    eligible_count: number;
    retained_count: number;
    requiring_review_count: number;
    total_audit_logs_in_scope: number;
  };
  eligible: WorkdayRetentionAssessment[];
  retained: WorkdayRetentionAssessment[];
  requiring_review: WorkdayRetentionAssessment[];
}

export interface EvaluateRetentionOptions {
  asOf?: Date;
  workdayIds?: number[];
  transaction?: Transaction;
  lockWorkdays?: boolean;
}

const AUDIT_BATCH_SIZE = 200;

/**
 * Computes strict cutoff work_date: today (Africa/Addis_Ababa) minus 10 calendar days.
 * Only workdays with work_date < cutoffWorkDate are age-eligible.
 */
export function getStrictRetentionCutoffDate(now: Date = new Date()): string {
  const todayBusinessDate = getBusinessDateString(now);
  return subtractCalendarDays(todayBusinessDate, 10);
}

function hasValidResolutionConfirmation(
  confirmedAt: Date | string | null | undefined,
  confirmedBy: number | null | undefined,
): boolean {
  if (confirmedAt === null || confirmedAt === undefined) {
    return false;
  }
  const parsedDate =
    confirmedAt instanceof Date ? confirmedAt : new Date(confirmedAt);
  if (Number.isNaN(parsedDate.getTime())) {
    return false;
  }
  return (
    typeof confirmedBy === "number" &&
    Number.isSafeInteger(confirmedBy) &&
    confirmedBy > 0
  );
}

function emptyReport(
  cutoffWorkDate: string,
  evaluatedAt: string,
): RetentionEvaluationReport {
  return {
    timezone: "Africa/Addis_Ababa",
    boundary: "strict_lt",
    cutoff_work_date: cutoffWorkDate,
    evaluated_at: evaluatedAt,
    summary: {
      eligible_count: 0,
      retained_count: 0,
      requiring_review_count: 0,
      total_audit_logs_in_scope: 0,
    },
    eligible: [],
    retained: [],
    requiring_review: [],
  };
}

export async function evaluateRetentionWorkdays(
  options: EvaluateRetentionOptions = {},
): Promise<RetentionEvaluationReport> {
  const asOf = options.asOf ?? new Date();
  const cutoffWorkDate = getStrictRetentionCutoffDate(asOf);
  const { transaction, lockWorkdays = false } = options;

  if (options.workdayIds !== undefined) {
    if (options.workdayIds.length === 0) {
      return emptyReport(cutoffWorkDate, asOf.toISOString());
    }
  }

  // Only treat cross-workday links as "internal" when an explicit non-empty
  // selected batch was supplied. Missing/undefined selection never bypasses
  // external dependency checks.
  const selectedBatchSet: Set<number> | null =
    options.workdayIds !== undefined && options.workdayIds.length > 0
      ? new Set<number>(options.workdayIds)
      : null;

  const isInternalToSelectedBatch = (counterpartyWorkdayId: number): boolean =>
    selectedBatchSet !== null && selectedBatchSet.has(counterpartyWorkdayId);

  const whereClause: Record<string, unknown> = {};
  if (options.workdayIds !== undefined) {
    whereClause.id = { [Op.in]: options.workdayIds };
  }

  const workdays = await DailyWorkday.findAll({
    where: whereClause,
    order: [["work_date", "ASC"]],
    lock: lockWorkdays && transaction ? transaction.LOCK.UPDATE : undefined,
    transaction,
  });

  if (workdays.length === 0) {
    return emptyReport(cutoffWorkDate, asOf.toISOString());
  }

  const workdayIds = workdays.map((w) => w.id);
  const workdayIdSet = new Set(workdayIds);

  // Batch-load workday-scoped operational records
  const [
    movements,
    reconciliations,
    settlements,
    sales,
    workdayContributions,
    payments,
    remittances,
  ] = await Promise.all([
    StockMovement.findAll({ where: { workday_id: workdayIds }, transaction }),
    StockReconciliation.findAll({
      where: { workday_id: workdayIds },
      transaction,
    }),
    DailyFinancialSettlement.findAll({
      where: { workday_id: workdayIds },
      transaction,
    }),
    Sale.findAll({ where: { workday_id: workdayIds }, transaction }),
    PersonalContribution.findAll({
      where: { workday_id: workdayIds },
      transaction,
    }),
    CustomerPayment.findAll({
      where: { received_workday_id: workdayIds },
      transaction,
    }),
    AdminRemittance.findAll({ where: { workday_id: workdayIds }, transaction }),
  ]);

  const saleIds = sales.map((s) => s.id);

  // Fetch contributions in ANY status linked to evaluated sales for FK/dependency checks
  const saleLinkedContributions =
    saleIds.length > 0
      ? await PersonalContribution.findAll({
          where: { sale_id: saleIds },
          transaction,
        })
      : [];

  const contributionsById = new Map<number, PersonalContribution>();
  for (const c of workdayContributions) {
    contributionsById.set(c.id, c);
  }
  for (const c of saleLinkedContributions) {
    contributionsById.set(c.id, c);
  }
  const allContributions = Array.from(contributionsById.values());
  const contributionIds = allContributions.map((c) => c.id);
  const paymentIds = payments.map((p) => p.id);

  const [
    saleItems,
    allocationsBySale,
    allocationsByContribution,
    allocationsByPayment,
  ] = await Promise.all([
    saleIds.length > 0
      ? SaleItem.findAll({
          where: { sale_id: saleIds },
          attributes: ["id", "sale_id"],
          transaction,
        })
      : Promise.resolve([]),
    saleIds.length > 0
      ? CustomerPaymentAllocation.findAll({
          where: { sale_id: saleIds },
          transaction,
        })
      : Promise.resolve([]),
    contributionIds.length > 0
      ? CustomerPaymentAllocation.findAll({
          where: { personal_contribution_id: contributionIds },
          transaction,
        })
      : Promise.resolve([]),
    paymentIds.length > 0
      ? CustomerPaymentAllocation.findAll({
          where: { customer_payment_id: paymentIds },
          transaction,
        })
      : Promise.resolve([]),
  ]);

  // Index records by workday / parent ID
  const movementsByWd = new Map<number, StockMovement[]>();
  const reconsByWd = new Map<number, StockReconciliation[]>();
  const settlementByWd = new Map<number, DailyFinancialSettlement>();
  const salesByWd = new Map<number, Sale[]>();
  const saleItemsBySale = new Map<number, number[]>();
  const ownedContribsByWd = new Map<number, PersonalContribution[]>();
  const activeContribsBySale = new Map<number, PersonalContribution[]>();
  const allContribsBySale = new Map<number, PersonalContribution[]>();
  const paymentsByWd = new Map<number, CustomerPayment[]>();
  const remittancesByWd = new Map<number, AdminRemittance[]>();

  const saleWorkdayMap = new Map<number, number>();
  const contribWorkdayMap = new Map<number, number>();
  const paymentWorkdayMap = new Map<number, number>();

  for (const m of movements) {
    const list = movementsByWd.get(m.workday_id) ?? [];
    list.push(m);
    movementsByWd.set(m.workday_id, list);
  }
  for (const r of reconciliations) {
    const list = reconsByWd.get(r.workday_id) ?? [];
    list.push(r);
    reconsByWd.set(r.workday_id, list);
  }
  for (const st of settlements) {
    settlementByWd.set(st.workday_id, st);
  }
  for (const s of sales) {
    saleWorkdayMap.set(s.id, s.workday_id);
    const list = salesByWd.get(s.workday_id) ?? [];
    list.push(s);
    salesByWd.set(s.workday_id, list);
  }
  for (const si of saleItems) {
    const list = saleItemsBySale.get(si.sale_id) ?? [];
    list.push(si.id);
    saleItemsBySale.set(si.sale_id, list);
  }
  for (const c of allContributions) {
    contribWorkdayMap.set(c.id, c.workday_id);

    // Only count contributions owned by the evaluated workday in record_counts
    if (workdayIdSet.has(c.workday_id)) {
      const wdList = ownedContribsByWd.get(c.workday_id) ?? [];
      wdList.push(c);
      ownedContribsByWd.set(c.workday_id, wdList);
    }

    const allList = allContribsBySale.get(c.sale_id) ?? [];
    allList.push(c);
    allContribsBySale.set(c.sale_id, allList);

    if (c.status === "ACTIVE") {
      const activeList = activeContribsBySale.get(c.sale_id) ?? [];
      activeList.push(c);
      activeContribsBySale.set(c.sale_id, activeList);
    }
  }
  for (const p of payments) {
    paymentWorkdayMap.set(p.id, p.received_workday_id);
    const list = paymentsByWd.get(p.received_workday_id) ?? [];
    list.push(p);
    paymentsByWd.set(p.received_workday_id, list);
  }
  for (const rm of remittances) {
    const list = remittancesByWd.get(rm.workday_id) ?? [];
    list.push(rm);
    remittancesByWd.set(rm.workday_id, list);
  }

  // Deduplicate allocations
  const uniqueAllocations = new Map<number, CustomerPaymentAllocation>();
  for (const a of [
    ...allocationsBySale,
    ...allocationsByContribution,
    ...allocationsByPayment,
  ]) {
    uniqueAllocations.set(a.id, a);
  }

  const allocsBySale = new Map<number, CustomerPaymentAllocation[]>();
  const allocsByContrib = new Map<number, CustomerPaymentAllocation[]>();
  const allocsByPayment = new Map<number, CustomerPaymentAllocation[]>();

  for (const a of uniqueAllocations.values()) {
    if (a.sale_id !== null) {
      const list = allocsBySale.get(a.sale_id) ?? [];
      list.push(a);
      allocsBySale.set(a.sale_id, list);
    }
    if (a.personal_contribution_id !== null) {
      const list = allocsByContrib.get(a.personal_contribution_id) ?? [];
      list.push(a);
      allocsByContrib.set(a.personal_contribution_id, list);
    }
    const pList = allocsByPayment.get(a.customer_payment_id) ?? [];
    pList.push(a);
    allocsByPayment.set(a.customer_payment_id, pList);
  }

  // Pre-fetch missing cross-workday headers for accurate inbound/outbound detection
  const extraPaymentIds = new Set<number>();
  const extraSaleIds = new Set<number>();
  const extraContribIds = new Set<number>();

  for (const a of uniqueAllocations.values()) {
    if (!paymentWorkdayMap.has(a.customer_payment_id)) {
      extraPaymentIds.add(a.customer_payment_id);
    }
    if (a.sale_id !== null && !saleWorkdayMap.has(a.sale_id)) {
      extraSaleIds.add(a.sale_id);
    }
    if (
      a.personal_contribution_id !== null &&
      !contribWorkdayMap.has(a.personal_contribution_id)
    ) {
      extraContribIds.add(a.personal_contribution_id);
    }
  }

  const [extraPayments, extraSales, extraContribs] = await Promise.all([
    extraPaymentIds.size > 0
      ? CustomerPayment.findAll({
          where: { id: Array.from(extraPaymentIds) },
          attributes: ["id", "received_workday_id"],
          transaction,
        })
      : Promise.resolve([]),
    extraSaleIds.size > 0
      ? Sale.findAll({
          where: { id: Array.from(extraSaleIds) },
          attributes: ["id", "workday_id"],
          transaction,
        })
      : Promise.resolve([]),
    extraContribIds.size > 0
      ? PersonalContribution.findAll({
          where: { id: Array.from(extraContribIds) },
          attributes: ["id", "workday_id"],
          transaction,
        })
      : Promise.resolve([]),
  ]);

  for (const ep of extraPayments) {
    paymentWorkdayMap.set(ep.id, ep.received_workday_id);
  }
  for (const es of extraSales) {
    saleWorkdayMap.set(es.id, es.workday_id);
  }
  for (const ec of extraContribs) {
    contribWorkdayMap.set(ec.id, ec.workday_id);
  }

  // Build scoped audit keys per workday using actual project AuditLog entity_type values
  const workdayAuditKeys = new Map<number, Set<string>>();
  const allAuditFilters: Array<{ entity_type: string; entity_id: string }> = [];
  const seenAuditFilterKeys = new Set<string>();

  const registerAuditEntity = (
    wdId: number,
    entityType: string,
    entityId: string | number,
  ) => {
    const idStr = String(entityId);
    let wdSet = workdayAuditKeys.get(wdId);
    if (!wdSet) {
      wdSet = new Set<string>();
      workdayAuditKeys.set(wdId, wdSet);
    }
    const key = `${entityType}:${idStr}`;
    wdSet.add(key);

    if (!seenAuditFilterKeys.has(key)) {
      seenAuditFilterKeys.add(key);
      allAuditFilters.push({ entity_type: entityType, entity_id: idStr });
    }
  };

  for (const wd of workdays) {
    registerAuditEntity(wd.id, "daily_workday", wd.id);
    const st = settlementByWd.get(wd.id);
    if (st) registerAuditEntity(wd.id, "daily_financial_settlement", st.id);
    for (const m of movementsByWd.get(wd.id) ?? []) {
      registerAuditEntity(wd.id, "stock_movement", m.id);
    }
    for (const r of reconsByWd.get(wd.id) ?? []) {
      registerAuditEntity(wd.id, "stock_reconciliation", r.id);
    }
    for (const s of salesByWd.get(wd.id) ?? []) {
      registerAuditEntity(wd.id, "sale", s.id);
      for (const siId of saleItemsBySale.get(s.id) ?? []) {
        registerAuditEntity(wd.id, "sale_item_price_override", siId);
      }
    }
    for (const c of ownedContribsByWd.get(wd.id) ?? []) {
      registerAuditEntity(wd.id, "personal_contribution", c.id);
    }
    for (const p of paymentsByWd.get(wd.id) ?? []) {
      registerAuditEntity(wd.id, "customer_payment", p.id);
    }
    for (const rm of remittancesByWd.get(wd.id) ?? []) {
      registerAuditEntity(wd.id, "admin_remittance", rm.id);
    }
  }

  // Batched AuditLog lookup across all workdays
  const auditIdsByEntityKey = new Map<string, number[]>();
  for (let i = 0; i < allAuditFilters.length; i += AUDIT_BATCH_SIZE) {
    const chunk = allAuditFilters.slice(i, i + AUDIT_BATCH_SIZE);
    const rows = await AuditLog.findAll({
      where: { [Op.or]: chunk },
      attributes: ["id", "entity_type", "entity_id"],
      order: [["id", "ASC"]],
      transaction,
    });
    for (const row of rows) {
      const key = `${row.entity_type}:${row.entity_id}`;
      const list = auditIdsByEntityKey.get(key) ?? [];
      list.push(row.id);
      auditIdsByEntityKey.set(key, list);
    }
  }

  const eligible: WorkdayRetentionAssessment[] = [];
  const retained: WorkdayRetentionAssessment[] = [];
  const requiring_review: WorkdayRetentionAssessment[] = [];
  // Count each audit log once across every evaluated workday, regardless of
  // whether that workday is eligible, retained, or requiring review.
  const auditLogIdsInScope = new Set<number>();

  for (const wd of workdays) {
    const wdMovements = movementsByWd.get(wd.id) ?? [];
    const wdRecons = reconsByWd.get(wd.id) ?? [];
    const wdSettlement = settlementByWd.get(wd.id) ?? null;
    const wdSales = salesByWd.get(wd.id) ?? [];
    const wdOwnedContribs = ownedContribsByWd.get(wd.id) ?? [];
    const wdPayments = paymentsByWd.get(wd.id) ?? [];
    const wdRemittances = remittancesByWd.get(wd.id) ?? [];

    let wdSaleItemCount = 0;
    const externalSaleContribIds = new Set<number>();
    const dependencyContribsById = new Map<number, PersonalContribution>();
    for (const c of wdOwnedContribs) {
      dependencyContribsById.set(c.id, c);
    }

    for (const s of wdSales) {
      wdSaleItemCount += (saleItemsBySale.get(s.id) ?? []).length;
      for (const c of allContribsBySale.get(s.id) ?? []) {
        dependencyContribsById.set(c.id, c);
        if (
          c.workday_id !== wd.id &&
          !isInternalToSelectedBatch(c.workday_id)
        ) {
          externalSaleContribIds.add(c.id);
        }
      }
    }

    const wdAllocationIds = new Set<number>();
    const externalInboundPaymentIds = new Set<number>();
    const externalOutboundPaymentIds = new Set<number>();

    for (const s of wdSales) {
      for (const a of allocsBySale.get(s.id) ?? []) {
        wdAllocationIds.add(a.id);
        const payWd = paymentWorkdayMap.get(a.customer_payment_id);
        if (
          payWd !== undefined &&
          payWd !== wd.id &&
          !isInternalToSelectedBatch(payWd)
        ) {
          externalInboundPaymentIds.add(a.customer_payment_id);
        }
      }
    }
    for (const c of dependencyContribsById.values()) {
      for (const a of allocsByContrib.get(c.id) ?? []) {
        if (c.workday_id === wd.id) {
          wdAllocationIds.add(a.id);
        }
        const payWd = paymentWorkdayMap.get(a.customer_payment_id);
        if (
          payWd !== undefined &&
          payWd !== wd.id &&
          !isInternalToSelectedBatch(payWd)
        ) {
          externalInboundPaymentIds.add(a.customer_payment_id);
        }
      }
    }
    for (const p of wdPayments) {
      for (const a of allocsByPayment.get(p.id) ?? []) {
        wdAllocationIds.add(a.id);
        if (a.sale_id !== null) {
          const targetWd = saleWorkdayMap.get(a.sale_id);
          if (
            targetWd !== undefined &&
            targetWd !== wd.id &&
            !isInternalToSelectedBatch(targetWd)
          ) {
            externalOutboundPaymentIds.add(p.id);
          }
        }
        if (a.personal_contribution_id !== null) {
          const targetWd = contribWorkdayMap.get(a.personal_contribution_id);
          if (
            targetWd !== undefined &&
            targetWd !== wd.id &&
            !isInternalToSelectedBatch(targetWd)
          ) {
            externalOutboundPaymentIds.add(p.id);
          }
        }
      }
    }

    const reasons: RetentionReason[] = [];
    const isWithinRetentionWindow = wd.work_date >= cutoffWorkDate;
    let hasBlocker = false;

    if (isWithinRetentionWindow) {
      reasons.push({
        code: "WITHIN_RETENTION_WINDOW",
        severity: "info",
        message: `Workday ${wd.work_date} is within the latest 10 calendar days (cutoff: strictly before ${cutoffWorkDate}).`,
      });
    }

    if (wd.status !== "CLOSED") {
      hasBlocker = true;
      reasons.push({
        code: "WORKDAY_NOT_CLOSED",
        severity: "blocker",
        message: `Workday is still ${wd.status}.`,
      });
    }

    // Strict financial settlement & resolution confirmation checks
    const shortageConfirmed = wdSettlement
      ? hasValidResolutionConfirmation(
          wdSettlement.shortage_resolution_confirmed_at,
          wdSettlement.shortage_resolution_confirmed_by,
        )
      : false;

    if (!wdSettlement) {
      hasBlocker = true;
      reasons.push({
        code: "SETTLEMENT_MISSING",
        severity: "blocker",
        message: "Daily financial settlement record is missing.",
      });
    } else if (wdSettlement.settlement_status === "OPEN") {
      hasBlocker = true;
      reasons.push({
        code: "SETTLEMENT_UNFINALIZED",
        severity: "blocker",
        message: "Daily financial settlement has not been finalized.",
      });
    } else if (wdSettlement.settlement_status === "SETTLED") {
      if (toMoneyDecimal(wdSettlement.company_shortage_amount).gt(0)) {
        hasBlocker = true;
        reasons.push({
          code: "SETTLEMENT_INCONSISTENT",
          severity: "blocker",
          message:
            "Settlement is marked SETTLED despite a positive company shortage.",
          refs: { settlement_id: wdSettlement.id },
        });
      }
    } else if (wdSettlement.settlement_status === "SHORTAGE_PENALIZED") {
      const hasPositiveShortage = toMoneyDecimal(
        wdSettlement.company_shortage_amount,
      ).gt(0);
      if (!hasPositiveShortage) {
        hasBlocker = true;
        reasons.push({
          code: "SETTLEMENT_INCONSISTENT",
          severity: "blocker",
          message:
            "Settlement is marked SHORTAGE_PENALIZED without a positive company shortage.",
          refs: { settlement_id: wdSettlement.id },
        });
      } else if (!shortageConfirmed) {
        hasBlocker = true;
        reasons.push({
          code: "SHORTAGE_UNCONFIRMED",
          severity: "blocker",
          message: `Financial shortage of ${wdSettlement.company_shortage_amount} lacks valid resolution confirmation (timestamp and confirming user).`,
          refs: { settlement_id: wdSettlement.id },
        });
      }
    } else {
      hasBlocker = true;
      reasons.push({
        code: "SETTLEMENT_STATUS_INVALID",
        severity: "blocker",
        message: `Unrecognized settlement status: ${wdSettlement.settlement_status}.`,
        refs: { settlement_id: wdSettlement.id },
      });
    }

    // Stock reconciliation completeness & discrepancy resolution checks
    const reconciledProductIds = new Set(wdRecons.map((r) => r.product_id));
    const missingReconciliationProductIds = Array.from(
      new Set(
        wdMovements
          .map((m) => m.product_id)
          .filter((pid) => !reconciledProductIds.has(pid)),
      ),
    ).sort((a, b) => a - b);

    if (missingReconciliationProductIds.length > 0) {
      hasBlocker = true;
      reasons.push({
        code: "MISSING_STOCK_RECONCILIATION",
        severity: "blocker",
        message: `Missing stock reconciliation record(s) for ${missingReconciliationProductIds.length} moved product(s).`,
        refs: { product_ids: missingReconciliationProductIds },
      });
    }

    const unconfirmedDiscrepancyIds: number[] = [];
    for (const r of wdRecons) {
      const hasDiscrepancy = formatQty(r.discrepancy_base_qty, 3) !== "0.000";
      const reconConfirmed = hasValidResolutionConfirmation(
        r.discrepancy_resolution_confirmed_at,
        r.discrepancy_resolution_confirmed_by,
      );
      if (hasDiscrepancy && !reconConfirmed) {
        unconfirmedDiscrepancyIds.push(r.id);
      }
    }
    if (unconfirmedDiscrepancyIds.length > 0) {
      hasBlocker = true;
      reasons.push({
        code: "STOCK_DISCREPANCY_UNCONFIRMED",
        severity: "blocker",
        message: `${unconfirmedDiscrepancyIds.length} stock reconciliation discrepancy record(s) lack valid resolution confirmation.`,
        refs: { reconciliation_ids: unconfirmedDiscrepancyIds },
      });
    }

    // Uncovered RECORDED sales (keep ACTIVE-only restriction for sale balance math)
    const uncoveredSaleIds: number[] = [];
    for (const s of wdSales) {
      if (s.sale_status !== "RECORDED") continue;
      const saleAllocs = (allocsBySale.get(s.id) ?? []).filter(
        (a) => a.allocation_type === "SALE_UNCOVERED",
      );
      const activeSaleContribs = activeContribsBySale.get(s.id) ?? [];
      const allocatedPaid = formatMoney(
        addDecimals(saleAllocs.map((a) => a.allocated_amount)),
      );
      const activeContribTotal = formatMoney(
        addDecimals(activeSaleContribs.map((c) => c.contributed_amount)),
      );
      const remaining = subtractDecimal(
        subtractDecimal(s.total_amount, allocatedPaid),
        activeContribTotal,
      );
      if (remaining.gt(0)) {
        uncoveredSaleIds.push(s.id);
      }
    }
    if (uncoveredSaleIds.length > 0) {
      hasBlocker = true;
      reasons.push({
        code: "UNCOVERED_SALES",
        severity: "blocker",
        message: `${uncoveredSaleIds.length} recorded sale(s) still have an uncovered balance.`,
        refs: { sale_ids: uncoveredSaleIds },
      });
    }

    // Unrecovered ACTIVE personal contributions owned by this workday
    const unrecoveredContributionIds: number[] = [];
    for (const c of wdOwnedContribs) {
      if (c.status !== "ACTIVE") continue;
      const recoveryAllocs = (allocsByContrib.get(c.id) ?? []).filter(
        (a) => a.allocation_type === "PERSONAL_CONTRIBUTION_RECOVERY",
      );
      const recovered = formatMoney(
        addDecimals(recoveryAllocs.map((a) => a.allocated_amount)),
      );
      const unrecovered = subtractDecimal(c.contributed_amount, recovered);
      if (unrecovered.gt(0)) {
        unrecoveredContributionIds.push(c.id);
      }
    }
    if (unrecoveredContributionIds.length > 0) {
      hasBlocker = true;
      reasons.push({
        code: "UNRECOVERED_CONTRIBUTIONS",
        severity: "blocker",
        message: `${unrecoveredContributionIds.length} active personal contribution(s) have not been fully recovered.`,
        refs: { personal_contribution_ids: unrecoveredContributionIds },
      });
    }

    // External contributions (any status, including VOIDED) referencing this workday's sales
    // outside the selected batch.
    const sortedExternalContribIds = Array.from(externalSaleContribIds).sort(
      (a, b) => a - b,
    );
    if (sortedExternalContribIds.length > 0) {
      hasBlocker = true;
      reasons.push({
        code: "EXTERNAL_SALE_CONTRIBUTIONS",
        severity: "blocker",
        message: `${sortedExternalContribIds.length} personal contribution(s) from outside the selected workdays reference sales on this workday and must be reviewed before deletion.`,
        refs: { personal_contribution_ids: sortedExternalContribIds },
      });
    }

    // External cross-workday payment allocation dependencies (both directions)
    const hasExternalCrossWorkday =
      externalInboundPaymentIds.size > 0 || externalOutboundPaymentIds.size > 0;
    if (hasExternalCrossWorkday) {
      hasBlocker = true;
      reasons.push({
        code: "CROSS_WORKDAY_ALLOCATIONS",
        severity: "blocker",
        message:
          "Workday has external cross-workday customer payment allocation links outside the selected workdays that must be reviewed before deletion.",
        refs: {
          inbound_payment_ids: Array.from(externalInboundPaymentIds).sort(
            (a, b) => a - b,
          ),
          outbound_payment_ids: Array.from(externalOutboundPaymentIds).sort(
            (a, b) => a - b,
          ),
        },
      });
    }

    const auditIdSet = new Set<number>();
    for (const key of workdayAuditKeys.get(wd.id) ?? []) {
      for (const id of auditIdsByEntityKey.get(key) ?? []) {
        auditIdSet.add(id);
      }
    }
    const associatedAuditLogIds = Array.from(auditIdSet).sort((a, b) => a - b);
    for (const auditLogId of associatedAuditLogIds) {
      auditLogIdsInScope.add(auditLogId);
    }

    let classification: RetentionClassification;
    if (isWithinRetentionWindow) {
      classification = "retained";
    } else if (hasBlocker) {
      classification = "requiring_review";
    } else {
      classification = "eligible";
      reasons.push({
        code: "ELIGIBLE_FOR_CLEANUP",
        severity: "info",
        message:
          "Workday is strictly older than 10 calendar days, closed, financially settled, confirmed where required, and has no external cross-workday dependencies.",
      });
    }

    const assessment: WorkdayRetentionAssessment = {
      workday_id: wd.id,
      work_date: wd.work_date,
      status: wd.status,
      closed_at: wd.closed_at ? wd.closed_at.toISOString() : null,
      classification,
      reasons,
      record_counts: {
        movements: wdMovements.length,
        reconciliations: wdRecons.length,
        sales: wdSales.length,
        sale_items: wdSaleItemCount,
        personal_contributions: wdOwnedContribs.length,
        customer_payments: wdPayments.length,
        associated_allocations: wdAllocationIds.size,
        admin_remittances: wdRemittances.length,
        settlements: wdSettlement ? 1 : 0,
      },
      resolution_state: {
        settlement_status: wdSettlement?.settlement_status ?? null,
        shortage_confirmed: shortageConfirmed,
        unconfirmed_discrepancy_ids: unconfirmedDiscrepancyIds,
        missing_reconciliation_product_ids: missingReconciliationProductIds,
        uncovered_sale_ids: uncoveredSaleIds,
        unrecovered_contribution_ids: unrecoveredContributionIds,
        external_sale_contribution_ids: sortedExternalContribIds,
      },
      cross_workday: {
        has_cross_workday_allocations: hasExternalCrossWorkday,
        inbound_payment_ids: Array.from(externalInboundPaymentIds).sort(
          (a, b) => a - b,
        ),
        outbound_payment_ids: Array.from(externalOutboundPaymentIds).sort(
          (a, b) => a - b,
        ),
      },
      associated_audit_log_ids: associatedAuditLogIds,
    };

    if (classification === "eligible") {
      eligible.push(assessment);
    } else if (classification === "retained") {
      retained.push(assessment);
    } else {
      requiring_review.push(assessment);
    }
  }

  return {
    timezone: "Africa/Addis_Ababa",
    boundary: "strict_lt",
    cutoff_work_date: cutoffWorkDate,
    evaluated_at: asOf.toISOString(),
    summary: {
      eligible_count: eligible.length,
      retained_count: retained.length,
      requiring_review_count: requiring_review.length,
      total_audit_logs_in_scope: auditLogIdsInScope.size,
    },
    eligible,
    retained,
    requiring_review,
  };
}
