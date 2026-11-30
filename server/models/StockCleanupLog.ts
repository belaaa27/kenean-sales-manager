import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";

export type StockCleanupStatus = "EXPORTED" | "EXECUTED";

export interface StockCleanupLogAttributes {
  id: number;
  user_id: number;
  confirmation_token_hash: string;
  target_workday_ids: number[];
  cutoff_work_date: string;
  deleted_movements_count: number;
  status: StockCleanupStatus;
  exported_at: Date;
  executed_at: Date | null;
}

export type StockCleanupLogCreationAttributes = Optional<
  StockCleanupLogAttributes,
  "id" | "deleted_movements_count" | "status" | "executed_at"
>;

export class StockCleanupLog
  extends Model<StockCleanupLogAttributes, StockCleanupLogCreationAttributes>
  implements StockCleanupLogAttributes
{
  declare id: number;
  declare user_id: number;
  declare confirmation_token_hash: string;
  declare target_workday_ids: number[];
  declare cutoff_work_date: string;
  declare deleted_movements_count: number;
  declare status: StockCleanupStatus;
  declare exported_at: Date;
  declare executed_at: Date | null;
}

StockCleanupLog.init(
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
    },
    user_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      references: {
        model: "users",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    confirmation_token_hash: {
      type: DataTypes.STRING(64),
      allowNull: false,
      unique: true,
    },
    target_workday_ids: {
      type: DataTypes.JSON,
      allowNull: false,
    },
    cutoff_work_date: {
      type: DataTypes.DATEONLY,
      allowNull: false,
    },
    deleted_movements_count: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: false,
      defaultValue: 0,
    },
    status: {
      type: DataTypes.ENUM("EXPORTED", "EXECUTED"),
      allowNull: false,
      defaultValue: "EXPORTED",
    },
    exported_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    executed_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    sequelize,
    tableName: "stock_cleanup_logs",
    timestamps: false,
    indexes: [
      {
        name: "idx_stock_cleanup_logs_user_status",
        fields: ["user_id", "status"],
      },
    ],
  },
);
