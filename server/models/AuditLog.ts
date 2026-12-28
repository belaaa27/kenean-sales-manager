import { DataTypes, Model, type Optional, type Transaction } from "sequelize";
import { sequelize } from "../config/database.js";

export interface AuditLogAttributes {
  id: number;
  user_id: number | null;
  entity_type: string;
  entity_id: string;
  action: string;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  created_at?: Date;
}

export type AuditLogCreationAttributes = Optional<
  AuditLogAttributes,
  "id" | "user_id" | "before_state" | "after_state" | "created_at"
>;

export class AuditLog
  extends Model<AuditLogAttributes, AuditLogCreationAttributes>
  implements AuditLogAttributes
{
  declare id: number;
  declare user_id: number | null;
  declare entity_type: string;
  declare entity_id: string;
  declare action: string;
  declare before_state: Record<string, unknown> | null;
  declare after_state: Record<string, unknown> | null;
  declare readonly created_at: Date;
}

AuditLog.init(
  {
    id: {
      type: DataTypes.BIGINT.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
    },
    user_id: {
      type: DataTypes.INTEGER.UNSIGNED,
      allowNull: true,
      references: {
        model: "users",
        key: "id",
      },
      onDelete: "RESTRICT",
      onUpdate: "RESTRICT",
    },
    entity_type: {
      type: DataTypes.STRING(64),
      allowNull: false,
      validate: {
        notEmpty: true,
      },
    },
    entity_id: {
      type: DataTypes.STRING(64),
      allowNull: false,
      validate: {
        notEmpty: true,
      },
    },
    action: {
      type: DataTypes.STRING(32),
      allowNull: false,
      validate: {
        notEmpty: true,
      },
    },
    before_state: {
      type: DataTypes.JSON,
      allowNull: true,
    },
    after_state: {
      type: DataTypes.JSON,
      allowNull: true,
    },
  },
  {
    sequelize,
    tableName: "audit_logs",
    createdAt: "created_at",
    updatedAt: false,
    indexes: [
      {
        name: "idx_audit_logs_user_id",
        fields: ["user_id"],
      },
      {
        name: "idx_audit_logs_entity",
        fields: ["entity_type", "entity_id"],
      },
    ],
  },
);

export interface RecordAuditLogInput {
  user_id: number | null;
  entity_type: string;
  entity_id: string;
  action: string;
  before_state?: Record<string, unknown> | null;
  after_state?: Record<string, unknown> | null;
}

export async function recordAuditLog(
  input: RecordAuditLogInput,
  transaction?: Transaction,
): Promise<AuditLog> {
  return AuditLog.create(
    {
      user_id: input.user_id,
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      action: input.action,
      before_state: input.before_state ?? null,
      after_state: input.after_state ?? null,
    },
    { transaction },
  );
}
