import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";
import { formatMoney } from "../services/money.js";
import type { PaymentTransferMethod } from "./CustomerPayment.js";

export interface AdminRemittanceAttributes {
  id: number;
  workday_id: number;
  recorded_by_user_id: number;
  transfer_method: PaymentTransferMethod;
  amount: string;
  reference_note: string | null;
  transferred_at: Date;
  created_at?: Date;
  updated_at?: Date;
}

export type AdminRemittanceCreationAttributes = Optional<
  AdminRemittanceAttributes,
  "id" | "reference_note" | "created_at" | "updated_at"
>;

export class AdminRemittance
  extends Model<AdminRemittanceAttributes, AdminRemittanceCreationAttributes>
  implements AdminRemittanceAttributes
{
  declare id: number;
  declare workday_id: number;
  declare recorded_by_user_id: number;
  declare transfer_method: PaymentTransferMethod;
  declare amount: string;
  declare reference_note: string | null;
  declare transferred_at: Date;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

AdminRemittance.init(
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
    transfer_method: {
      type: DataTypes.ENUM("CASH", "MOBILE_MONEY", "BANK_TRANSFER", "OTHER"),
      allowNull: false,
    },
    amount: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      validate: {
        isPositiveRemittanceAmount(value: string) {
          const parsed = Number(formatMoney(value));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            throw new Error("amount must be greater than 0");
          }
        },
      },
    },
    reference_note: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    transferred_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
  },
  {
    sequelize,
    tableName: "admin_remittances",
    indexes: [
      {
        name: "idx_admin_remittances_workday_id",
        fields: ["workday_id"],
      },
      {
        name: "idx_admin_remittances_recorded_by",
        fields: ["recorded_by_user_id"],
      },
    ],
  },
);
