import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";
import { formatMoney } from "../services/money.js";

export type PersonalContributionStatus = "ACTIVE" | "VOIDED";

export interface PersonalContributionAttributes {
  id: number;
  workday_id: number;
  customer_id: number;
  sale_id: number;
  recorded_by_user_id: number;
  status: PersonalContributionStatus;
  contributed_amount: string;
  notes: string | null;
  contributed_at: Date;
  created_at?: Date;
  updated_at?: Date;
}

export type PersonalContributionCreationAttributes = Optional<
  PersonalContributionAttributes,
  "id" | "status" | "notes" | "created_at" | "updated_at"
>;

export class PersonalContribution
  extends Model<
    PersonalContributionAttributes,
    PersonalContributionCreationAttributes
  >
  implements PersonalContributionAttributes
{
  declare id: number;
  declare workday_id: number;
  declare customer_id: number;
  declare sale_id: number;
  declare recorded_by_user_id: number;
  declare status: PersonalContributionStatus;
  declare contributed_amount: string;
  declare notes: string | null;
  declare contributed_at: Date;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

PersonalContribution.init(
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
    sale_id: {
      type: DataTypes.BIGINT.UNSIGNED,
      allowNull: false,
      references: {
        model: "sales",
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
    status: {
      type: DataTypes.ENUM("ACTIVE", "VOIDED"),
      allowNull: false,
      defaultValue: "ACTIVE",
    },
    contributed_amount: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      validate: {
        isPositiveContribution(value: string) {
          const parsed = Number(formatMoney(value));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            throw new Error("contributed_amount must be greater than 0");
          }
        },
      },
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    contributed_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
  },
  {
    sequelize,
    tableName: "personal_contributions",
    indexes: [
      {
        name: "idx_pc_workday_id",
        fields: ["workday_id"],
      },
      {
        name: "idx_pc_customer_status",
        fields: ["customer_id", "status"],
      },
      {
        name: "idx_pc_sale_id",
        fields: ["sale_id"],
      },
      {
        name: "idx_pc_recorded_by",
        fields: ["recorded_by_user_id"],
      },
    ],
  },
);
