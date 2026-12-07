import { apiRequest } from "../lib/api";

export type StockMovementType =
  | "MORNING_LOAD"
  | "ADJUSTMENT_DAMAGED"
  | "ADJUSTMENT_LOST"
  | "ADJUSTMENT_OTHER";

export type StockMovementDirection = "IN" | "OUT";

export interface StockMovementProductSummary {
  id: number;
  name: string;
  category?: string;
  base_unit_name: string;
  is_active?: boolean;
}

export interface StockMovementUnitSummary {
  id: number;
  product_id: number;
  unit_name: string;
  conversion_factor: string;
  default_price?: string;
  is_active?: boolean;
}

export interface StockMovement {
  id: number;
  workday_id: number;
  product_id: number;
  product_unit_id: number | null;
  movement_type: StockMovementType;
  direction: StockMovementDirection;
  entered_qty: string;
  base_qty: string;
  reason: string | null;
  recorded_at: string;
  created_at?: string;
  updated_at?: string;
  product?: StockMovementProductSummary;
  productUnit?: StockMovementUnitSummary | null;
}

export interface StockReconciliation {
  id: number;
  workday_id: number;
  product_id: number;
  loaded_base_qty: string;
  sold_base_qty: string;
  net_adjusted_base_qty: string;
  expected_return_base_qty: string;
  physical_return_base_qty: string;
  discrepancy_base_qty: string;
  explanation: string | null;
  created_at?: string;
  updated_at?: string;
}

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

export interface WorkdayReconciliationResponse {
  workday_id: number;
  summary: ProductStockSummary[];
}

export interface RecordStockMovementPayload {
  workday_id: number;
  product_id: number;
  product_unit_id?: number | null;
  movement_type: StockMovementType;
  direction?: StockMovementDirection;
  entered_qty: string;
  reason?: string | null;
}

export interface RecordPhysicalReturnPayload {
  workday_id: number;
  product_id: number;
  product_unit_id?: number | null;
  physical_return_entered_qty: string;
  explanation?: string | null;
}

interface MovementsListResponse {
  movements: StockMovement[];
}

interface MovementSingleResponse {
  movement: StockMovement;
}

interface ReconciliationResponsePayload {
  workday_id: number;
  summary: ProductStockSummary[];
}

interface PhysicalReturnResponse {
  reconciliation: StockReconciliation;
}

const STOCK_BASE_PATH = "/api/v1/stock";

export async function getWorkdayMovements(
  workdayId: number,
): Promise<StockMovement[]> {
  const response = await apiRequest<MovementsListResponse>(
    `${STOCK_BASE_PATH}/movements?workdayId=${encodeURIComponent(String(workdayId))}`,
    {
      method: "GET",
    },
  );
  return Array.isArray(response.movements) ? response.movements : [];
}

export async function getWorkdayReconciliation(
  workdayId: number,
): Promise<WorkdayReconciliationResponse> {
  const response = await apiRequest<ReconciliationResponsePayload>(
    `${STOCK_BASE_PATH}/reconciliation?workdayId=${encodeURIComponent(String(workdayId))}`,
    {
      method: "GET",
    },
  );
  return {
    workday_id: response.workday_id,
    summary: Array.isArray(response.summary) ? response.summary : [],
  };
}

export async function recordStockMovement(
  payload: RecordStockMovementPayload,
): Promise<StockMovement> {
  const response = await apiRequest<MovementSingleResponse>(
    `${STOCK_BASE_PATH}/movements`,
    {
      method: "POST",
      body: payload,
    },
  );
  return response.movement;
}

export async function recordPhysicalReturn(
  payload: RecordPhysicalReturnPayload,
): Promise<StockReconciliation> {
  const response = await apiRequest<PhysicalReturnResponse>(
    `${STOCK_BASE_PATH}/reconciliation/physical-return`,
    {
      method: "POST",
      body: payload,
    },
  );
  return response.reconciliation;
}
