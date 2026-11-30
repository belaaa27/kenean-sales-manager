import { QueryTypes } from "sequelize";
import { sequelize } from "../config/database.js";
import { User } from "../models/User.js";

async function diagnose() {
  try {
    await sequelize.authenticate();

    console.log("\n=== Sequelize Model Metadata ===");
    console.log("Model name:", User.name);
    console.log(
      "password_hash attribute exists:",
      Boolean(User.getAttributes().password_hash),
    );
    console.log(
      "password_hash database field:",
      User.getAttributes().password_hash?.field ?? "not explicitly mapped",
    );

    console.log("\n=== Raw Database Check ===");

    const rows = await sequelize.query<{
      id: number;
      username: string;
      has_password_hash: number;
      password_hash_length: number | null;
    }>(
      `SELECT
        id,
        username,
        password_hash IS NOT NULL AS has_password_hash,
        CHAR_LENGTH(password_hash) AS password_hash_length
      FROM users
      WHERE username = 'kenu'`,
      { type: QueryTypes.SELECT },
    );

    console.table(rows);

    console.log("\n=== Sequelize Model Instance Check ===");

    const user = await User.findOne({
      where: { username: "kenu" },
    });

    if (!user) {
      console.log("User.findOne returned null.");
      return;
    }

    console.log({
      id: user.id,
      username: user.username,
      passwordHashPropertyExists: user.password_hash !== undefined,
      passwordHashDataValueExists:
        user.getDataValue("password_hash") !== undefined,
      passwordHashType: typeof user.getDataValue("password_hash"),
      hasOwnPasswordHashProperty: Object.hasOwn(user, "password_hash"),
    });
  } catch (error) {
    console.error("Diagnostic failed:", error);
  } finally {
    await sequelize.close();
    console.log("\nDatabase connection closed.");
  }
}

await diagnose();
