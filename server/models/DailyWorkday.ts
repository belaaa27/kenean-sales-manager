import { DataTypes, Model, type Optional } from "sequelize";
import { sequelize } from "../config/database.js";

export type WorkdayStatus = "OPEN" | "CLOSED";

export interface DailyWorkdayAttributes {
  id: number;
  work_date: string;
  status: WorkdayStatus;
  opened_at: Date;
  closed_at: Date | null;
  closing_notes: string | null;
  created_at?: Date;
  updated_at?: Date;
}

export type DailyWorkdayCreationAttributes = Optional<
  DailyWorkdayAttributes,
  "id" | "status" | "closed_at" | "closing_notes" | "created_at" | "updated_at"
>;

export class DailyWorkday
  extends Model<DailyWorkdayAttributes, DailyWorkdayCreationAttributes>
  implements DailyWorkdayAttributes
{
  declare id: number;
  declare work_date: string;
  declare status: WorkdayStatus;
  declare opened_at: Date;
  declare closed_at: Date | null;
  declare closing_notes: string | null;
  declare readonly created_at: Date;
  declare readonly updated_at: Date;
}

DailyWorkday.init(
  {
    id: {
      type: DataTypes.INTEGER.UNSIGNED,
      autoIncrement: true,
      primaryKey: true,
    },
    work_date: {
      type: DataTypes.DATEONLY,
      allowNull: false,
      unique: true,
      validate: {
        is: /^\d{4}-\d{2}-\d{2}$/,
      },
    },
    status: {
      type: DataTypes.ENUM("OPEN", "CLOSED"),
      allowNull: false,
      defaultValue: "OPEN",
    },
    opened_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    closed_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    closing_notes: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  },
  {
    sequelize,
    tableName: "daily_workdays",
    indexes: [
      {
        name: "idx_daily_workdays_status_work_date",
        fields: ["status", "work_date"],
      },
    ],
  },
);
