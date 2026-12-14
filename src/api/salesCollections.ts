export type PaymentTransferMethod =
  | "CASH"
  | "MOBILE_MONEY"
  | "BANK_TRANSFER"
  | "OTHER";

export type PaymentAllocationType =
  | "SALE_UNCOVERED"
  | "PERSONAL_CONTRIBUTION_RECOVERY";

export type SaleStatus = "RECORDED" | "VOIDED";
export type PersonalContributionStatus = "ACTIVE" | "VOIDED";
export type DailySettlementStatus = "OPEN" | "SETTLED" | "SHORTAGE_PENALIZED";

export interface SaleRecord {
  id: number;
  workday_id: number;
  customer_id: number;
  recorded_by_user_id: number;
  sale_status: SaleStatus;
  total_amount: string;
  notes: string | null;
  recorded_at: string;
  created_at?: string;
  updated_at?: string;
}

export interface SaleItemRecord {
  id: number;
  sale_id: number;
  product_id: number;
  product_unit_id: number | null;
  entered_qty: string;
  conversion_factor: string;
  base_qty_deducted: string;
  unit_price: string;
  line_total: string;
  is_price_override: boolean;
  price_override_reason: string | null;
}

export interface SaleBalanceSummary {
  sale_id: number;
  customer_id: number;
  workday_id: number;
  sale_status: SaleStatus;
  total_amount: string;
  allocated_sale_paid: string;
  active_personal_contributions: string;
  remaining_uncovered_amount: string;
}

export interface CreateSaleItemPayload {
  product_id: number;
  product_unit_id?: number | null;
  entered_qty: string;
  unit_price?: string;
  is_price_override?: boolean;
  price_override_reason?: string | null;
}

export interface CreateSalePayload {
  workday_id: number;
  customer_id: number;
  items: CreateSaleItemPayload[];
  notes?: string | null;
  recorded_at?: string;
}

export interface CustomerPaymentRecord {
  id: number;
  customer_id: number;
  received_workday_id: number;
  recorded_by_user_id: number;
  idempotency_key: string;
  payment_method: PaymentTransferMethod;
  amount: string;
  reference_note: string | null;
  received_at: string;
}

export interface CustomerPaymentAllocationRecord {
  id: number;
  customer_payment_id: number;
  allocation_type: PaymentAllocationType;
  sale_id: number | null;
  personal_contribution_id: number | null;
  allocated_amount: string;
}

export interface PaymentAllocationPayload {
  allocation_type: PaymentAllocationType;
  sale_id?: number | null;
  personal_contribution_id?: number | null;
  allocated_amount: string;
}

export interface RecordCustomerPaymentPayload {
  customer_id: number;
  received_workday_id: number;
  idempotency_key: string;
  payment_method: PaymentTransferMethod;
  amount: string;
  reference_note?: string | null;
  received_at?: string;
  allocations: PaymentAllocationPayload[];
}

export interface PersonalContributionRecord {
  id: number;
  workday_id: number;
  customer_id: number;
  sale_id: number;
  recorded_by_user_id: number;
  status: PersonalContributionStatus;
  contributed_amount: string;
  notes: string | null;
  contributed_at: string;
}

export interface PersonalContributionRecoveryStatus {
  contribution_id: number;
  customer_id: number;
  sale_id: number;
  workday_id: number;
  status: PersonalContributionStatus;
  contributed_amount: string;
  recovered_amount: string;
  unrecovered_amount: string;
}

export interface CustomerDebtSummary {
  customer_id: number;
  total_active_contributed: string;
  total_recovered: string;
  customer_debt_owed_to_kenean: string;
}

export interface AdminRemittanceRecord {
  id: number;
  workday_id: number;
  recorded_by_user_id: number;
  transfer_method: PaymentTransferMethod;
  amount: string;
  reference_note: string | null;
  transferred_at: string;
}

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

export interface DailyFinancialSettlementRecord extends DailyFinancialSummary {
  id: number;
  settlement_status: DailySettlementStatus;
  financial_deadline_at: string | null;
  settled_at: string | null;
}

export class ApiClientError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
  }
}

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

export interface DashboardProductStockItem {
  product_id: number;
  product_name: string;
  base_unit_name: string;
  loaded_base_qty: string;
  sold_base_qty: string;
  approved_losses_base_qty: string;
  approved_gains_base_qty: string;
  net_adjusted_base_qty: string;
  expected_return_base_qty: string;
  reconciliation: {
    physical_return_base_qty: string;
    discrepancy_base_qty: string;
    explanation: string | null;
  } | null;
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
    per_product: DashboardProductStockItem[];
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

export function getDashboardOverview(
  workdayId?: number,
): Promise<{ overview: DashboardOverviewPayload }> {
  const qs =
    workdayId !== undefined
      ? `?workdayId=${encodeURIComponent(String(workdayId))}`
      : "";
  return apiRequest(`/dashboard/overview${qs}`);
}

export function generatePaymentIdempotencyKey(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return `pay_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 48)}`;
  }
  return `pay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 18)}`;
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`/api/v1${path}`, {
    ...init,
    credentials: "include",
    headers,
  });

  const payload = (await response.json().catch(() => null)) as {
    error?: string;
  } | null;

  if (!response.ok) {
    throw new ApiClientError(
      payload?.error || `Request failed with status ${response.status}`,
      response.status,
    );
  }

  return payload as T;
}

export function listSales(filters?: {
  workdayId?: number;
  customerId?: number;
  limit?: number;
}): Promise<{ sales: SaleRecord[] }> {
  const params = new URLSearchParams();
  if (filters?.workdayId !== undefined) {
    params.set("workdayId", String(filters.workdayId));
  }
  if (filters?.customerId !== undefined) {
    params.set("customerId", String(filters.customerId));
  }
  if (filters?.limit !== undefined) {
    params.set("limit", String(filters.limit));
  }
  const qs = params.toString();
  return apiRequest(qs ? `/sales?${qs}` : "/sales");
}

export function createSale(
  payload: CreateSalePayload,
): Promise<{ sale: SaleRecord; items: SaleItemRecord[] }> {
  return apiRequest("/sales", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getSaleBalance(
  saleId: number,
): Promise<{ balance: SaleBalanceSummary }> {
  return apiRequest(`/sales/${saleId}/balance`);
}

export function voidSale(
  saleId: number,
  reason: string,
): Promise<{ sale: SaleRecord }> {
  return apiRequest(`/sales/${saleId}/void`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export function listCustomerPayments(filters?: {
  customerId?: number;
  receivedWorkdayId?: number;
  limit?: number;
}): Promise<{ payments: CustomerPaymentRecord[] }> {
  const params = new URLSearchParams();
  if (filters?.customerId !== undefined) {
    params.set("customerId", String(filters.customerId));
  }
  if (filters?.receivedWorkdayId !== undefined) {
    params.set("receivedWorkdayId", String(filters.receivedWorkdayId));
  }
  if (filters?.limit !== undefined) {
    params.set("limit", String(filters.limit));
  }
  const qs = params.toString();
  return apiRequest(qs ? `/customer-payments?${qs}` : "/customer-payments");
}

export function recordCustomerPayment(
  payload: RecordCustomerPaymentPayload,
): Promise<{
  payment: CustomerPaymentRecord;
  allocations: CustomerPaymentAllocationRecord[];
  idempotent_replay: boolean;
}> {
  return apiRequest("/customer-payments", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getCustomerPayment(paymentId: number): Promise<{
  payment: CustomerPaymentRecord;
  allocations: CustomerPaymentAllocationRecord[];
}> {
  return apiRequest(`/customer-payments/${paymentId}`);
}

export function listPersonalContributions(filters?: {
  customerId?: number;
  workdayId?: number;
  saleId?: number;
  limit?: number;
}): Promise<{ contributions: PersonalContributionRecord[] }> {
  const params = new URLSearchParams();
  if (filters?.customerId !== undefined) {
    params.set("customerId", String(filters.customerId));
  }
  if (filters?.workdayId !== undefined) {
    params.set("workdayId", String(filters.workdayId));
  }
  if (filters?.saleId !== undefined) {
    params.set("saleId", String(filters.saleId));
  }
  if (filters?.limit !== undefined) {
    params.set("limit", String(filters.limit));
  }
  const qs = params.toString();
  return apiRequest(
    qs ? `/personal-contributions?${qs}` : "/personal-contributions",
  );
}

export function recordPersonalContribution(payload: {
  workday_id: number;
  customer_id: number;
  sale_id: number;
  contributed_amount: string;
  notes?: string | null;
  contributed_at?: string;
}): Promise<{ contribution: PersonalContributionRecord }> {
  return apiRequest("/personal-contributions", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function getPersonalContributionRecovery(
  contributionId: number,
): Promise<{ recovery: PersonalContributionRecoveryStatus }> {
  return apiRequest(`/personal-contributions/${contributionId}/recovery`);
}

export function voidPersonalContribution(
  contributionId: number,
  reason: string,
): Promise<{ contribution: PersonalContributionRecord }> {
  return apiRequest(`/personal-contributions/${contributionId}/void`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export function getCustomerDebtToKenean(
  customerId: number,
): Promise<{ debt: CustomerDebtSummary }> {
  return apiRequest(`/customers/${customerId}/debt-to-kenean`);
}

export function recordAdminRemittance(payload: {
  workday_id: number;
  transfer_method: PaymentTransferMethod;
  amount: string;
  reference_note?: string | null;
  transferred_at?: string;
}): Promise<{ remittance: AdminRemittanceRecord }> {
  return apiRequest("/admin-remittances", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function listWorkdayAdminRemittances(workdayId: number): Promise<{
  workday_id: number;
  remittances: AdminRemittanceRecord[];
}> {
  return apiRequest(
    `/admin-remittances?workdayId=${encodeURIComponent(workdayId)}`,
  );
}

export function getDailyFinancialSummary(workdayId: number): Promise<{
  workday_id: number;
  summary: DailyFinancialSummary;
}> {
  return apiRequest(
    `/financial-settlements/summary?workdayId=${encodeURIComponent(workdayId)}`,
  );
}

export function configureWorkdayFinancialDeadline(
  workdayId: number,
  financialDeadlineAt: string,
): Promise<{ settlement: DailyFinancialSettlementRecord }> {
  return apiRequest(`/financial-settlements/${workdayId}/deadline`, {
    method: "POST",
    body: JSON.stringify({ financial_deadline_at: financialDeadlineAt }),
  });
}

export function finalizeWorkdayFinancialSettlement(
  workdayId: number,
  evaluatedAt?: string,
): Promise<{ settlement: DailyFinancialSettlementRecord }> {
  return apiRequest(`/financial-settlements/${workdayId}/finalize`, {
    method: "POST",
    body: JSON.stringify(evaluatedAt ? { evaluated_at: evaluatedAt } : {}),
  });
}
