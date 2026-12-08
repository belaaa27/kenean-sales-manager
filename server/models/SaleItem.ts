import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";
import { formatMoney, formatQty, toMoneyDecimal } from "../services/money.js";

export interface SaleItemAttributes {
  id: number;
  sale_id: number;
  product_id: number;
  product_unit_id: number | null;
  entered_qty: string;
  conversion_factor: string;
  base_qty_deducted: string;
  unit_price: string;
  line_total: string;
  is_price_override: boolean;
  price_override_reason: string | null;
  created_at?: Date;
  updated_at?: Date;
}

export type SaleItemCreationAttributes = Optional<
  SaleItemAttributes,
  | "id"
  | "product_unit_id"
  | "is_price_override"
  | "price_override_reason"
  | "created_at"
  | "updated_at"
>;

export class SaleItem
  extends Model<SaleItemAttributes, SaleItemCreationAttributes>
  implements SaleItemAttributes
{
  declare id: number;
  declare sale_id: number;
  declare product_id: number;
  declare product_unit_id: number | null;
  declare entered_qty: string;
  declare conversion_factor: string;
  declare base_qty_deducted: string;
  declare unit_price: string;
  declare line_total: string;
  declare is_price_override: boolean;
  declare price_override_reason: string | null;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

SaleItem.init(
  {
    id: {
      type: DataTypes.BIGINT.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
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
    product_unit_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
      references: {
        model: "product_units",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    entered_qty: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
      validate: {
        isPositiveEnteredQty(value: string) {
          const parsed = Number(formatQty(value, 3));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            throw new Error("entered_qty must be greater than 0");
          }
        },
      },
    },
    conversion_factor: {
      type: DataTypes.DECIMAL(12, 4),
      allowNull: false,
      validate: {
        isPositiveConversionFactor(value: string) {
          const parsed = Number(toMoneyDecimal(value).toFixed(4));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            throw new Error("conversion_factor must be greater than 0");
          }
        },
      },
    },
    base_qty_deducted: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
      validate: {
        isPositiveBaseQtyDeducted(value: string) {
          const parsed = Number(formatQty(value, 3));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            throw new Error("base_qty_deducted must be greater than 0");
          }
        },
      },
    },
    unit_price: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      validate: {
        isNonNegativeUnitPrice(value: string) {
          const parsed = Number(formatMoney(value));
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error("unit_price must be greater than or equal to 0");
          }
        },
      },
    },
    line_total: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      validate: {
        isNonNegativeLineTotal(value: string) {
          const parsed = Number(formatMoney(value));
          if (!Number.isFinite(parsed) || parsed < 0) {
            throw new Error("line_total must be greater than or equal to 0");
          }
        },
      },
    },
    is_price_override: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    price_override_reason: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  },
  {
    sequelize,
    tableName: "sale_items",
    validate: {
      priceOverrideRule(this: SaleItem) {
        if (
          this.is_price_override &&
          (!this.price_override_reason || !this.price_override_reason.trim())
        ) {
          throw new Error(
            "price_override_reason is required when is_price_override is true",
          );
        }
      },
    },
    indexes: [
      {
        name: "idx_sale_items_sale_id",
        fields: ["sale_id"],
      },
      {
        name: "idx_sale_items_product_id",
        fields: ["product_id"],
      },
      {
        name: "idx_sale_items_product_unit_id",
        fields: ["product_unit_id"],
      },
    ],
  },
);
