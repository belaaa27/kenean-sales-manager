import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";
import { toMoneyDecimal } from "../services/money.js";

export interface ProductUnitAttributes {
  id: number;
  product_id: number;
  unit_name: string;
  conversion_factor: string;
  default_price: string;
  is_active: boolean;
  created_at?: Date;
  updated_at?: Date;
}

export type ProductUnitCreationAttributes = Optional<
  ProductUnitAttributes,
  "id" | "is_active" | "created_at" | "updated_at"
>;

export class ProductUnit
  extends Model<ProductUnitAttributes, ProductUnitCreationAttributes>
  implements ProductUnitAttributes
{
  declare id: number;
  declare product_id: number;
  declare unit_name: string;
  declare conversion_factor: string;
  declare default_price: string;
  declare is_active: boolean;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

ProductUnit.init(
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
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
    unit_name: {
      type: DataTypes.STRING(48),
      allowNull: false,
      validate: {
        notEmpty: true,
      },
    },
    conversion_factor: {
      type: DataTypes.DECIMAL(12, 4),
      allowNull: false,
      validate: {
        isPositiveFactor(value: string) {
          const parsed = Number(toMoneyDecimal(value).toFixed(4));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            throw new Error("conversion_factor must be greater than 0");
          }
        },
      },
    },
    default_price: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      validate: {
        isNonNegativePrice(value: string) {
          const parsed = Number(toMoneyDecimal(value).toFixed(2));
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error("default_price must be greater than or equal to 0");
          }
        },
      },
    },
    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true,
    },
  },
  {
    sequelize,
    tableName: "product_units",
    indexes: [
      {
        name: "uq_product_units_product_unit_name",
        unique: true,
        fields: ["product_id", "unit_name"],
      },
      {
        name: "idx_product_units_product_active",
        fields: ["product_id", "is_active"],
      },
    ],
  },
);
