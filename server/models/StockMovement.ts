import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";
import { formatQty } from "../services/money.js";

export type StockMovementType =
  | "MORNING_LOAD"
  | "ADJUSTMENT_DAMAGED"
  | "ADJUSTMENT_LOST"
  | "ADJUSTMENT_OTHER";

export type StockMovementDirection = "IN" | "OUT";

export interface StockMovementAttributes {
  id: number;
  workday_id: number;
  product_id: number;
  product_unit_id: number | null;
  movement_type: StockMovementType;
  direction: StockMovementDirection;
  entered_qty: string;
  base_qty: string;
  reason: string | null;
  recorded_at: Date;
  created_at?: Date;
  updated_at?: Date;
}

export type StockMovementCreationAttributes = Optional<
  StockMovementAttributes,
  "id" | "product_unit_id" | "reason" | "created_at" | "updated_at"
>;

export class StockMovement
  extends Model<StockMovementAttributes, StockMovementCreationAttributes>
  implements StockMovementAttributes
{
  public id!: number;
  public workday_id!: number;
  public product_id!: number;
  public product_unit_id!: number | null;
  public movement_type!: StockMovementType;
  public direction!: StockMovementDirection;
  public entered_qty!: string;
  public base_qty!: string;
  public reason!: string | null;
  public recorded_at!: Date;
  public readonly created_at!: Date;
  public readonly updated_at!: Date;
}

StockMovement.init(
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
    movement_type: {
      type: DataTypes.ENUM(
        "MORNING_LOAD",
        "ADJUSTMENT_DAMAGED",
        "ADJUSTMENT_LOST",
        "ADJUSTMENT_OTHER",
      ),
      allowNull: false,
    },
    direction: {
      type: DataTypes.ENUM("IN", "OUT"),
      allowNull: false,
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
    base_qty: {
      type: DataTypes.DECIMAL(12, 3),
      allowNull: false,
      validate: {
        isPositiveBaseQty(value: string) {
          const parsed = Number(formatQty(value, 3));
          if (!Number.isFinite(parsed) || parsed <= 0) {
            throw new Error("base_qty must be greater than 0");
          }
        },
      },
    },
    reason: {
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
    tableName: "stock_movements",
    validate: {
      consistentMovementRule(this: StockMovement) {
        if (this.movement_type === "MORNING_LOAD" && this.direction !== "IN") {
          throw new Error("MORNING_LOAD must have direction IN");
        }
        if (
          (this.movement_type === "ADJUSTMENT_DAMAGED" ||
            this.movement_type === "ADJUSTMENT_LOST") &&
          this.direction !== "OUT"
        ) {
          throw new Error(`${this.movement_type} must have direction OUT`);
        }
        if (
          this.movement_type !== "MORNING_LOAD" &&
          (!this.reason || !this.reason.trim())
        ) {
          throw new Error(`reason is required for ${this.movement_type}`);
        }
      },
    },
    indexes: [
      {
        name: "idx_stock_movements_workday_product_type",
        fields: ["workday_id", "product_id", "movement_type"],
      },
    ],
  },
);
