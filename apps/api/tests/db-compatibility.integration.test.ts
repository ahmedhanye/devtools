import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API_ERROR_CODES } from "@devtools/core";
import { DatabaseCompatibilityError } from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import { createApp } from "../src/app";

describe("API database compatibility error mapping (apps/api)", () => {
  it("maps corrupt database errors on GET /api/lighthouse/runs and POST /api/lighthouse/audits to 409 CONFLICT without launching Chromium", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-api-db-err-"));
    try {
      const dbPath = join(tmpDir, "corrupt.db");
      writeFileSync(dbPath, "not-a-sqlite-file");

      let runnerCalled = false;
      const app = createApp({
        env: { DEVTOOLS_DB_PATH: dbPath },
        auditRunner: async () => {
          runnerCalled = true;
          throw new Error("Should not launch Chromium");
        },
      });

      const listRes = await app.request("/api/lighthouse/runs");
      expect(listRes.status).toBe(409);
      const listJson = (await listRes.json()) as {
        error: { code: string; message: string; details?: { kind?: string } };
      };
      expect(listJson.error.code).toBe(API_ERROR_CODES.CONFLICT);
      expect(listJson.error.details?.kind).toBe("corrupt");

      const postRes = await app.request("/api/lighthouse/audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com" }),
      });
      expect(postRes.status).toBe(409);
      expect(runnerCalled).toBe(false);

      await app.shutdown();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("maps locked and daemon_active DatabaseCompatibilityError to 503 SERVICE_UNAVAILABLE", async () => {
    const store = {
      resolveArtifactsDir: () => "/tmp/artifacts",
      listRunsWithTotal: () => {
        throw new DatabaseCompatibilityError(
          "daemon_active",
          "/tmp/devtools.db",
          "Cannot upgrade database while devtools web (PID 12345) is running.",
        );
      },
      ensureReady: () => {
        throw new DatabaseCompatibilityError(
          "locked",
          "/tmp/devtools.db",
          "Database is locked.",
        );
      },
    } as unknown as LighthouseStore;

    const app = createApp({ store });
    try {
      const listRes = await app.request("/api/lighthouse/runs");
      expect(listRes.status).toBe(503);
      const listJson = (await listRes.json()) as {
        error: {
          code: string;
          message: string;
          details?: { kind?: string; remediation?: string };
        };
      };
      expect(listJson.error.code).toBe(API_ERROR_CODES.SERVICE_UNAVAILABLE);
      expect(listJson.error.details?.kind).toBe("daemon_active");
      expect(listJson.error.details?.remediation).toBeTruthy();

      const postRes = await app.request("/api/lighthouse/audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com" }),
      });
      expect(postRes.status).toBe(503);
      const postJson = (await postRes.json()) as {
        error: { code: string; details?: { kind?: string } };
      };
      expect(postJson.error.code).toBe(API_ERROR_CODES.SERVICE_UNAVAILABLE);
      expect(postJson.error.details?.kind).toBe("locked");
    } finally {
      await app.shutdown();
    }
  });
});
