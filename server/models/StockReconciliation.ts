import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";
import { formatQty, subtractDecimal } from "../services/money.js";

export interface StockReconciliationAttributes {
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
  discrepancy_resolution_confirmed_at: Date | null;
  discrepancy_resolution_confirmed_by: number | null;
  discrepancy_resolution_note: string | null;
  created_at?: Date;
  updated_at?: Date;
}

export type StockReconciliationCreationAttributes = Optional<
  StockReconciliationAttributes,
  | "id"
  | "loaded_base_qty"
  | "sold_base_qty"
  | "net_adjusted_base_qty"
  | "explanation"
  | "discrepancy_resolution_confirmed_at"
  | "discrepancy_resolution_confirmed_by"
  | "discrepancy_resolution_note"
  | "created_at"
  | "updated_at"
>;

export class StockReconciliation
  extends Model<
    StockReconciliationAttributes,
    StockReconciliationCreationAttributes
  >
  implements StockReconciliationAttributes
{
  declare id: number;
  declare workday_id: number;
  declare product_id: number;
  declare loaded_base_qty: string;
  declare sold_base_qty: string;
  declare net_adjusted_base_qty: string;
  declare expected_return_base_qty: string;
  declare physical_return_base_qty: string;
  declare discrepancy_base_qty: string;
  declare explanation: string | null;
  declare discrepancy_resolution_confirmed_at: Date | null;
  declare discrepancy_resolution_confirmed_by: number | null;
  declare discrepancy_resolution_note: string | null;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

StockReconciliation.init(
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
    },
    workday_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      references: {
        model: "daily_workdays",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    product_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      references: {
        model: "products",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    loaded_base_qty: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
      defaultValue: "0.000",
    },
    sold_base_qty: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
      defaultValue: "0.000",
    },
    net_adjusted_base_qty: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
      defaultValue: "0.000",
    },
    expected_return_base_qty: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
    },
    physical_return_base_qty: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
      validate: {
        isNonNegativePhysicalReturn(value: string) {
          const parsed = Number(formatQty(value, 3));
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error("physical_return_base_qty cannot be negative");
          }
        },
      },
    },
    discrepancy_base_qty: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
    },
    explanation: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    discrepancy_resolution_confirmed_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    discrepancy_resolution_confirmed_by: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
      references: {
        model: "users",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    discrepancy_resolution_note: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  },
  {
    sequelize,
    tableName: "stock_reconciliations",
    validate: {
      discrepancyConsistencyAndExplanation(this: StockReconciliation) {
        const expectedDiscrepancy = formatQty(
          subtractDecimal(
            this.physical_return_base_qty,
            this.expected_return_base_qty,
          ),
          3,
        );
        const recordedDiscrepancy = formatQty(this.discrepancy_base_qty, 3);
        if (expectedDiscrepancy !== recordedDiscrepancy) {
          throw new Error(
            "discrepancy_base_qty must equal physical_return_base_qty minus expected_return_base_qty",
          );
        }
        if (
          recordedDiscrepancy !== "0.000" &&
          (!this.explanation || !this.explanation.trim())
        ) {
          throw new Error(
            "explanation is required when discrepancy_base_qty is non-zero",
          );
        }
      },
    },
    indexes: [
      {
        name: "uq_stock_reconciliations_workday_product",
        unique: true,
        fields: ["workday_id", "product_id"],
      },
    ],
  },
);
