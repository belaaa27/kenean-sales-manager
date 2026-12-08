import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";
import { formatMoney } from "../services/money.js";

export type PaymentTransferMethod =
  | "CASH"
  | "MOBILE_MONEY"
  | "BANK_TRANSFER"
  | "OTHER";

export interface CustomerPaymentAttributes {
  id: number;
  customer_id: number;
  received_workday_id: number;
  recorded_by_user_id: number;
  idempotency_key: string;
  payment_method: PaymentTransferMethod;
  amount: string;
  reference_note: string | null;
  received_at: Date;
  created_at?: Date;
  updated_at?: Date;
}

export type CustomerPaymentCreationAttributes = Optional<
  CustomerPaymentAttributes,
  "id" | "reference_note" | "created_at" | "updated_at"
>;

export class CustomerPayment
  extends Model<CustomerPaymentAttributes, CustomerPaymentCreationAttributes>
  implements CustomerPaymentAttributes
{
  declare id: number;
  declare customer_id: number;
  declare received_workday_id: number;
  declare recorded_by_user_id: number;
  declare idempotency_key: string;
  declare payment_method: PaymentTransferMethod;
  declare amount: string;
  declare reference_note: string | null;
  declare received_at: Date;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

CustomerPayment.init(
  {
    id: {
      type: DataTypes.BIGINT.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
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
    received_workday_id: {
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
    idempotency_key: {
      type: DataTypes.STRING(64),
      allowNull: false,
      unique: true,
      validate: {
        notEmpty: true,
      },
    },
    payment_method: {
      type: DataTypes.ENUM("CASH", "MOBILE_MONEY", "BANK_TRANSFER", "OTHER"),
      allowNull: false,
    },
    amount: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      validate: {
        isPositivePaymentAmount(value: string) {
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
    received_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
  },
  {
    sequelize,
    tableName: "customer_payments",
    indexes: [
      {
        name: "uq_customer_payments_idempotency_key",
        unique: true,
        fields: ["idempotency_key"],
      },
      {
        name: "idx_customer_payments_customer_id",
        fields: ["customer_id"],
      },
      {
        name: "idx_customer_payments_received_workday",
        fields: ["received_workday_id"],
      },
      {
        name: "idx_customer_payments_recorded_by",
        fields: ["recorded_by_user_id"],
      },
    ],
  },
);
