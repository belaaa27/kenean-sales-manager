import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";
import { formatMoney } from "../services/money.js";

export type SaleStatus = "RECORDED" | "VOIDED";

export interface SaleAttributes {
  id: number;
  workday_id: number;
  customer_id: number;
  recorded_by_user_id: number;
  sale_status: SaleStatus;
  total_amount: string;
  notes: string | null;
  recorded_at: Date;
  created_at?: Date;
  updated_at?: Date;
}

export type SaleCreationAttributes = Optional<
  SaleAttributes,
  "id" | "sale_status" | "notes" | "created_at" | "updated_at"
>;

export class Sale
  extends Model<SaleAttributes, SaleCreationAttributes>
  implements SaleAttributes
{
  declare id: number;
  declare workday_id: number;
  declare customer_id: number;
  declare recorded_by_user_id: number;
  declare sale_status: SaleStatus;
  declare total_amount: string;
  declare notes: string | null;
  declare recorded_at: Date;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

Sale.init(
  {
    id: {
      type: DataTypes.BIGINT.UNSIGNED,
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
    customer_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      references: {
        model: "customers",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    recorded_by_user_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      references: {
        model: "users",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    sale_status: {
      type: DataTypes.ENUM("RECORDED", "VOIDED"),
      allowNull: false,
      defaultValue: "RECORDED",
    },
    total_amount: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      validate: {
        isNonNegativeTotal(value: string) {
          const parsed = Number(formatMoney(value));
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error("total_amount must be greater than or equal to 0");
          }
        },
      },
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    recorded_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
  },
  {
    sequelize,
    tableName: "sales",
    indexes: [
      {
        name: "idx_sales_workday_status",
        fields: ["workday_id", "sale_status"],
      },
      {
        name: "idx_sales_customer_id",
        fields: ["customer_id"],
      },
      {
        name: "idx_sales_recorded_by",
        fields: ["recorded_by_user_id"],
      },
    ],
  },
);
