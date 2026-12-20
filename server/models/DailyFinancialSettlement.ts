import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";
import { formatMoney, toMoneyDecimal } from "../services/money.js";

export type DailySettlementStatus = "OPEN" | "SETTLED" | "SHORTAGE_PENALIZED";

export interface DailyFinancialSettlementAttributes {
  id: number;
  workday_id: number;
  settlement_status: DailySettlementStatus;
  financial_deadline_at: Date | null;
  daily_sales_obligation: string;
  customer_payments_received_on_day: string;
  personal_contributions_total: string;
  admin_remittances_total: string;
  company_shortage_amount: string;
  penalty_rate: string;
  penalty_amount: string;
  settled_at: Date | null;
  shortage_resolution_confirmed_at: Date | null;
  shortage_resolution_confirmed_by: number | null;
  shortage_resolution_note: string | null;
  created_at?: Date;
  updated_at?: Date;
}

export type DailyFinancialSettlementCreationAttributes = Optional<
  DailyFinancialSettlementAttributes,
  | "id"
  | "settlement_status"
  | "financial_deadline_at"
  | "daily_sales_obligation"
  | "customer_payments_received_on_day"
  | "personal_contributions_total"
  | "admin_remittances_total"
  | "company_shortage_amount"
  | "penalty_rate"
  | "penalty_amount"
  | "settled_at"
  | "shortage_resolution_confirmed_at"
  | "shortage_resolution_confirmed_by"
  | "shortage_resolution_note"
  | "created_at"
  | "updated_at"
>;

export class DailyFinancialSettlement
  extends Model<
    DailyFinancialSettlementAttributes,
    DailyFinancialSettlementCreationAttributes
  >
  implements DailyFinancialSettlementAttributes
{
  declare id: number;
  declare workday_id: number;
  declare settlement_status: DailySettlementStatus;
  declare financial_deadline_at: Date | null;
  declare daily_sales_obligation: string;
  declare customer_payments_received_on_day: string;
  declare personal_contributions_total: string;
  declare admin_remittances_total: string;
  declare company_shortage_amount: string;
  declare penalty_rate: string;
  declare penalty_amount: string;
  declare settled_at: Date | null;
  declare shortage_resolution_confirmed_at: Date | null;
  declare shortage_resolution_confirmed_by: number | null;
  declare shortage_resolution_note: string | null;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

DailyFinancialSettlement.init(
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
    },
    workday_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      unique: true,
      references: {
        model: "daily_workdays",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    settlement_status: {
      type: DataTypes.ENUM("OPEN", "SETTLED", "SHORTAGE_PENALIZED"),
      allowNull: false,
      defaultValue: "OPEN",
    },
    financial_deadline_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    daily_sales_obligation: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: "0.00",
    },
    customer_payments_received_on_day: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: "0.00",
    },
    personal_contributions_total: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: "0.00",
    },
    admin_remittances_total: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: "0.00",
    },
    company_shortage_amount: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: "0.00",
      validate: {
        isNonNegativeShortage(value: string) {
          const parsed = Number(formatMoney(value));
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error(
              "company_shortage_amount must be greater than or equal to 0",
            );
          }
        },
      },
    },
    penalty_rate: {
      type: DataTypes.DECIMAL(5, 4),
      allowNull: false,
      defaultValue: "0.1000",
      validate: {
        isNonNegativePenaltyRate(value: string) {
          const parsed = Number(toMoneyDecimal(value).toFixed(4));
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error("penalty_rate must be greater than or equal to 0");
          }
        },
      },
    },
    penalty_amount: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: "0.00",
      validate: {
        isNonNegativePenaltyAmount(value: string) {
          const parsed = Number(formatMoney(value));
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error(
              "penalty_amount must be greater than or equal to 0",
            );
          }
        },
      },
    },
    settled_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    shortage_resolution_confirmed_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    shortage_resolution_confirmed_by: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
      references: {
        model: "users",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    shortage_resolution_note: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  },
  {
    sequelize,
    tableName: "daily_financial_settlements",
    indexes: [
      {
        name: "uq_dfs_workday_id",
        unique: true,
        fields: ["workday_id"],
      },
      {
        name: "idx_dfs_status",
        fields: ["settlement_status"],
      },
    ],
  },
);
