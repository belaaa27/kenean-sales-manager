import express from "express";
import session from "express-session";
import MySQLStoreFactory from "express-mysql-session";
import helmet from "helmet";
import { sequelize } from "./config/database.js";
import authRoutes from "./routes/auth.js";
import healthRoutes from "./routes/health.js";

const MySQLStore = MySQLStoreFactory(
  session as unknown as Parameters<typeof MySQLStoreFactory>[0],
);

export function createApp() {
  const app = express();
  const isProd = process.env.NODE_ENV === "production";

  if (isProd) {
    app.set("trust proxy", 1);
  }

  app.use(helmet());
  app.use(express.json({ limit: "1mb" }));

  const sessionStore = new MySQLStore(
    {
      clearExpired: true,
      checkExpirationInterval: 900000, // 15 min
      expiration: 86400000 * 7, // 7 days
      createDatabaseTable: true,
      schema: {
        tableName: "sessions",
        columnNames: {
          session_id: "sid",
          expires: "expires",
          data: "data",
        },
      },
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (sequelize as unknown as { connectionManager: { pool: any } })
      .connectionManager.pool,
  );

  app.use(
    session({
      name: "kenean.sid",
      secret: process.env.SESSION_SECRET!,
      store: sessionStore,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        secure: isProd,
        sameSite: isProd ? "strict" : "lax",
        maxAge: 86400000 * 7,
      },
    }),
  );

  app.use("/api/v1/health", healthRoutes);
  app.use("/api/v1/auth", authRoutes);

  return app;
}
