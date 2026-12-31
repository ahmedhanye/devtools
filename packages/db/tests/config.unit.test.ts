import { describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as Effect from "effect/Effect";

import {
  BunDbPlatformLayer,
  DatabaseClosedError,
  DatabaseCompatibilityError,
  DatabaseCorruptReason,
  DatabaseDaemonActiveReason,
  DatabaseDivergedReason,
  DatabaseForeignReason,
  DatabaseLockedReason,
  DatabaseNewerReason,
  DatabaseOutdatedReason,
  DatabasePathErrorReason,
  DatabaseUnwritableReason,
  eq,
  integer,
  resolveDatabasePath,
  resolveDatabaseTargetPath,
  sql,
  sqliteTable,
  text,
  type DatabaseService,
  type SyncOnly,
} from "../src";
import { resolveInitialDatabasePath } from "../src/config";
import {
  EMBEDDED_SQL_BY_TAG,
  resolveEmbeddedMigrations,
} from "../src/migrator";

const runDbPath = (
  ...args: Parameters<typeof resolveDatabasePath>
): Promise<string> =>
  Effect.runPromise(
    resolveDatabasePath(...args).pipe(Effect.provide(BunDbPlatformLayer)),
  );

describe("Database Configuration & Path Resolution", () => {
  it("resolves to :memory: when memory: true is passed regardless of env or path", async () => {
    expect(
      await runDbPath({
        memory: true,
        customPath: "/tmp/should-be-ignored.db",
        env: {
          NODE_ENV: "production",
          DEVTOOLS_DB_PATH: "/tmp/also-ignored.db",
        },
      }),
    ).toBe(":memory:");
  });

  it("resolves to :memory: in test environment by default", async () => {
    expect(
      await runDbPath({ env: { NODE_ENV: "test" }, isStandalone: false }),
    ).toBe(":memory:");
    expect(
      await runDbPath({ env: { BUN_ENV: "test" }, isStandalone: false }),
    ).toBe(":memory:");
  });

  it("respects explicit custom path argument", async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), "devtools-test-"));
    const tempDir = join(tempRoot, "nested");
    const tempPath = join(tempDir, "custom.db");
    try {
      const resolved = await runDbPath(tempPath);
      expect(resolved).toBe(tempPath);
      expect(existsSync(tempDir)).toBe(true);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("respects DEVTOOLS_DB_PATH and DATABASE_URL overrides via env seam", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "devtools-env-"));
    const envPath = join(tempDir, "env.db");
    const urlPath = join(tempDir, "url.db");
    try {
      expect(
        await runDbPath({
          customPath: envPath,
          env: {
            DEVTOOLS_DB_PATH: urlPath,
            DATABASE_URL: join(tempDir, "fallback.db"),
          },
          isStandalone: false,
        }),
      ).toBe(envPath);
      expect(
        await runDbPath({
          env: {
            DEVTOOLS_DB_PATH: envPath,
            DATABASE_URL: urlPath,
          },
          isStandalone: false,
        }),
      ).toBe(envPath);
      expect(
        await runDbPath({
          env: { DATABASE_URL: urlPath },
          isStandalone: false,
        }),
      ).toBe(urlPath);
      expect(
        await runDbPath({
          env: { DEVTOOLS_DB_PATH: "rel/local.db" },
          cwd: () => tempDir,
          isStandalone: false,
        }),
      ).toBe(join(tempDir, "rel", "local.db"));
      expect(
        await runDbPath({
          env: { DEVTOOLS_DB_PATH: ":memory:" },
          isStandalone: false,
        }),
      ).toBe(":memory:");
      expect(
        await runDbPath(undefined, {
          NODE_ENV: "production",
        }),
      ).toBe(join(homedir(), ".devtools", "devtools.db"));
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("resolves to in-repo .devtools/devtools.db in development when not standalone", async () => {
    const repoRoot = resolve(import.meta.dir, "../../..");
    const nestedSubdir = join(import.meta.dir, "../src");
    const resolved = await runDbPath({
      env: { NODE_ENV: "development" },
      cwd: () => nestedSubdir,
      isStandalone: false,
    });
    expect(resolved).toBe(join(repoRoot, ".devtools", "devtools.db"));
  });

  it("falls back to cwd when outside a workspace in development", async () => {
    const isolatedDir = mkdtempSync(join(tmpdir(), "devtools-db-isolated-"));
    writeFileSync(join(isolatedDir, "package.json"), "{ bad json");
    try {
      const resolved = await runDbPath({
        env: { NODE_ENV: "development" },
        cwd: () => isolatedDir,
        isStandalone: false,
      });
      expect(resolved).toBe(join(isolatedDir, ".devtools", "devtools.db"));
    } finally {
      rmSync(isolatedDir, { recursive: true, force: true });
    }
  });

  it("defaults compiled standalone binaries and production to ~/.devtools/devtools.db", async () => {
    const expectedProdPath = join(homedir(), ".devtools", "devtools.db");

    expect(
      await runDbPath({
        env: { NODE_ENV: "development" },
        isStandalone: true,
      }),
    ).toBe(expectedProdPath);

    expect(
      await runDbPath({
        env: { NODE_ENV: "production" },
        isStandalone: false,
      }),
    ).toBe(expectedProdPath);
  });

  it("treats empty and whitespace-only DEVTOOLS_DB_PATH and DATABASE_URL as unset fallbacks", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "devtools-empty-env-"));
    const urlPath = join(tempDir, "url.db");
    try {
      expect(
        await runDbPath({
          env: { DEVTOOLS_DB_PATH: "", DATABASE_URL: urlPath },
          isStandalone: false,
        }),
      ).toBe(urlPath);
      expect(
        await runDbPath({
          env: { DEVTOOLS_DB_PATH: "   ", DATABASE_URL: urlPath },
          isStandalone: false,
        }),
      ).toBe(urlPath);
      expect(
        await runDbPath({
          env: {
            DEVTOOLS_DB_PATH: "",
            DATABASE_URL: "   ",
            NODE_ENV: "test",
          },
          isStandalone: false,
        }),
      ).toBe(":memory:");
      expect(
        await runDbPath({
          customPath: "   ",
          env: { NODE_ENV: "test" },
          isStandalone: false,
        }),
      ).toBe(":memory:");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("ignores process.env implicitly and resolves test mode only via explicit env", async () => {
    const repoRoot = resolve(import.meta.dir, "../../..");
    expect(
      await runDbPath({
        env: { NODE_ENV: "test" },
        isStandalone: false,
      }),
    ).toBe(":memory:");
    expect(await resolveDatabaseTargetPath({ env: { NODE_ENV: "test" } })).toBe(
      ":memory:",
    );
    expect(await resolveDatabaseTargetPath({ isStandalone: false })).toBe(
      join(repoRoot, ".devtools", "devtools.db"),
    );
    expect(await resolveDatabaseTargetPath()).toBe(
      join(repoRoot, ".devtools", "devtools.db"),
    );
    expect(
      resolveInitialDatabasePath({
        env: { NODE_ENV: "development" },
        cwd: () => "/tmp/devtools-cwd",
        isStandalone: false,
      }),
    ).toBe("/tmp/devtools-cwd/.devtools/devtools.db");
    expect(
      resolveInitialDatabasePath({
        customPath: "/tmp/explicit.db",
        env: { NODE_ENV: "development" },
      }),
    ).toBe("/tmp/explicit.db");
  });
});

describe("DatabaseCompatibilityError & DatabaseClosedError", () => {
  it("supports typed reason narrowing via Effect.catchReason, catchReasons, and unwrapReason", async () => {
    const cases = [
      {
        reason: new DatabaseOutdatedReason({
          dbPath: "/tmp/a.db",
          pendingCount: 2,
          appliedCount: 1,
          description: "Schema outdated.",
        }),
        expectedKind: "outdated" as const,
      },
      {
        reason: new DatabaseNewerReason({
          dbPath: "/tmp/a.db",
          appliedCount: 4,
          knownCount: 2,
          description: "Schema newer.",
        }),
        expectedKind: "newer" as const,
      },
      {
        reason: new DatabaseForeignReason({
          dbPath: "/tmp/a.db",
          description: "Foreign tables.",
        }),
        expectedKind: "foreign" as const,
      },
      {
        reason: new DatabaseDivergedReason({
          dbPath: "/tmp/a.db",
          appliedCount: 2,
          description: "History diverged.",
        }),
        expectedKind: "diverged" as const,
      },
      {
        reason: new DatabaseCorruptReason({
          dbPath: "/tmp/a.db",
          description: "Corrupt file.",
        }),
        expectedKind: "corrupt" as const,
      },
      {
        reason: new DatabasePathErrorReason({
          dbPath: "/tmp/a.db",
          description: "Invalid path.",
        }),
        expectedKind: "path_error" as const,
      },
      {
        reason: new DatabaseLockedReason({
          dbPath: "/tmp/a.db",
          description: "Locked DB.",
        }),
        expectedKind: "locked" as const,
      },
      {
        reason: new DatabaseUnwritableReason({
          dbPath: "/tmp/a.db",
          description: "Readonly DB.",
        }),
        expectedKind: "unwritable" as const,
      },
      {
        reason: new DatabaseDaemonActiveReason({
          dbPath: "/tmp/a.db",
          daemonPid: 4242,
          description: "Daemon active.",
        }),
        expectedKind: "daemon_active" as const,
      },
    ];

    for (const { reason, expectedKind } of cases) {
      const err = new DatabaseCompatibilityError({ reason });
      expect(err).toBeInstanceOf(Error);
      expect(err).toBeInstanceOf(DatabaseCompatibilityError);
      expect(err.name).toBe("DatabaseCompatibilityError");
      expect(err.code).toBe("DATABASE_COMPATIBILITY_ERROR");
      expect(err.kind).toBe(expectedKind);
      expect(err.dbPath).toBe("/tmp/a.db");
      expect(err.remediation.length).toBeGreaterThan(0);
      expect(err.message).toContain(reason.description);
    }

    const outdated = new DatabaseCompatibilityError({
      reason: new DatabaseOutdatedReason({
        dbPath: "/tmp/a.db",
        pendingCount: 3,
        description: "Outdated.",
      }),
    });
    const caughtSingle = await Effect.runPromise(
      Effect.fail(outdated).pipe(
        Effect.catchReason(
          "DatabaseCompatibilityError",
          "DatabaseOutdatedReason",
          (r) => Effect.succeed(r.pendingCount),
        ),
      ),
    );
    expect(caughtSingle).toBe(3);

    const locked = new DatabaseCompatibilityError({
      reason: new DatabaseLockedReason({
        dbPath: "/tmp/a.db",
        description: "Locked.",
      }),
    });
    const caughtMultiple = await Effect.runPromise(
      Effect.fail(locked).pipe(
        Effect.catchReasons("DatabaseCompatibilityError", {
          DatabaseLockedReason: () => Effect.succeed("retryable"),
          DatabaseDaemonActiveReason: (r) =>
            Effect.succeed(`pid:${r.daemonPid}`),
        }),
      ),
    );
    expect(caughtMultiple).toBe("retryable");

    const unwrapped = await Effect.runPromise(
      Effect.flip(
        Effect.fail(outdated).pipe(
          Effect.unwrapReason("DatabaseCompatibilityError"),
        ),
      ),
    );
    expect(unwrapped).toBeInstanceOf(DatabaseOutdatedReason);

    const closed = new DatabaseClosedError({ dbPath: "/tmp/a.db" });
    expect(closed).toBeInstanceOf(Error);
    expect(closed.name).toBe("DatabaseClosedError");
    expect(closed.message).toBe("Database handle is closed");
  });
});

describe("SyncOnly compile-time enforcement", () => {
  it("allows synchronous return values and rejects async/Promise/thenable callbacks", () => {
    const syncNum: SyncOnly<number> = 42;
    const syncObj: SyncOnly<{ ok: boolean }> = { ok: true };
    expect(syncNum).toBe(42);
    expect(syncObj.ok).toBe(true);

    const checkTypes = (db: DatabaseService) => {
      void db.read(() => 1);
      void db.write(() => {});
      void db.read(() => ({ id: "abc" }));
      // @ts-expect-error Async read callbacks must be rejected at compile time
      void db.read(async () => 1);
      // @ts-expect-error Async write callbacks must be rejected at compile time
      void db.write(async () => {});
      // @ts-expect-error Promise-returning read callbacks must be rejected at compile time
      void db.read(() => Promise.resolve(1));
      // @ts-expect-error Non-generic thenables must be rejected at compile time
      void db.write(() => ({
        // oxlint-disable-next-line unicorn/no-thenable -- Intentional thenable literal verifying SyncOnly rejects non-generic { then(...) } callbacks.
        then(cb: () => void) {
          cb();
        },
      }));
      const thenable: PromiseLike<number> = Promise.resolve(1);
      // @ts-expect-error PromiseLike objects must be rejected at compile time
      void db.write(() => thenable);
    };
    expect(typeof checkTypes).toBe("function");
  });
});

describe("resolveEmbeddedMigrations", () => {
  it("parses valid journal entries using the embedded SQL registry", async () => {
    const migrations = await resolveEmbeddedMigrations([
      { tag: "0000_init", when: 1000 },
      { tag: "0001_brave_lilandra", when: 2000 },
    ]);
    expect(migrations).toHaveLength(2);
    expect(migrations[0]?.folderMillis).toBe(1000);
    expect(migrations[0]?.statements.length).toBeGreaterThan(0);
    expect(migrations[0]?.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(EMBEDDED_SQL_BY_TAG["0000_init"]).toContain("CREATE TABLE");
  });

  it("throws an actionable error when a journal tag is missing or empty", async () => {
    await expect(
      resolveEmbeddedMigrations([{ tag: "0002_missing", when: 3000 }], {
        "0000_init": "CREATE TABLE x (id text);",
      }),
    ).rejects.toThrow(
      'Missing embedded SQL migration for journal tag "0002_missing"',
    );

    await expect(
      resolveEmbeddedMigrations([{ tag: "0002_empty", when: 3000 }], {
        "0002_empty": "   ",
      }),
    ).rejects.toThrow(
      'Missing embedded SQL migration for journal tag "0002_empty"',
    );
  });
});

describe("Re-exported Primitives & Operators", () => {
  it("exports essential Drizzle schema primitives and query operators", () => {
    expect(typeof sqliteTable).toBe("function");
    expect(typeof text).toBe("function");
    expect(typeof integer).toBe("function");
    expect(typeof eq).toBe("function");
    expect(typeof sql).toBe("function");
  });
});
