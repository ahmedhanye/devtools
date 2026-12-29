import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { defineConfig } from "drizzle-kit";

const envPath =
  process.env.DEVTOOLS_DB_PATH?.trim() || process.env.DATABASE_URL?.trim();
const isTest =
  process.env.NODE_ENV === "test" || process.env.BUN_ENV === "test";
const isProduction = process.env.NODE_ENV === "production";
const url =
  envPath === ":memory:"
    ? ":memory:"
    : envPath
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
