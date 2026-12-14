import { Op } from "sequelize";
import {
  AdminRemittance,
  Customer,
  CustomerPayment,
  CustomerPaymentAllocation,
  DailyFinancialSettlement,
  DailyWorkday,
  PersonalContribution,
  Sale,
  StockMovement,
} from "../models/index.js";
import { ServiceError } from "./catalogService.js";
import { computeDailyFinancialSummary } from "./financialSettlementService.js";
import {
  getWorkdayStockSummary,
  type ProductStockSummary,
} from "./workdayStockService.js";
import {
  addDecimals,
  formatMoney,
  subtractDecimal,
  toMoneyDecimal,
} from "./money.js";

export interface DashboardActivityItem {
  id: string;
  type:
    | "SALE_RECORDED"
    | "CUSTOMER_PAYMENT_RECEIVED"
    | "PERSONAL_CONTRIBUTION_RECORDED"
    | "RECOVERY_PAYMENT_RECEIVED"
    | "ADMIN_REMITTANCE_RECORDED"
    | "STOCK_LOADED"
    | "STOCK_RETURN_RECONCILED";
  title: string;
  detail: string | null;
  amount_etb: string | null;
  quantity_label: string | null;
  occurred_at: string;
  workday_id: number;
}

export interface DashboardOverviewPayload {
  workday: {
    id: number;
    work_date: string;
    status: "OPEN" | "CLOSED";
    opened_at: string | null;
    closed_at: string | null;
    closing_notes: string | null;
  } | null;
  sales: {
    today_recorded_total: string;
    today_recorded_count: number;
    selected_period_recorded_total: string;
    selected_period_recorded_count: number;
    previous_period_recorded_total: string | null;
    previous_period_comparison_available: boolean;
  };
  collections: {
    received_today_total: string;
    selected_period_received_total: string;
    allocated_to_sales_uncovered: string;
    allocated_to_personal_recovery: string;
  };
  receivables: {
    total_unpaid_sale_balances: string;
    customers_with_unpaid_sales_count: number;
    customers_owing_kenean_count: number;
    customer_receivables_supported: boolean;
  };
  personal_contributions: {
    total_active_contributions: string;
    total_recovered_from_customers: string;
    remaining_customer_debt_owed_to_kenean: string;
  };
  settlement: {
    daily_sales_obligation: string;
    admin_remittances_total: string;
    company_shortage_amount: string;
    penalty_rate: string;
    penalty_amount: string;
    settlement_status: "OPEN" | "SETTLED" | "SHORTAGE_PENALIZED" | null;
    financial_deadline_at: string | null;
    settled_at: string | null;
  } | null;
  stock: {
    per_product: ProductStockSummary[];
    reconciled_product_count: number;
    discrepancy_product_count: number;
    has_mixed_units: boolean;
    single_unit_totals: {
      base_unit_name: string;
      loaded_base_qty: string;
      sold_base_qty: string;
      expected_return_base_qty: string;
      recorded_return_base_qty: string;
    } | null;
  };
  recent_activities: DashboardActivityItem[];
}

export async function getDashboardOverview(
  userId: number,
  requestedWorkdayId?: number,
): Promise<DashboardOverviewPayload> {
  if (!Number.isInteger(userId) || userId <= 0) {
    throw new ServiceError("Authentication required", 401);
  }

  let workday: DailyWorkday | null;
  if (requestedWorkdayId !== undefined) {
    workday = await DailyWorkday.findByPk(requestedWorkdayId);
    if (!workday) {
      throw new ServiceError("Workday not found", 404);
    }
  } else {
    workday =
      (await DailyWorkday.findOne({
        where: { status: "OPEN" },
        order: [["work_date", "DESC"]],
      })) ??
      (await DailyWorkday.findOne({
        order: [["work_date", "DESC"]],
      }));
  }

  const allUserSales = await Sale.findAll({
    where: { recorded_by_user_id: userId },
    order: [["id", "DESC"]],
    limit: 200,
  });

  const allUserPayments = await CustomerPayment.findAll({
    where: { recorded_by_user_id: userId },
    order: [["id", "DESC"]],
    limit: 200,
  });

  const allUserContributions = await PersonalContribution.findAll({
    where: { recorded_by_user_id: userId },
    order: [["id", "DESC"]],
    limit: 200,
  });

  const paymentIds = allUserPayments.map((p) => p.id);
  const allocations =
    paymentIds.length > 0
      ? await CustomerPaymentAllocation.findAll({
          where: { customer_payment_id: { [Op.in]: paymentIds } },
        })
      : [];

  const saleAllocBySaleId = new Map<number, string[]>();
  const recoveryAllocByContribId = new Map<number, string[]>();
  let totalSaleAllocatedDec = toMoneyDecimal(0);
  let totalRecoveryAllocatedDec = toMoneyDecimal(0);

  for (const alloc of allocations) {
    const amt = alloc.allocated_amount;
    if (alloc.allocation_type === "SALE_UNCOVERED") {
      totalSaleAllocatedDec = totalSaleAllocatedDec.plus(toMoneyDecimal(amt));
      if (alloc.sale_id != null) {
        const list = saleAllocBySaleId.get(alloc.sale_id) ?? [];
        list.push(amt);
        saleAllocBySaleId.set(alloc.sale_id, list);
      }
    } else if (alloc.allocation_type === "PERSONAL_CONTRIBUTION_RECOVERY") {
      totalRecoveryAllocatedDec = totalRecoveryAllocatedDec.plus(
        toMoneyDecimal(amt),
      );
      if (alloc.personal_contribution_id != null) {
        const list =
          recoveryAllocByContribId.get(alloc.personal_contribution_id) ?? [];
        list.push(amt);
        recoveryAllocByContribId.set(alloc.personal_contribution_id, list);
      }
    }
  }

  const activeContributions = allUserContributions.filter(
    (c) => c.status === "ACTIVE",
  );
  const contribById = new Map(allUserContributions.map((c) => [c.id, c]));
  const activeContribBySaleId = new Map<number, string[]>();

  for (const c of activeContributions) {
    const list = activeContribBySaleId.get(c.sale_id) ?? [];
    list.push(c.contributed_amount);
    activeContribBySaleId.set(c.sale_id, list);
  }

  const totalActiveContributedDec = addDecimals(
    activeContributions.map((c) => c.contributed_amount),
  );

  // Only recovery payments allocated to ACTIVE personal contributions count toward recovery/debt
  const activeRecoveryAmounts: string[] = [];
  for (const [contribId, amts] of recoveryAllocByContribId.entries()) {
    const contrib = contribById.get(contribId);
    if (contrib && contrib.status === "ACTIVE") {
      activeRecoveryAmounts.push(...amts);
    }
  }
  const totalRecoveredDec = addDecimals(activeRecoveryAmounts);
  const rawRemainingDebt = subtractDecimal(
    totalActiveContributedDec,
    totalRecoveredDec,
  );
  const remainingDebtDec = rawRemainingDebt.gt(0)
    ? rawRemainingDebt
    : toMoneyDecimal(0);

  // Unpaid customer sale balances (RECORDED sales only, excluding VOIDED)
  const recordedSales = allUserSales.filter(
    (s) => s.sale_status === "RECORDED",
  );
  let totalUnpaidBalancesDec = toMoneyDecimal(0);
  const customersWithUnpaidSales = new Set<number>();

  for (const sale of recordedSales) {
    const salePaidDec = addDecimals(saleAllocBySaleId.get(sale.id) ?? []);
    const saleContribDec = addDecimals(
      activeContribBySaleId.get(sale.id) ?? [],
    );
    const uncovered = subtractDecimal(
      subtractDecimal(toMoneyDecimal(sale.total_amount), salePaidDec),
      saleContribDec,
    );
    if (uncovered.gt(0)) {
      totalUnpaidBalancesDec = totalUnpaidBalancesDec.plus(uncovered);
      customersWithUnpaidSales.add(sale.customer_id);
    }
  }

  // Customers with remaining personal contribution debt owed to Kenean
  const debtByCustomer = new Map<
    number,
    { contrib: string[]; rec: string[] }
  >();
  for (const c of activeContributions) {
    const entry = debtByCustomer.get(c.customer_id) ?? { contrib: [], rec: [] };
    entry.contrib.push(c.contributed_amount);
    debtByCustomer.set(c.customer_id, entry);
  }
  for (const [contribId, amts] of recoveryAllocByContribId.entries()) {
    const c = contribById.get(contribId);
    if (c && c.status === "ACTIVE") {
      const entry = debtByCustomer.get(c.customer_id) ?? {
        contrib: [],
        rec: [],
      };
      entry.rec.push(...amts);
      debtByCustomer.set(c.customer_id, entry);
    }
  }
  const customersOwingKenean = new Set<number>();
  for (const [custId, entry] of debtByCustomer.entries()) {
    const owed = subtractDecimal(
      addDecimals(entry.contrib),
      addDecimals(entry.rec),
    );
    if (owed.gt(0)) {
      customersOwingKenean.add(custId);
    }
  }

  const activeWorkdayId = workday?.id ?? null;
  const workdaySales = activeWorkdayId
    ? recordedSales.filter((s) => s.workday_id === activeWorkdayId)
    : [];
  const todayRecordedTotalDec = addDecimals(
    workdaySales.map((s) => s.total_amount),
  );

  const workdayPayments = activeWorkdayId
    ? allUserPayments.filter((p) => p.received_workday_id === activeWorkdayId)
    : [];
  const receivedTodayTotalDec = addDecimals(
    workdayPayments.map((p) => p.amount),
  );

  const allPeriodRecordedTotalDec = addDecimals(
    recordedSales.map((s) => s.total_amount),
  );
  const allPeriodReceivedTotalDec = addDecimals(
    allUserPayments.map((p) => p.amount),
  );

  let settlementPayload: DashboardOverviewPayload["settlement"] = null;
  let stockPayload: DashboardOverviewPayload["stock"] = {
    per_product: [],
    reconciled_product_count: 0,
    discrepancy_product_count: 0,
    has_mixed_units: false,
    single_unit_totals: null,
  };
  let workdayRemittances: AdminRemittance[] = [];
  let workdayStockMovements: StockMovement[] = [];

  if (activeWorkdayId !== null) {
    const [summary, settlementRow, perProductStock, remittances, movements] =
      await Promise.all([
        computeDailyFinancialSummary(activeWorkdayId),
        DailyFinancialSettlement.findOne({
          where: { workday_id: activeWorkdayId },
        }),
        getWorkdayStockSummary(activeWorkdayId),
        AdminRemittance.findAll({
          where: { workday_id: activeWorkdayId },
          order: [["id", "DESC"]],
          limit: 50,
        }),
        StockMovement.findAll({
          where: { workday_id: activeWorkdayId },
          order: [["id", "DESC"]],
          limit: 50,
        }),
      ]);

    workdayRemittances = remittances;
    workdayStockMovements = movements;

    settlementPayload = {
      daily_sales_obligation: summary.daily_sales_obligation,
      admin_remittances_total: summary.admin_remittances_total,
      company_shortage_amount: summary.company_shortage_amount,
      penalty_rate: summary.penalty_rate,
      penalty_amount: summary.penalty_amount,
      settlement_status: settlementRow
        ? (settlementRow.settlement_status as
            | "OPEN"
            | "SETTLED"
            | "SHORTAGE_PENALIZED")
        : "OPEN",
      financial_deadline_at: settlementRow?.financial_deadline_at
        ? new Date(settlementRow.financial_deadline_at).toISOString()
        : null,
      settled_at: settlementRow?.settled_at
        ? new Date(settlementRow.settled_at).toISOString()
        : null,
    };

    const distinctUnits = new Set(
      perProductStock.map((p) => p.base_unit_name.trim().toLowerCase()),
    );
    const hasMixedUnits = distinctUnits.size > 1;
    let reconciledCount = 0;
    let discrepancyCount = 0;

    for (const item of perProductStock) {
      if (item.reconciliation) {
        reconciledCount += 1;
        if (item.reconciliation.discrepancy_base_qty !== "0.000") {
          discrepancyCount += 1;
        }
      }
    }

    let singleUnitTotals: DashboardOverviewPayload["stock"]["single_unit_totals"] =
      null;
    if (!hasMixedUnits && perProductStock.length > 0) {
      singleUnitTotals = {
        base_unit_name: perProductStock[0].base_unit_name,
        loaded_base_qty: addDecimals(
          perProductStock.map((p) => p.loaded_base_qty),
        ).toFixed(3),
        sold_base_qty: addDecimals(
          perProductStock.map((p) => p.sold_base_qty),
        ).toFixed(3),
        expected_return_base_qty: addDecimals(
          perProductStock.map((p) => p.expected_return_base_qty),
        ).toFixed(3),
        recorded_return_base_qty: addDecimals(
          perProductStock.map(
            (p) => p.reconciliation?.physical_return_base_qty ?? "0.000",
          ),
        ).toFixed(3),
      };
    }

    stockPayload = {
      per_product: perProductStock,
      reconciled_product_count: reconciledCount,
      discrepancy_product_count: discrepancyCount,
      has_mixed_units: hasMixedUnits,
      single_unit_totals: singleUnitTotals,
    };
  }

  // Recent business activity from real recorded records (no synthetic items)
  const activities: DashboardActivityItem[] = [];

  for (const s of recordedSales.slice(0, 15)) {
    activities.push({
      id: `sale-${s.id}`,
      type: "SALE_RECORDED",
      title: `Sale #${s.id} recorded`,
      detail: s.notes ?? null,
      amount_etb: formatMoney(toMoneyDecimal(s.total_amount)),
      quantity_label: null,
      occurred_at: new Date(s.recorded_at).toISOString(),
      workday_id: s.workday_id,
    });
  }

  for (const p of allUserPayments.slice(0, 15)) {
    activities.push({
      id: `pay-${p.id}`,
      type: "CUSTOMER_PAYMENT_RECEIVED",
      title: `Customer payment #${p.id} received (${p.payment_method})`,
      detail: p.reference_note ?? null,
      amount_etb: formatMoney(toMoneyDecimal(p.amount)),
      quantity_label: null,
      occurred_at: new Date(p.received_at).toISOString(),
      workday_id: p.received_workday_id,
    });
  }

  for (const c of allUserContributions.slice(0, 15)) {
    activities.push({
      id: `contrib-${c.id}`,
      type: "PERSONAL_CONTRIBUTION_RECORDED",
      title: `Personal contribution #${c.id} (${c.status})`,
      detail: c.notes ?? `Sale #${c.sale_id}`,
      amount_etb: formatMoney(toMoneyDecimal(c.contributed_amount)),
      quantity_label: null,
      occurred_at: new Date(c.contributed_at).toISOString(),
      workday_id: c.workday_id,
    });
  }

  for (const r of workdayRemittances.slice(0, 15)) {
    activities.push({
      id: `remit-${r.id}`,
      type: "ADMIN_REMITTANCE_RECORDED",
      title: `Admin remittance #${r.id} (${r.transfer_method})`,
      detail: r.reference_note ?? null,
      amount_etb: formatMoney(toMoneyDecimal(r.amount)),
      quantity_label: null,
      occurred_at: new Date(r.transferred_at).toISOString(),
      workday_id: r.workday_id,
    });
  }

  for (const m of workdayStockMovements.slice(0, 15)) {
    activities.push({
      id: `mov-${m.id}`,
      type: "STOCK_LOADED",
      title: `${m.movement_type} (${m.direction})`,
      detail: m.reason ?? null,
      amount_etb: null,
      quantity_label: `${m.base_qty} base qty`,
      occurred_at: new Date(m.recorded_at).toISOString(),
      workday_id: m.workday_id,
    });
  }

  for (const pStock of stockPayload.per_product) {
    if (pStock.reconciliation && activeWorkdayId !== null) {
      activities.push({
        id: `recon-${activeWorkdayId}-${pStock.product_id}`,
        type: "STOCK_RETURN_RECONCILED",
        title: `Physical return reconciled: ${pStock.product_name}`,
        detail:
          pStock.reconciliation.explanation ??
          `Discrepancy: ${pStock.reconciliation.discrepancy_base_qty} ${pStock.base_unit_name}`,
        amount_etb: null,
        quantity_label: `${pStock.reconciliation.physical_return_base_qty} ${pStock.base_unit_name}`,
        occurred_at: new Date(
          pStock.reconciliation.updated_at ??
            pStock.reconciliation.created_at ??
            workday?.opened_at ??
            new Date(),
        ).toISOString(),
        workday_id: activeWorkdayId,
      });
    }
  }

  activities.sort(
    (a, b) =>
      new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime(),
  );

  // Confirm Customer model is imported cleanly if needed later
  void Customer;

  return {
    workday: workday
      ? {
          id: workday.id,
          work_date: workday.work_date,
          status: workday.status as "OPEN" | "CLOSED",
          opened_at: workday.opened_at
            ? new Date(workday.opened_at).toISOString()
            : null,
          closed_at: workday.closed_at
            ? new Date(workday.closed_at).toISOString()
            : null,
          closing_notes: workday.closing_notes ?? null,
        }
      : null,
    sales: {
      today_recorded_total: formatMoney(todayRecordedTotalDec),
      today_recorded_count: workdaySales.length,
      selected_period_recorded_total: formatMoney(allPeriodRecordedTotalDec),
      selected_period_recorded_count: recordedSales.length,
      previous_period_recorded_total: null,
      previous_period_comparison_available: false,
    },
    collections: {
      received_today_total: formatMoney(receivedTodayTotalDec),
      selected_period_received_total: formatMoney(allPeriodReceivedTotalDec),
      allocated_to_sales_uncovered: formatMoney(totalSaleAllocatedDec),
      allocated_to_personal_recovery: formatMoney(totalRecoveryAllocatedDec),
    },
    receivables: {
      total_unpaid_sale_balances: formatMoney(totalUnpaidBalancesDec),
      customers_with_unpaid_sales_count: customersWithUnpaidSales.size,
      customers_owing_kenean_count: customersOwingKenean.size,
      customer_receivables_supported: true,
    },
    personal_contributions: {
      total_active_contributions: formatMoney(totalActiveContributedDec),
      total_recovered_from_customers: formatMoney(totalRecoveredDec),
      remaining_customer_debt_owed_to_kenean: formatMoney(remainingDebtDec),
    },
    settlement: settlementPayload,
    stock: stockPayload,
    recent_activities: activities.slice(0, 20),
  };
}
