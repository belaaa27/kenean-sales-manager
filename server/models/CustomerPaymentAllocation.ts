import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";
import { formatMoney } from "../services/money.js";

export type PaymentAllocationType =
  | "SALE_UNCOVERED"
  | "PERSONAL_CONTRIBUTION_RECOVERY";

export interface CustomerPaymentAllocationAttributes {
  id: number;
  customer_payment_id: number;
  allocation_type: PaymentAllocationType;
  sale_id: number | null;
  personal_contribution_id: number | null;
  allocated_amount: string;
  created_at?: Date;
  updated_at?: Date;
}

export type CustomerPaymentAllocationCreationAttributes = Optional<
  CustomerPaymentAllocationAttributes,
  "id" | "sale_id" | "personal_contribution_id" | "created_at" | "updated_at"
>;

export class CustomerPaymentAllocation
  extends Model<
    CustomerPaymentAllocationAttributes,
    CustomerPaymentAllocationCreationAttributes
  >
  implements CustomerPaymentAllocationAttributes
{
  declare id: number;
  declare customer_payment_id: number;
  declare allocation_type: PaymentAllocationType;
  declare sale_id: number | null;
  declare personal_contribution_id: number | null;
  declare allocated_amount: string;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

CustomerPaymentAllocation.init(
  {
    id: {
      type: DataTypes.BIGINT.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
    },
    customer_payment_id: {
      type: DataTypes.BIGINT.UNSIGNED,
      allowNull: false,
      references: {
        model: "customer_payments",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    allocation_type: {
      type: DataTypes.ENUM("SALE_UNCOVERED", "PERSONAL_CONTRIBUTION_RECOVERY"),
      allowNull: false,
    },
    sale_id: {
      type: DataTypes.BIGINT.UNSIGNED,
      allowNull: true,
      references: {
        model: "sales",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    personal_contribution_id: {
      type: DataTypes.BIGINT.UNSIGNED,
      allowNull: true,
      references: {
        model: "personal_contributions",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    allocated_amount: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      validate: {
        isPositiveAllocatedAmount(value: string) {
          const parsed = Number(formatMoney(value));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            throw new Error("allocated_amount must be greater than 0");
          }
        },
      },
    },
  },
  {
    sequelize,
    tableName: "customer_payment_allocations",
    validate: {
      exclusiveAllocationTarget(this: CustomerPaymentAllocation) {
        const hasSale = this.sale_id !== null && this.sale_id !== undefined;
        const hasContribution =
          this.personal_contribution_id !== null &&
          this.personal_contribution_id !== undefined;

        if (this.allocation_type === "SALE_UNCOVERED") {
          if (!hasSale || hasContribution) {
            throw new Error(
              "SALE_UNCOVERED allocation requires sale_id and must have null personal_contribution_id",
            );
          }
        } else if (this.allocation_type === "PERSONAL_CONTRIBUTION_RECOVERY") {
          if (!hasContribution || hasSale) {
            throw new Error(
              "PERSONAL_CONTRIBUTION_RECOVERY allocation requires personal_contribution_id and must have null sale_id",
            );
          }
        }
      },
    },
    indexes: [
      {
        name: "idx_cpa_payment_id",
        fields: ["customer_payment_id"],
      },
      {
        name: "idx_cpa_sale_id",
        fields: ["sale_id"],
      },
      {
        name: "idx_cpa_contribution_id",
        fields: ["personal_contribution_id"],
      },
    ],
  },
);
