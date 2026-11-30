import { createApp, sequelize } from "./app.js";

function resolveApiPort(): number {
  const rawPort = process.env.API_PORT || process.env.PORT || "3001";
  const parsed = Number(rawPort);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid API port: "${rawPort}"`);
  }
  return parsed;
}

async function startLocalServer(): Promise<void> {
  const port = resolveApiPort();

  await sequelize.authenticate();
  console.log("TiDB Cloud connection authenticated.");

  const app = createApp();
  const server = app.listen(port, () => {
    console.log(`Kenean API server listening on http://localhost:${port}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}. Shutting down API server...`);
    server.close(async (closeErr) => {
      if (closeErr) {
        console.error("Error closing HTTP server:", closeErr);
      }
      try {
        await sequelize.close();
        console.log("Database connection pool closed.");
        process.exit(closeErr ? 1 : 0);
      } catch (dbErr) {
        console.error("Error closing database pool:", dbErr);
        process.exit(1);
      }
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

startLocalServer().catch((err: unknown) => {
  console.error("Failed to start local API server:", err);
  process.exit(1);
});
