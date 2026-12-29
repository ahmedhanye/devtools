import { resolve } from "node:path";
import { defineConfig } from "drizzle-kit";

const envPath =
  process.env.DEVTOOLS_DB_PATH?.trim() || process.env.DATABASE_URL?.trim();
const url =
  envPath === ":memory:"
    ? ":memory:"
    : envPath
      ? resolve(process.cwd(), envPath)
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
