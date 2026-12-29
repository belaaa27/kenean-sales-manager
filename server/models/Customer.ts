import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";

export interface CustomerAttributes {
  id: number;
  name: string;
  city: string | null;
  phone: string | null;
  notes: string | null;
  is_active: boolean;
  created_at?: Date;
  updated_at?: Date;
}

export type CustomerCreationAttributes = Optional<
  CustomerAttributes,
  "id" | "city" | "phone" | "notes" | "is_active" | "created_at" | "updated_at"
>;

export class Customer
  extends Model<CustomerAttributes, CustomerCreationAttributes>
  implements CustomerAttributes
{
  declare id: number;
  declare name: string;
  declare city: string | null;
  declare phone: string | null;
  declare notes: string | null;
  declare is_active: boolean;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

Customer.init(
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
    },
    name: {
      type: DataTypes.STRING(150),
      allowNull: false,
      validate: {
        notEmpty: true,
      },
    },
    city: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    phone: {
      type: DataTypes.STRING(32),
      allowNull: true,
    },
    notes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    sequelize,
    tableName: "customers",
    indexes: [
      {
        name: "idx_customers_name",
        fields: ["name"],
      },
      {
        name: "idx_customers_is_active",
        fields: ["is_active"],
      },
    ],
  },
);
