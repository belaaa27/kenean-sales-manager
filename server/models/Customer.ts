import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";

export interface CustomerAttributes {
  id: number;
  name: string;
  business_type: string;
  phone: string | null;
  notes: string | null;
  is_active: boolean;
  created_at?: Date;
  updated_at?: Date;
}

export type CustomerCreationAttributes = Optional<
  CustomerAttributes,
  "id" | "phone" | "notes" | "is_active" | "created_at" | "updated_at"
>;

export class Customer
  extends Model<CustomerAttributes, CustomerCreationAttributes>
  implements CustomerAttributes
{
  public id!: number;
  public name!: string;
  public business_type!: string;
  public phone!: string | null;
  public notes!: string | null;
  public is_active!: boolean;
  public readonly created_at!: Date;
  public readonly updated_at!: Date;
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
    business_type: {
      type: DataTypes.STRING(64),
      allowNull: false,
      validate: {
        notEmpty: true,
      },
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
