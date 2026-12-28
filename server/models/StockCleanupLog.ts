import { DataTypes, Model } from "sequelize";
import type {
  CreationOptional,
  InferAttributes,
  InferCreationAttributes,
} from "sequelize";
import { sequelize } from "../config/database.js";

export type StockCleanupStatus = "EXPORTED" | "EXECUTED";
export type CleanupScope = "STOCK_MOVEMENTS_ONLY" | "RETENTION_WORKDAY";

export class StockCleanupLog extends Model<
  InferAttributes<StockCleanupLog>,
  InferCreationAttributes<StockCleanupLog>
> {
  declare id: CreationOptional<number>;
  declare user_id: number;
  declare cleanup_scope: CreationOptional<CleanupScope>;
  declare confirmation_token_hash: string;
  declare target_workday_ids: number[];
  declare cutoff_work_date: string;
  declare deleted_movements_count: CreationOptional<number>;
  declare snapshot_fingerprint: CreationOptional<string | null>;
  declare status: CreationOptional<StockCleanupStatus>;
  declare exported_at: Date;
  declare acknowledged_at: Date | null;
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
    cleanup_scope: {
      type: DataTypes.STRING(32),
      allowNull: false,
      defaultValue: "STOCK_MOVEMENTS_ONLY",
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
    snapshot_fingerprint: {
      type: DataTypes.CHAR(64),
      allowNull: true,
      defaultValue: null,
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
    acknowledged_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    executed_at: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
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
      {
        name: "idx_stock_cleanup_logs_scope_status",
        fields: ["cleanup_scope", "status"],
      },
    ],
  },
);
