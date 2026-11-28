import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sequelize } from "../config/database.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function runMigrations(): Promise<void> {
  const migrationsDir = path.join(__dirname, "migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const file of files) {
    const sqlPath = path.join(migrationsDir, file);
    const rawSql = fs.readFileSync(sqlPath, "utf8");
    const statements = rawSql
      .split(";")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    console.log(
      `Applying migration: ${file} (${statements.length} statements)`,
    );
    for (const statement of statements) {
      await sequelize.query(statement);
    }
  }

  console.log("All migrations applied successfully.");
  await sequelize.close();
}

runMigrations().catch((err: unknown) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
