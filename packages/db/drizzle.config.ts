import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { defineConfig } from "drizzle-kit";

const dbPathEnv = process.env.DEVTOOLS_DB_PATH?.trim();
const dbUrlEnv = process.env.DATABASE_URL?.trim();
const envPath =
  dbPathEnv !== undefined && dbPathEnv.length > 0 ? dbPathEnv : dbUrlEnv;
const isTest =
  process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test";
const isProduction = process.env.NODE_ENV === "production";
const url =
  envPath === ":memory:"
    ? ":memory:"
    : envPath !== undefined && envPath.length > 0
      ? resolve(process.cwd(), envPath)
      : isTest
        ? ":memory:"
        : isProduction
          ? join(homedir(), ".devtools", "devtools.db")
          : resolve(import.meta.dir, "../..", ".devtools", "devtools.db");

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/schema/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url,
  },
  strict: true,
  verbose: true,
});
