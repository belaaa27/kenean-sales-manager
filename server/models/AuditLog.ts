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

type AuditLogCreation = Optional<AuditLogAttributes, "id" | "created_at">;

export class AuditLog
  extends Model<AuditLogAttributes, AuditLogCreation>
  implements AuditLogAttributes
{
  public id!: number;
  public user_id!: number | null;
  public entity_type!: string;
  public entity_id!: string;
  public action!: string;
  public before_state!: Record<string, unknown> | null;
  public after_state!: Record<string, unknown> | null;
  public readonly created_at!: Date;
}

AuditLog.init(
  {
    id: {
      type: DataTypes.BIGINT.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
    },
    user_id: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    entity_type: { type: DataTypes.STRING(64), allowNull: false },
    entity_id: { type: DataTypes.STRING(64), allowNull: false },
    action: { type: DataTypes.STRING(32), allowNull: false },
    before_state: { type: DataTypes.JSON, allowNull: true },
    after_state: { type: DataTypes.JSON, allowNull: true },
  },
  { sequelize, tableName: "audit_logs", updatedAt: false },
);

export async function recordAuditLog(
  params: Omit<AuditLogAttributes, "id" | "created_at">,
  transaction?: Transaction,
): Promise<AuditLog> {
  return AuditLog.create(params, { transaction });
}
