import { QueryTypes } from "sequelize";
import { sequelize } from "../config/database.js";

interface UserSummaryRow {
  id: number;
  username: string;
  full_name: string;
}

interface BootstrapAuditLogRow {
  id: number;
  user_id: number | null;
  entity_type: string;
  entity_id: string;
  action: string;
}

async function verifyBootstrapOwner(): Promise<void> {
  await sequelize.authenticate();
  console.log("TiDB Cloud connection authenticated.");

  const users = await sequelize.query<UserSummaryRow>(
    "SELECT id, username, full_name FROM users ORDER BY id ASC",
    { type: QueryTypes.SELECT },
  );

  const bootstrapAuditLogs = await sequelize.query<BootstrapAuditLogRow>(
    `SELECT id, user_id, entity_type, entity_id, action
     FROM audit_logs
     WHERE action = 'BOOTSTRAP_CREATE'
     ORDER BY id DESC
     LIMIT 5`,
    { type: QueryTypes.SELECT },
  );

  console.log("\n=== Users ===");
  console.table(users);

  console.log("=== Latest BOOTSTRAP_CREATE Audit Logs ===");
  console.table(bootstrapAuditLogs);
}

verifyBootstrapOwner()
  .catch((err: unknown) => {
    const message =
      err instanceof Error ? err.message : "Unknown verification error";
    console.error(`Verification failed: ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await sequelize.close();
      console.log("Database connection closed.");
    } catch {
      // Ignore close errors during shutdown
    }
  });
