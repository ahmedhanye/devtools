import { Database as BunSqliteDatabase } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Scope from "effect/Scope";
import { TestClock } from "effect/testing";

import {
  asc,
  BunDbPlatformLayer,
  createManagedDatabase,
  Database,
  DatabaseClosedError,
  eq,
  initializeBaselineSchema,
  inspectDatabase,
  lighthouseRuns,
  resolveEmbeddedMigrations,
  sql,
  systemMetadata,
  type DatabaseOptions,
  type DatabaseService,
} from "../src";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");

async function withDatabase<T>(
  options: DatabaseOptions,
  fn: (db: DatabaseService) => Promise<T> | T,
): Promise<T> {
  const managed = createManagedDatabase(options);
  try {
    return await fn(managed.db);
  } finally {
    await managed.dispose();
  }
}

describe("Database Scoped Effect Service Lifecycle, Idle-Close, Migrations & Concurrency", () => {
  it("is strictly lazy until first access and leaves zero disk artifacts if scope closes unused", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-db-lazy-"));
    const dbPath = join(tmpDir, "nested", "lazy.db");

    try {
      const managed = createManagedDatabase({ path: dbPath });
      expect(managed.db.path).toBe(dbPath);
      expect(existsSync(join(tmpDir, "nested"))).toBe(false);
      expect(existsSync(dbPath)).toBe(false);

      await managed.dispose();
      expect(existsSync(join(tmpDir, "nested"))).toBe(false);
      expect(existsSync(dbPath)).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("validates busyTimeoutMs and idleTimeoutMs options", async () => {
    await expect(
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* Database;
          }).pipe(
            Effect.provide(Database.live({ memory: true, busyTimeoutMs: -1 })),
          ),
        ),
      ),
    ).rejects.toThrow(RangeError);
    await expect(
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* Database;
          }).pipe(
            Effect.provide(Database.live({ memory: true, busyTimeoutMs: 1.5 })),
          ),
        ),
      ),
    ).rejects.toThrow(RangeError);
    await expect(
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* Database;
          }).pipe(
            Effect.provide(Database.live({ memory: true, idleTimeoutMs: -10 })),
          ),
        ),
      ),
    ).rejects.toThrow(RangeError);
    await expect(
      Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* Database;
          }).pipe(
            Effect.provide(Database.live({ memory: true, idleTimeoutMs: 2.5 })),
          ),
        ),
      ),
    ).rejects.toThrow(RangeError);
  });

  it("configures SQLite WAL & integrity PRAGMAs, populates non-null autoincrement IDs, and cleans up WAL files on scope close", async () => {
    const drizzleDir = resolve(PACKAGE_ROOT, "drizzle");
    const diskJournal = JSON.parse(
      readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"),
    ) as { entries: Array<{ tag: string; when: number }> };
    const expectedApplied = diskJournal.entries.map((entry, idx) => {
      const rawSql = readFileSync(join(drizzleDir, `${entry.tag}.sql`), "utf8");
      return {
        id: idx + 1,
        hash: createHash("sha256").update(rawSql).digest("hex"),
        created_at: entry.when,
      };
    });

    await withDatabase({ memory: true }, async (mem) => {
      await Effect.runPromise(mem.ensureReady);
      const memChecks = await Effect.runPromise(
        mem.read((db) => ({
          busy: db.all<{ timeout: number }>(sql`PRAGMA busy_timeout;`)[0],
          fk: db.all<{ foreign_keys: number }>(sql`PRAGMA foreign_keys;`)[0],
          migrations: db.all<{
            id: number | null;
            hash: string;
            created_at: number;
          }>(
            sql`SELECT id, hash, created_at FROM __devtools_migrations ORDER BY id ASC`,
          ),
        })),
      );
      expect(memChecks.busy?.timeout).toBe(5000);
      expect(memChecks.fk?.foreign_keys).toBe(1);
      expect(memChecks.migrations).toEqual(expectedApplied);
    });

    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-db-wal-"));
    const fileDbPath = join(tmpDir, "wal.db");
    try {
      await withDatabase(
        { path: fileDbPath, idleTimeoutMs: 0 },
        async (fileDb) => {
          await Effect.runPromise(fileDb.ensureReady);
          await Effect.runPromise(fileDb.ensureReady);
          await Effect.runPromise(
            fileDb.write((tx) => {
              tx.insert(systemMetadata)
                .values({ key: "wal_key", value: "v1", updatedAt: new Date() })
                .run();
            }),
          );
          const filePragmas = await Effect.runPromise(
            fileDb.read((db) => ({
              mode: db.all<{ journal_mode: string }>(
                sql`PRAGMA journal_mode;`,
              )[0],
              sync: db.all<{ synchronous: number }>(
                sql`PRAGMA synchronous;`,
              )[0],
            })),
          );
          expect(filePragmas.mode?.journal_mode.toLowerCase()).toBe("wal");
          expect(filePragmas.sync?.synchronous).toBe(1);
        },
      );

      // Native sqlite.close(true) checkpoints and unlinks -wal and -shm on last close
      expect(existsSync(`${fileDbPath}-wal`)).toBe(false);
      expect(existsSync(`${fileDbPath}-shm`)).toBe(false);

      await withDatabase({ path: fileDbPath }, async (reopened) => {
        const tables = await Effect.runPromise(
          reopened.read((db) =>
            db.all<{ name: string }>(
              sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('system_metadata', 'lighthouse_runs') ORDER BY name ASC`,
            ),
          ),
        );
        expect(tables).toEqual([
          { name: "lighthouse_runs" },
          { name: "system_metadata" },
        ]);
        const row = await Effect.runPromise(
          reopened.read((db) =>
            db
              .select()
              .from(systemMetadata)
              .where(eq(systemMetadata.key, "wal_key"))
              .get(),
          ),
        );
        expect(row?.value).toBe("v1");
      });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("upgrades pending and out-of-order migrations by applied hash, skips up-to-date DBs without write locks, and ignores foreign DBs", async () => {
    const drizzleDir = resolve(PACKAGE_ROOT, "drizzle");
    const diskJournal = JSON.parse(
      readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"),
    ) as { entries: Array<{ tag: string; when: number }> };
    const firstEntry = diskJournal.entries[0]!;
    const firstSql = readFileSync(
      join(drizzleDir, `${firstEntry.tag}.sql`),
      "utf8",
    );
    const firstHash = createHash("sha256").update(firstSql).digest("hex");

    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-db-upgrade-"));
    const upgradeDbPath = join(tmpDir, "v0-only.db");
    const foreignDbPath = join(tmpDir, "foreign.db");

    try {
      // 1. Seed a legacy DB that only applied 0000_init
      const rawUpgrade = new BunSqliteDatabase(upgradeDbPath, { create: true });
      try {
        rawUpgrade.run(`
          CREATE TABLE "__devtools_migrations" (
            id SERIAL PRIMARY KEY,
            hash text NOT NULL,
            created_at numeric
          )
        `);
        rawUpgrade.run(firstSql);
        rawUpgrade
          .query(
            `INSERT INTO "__devtools_migrations" ("hash", "created_at") VALUES (?, ?)`,
          )
          .run(firstHash, firstEntry.when);
        rawUpgrade
          .query(
            `INSERT INTO "system_metadata" ("key", "value", "updated_at") VALUES (?, ?, ?)`,
          )
          .run("legacy_key", "preserved", Date.now());
      } finally {
        rawUpgrade.close(true);
      }

      await withDatabase({ path: upgradeDbPath }, async (upgraded) => {
        await expect(
          Effect.runPromise(
            upgraded.read((db) => db.select().from(systemMetadata).all()),
          ),
        ).rejects.toThrow("outdated");
        await Effect.runPromise(upgraded.ensureReady);
        const legacyRow = await Effect.runPromise(
          upgraded.read((db) =>
            db
              .select()
              .from(systemMetadata)
              .where(eq(systemMetadata.key, "legacy_key"))
              .get(),
          ),
        );
        expect(legacyRow?.value).toBe("preserved");

        await Effect.runPromise(
          upgraded.write((tx) => {
            tx.insert(lighthouseRuns)
              .values({
                id: "upgrade-run-1",
                url: "https://example.com",
                finalUrl: "https://example.com/",
                formFactor: "mobile",
                throttlingMethod: "simulate",
                summaryJson: {
                  lcpElement: null,
                  lcpPhases: null,
                  clsCulprits: [],
                  insights: [],
                  failedAudits: [],
                  runWarnings: [],
                  runtimeError: null,
                  medianMetadata: null,
                },
                jsonReportPath: "/tmp/upgrade/report.json",
                htmlReportPath: "/tmp/upgrade/report.html",
                durationMs: 1200,
                createdAt: new Date("2026-11-20T00:00:00Z"),
              })
              .run();
          }),
        );

        await Effect.runPromise(
          upgraded.write((tx) => {
            tx.run(sql`
              INSERT INTO lighthouse_runs (
                id, url, final_url, form_factor, throttling_method,
                summary_json, json_report_path, html_report_path, duration_ms, created_at
              ) VALUES
                ('corrupt-raw-json', 'https://example.com', 'https://example.com/', 'mobile', 'simulate', '{not-valid-json', '/tmp/c/r.json', '/tmp/c/r.html', 1000, 1793304000001),
                ('non-object-json', 'https://example.com', 'https://example.com/', 'mobile', 'simulate', '"bad-json"', '/tmp/n/r.json', '/tmp/n/r.html', 1000, 1793304000002)
            `);
          }),
        );
        const tolerantRows = await Effect.runPromise(
          upgraded.read((db) =>
            db
              .select({
                id: lighthouseRuns.id,
                summaryJson: lighthouseRuns.summaryJson,
              })
              .from(lighthouseRuns)
              .orderBy(asc(lighthouseRuns.id))
              .all(),
          ),
        );
        expect(tolerantRows).toEqual([
          { id: "corrupt-raw-json", summaryJson: null },
          { id: "non-object-json", summaryJson: null },
          {
            id: "upgrade-run-1",
            summaryJson: {
              lcpElement: null,
              lcpPhases: null,
              clsCulprits: [],
              insights: [],
              failedAudits: [],
              runWarnings: [],
              runtimeError: null,
              medianMetadata: null,
            },
          },
        ]);

        const appliedMigrations = await Effect.runPromise(
          upgraded.read((db) =>
            db.all<{ hash: string; created_at: number }>(
              sql`SELECT hash, created_at FROM __devtools_migrations ORDER BY created_at ASC`,
            ),
          ),
        );
        expect(appliedMigrations).toHaveLength(diskJournal.entries.length);
        expect(appliedMigrations.map((m) => m.created_at)).toEqual(
          diskJournal.entries.map((e) => e.when),
        );
      });

      // 2. Re-opening an already up-to-date DB succeeds via read-only hash check without taking a write lock
      const externalWriter = new BunSqliteDatabase(upgradeDbPath);
      externalWriter.run("BEGIN IMMEDIATE;");
      try {
        await withDatabase(
          { path: upgradeDbPath, busyTimeoutMs: 5 },
          async (upToDate) => {
            const rechecked = await Effect.runPromise(
              upToDate.read((db) =>
                db.all<{ count: number }>(
                  sql`SELECT count(*) as count FROM __devtools_migrations`,
                ),
              ),
            );
            expect(rechecked[0]?.count).toBe(diskJournal.entries.length);
          },
        );
      } finally {
        externalWriter.run("ROLLBACK;");
        externalWriter.close(true);
      }

      // 3. Foreign DB with user tables and no __devtools_migrations table is left untouched
      const rawForeign = new BunSqliteDatabase(foreignDbPath, { create: true });
      try {
        rawForeign.run(
          "CREATE TABLE unrelated_items (id TEXT PRIMARY KEY, label TEXT NOT NULL);",
        );
        rawForeign.run(
          "INSERT INTO unrelated_items (id, label) VALUES ('f1', 'keep');",
        );
      } finally {
        rawForeign.close(true);
      }

      await withDatabase({ path: foreignDbPath }, async (foreignHandle) => {
        await expect(
          Effect.runPromise(
            foreignHandle.read((db) =>
              db.all<{ name: string }>(
                sql`SELECT name FROM sqlite_master WHERE type = 'table'`,
              ),
            ),
          ),
        ).rejects.toThrow(/unrelated tables/i);
      });
      const verifyForeign = new BunSqliteDatabase(foreignDbPath, {
        readonly: true,
      });
      try {
        const foreignTables = verifyForeign
          .query<{ name: string }, []>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC",
          )
          .all()
          .map((t) => t.name);
        expect(foreignTables).toEqual(["unrelated_items"]);
      } finally {
        verifyForeign.close(true);
      }

      // 4. Out-of-order branch merge migration
      const outOfOrderDb = new BunSqliteDatabase(":memory:", { create: true });
      try {
        const laterOnly = await resolveEmbeddedMigrations(
          [{ tag: "m_later", when: 2000 }],
          {
            m_later: "CREATE TABLE t_later (id INTEGER PRIMARY KEY);",
          },
        );
        await Effect.runPromise(
          initializeBaselineSchema(outOfOrderDb, laterOnly).pipe(
            Effect.provide(BunDbPlatformLayer),
          ),
        );

        const bothMigrations = await resolveEmbeddedMigrations(
          [
            { tag: "m_earlier", when: 1000 },
            { tag: "m_later", when: 2000 },
          ],
          {
            m_earlier: "CREATE TABLE t_earlier (id INTEGER PRIMARY KEY);",
            m_later: "CREATE TABLE t_later (id INTEGER PRIMARY KEY);",
          },
        );
        await Effect.runPromise(
          initializeBaselineSchema(outOfOrderDb, bothMigrations).pipe(
            Effect.provide(BunDbPlatformLayer),
          ),
        );

        const tablesInMem = outOfOrderDb
          .query<{ name: string }, []>(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('t_earlier', 't_later') ORDER BY name ASC",
          )
          .all()
          .map((row) => row.name);
        expect(tablesInMem).toEqual(["t_earlier", "t_later"]);
      } finally {
        outOfOrderDb.close(true);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("keeps :memory: handles isolated and disables idle-close for :memory: under TestClock", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const ctxA = yield* Layer.buildWithScope(
          Database.live({ memory: true, idleTimeoutMs: 10 }),
          scope,
        );
        const ctxB = yield* Layer.buildWithScope(
          Database.live({ memory: true }),
          scope,
        );
        const dbA = Context.get(ctxA, Database);
        const dbB = Context.get(ctxB, Database);

        yield* dbA.write((tx) => {
          tx.insert(systemMetadata)
            .values({ key: "isolation", value: "alpha", updatedAt: new Date() })
            .run();
        });

        yield* TestClock.adjust(Duration.millis(500));

        const fromA = yield* dbA.read((db) =>
          db
            .select()
            .from(systemMetadata)
            .where(eq(systemMetadata.key, "isolation"))
            .all(),
        );
        const fromB = yield* dbB.read((db) =>
          db
            .select()
            .from(systemMetadata)
            .where(eq(systemMetadata.key, "isolation"))
            .all(),
        );

        expect(fromA).toHaveLength(1);
        expect(fromA[0]?.value).toBe("alpha");
        expect(fromB).toHaveLength(0);

        yield* Scope.close(scope, Exit.void);
      }).pipe(Effect.provide(TestClock.layer())),
    );
  });

  it("supports autoInit: false error boundary, independent concurrent handles, and DatabaseClosedError after dispose", async () => {
    await withDatabase({ memory: true, autoInit: false }, async (mem) => {
      await Effect.runPromise(mem.ensureReady);
      await expect(
        Effect.runPromise(
          mem.read((db) => db.select().from(lighthouseRuns).all()),
        ),
      ).rejects.toThrow();
    });

    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-db-autoinit-"));
    const dbPath = join(tmpDir, "shared.db");
    try {
      await withDatabase(
        { path: dbPath, autoInit: false },
        async (noInitHandle) => {
          await Effect.runPromise(noInitHandle.ensureReady);
          await expect(
            Effect.runPromise(
              noInitHandle.read((db) => db.select().from(systemMetadata).all()),
            ),
          ).rejects.toThrow();
        },
      );

      const h1 = createManagedDatabase({ path: dbPath, autoInit: true });
      const h2 = createManagedDatabase({ path: dbPath, autoInit: true });

      try {
        await Effect.runPromise(
          h1.db.write((tx) => {
            tx.insert(systemMetadata)
              .values({
                key: "shared_key",
                value: "shared",
                updatedAt: new Date(),
              })
              .run();
          }),
        );

        const row = await Effect.runPromise(
          h2.db.read((db) =>
            db
              .select()
              .from(systemMetadata)
              .where(eq(systemMetadata.key, "shared_key"))
              .get(),
          ),
        );
        expect(row?.value).toBe("shared");

        await h1.dispose();
        await h1.dispose(); // idempotent

        await expect(
          Effect.runPromise(h1.db.read(() => 1)),
        ).rejects.toBeInstanceOf(DatabaseClosedError);
        await expect(
          Effect.runPromise(h1.db.ensureReady),
        ).rejects.toBeInstanceOf(DatabaseClosedError);
        await expect(
          Effect.runPromise(h1.db.write(() => 1)),
        ).rejects.toBeInstanceOf(DatabaseClosedError);

        const stillReadable = await Effect.runPromise(
          h2.db.read((db) =>
            db
              .select()
              .from(systemMetadata)
              .where(eq(systemMetadata.key, "shared_key"))
              .get(),
          ),
        );
        expect(stillReadable?.value).toBe("shared");
      } finally {
        await h2.dispose();
      }
      await expect(
        Effect.runPromise(h2.db.read(() => 1)),
      ).rejects.toBeInstanceOf(DatabaseClosedError);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rolls back write() transactions atomically, shares tx for nested read(), and preserves primary errors when savepoint rollback fails", async () => {
    await withDatabase({ memory: true }, async (handle) => {
      await expect(
        Effect.runPromise(
          handle.write((tx) => {
            tx.insert(systemMetadata)
              .values({ key: "outer_fail", value: "1", updatedAt: new Date() })
              .run();
            throw new Error("Outer abort");
          }),
        ),
      ).rejects.toThrow("Outer abort");

      expect(
        await Effect.runPromise(
          handle.read((db) =>
            db
              .select()
              .from(systemMetadata)
              .where(eq(systemMetadata.key, "outer_fail"))
              .all(),
          ),
        ),
      ).toHaveLength(0);

      await Effect.runPromise(
        handle.write((tx) => {
          tx.insert(systemMetadata)
            .values({ key: "outer_keep", value: "kept", updatedAt: new Date() })
            .run();

          const seenInsideTx = Effect.runSync(
            handle.read((db) =>
              db
                .select()
                .from(systemMetadata)
                .where(eq(systemMetadata.key, "outer_keep"))
                .get(),
            ),
          );
          expect(seenInsideTx?.value).toBe("kept");

          expect(() =>
            Effect.runSync(
              handle.write((nestedTx) => {
                nestedTx
                  .insert(systemMetadata)
                  .values({
                    key: "inner_rollback",
                    value: "dropped",
                    updatedAt: new Date(),
                  })
                  .run();
                throw new Error("Inner savepoint abort");
              }),
            ),
          ).toThrow("Inner savepoint abort");

          Effect.runSync(
            handle.write((nestedTx) => {
              nestedTx
                .insert(systemMetadata)
                .values({
                  key: "inner_keep",
                  value: "committed",
                  updatedAt: new Date(),
                })
                .run();
            }),
          );
        }),
      );

      const keys = await Effect.runPromise(
        handle.read((db) =>
          db
            .select()
            .from(systemMetadata)
            .orderBy(asc(systemMetadata.key))
            .all()
            .map((r) => r.key),
        ),
      );
      expect(keys).toEqual(["inner_keep", "outer_keep"]);

      // Guarded savepoint rollback: if enclosing tx is invalidated, primary error must NOT be masked
      let innerThrown: unknown;
      await expect(
        Effect.runPromise(
          handle.write(() => {
            try {
              Effect.runSync(
                handle.write((nestedTx) => {
                  nestedTx.run(sql`ROLLBACK;`);
                  throw new Error("Primary nested failure");
                }),
              );
            } catch (err) {
              innerThrown = err;
            }
          }),
        ),
      ).rejects.toThrow();
      expect(innerThrown).toBeInstanceOf(Error);
      expect((innerThrown as Error).message).toBe("Primary nested failure");
    });
  });

  it("cleans up opened connection cleanly when opening a corrupt non-SQLite file", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-db-corrupt-"));
    const corruptPath = join(tmpDir, "corrupt.db");
    writeFileSync(corruptPath, "not-a-sqlite-database\n");

    try {
      await withDatabase({ path: corruptPath }, async (handle) => {
        await expect(Effect.runPromise(handle.ensureReady)).rejects.toThrow();
      });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("idle-closes file-backed handles deterministically via TestClock, deletes WAL sidecars, self-heals on DB deletion, and handles close after idle-close", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-db-idle-"));
    const dbPath = join(tmpDir, "idle.db");

    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          const ctx = yield* Layer.buildWithScope(
            Database.live({ path: dbPath, idleTimeoutMs: 25 }),
            scope,
          );
          const handle = Context.get(ctx, Database);

          yield* handle.write((tx) => {
            tx.insert(systemMetadata)
              .values({ key: "idle_1", value: "saved", updatedAt: new Date() })
              .run();
          });
          expect(existsSync(`${dbPath}-wal`)).toBe(true);
          expect(existsSync(`${dbPath}-shm`)).toBe(true);

          // Just before idle timeout, connection remains open
          yield* TestClock.adjust(Duration.millis(24));
          expect(existsSync(`${dbPath}-wal`)).toBe(true);

          // At 25ms, idle-close fiber fires and cleans sidecars
          yield* TestClock.adjust(Duration.millis(1));
          expect(existsSync(`${dbPath}-wal`)).toBe(false);
          expect(existsSync(`${dbPath}-shm`)).toBe(false);

          // Transparently reopens and sees persisted data
          const row = yield* handle.read((db) =>
            db
              .select()
              .from(systemMetadata)
              .where(eq(systemMetadata.key, "idle_1"))
              .get(),
          );
          expect(row?.value).toBe("saved");

          // Idle-close again, delete DB on disk, verify self-healing reopen
          yield* TestClock.adjust(Duration.millis(25));
          rmSync(dbPath, { force: true });
          expect(existsSync(dbPath)).toBe(false);

          yield* handle.write((tx) => {
            tx.insert(systemMetadata)
              .values({ key: "healed", value: "ok", updatedAt: new Date() })
              .run();
          });
          expect(existsSync(dbPath)).toBe(true);
          const healed = yield* handle.read((db) =>
            db
              .select()
              .from(systemMetadata)
              .where(eq(systemMetadata.key, "healed"))
              .get(),
          );
          expect(healed?.value).toBe("ok");

          // Idle-close, then explicit Scope.close is clean
          yield* TestClock.adjust(Duration.millis(25));
          yield* Scope.close(scope, Exit.void);

          const afterClose = yield* Effect.flip(handle.read(() => 1));
          expect(afterClose).toBeInstanceOf(DatabaseClosedError);
          const ensureAfterClose = yield* Effect.flip(handle.ensureReady);
          expect(ensureAfterClose).toBeInstanceOf(DatabaseClosedError);
          const writeAfterClose = yield* Effect.flip(handle.write(() => 1));
          expect(writeAfterClose).toBeInstanceOf(DatabaseClosedError);
        }).pipe(Effect.provide(TestClock.layer())),
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("does not stall close under external BEGIN EXCLUSIVE (busy_timeout=0 before optimize) and interrupts idle-close fiber on Scope.close", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-db-nolockstall-"));
    const dbPath = join(tmpDir, "stall-check.db");

    await withDatabase({ path: dbPath, idleTimeoutMs: 0 }, async (init) => {
      await Effect.runPromise(init.ensureReady);
    });

    const lockerScript = `
      import { Database } from "bun:sqlite";
      const db = new Database(process.argv[1]);
      const holdMs = Number(process.argv[2]);
      db.run("BEGIN EXCLUSIVE;");
      process.stdout.write("LOCKED\\n");
      Bun.sleepSync(holdMs);
      db.run("COMMIT;");
      db.close();
    `;

    try {
      const proc = Bun.spawn(["bun", "-e", lockerScript, dbPath, "600"], {
        cwd: PACKAGE_ROOT,
        stdout: "pipe",
        stderr: "pipe",
      });
      const reader = proc.stdout.getReader();
      let text = "";
      while (!text.includes("LOCKED")) {
        const chunk = await reader.read();
        if (chunk.done) break;
        text += new TextDecoder().decode(chunk.value);
      }

      try {
        const managed = createManagedDatabase({
          path: dbPath,
          busyTimeoutMs: 5000,
          idleTimeoutMs: 0,
        });
        await Effect.runPromise(managed.db.ensureReady);
        const start = performance.now();
        await managed.dispose();
        const elapsedMs = performance.now() - start;
        expect(elapsedMs).toBeLessThan(200);
      } finally {
        await proc.exited;
      }

      // Verify closing Scope interrupts the default 30s idle-close fiber and exits immediately
      const scopeExitScript = `
        import * as Effect from "effect/Effect";
        import { createManagedDatabase } from "./src/index.ts";
        const m = createManagedDatabase({ path: process.argv[1] });
        await Effect.runPromise(m.db.ensureReady);
        await m.dispose();
      `;
      const exitStart = performance.now();
      const exitProc = Bun.spawn(["bun", "-e", scopeExitScript, dbPath], {
        cwd: PACKAGE_ROOT,
        stdout: "pipe",
        stderr: "pipe",
      });
      const exitCode = await exitProc.exited;
      const exitElapsed = performance.now() - exitStart;
      expect(exitCode).toBe(0);
      expect(exitElapsed).toBeLessThan(2000);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("coordinates concurrent multi-process cold-start schema auto-init and BEGIN IMMEDIATE writes via Bun.spawn", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-db-multiproc-"));
    const sharedDbPath = join(tmpDir, "concurrent.db");
    const workerCount = 6;

    const workerScript = `
      import * as Effect from "effect/Effect";
      import { createManagedDatabase, systemMetadata } from "./src/index.ts";
      const dbPath = process.argv[1];
      const workerId = process.argv[2];
      const handle = createManagedDatabase({ path: dbPath });
      try {
        await Effect.runPromise(
          handle.db.write((tx) => {
            tx.insert(systemMetadata)
              .values({
                key: "worker-" + workerId,
                value: "pid-" + String(process.pid),
                updatedAt: new Date(),
              })
              .run();
          }),
        );
        const count = await Effect.runPromise(
          handle.db.read((db) => db.select().from(systemMetadata).all().length),
        );
        if (count < 1) throw new Error("Expected committed row");
      } finally {
        await handle.dispose();
      }
    `;

    try {
      const procs = Array.from({ length: workerCount }, (_, idx) =>
        Bun.spawn(["bun", "-e", workerScript, sharedDbPath, String(idx)], {
          cwd: PACKAGE_ROOT,
          stdout: "pipe",
          stderr: "pipe",
        }),
      );

      const results = await Promise.all(
        procs.map(async (proc) => ({
          exitCode: await proc.exited,
          stderr: await new Response(proc.stderr).text(),
        })),
      );

      for (const res of results) {
        expect(res.stderr).toBe("");
        expect(res.exitCode).toBe(0);
      }

      await withDatabase({ path: sharedDbPath }, async (verifier) => {
        const rows = await Effect.runPromise(
          verifier.read((db) => db.select().from(systemMetadata).all()),
        );
        expect(rows).toHaveLength(workerCount);
      });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("serializes concurrent ensureReady calls and handles close-during-open without leaking handles", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-db-race-"));
    const dbPath = join(tmpDir, "race.db");

    try {
      const makeGatedFsLayer = (
        entered: Deferred.Deferred<void>,
        release: Deferred.Deferred<void>,
        onStat: () => void,
      ) =>
        Layer.effect(
          FileSystem.FileSystem,
          Effect.gen(function* () {
            const base = yield* FileSystem.FileSystem;
            return {
              ...base,
              stat: (path) =>
                path === dbPath
                  ? Effect.gen(function* () {
                      onStat();
                      yield* Deferred.succeed(entered, undefined);
                      yield* Deferred.await(release);
                      return yield* base.stat(path);
                    })
                  : base.stat(path),
            };
          }),
        ).pipe(Layer.provide(BunDbPlatformLayer));

      // Case 1: Concurrent ensureReady calls serialize so openPhysicalConnection runs once.
      let statCalls = 0;
      const entered1 = Deferred.makeUnsafe<void>();
      const release1 = Deferred.makeUnsafe<void>();
      const gated1 = makeGatedFsLayer(entered1, release1, () => {
        statCalls += 1;
      });
      await Effect.runPromise(
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          const ctx = yield* Layer.buildWithScope(
            Database.layer({ path: dbPath, idleTimeoutMs: 0 }).pipe(
              Layer.provide(Layer.mergeAll(BunDbPlatformLayer, gated1)),
            ),
            scope,
          );
          const service = Context.get(ctx, Database);
          const f1 = yield* Effect.forkChild(service.ensureReady);
          yield* Deferred.await(entered1);
          const f2 = yield* Effect.forkChild(service.ensureReady);
          yield* Deferred.succeed(release1, undefined);
          yield* Fiber.join(f1);
          yield* Fiber.join(f2);
          yield* Scope.close(scope, Exit.void);
        }),
      );
      expect(statCalls).toBe(1);
      expect(existsSync(`${dbPath}-wal`)).toBe(false);
      expect(existsSync(`${dbPath}-shm`)).toBe(false);

      // Case 2: Scope.close while openPhysicalConnection is suspended closes the handle and fails with DatabaseClosedError.
      const entered2 = Deferred.makeUnsafe<void>();
      const release2 = Deferred.makeUnsafe<void>();
      const gated2 = makeGatedFsLayer(entered2, release2, () => {});
      const openExit = await Effect.runPromise(
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          const ctx = yield* Layer.buildWithScope(
            Database.layer({ path: dbPath, idleTimeoutMs: 0 }).pipe(
              Layer.provide(Layer.mergeAll(BunDbPlatformLayer, gated2)),
            ),
            scope,
          );
          const service = Context.get(ctx, Database);
          const openFiber = yield* Effect.forkChild(service.ensureReady);
          yield* Deferred.await(entered2);
          const closeFiber = yield* Effect.forkChild(
            Scope.close(scope, Exit.void),
          );
          yield* Effect.yieldNow;
          yield* Deferred.succeed(release2, undefined);
          const result = yield* Fiber.await(openFiber);
          yield* Fiber.join(closeFiber);
          return result;
        }),
      );
      expect(Exit.isFailure(openExit)).toBe(true);
      if (Exit.isFailure(openExit)) {
        const failure = openExit.cause.reasons.find((r) => r._tag === "Fail");
        expect(
          failure && "error" in failure ? failure.error : null,
        ).toBeInstanceOf(DatabaseClosedError);
      }
      expect(existsSync(`${dbPath}-wal`)).toBe(false);
      expect(existsSync(`${dbPath}-shm`)).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects read-mode initialInspection with writable: false for missing DB in read-only dir and read-only current DB", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-db-ro-inspect-"));
    const roDir = join(tmpDir, "ro-dir");
    const missingDb = join(roDir, "missing.db");
    const roFileDb = join(tmpDir, "current.db");

    try {
      const seed = new BunSqliteDatabase(roFileDb, { create: true });
      await Effect.runPromise(
        initializeBaselineSchema(seed).pipe(Effect.provide(BunDbPlatformLayer)),
      );
      seed.close(true);

      const deniedAccessLayer = Layer.effect(
        FileSystem.FileSystem,
        Effect.gen(function* () {
          const base = yield* FileSystem.FileSystem;
          return {
            ...base,
            makeDirectory: (dirPath, opts) =>
              dirPath === roDir
                ? Effect.fail(
                    PlatformError.systemError({
                      _tag: "PermissionDenied",
                      module: "FileSystem",
                      method: "makeDirectory",
                      pathOrDescriptor: dirPath,
                    }),
                  )
                : base.makeDirectory(dirPath, opts),
            access: (targetPath, opts) =>
              opts?.writable === true &&
              (targetPath === tmpDir || targetPath === roFileDb)
                ? Effect.fail(
                    PlatformError.systemError({
                      _tag: "PermissionDenied",
                      module: "FileSystem",
                      method: "access",
                      pathOrDescriptor: targetPath,
                    }),
                  )
                : base.access(targetPath, opts),
          };
        }),
      ).pipe(Layer.provide(BunDbPlatformLayer));

      const platformLayer = Layer.mergeAll(
        BunDbPlatformLayer,
        deniedAccessLayer,
      );

      // Missing DB in read-only parent directory
      const missingReadInspection = await Effect.runPromise(
        inspectDatabase({ path: missingDb, mode: "read" }).pipe(
          Effect.provide(platformLayer),
        ),
      );
      expect(missingReadInspection.status).toBe("missing");
      expect(missingReadInspection.writable).toBe(false);

      await expect(
        Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const db = yield* Database;
              yield* db.ensureReady;
            }).pipe(
              Effect.provide(
                Database.layer({
                  path: missingDb,
                  idleTimeoutMs: 0,
                  initialInspection: missingReadInspection,
                }).pipe(Layer.provide(platformLayer)),
              ),
            ),
          ),
        ),
      ).rejects.toMatchObject({ kind: "unwritable" });

      // Existing current DB marked read-only
      const currentReadInspection = await Effect.runPromise(
        inspectDatabase({ path: roFileDb, mode: "read" }).pipe(
          Effect.provide(platformLayer),
        ),
      );
      expect(currentReadInspection.status).toBe("current");
      expect(currentReadInspection.writable).toBe(false);

      await expect(
        Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const db = yield* Database;
              yield* db.write((tx) => {
                tx.insert(systemMetadata)
                  .values({
                    key: "k",
                    value: "v",
                    updatedAt: new Date(),
                  })
                  .run();
              });
            }).pipe(
              Effect.provide(
                Database.layer({
                  path: roFileDb,
                  idleTimeoutMs: 0,
                  initialInspection: currentReadInspection,
                }).pipe(Layer.provide(platformLayer)),
              ),
            ),
          ),
        ),
      ).rejects.toMatchObject({ kind: "unwritable" });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
