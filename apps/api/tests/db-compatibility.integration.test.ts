import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API_ERROR_CODES } from "@devtools/core";
import {
  BunDbPlatformLayer,
  DatabaseCompatibilityError,
  DatabaseDaemonActiveReason,
  DatabaseLockedReason,
  initializeBaselineSchema,
  resolveEmbeddedMigrations,
} from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import * as Effect from "effect/Effect";

import { createApp } from "../src/app";
import { executeApiRequest } from "./http-test-helper";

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

      const listRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs",
      );
      expect(listRes.status).toBe(409);
      const listJson = (await listRes.json()) as {
        error: { code: string; message: string; details?: { kind?: string } };
      };
      expect(listJson.error.code).toBe(API_ERROR_CODES.CONFLICT);
      expect(listJson.error.details?.kind).toBe("corrupt");

      const postRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: "https://example.com" }),
        },
      );
      expect(postRes.status).toBe(409);
      expect(runnerCalled).toBe(false);

      await app.shutdown();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("maps locked and daemon_active DatabaseCompatibilityError to 503 SERVICE_UNAVAILABLE", async () => {
    const daemonErr = new DatabaseCompatibilityError({
      reason: new DatabaseDaemonActiveReason({
        dbPath: "/tmp/devtools.db",
        daemonPid: 12345,
        description:
          "Cannot upgrade database while devtools web (PID 12345) is running.",
      }),
    });
    const lockedErr = new DatabaseCompatibilityError({
      reason: new DatabaseLockedReason({
        dbPath: "/tmp/devtools.db",
        description: "Database is locked.",
      }),
    });
    const store = {
      resolveArtifactsDir: async () => "/tmp/artifacts",
      listRunsWithTotal: async () => {
        throw daemonErr;
      },
      getRun: async () => {
        throw daemonErr;
      },
      ensureReady: async () => {
        throw lockedErr;
      },
    } as unknown as LighthouseStore;

    const app = createApp({ store });
    try {
      const listRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs",
      );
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

      const getRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/runs/run-123",
      );
      expect(getRes.status).toBe(503);
      const getJson = (await getRes.json()) as {
        error: { code: string; details?: { kind?: string } };
      };
      expect(getJson.error.code).toBe(API_ERROR_CODES.SERVICE_UNAVAILABLE);
      expect(getJson.error.details?.kind).toBe("daemon_active");

      const postRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: "https://example.com" }),
        },
      );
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

  it("maps outdated database reads on GET /api/lighthouse/runs to 409 CONFLICT without mutating or creating backups", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-api-db-outdated-"));
    try {
      const dbPath = join(tmpDir, "outdated.db");
      const raw = new Database(dbPath, { create: true });
      const firstOnly = await resolveEmbeddedMigrations(
        [{ tag: "0000_init", when: 1000 }],
        {
          "0000_init": readFileSync(
            join(import.meta.dir, "../../../packages/db/drizzle/0000_init.sql"),
            "utf8",
          ),
        },
      );
      await Effect.runPromise(
        initializeBaselineSchema(raw, firstOnly).pipe(
          Effect.provide(BunDbPlatformLayer),
        ),
      );
      raw.close(true);

      const app = createApp({ env: { DEVTOOLS_DB_PATH: dbPath } });
      try {
        const listRes = await executeApiRequest(
          app.httpEffect,
          "/api/lighthouse/runs",
        );
        expect(listRes.status).toBe(409);
        const listJson = (await listRes.json()) as {
          error: {
            code: string;
            message: string;
            details?: { kind?: string; remediation?: string };
          };
        };
        expect(listJson.error.code).toBe(API_ERROR_CODES.CONFLICT);
        expect(listJson.error.details?.kind).toBe("outdated");
        expect(listJson.error.details?.remediation).toContain("devtools web");
        expect(existsSync(join(tmpDir, "backups"))).toBe(false);
      } finally {
        await app.shutdown();
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("returns 503 SERVICE_UNAVAILABLE when shutdown races with ensureReady during POST /api/lighthouse/audits", async () => {
    let releaseEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      releaseEntered = resolve;
    });
    let releaseReady!: () => void;
    const readyGate = new Promise<void>((resolve) => {
      releaseReady = resolve;
    });
    const store = {
      resolveArtifactsDir: async () => "/tmp/artifacts",
      ensureReady: async () => {
        releaseEntered();
        await readyGate;
      },
    } as unknown as LighthouseStore;

    const app = createApp({ store });
    const reqPromise = executeApiRequest(
      app.httpEffect,
      "/api/lighthouse/audits",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com" }),
      },
    );
    await entered;
    const shutdownPromise = app.shutdown();
    releaseReady();
    const res = await reqPromise;
    await shutdownPromise;

    expect(res.status).toBe(503);
    const body = (await res.json()) as {
      error: { code: string; message: string };
    };
    expect(body.error.code).toBe(API_ERROR_CODES.SERVICE_UNAVAILABLE);
    expect(body.error.message).toBe("Server is shutting down");
  });
});
