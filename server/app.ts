import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import session from "express-session";
import MySQLStoreFactory from "express-mysql-session";
import mysql2 from "mysql2";
import helmet from "helmet";
import "./models/index.js";
import { sequelize } from "./config/database.js";
import authRoutes from "./routes/auth.js";
import catalogRoutes from "./routes/catalog.js";
import healthRoutes from "./routes/health.js";
import retentionRoutes from "./routes/retention.js";
import stockRoutes from "./routes/stock.js";
import stockCleanupRoutes from "./routes/stockCleanup.js";
import workdaysRoutes from "./routes/workdays.js";
import salesCollectionsRoutes from "./routes/salesCollections.js";
import dashboardRoutes from "./routes/dashboard.js";
import { ServiceError } from "./services/catalogService.js";

const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret || sessionSecret.trim().length < 16) {
  throw new Error(
    "SESSION_SECRET environment variable must be set and at least 16 characters long.",
  );
}

const useSsl = process.env.DB_SSL !== "false";

// Create the session pool directly so mysql2 receives the TLS options.
const sessionPool = mysql2.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 4000),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,

  waitForConnections: true,
  connectionLimit: Number(process.env.DB_POOL_MAX || 2),

  ...(useSsl
    ? {
        ssl: {
          minVersion: "TLSv1.2",
          rejectUnauthorized: true,
        },
      }
    : {}),
});

const MySQLStore = MySQLStoreFactory(session);

const sessionStore = new MySQLStore(
  {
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
  sessionPool,
);

const app = express();

app.set("trust proxy", 1);
app.use(helmet());
app.use(express.json({ limit: "1mb" }));

app.use(
  session({
    name: "kenean.sid",
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 1000 * 60 * 60 * 24 * 7,
    },
  }),
);

app.use("/api/v1/health", healthRoutes);
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1/catalog", catalogRoutes);
app.use("/api/v1/workdays", workdaysRoutes);
app.use("/api/v1/stock", stockRoutes);
app.use("/api/v1/stock-cleanup", stockCleanupRoutes);
app.use("/api/v1/retention", retentionRoutes);
app.use("/api/v1", salesCollectionsRoutes);
app.use("/api/v1/dashboard", dashboardRoutes);

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: "Not found" });
});

app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (res.headersSent) {
    return next(err);
  }

  if (err instanceof ServiceError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }

  if (
    typeof err === "object" &&
    err !== null &&
    "name" in err &&
    (err.name === "SequelizeValidationError" ||
      err.name === "SequelizeUniqueConstraintError")
  ) {
    const message =
      "message" in err && typeof err.message === "string"
        ? err.message
        : "Database validation failed";

    res.status(400).json({ error: message });
    return;
  }

  console.error("Unhandled API error:", err);
  res.status(500).json({ error: "Internal server error" });
});

function createApp() {
  return app;
}

export { app, createApp, sequelize };
export default app;
