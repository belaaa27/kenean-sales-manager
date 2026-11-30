import * as readline from "node:readline";
import { Writable } from "node:stream";
import bcrypt from "bcryptjs";
import { sequelize } from "../config/database.js";
import { User, recordAuditLog } from "../models/index.js";

const BCRYPT_SALT_ROUNDS = 12;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,64}$/;

/**
 * Prompts for a single line of visible text input from stdin.
 */
function promptVisible(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/**
 * Prompts for a secret line while suppressing echoed characters in the terminal.
 */
function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    let muted = false;

    const mutedOutput = new Writable({
      write(chunk, encoding, callback) {
        if (!muted) {
          process.stdout.write(chunk, encoding);
        }
        callback();
      },
    });

    const rl = readline.createInterface({
      input: process.stdin,
      output: mutedOutput,
      terminal: true,
    });

    rl.question(question, (answer) => {
      muted = false;
      process.stdout.write("\n");
      rl.close();
      resolve(answer);
    });

    muted = true;
  });
}

function validateUsername(username: string): void {
  if (!USERNAME_PATTERN.test(username)) {
    throw new Error(
      "Username must be 3–64 characters and contain only letters, numbers, '.', '_', or '-'.",
    );
  }
}

function validateFullName(fullName: string): void {
  if (fullName.length < 2 || fullName.length > 120) {
    throw new Error("Full name must be between 2 and 120 characters.");
  }
}

function validatePassword(password: string, confirmPassword: string): void {
  if (password !== confirmPassword) {
    throw new Error("Password and password confirmation do not match.");
  }
  if (password.length < 10) {
    throw new Error("Password must be at least 10 characters long.");
  }
  if (
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[0-9]/.test(password)
  ) {
    throw new Error(
      "Password must include at least one uppercase letter, one lowercase letter, and one number.",
    );
  }
}

async function bootstrapOwner(): Promise<void> {
  await sequelize.authenticate();

  const existingUserCount = await User.count();
  if (existingUserCount > 0) {
    console.log(
      `Refused: users table already contains ${existingUserCount} account(s). Bootstrap is disabled once an owner exists.`,
    );
    return;
  }

  console.log("No users found. Initializing first owner account...");

  const username = await promptVisible("Enter owner username: ");
  validateUsername(username);

  const fullName = await promptVisible("Enter owner full name: ");
  validateFullName(fullName);

  const password = await promptHidden("Enter owner password (hidden): ");
  const confirmPassword = await promptHidden(
    "Confirm owner password (hidden): ",
  );
  validatePassword(password, confirmPassword);

  const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);

  const createdUser = await sequelize.transaction(async (transaction) => {
    // Re-check inside transaction to guard against concurrent bootstrap runs
    const countInsideTx = await User.count({ transaction });
    if (countInsideTx > 0) {
      throw new Error(
        `Refused: users table already contains ${countInsideTx} account(s).`,
      );
    }

    const user = await User.create(
      {
        username,
        password_hash: passwordHash,
        full_name: fullName,
      },
      { transaction },
    );

    await recordAuditLog(
      {
        user_id: user.id,
        entity_type: "user",
        entity_id: String(user.id),
        action: "BOOTSTRAP_CREATE",
        before_state: null,
        after_state: {
          username: user.username,
          full_name: user.full_name,
        },
      },
      transaction,
    );

    return user;
  });

  console.log(
    `Success: Initial owner account created (id=${createdUser.id}, username="${createdUser.username}", full_name="${createdUser.full_name}").`,
  );
}

bootstrapOwner()
  .catch((err: unknown) => {
    const message =
      err instanceof Error ? err.message : "Unknown bootstrap error";
    console.error(`Bootstrap failed: ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await sequelize.close();
    } catch {
      // Ignore close errors during shutdown
    }
  });
