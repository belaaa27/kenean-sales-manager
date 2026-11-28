import { Sequelize } from "sequelize";
import mysql2 from "mysql2";

declare global {
  var __sequelizeInstance: Sequelize | undefined;
}

function createSequelize(): Sequelize {
  const host = process.env.DB_HOST!;
  const port = Number(process.env.DB_PORT || 4000);
  const database = process.env.DB_NAME!;
  const username = process.env.DB_USER!;
  const password = process.env.DB_PASSWORD!;
  const useSsl = process.env.DB_SSL !== "false";

  return new Sequelize(database, username, password, {
    host,
    port,
    dialect: "mysql",
    dialectModule: mysql2,
    logging: false,
    // Small pool per serverless function instance to respect TiDB Starter connection limits
    pool: {
      max: Number(process.env.DB_POOL_MAX || 2),
      min: 0,
      acquire: 15000,
      idle: 30000,
      evict: 30000,
    },
    dialectOptions: {
      connectTimeout: 15000,
      ...(useSsl
        ? {
            ssl: {
              minVersion: "TLSv1.2",
              rejectUnauthorized: true,
            },
          }
        : {}),
    },
    define: {
      underscored: true,
      freezeTableName: true,
    },
  });
}

export const sequelize: Sequelize =
  globalThis.__sequelizeInstance ??
  (globalThis.__sequelizeInstance = createSequelize());
