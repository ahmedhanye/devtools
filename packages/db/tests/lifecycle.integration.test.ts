import { Database as BunSqliteDatabase } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Digest } from "effect/crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import {
  assertInspectionCompatible,
  BunDbPlatformLayer,
  createManagedDatabase,
  createPreUpgradeBackup,
  Database,
  DatabaseCompatibilityError,
  DatabaseCorruptReason,
  inspectDatabase,
  isPidAlive,
  listLiveDaemons,
  readLiveDaemonInfo,
  removeDaemonInfo,
  resolveBackupDir,
  resolveDaemonPidPath,
  systemMetadata,
  writeDaemonInfo,
  type DatabaseOptions,
  type DatabaseService,
} from "../src";
import { getPlatformErrorReason } from "../src/inspector";
import {
  initializeBaselineSchema,
  resolveEmbeddedMigrations,
} from "../src/migrator";

const runPlatform = <A, E>(
  eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Digest.Digest>,
): Promise<A> =>
  Effect.runPromise(eff.pipe(Effect.provide(BunDbPlatformLayer)));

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

const runPlatformDenied = <A, E>(
  deniedTargets: readonly string[],
  eff: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Digest.Digest>,
): Promise<A> => {
  const deniedLayer = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const baseFs = yield* FileSystem.FileSystem;
      const isDenied = (target: string): boolean =>
        deniedTargets.some(
          (denied) => target === denied || target.startsWith(`${denied}/`),
        );
      const deniedFs: FileSystem.FileSystem = {
        ...baseFs,
        access: (
          target: string,
          options?: {
            readonly ok?: boolean | undefined;
            readonly readable?: boolean | undefined;
            readonly writable?: boolean | undefined;
          },
        ) =>
          options?.writable === true && isDenied(target)
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "access",
                  pathOrDescriptor: target,
                  cause: Object.assign(new Error("EACCES"), { code: "EACCES" }),
                }),
              )
            : baseFs.access(target, options),
        writeFileString: (
          target: string,
          data: string,
          options?: {
            readonly flag?: FileSystem.OpenFlag | undefined;
            readonly mode?: number | undefined;
          },
        ) =>
          isDenied(target)
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "writeFileString",
                  pathOrDescriptor: target,
                  cause: Object.assign(new Error("EACCES"), { code: "EACCES" }),
                }),
              )
            : baseFs.writeFileString(target, data, options),
      };
      return deniedFs;
    }),
  ).pipe(Layer.provide(BunDbPlatformLayer));
  return Effect.runPromise(
    eff.pipe(Effect.provide(Layer.mergeAll(BunDbPlatformLayer, deniedLayer))),
  );
};

describe("Database preflight inspection, backups, and daemon PID guard (packages/db)", () => {
  it("classifies missing, empty, current, outdated, newer, foreign, diverged, corrupt, path_error, locked, and unwritable states", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-inspect-"));
    try {
      // 0. :memory:
      expect(
        (await runPlatform(inspectDatabase({ path: ":memory:", mode: "read" })))
          .status,
      ).toBe("missing");

      // 1. Missing
      const missingPath = join(tmpDir, "nested", "missing.db");
      expect(
        (
          await runPlatform(
            inspectDatabase({ path: missingPath, mode: "read" }),
          )
        ).status,
      ).toBe("missing");
      expect(existsSync(join(tmpDir, "nested"))).toBe(false);

      // 2. Empty 0-byte
      const emptyZeroPath = join(tmpDir, "empty-zero.db");
      writeFileSync(emptyZeroPath, "");
      expect(
        (
          await runPlatform(
            inspectDatabase({ path: emptyZeroPath, mode: "read" }),
          )
        ).status,
      ).toBe("empty");

      // 3. Current
      const currentPath = join(tmpDir, "current.db");
      await withDatabase(
        { path: currentPath, idleTimeoutMs: 0 },
        async (db) => {
          await Effect.runPromise(db.ensureReady);
        },
      );
      expect(
        (
          await runPlatform(
            inspectDatabase({ path: currentPath, mode: "read" }),
          )
        ).status,
      ).toBe("current");

      // 4. Read-only (chmod 0444)
      chmodSync(currentPath, 0o444);
      expect(
        (
          await runPlatform(
            inspectDatabase({ path: currentPath, mode: "read" }),
          )
        ).status,
      ).toBe("current");
      expect(
        (
          await runPlatformDenied(
            [currentPath],
            inspectDatabase({ path: currentPath, mode: "read-write" }),
          )
        ).status,
      ).toBe("unwritable");
      chmodSync(currentPath, 0o644);

      // 5. Outdated
      const outdatedPath = join(tmpDir, "outdated.db");
      const twoMigrations = await resolveEmbeddedMigrations(
        [
          { tag: "m1", when: 1000 },
          { tag: "m2", when: 2000 },
        ],
        {
          m1: "CREATE TABLE t1 (id INTEGER PRIMARY KEY);",
          m2: "CREATE TABLE t2 (id INTEGER PRIMARY KEY);",
        },
      );
      const rawOutdated = new BunSqliteDatabase(outdatedPath, { create: true });
      await runPlatform(
        initializeBaselineSchema(rawOutdated, [twoMigrations[0]!]),
      );
      rawOutdated.close(true);
      const outdatedRes = await runPlatform(
        inspectDatabase({
          path: outdatedPath,
          mode: "read-write",
          migrations: twoMigrations,
        }),
      );
      expect(outdatedRes.status).toBe("outdated");
      expect(outdatedRes.pendingCount).toBe(1);

      // 6. Newer
      const newerPath = join(tmpDir, "newer.db");
      const threeMigrations = await resolveEmbeddedMigrations(
        [
          { tag: "m1", when: 1000 },
          { tag: "m2", when: 2000 },
          { tag: "m3", when: 3000 },
        ],
        {
          m1: "CREATE TABLE t1 (id INTEGER PRIMARY KEY);",
          m2: "CREATE TABLE t2 (id INTEGER PRIMARY KEY);",
          m3: "CREATE TABLE t3 (id INTEGER PRIMARY KEY);",
        },
      );
      const rawNewer = new BunSqliteDatabase(newerPath, { create: true });
      await runPlatform(initializeBaselineSchema(rawNewer, threeMigrations));
      rawNewer.close(true);
      expect(
        (
          await runPlatform(
            inspectDatabase({
              path: newerPath,
              mode: "read",
              migrations: twoMigrations,
            }),
          )
        ).status,
      ).toBe("newer");

      // 7. Foreign
      const foreignPath = join(tmpDir, "foreign.db");
      const rawForeign = new BunSqliteDatabase(foreignPath, { create: true });
      rawForeign.run("CREATE TABLE other (id INTEGER PRIMARY KEY);");
      rawForeign.close(true);
      expect(
        (
          await runPlatform(
            inspectDatabase({ path: foreignPath, mode: "read" }),
          )
        ).status,
      ).toBe("foreign");

      // 8. Diverged
      const divergedPath = join(tmpDir, "diverged.db");
      const rawDiverged = new BunSqliteDatabase(divergedPath, { create: true });
      rawDiverged.run(
        'CREATE TABLE "__devtools_migrations" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric);',
      );
      rawDiverged.run(
        `INSERT INTO "__devtools_migrations" ("hash", "created_at") VALUES ('unknown-hash', 1000);`,
      );
      rawDiverged.close(true);
      expect(
        (
          await runPlatform(
            inspectDatabase({
              path: divergedPath,
              mode: "read",
              migrations: twoMigrations,
            }),
          )
        ).status,
      ).toBe("diverged");

      // 9. Corrupt
      const corruptPath = join(tmpDir, "corrupt.db");
      writeFileSync(corruptPath, "not a sqlite database");
      expect(
        (
          await runPlatform(
            inspectDatabase({ path: corruptPath, mode: "read" }),
          )
        ).status,
      ).toBe("corrupt");

      // 10. Path error (directory as dbPath, and file as parent dir)
      const dirAsDb = join(tmpDir, "subdir");
      mkdirSync(dirAsDb);
      expect(
        (await runPlatform(inspectDatabase({ path: dirAsDb, mode: "read" })))
          .status,
      ).toBe("path_error");
      const fileAsParent = join(corruptPath, "devtools.db");
      expect(
        (
          await runPlatform(
            inspectDatabase({ path: fileAsParent, mode: "read" }),
          )
        ).status,
      ).toBe("path_error");

      // 11. Locked
      const lockedPath = join(tmpDir, "locked.db");
      await withDatabase({ path: lockedPath, idleTimeoutMs: 0 }, async (db) => {
        await Effect.runPromise(db.ensureReady);
      });
      const lockHolder = new BunSqliteDatabase(lockedPath);
      lockHolder.run("PRAGMA journal_mode = DELETE;");
      lockHolder.run("BEGIN EXCLUSIVE;");
      try {
        expect(
          (
            await runPlatform(
              inspectDatabase({ path: lockedPath, mode: "read" }),
            )
          ).status,
        ).toBe("locked");
      } finally {
        lockHolder.run("ROLLBACK;");
        lockHolder.close(true);
      }

      // 12. Empty SQLite DB & unwritable 0-byte file
      const emptySqlitePath = join(tmpDir, "empty-sqlite.db");
      const rawEmptySqlite = new BunSqliteDatabase(emptySqlitePath, {
        create: true,
      });
      rawEmptySqlite.run(
        "CREATE TABLE temp_x (id INTEGER); DROP TABLE temp_x;",
      );
      rawEmptySqlite.close(true);
      expect(
        (
          await runPlatform(
            inspectDatabase({ path: emptySqlitePath, mode: "read" }),
          )
        ).status,
      ).toBe("empty");

      const roZeroPath = join(tmpDir, "ro-zero.db");
      writeFileSync(roZeroPath, "");
      chmodSync(roZeroPath, 0o444);
      expect(
        (
          await runPlatformDenied(
            [roZeroPath],
            inspectDatabase({ path: roZeroPath, mode: "read-write" }),
          )
        ).status,
      ).toBe("unwritable");
      chmodSync(roZeroPath, 0o644);

      // 13. Unwritable parent dir for missing DB
      const roDir = join(tmpDir, "ro-dir");
      mkdirSync(roDir);
      chmodSync(roDir, 0o555);
      try {
        expect(
          (
            await runPlatformDenied(
              [roDir],
              inspectDatabase({
                path: join(roDir, "new.db"),
                mode: "read-write",
              }),
            )
          ).status,
        ).toBe("unwritable");
      } finally {
        chmodSync(roDir, 0o755);
      }

      // 14. Set-based known migration classification
      const subsetOrderPath = join(tmpDir, "subset-order.db");
      const rawSubset = new BunSqliteDatabase(subsetOrderPath, {
        create: true,
      });
      await runPlatform(
        initializeBaselineSchema(rawSubset, [twoMigrations[1]!]),
      );
      rawSubset.close(true);
      const subsetRes = await runPlatform(
        inspectDatabase({
          path: subsetOrderPath,
          mode: "read",
          migrations: twoMigrations,
        }),
      );
      expect(subsetRes.status).toBe("outdated");
      expect(subsetRes.pendingCount).toBe(1);

      const reorderedPath = join(tmpDir, "reordered.db");
      const rawReordered = new BunSqliteDatabase(reorderedPath, {
        create: true,
      });
      await runPlatform(
        initializeBaselineSchema(rawReordered, [twoMigrations[1]!]),
      );
      await runPlatform(
        initializeBaselineSchema(rawReordered, [twoMigrations[0]!]),
      );
      rawReordered.close(true);
      expect(
        (
          await runPlatform(
            inspectDatabase({
              path: reorderedPath,
              mode: "read",
              migrations: twoMigrations,
            }),
          )
        ).status,
      ).toBe("current");

      const dupPath = join(tmpDir, "duplicate-mig.db");
      const rawDup = new BunSqliteDatabase(dupPath, { create: true });
      await runPlatform(initializeBaselineSchema(rawDup, [twoMigrations[0]!]));
      rawDup.run(
        'INSERT INTO "__devtools_migrations" (hash, created_at) VALUES (?, ?)',
        [twoMigrations[0]!.hash, Date.now()],
      );
      rawDup.close(true);
      expect(
        (
          await runPlatform(
            inspectDatabase({
              path: dupPath,
              mode: "read",
              migrations: twoMigrations,
            }),
          )
        ).status,
      ).toBe("diverged");

      // 15. Empty __devtools_migrations table alongside user tables
      const emptyMigPath = join(tmpDir, "empty-mig.db");
      const rawEmptyMig = new BunSqliteDatabase(emptyMigPath, { create: true });
      rawEmptyMig.run(
        'CREATE TABLE "__devtools_migrations" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric);',
      );
      rawEmptyMig.close(true);
      expect(
        (
          await runPlatform(
            inspectDatabase({
              path: emptyMigPath,
              mode: "read",
              migrations: twoMigrations,
            }),
          )
        ).status,
      ).toBe("diverged");

      // 16. WAL DB inside chmod 0555 directory -> unwritable
      const walRoDir = join(tmpDir, "wal-ro-dir");
      mkdirSync(walRoDir);
      const walRoDb = join(walRoDir, "wal.db");
      {
        const rawWal = new BunSqliteDatabase(walRoDb, { create: true });
        rawWal.run("PRAGMA journal_mode = WAL;");
        await runPlatform(initializeBaselineSchema(rawWal));
        rawWal.close(true);
      }
      chmodSync(walRoDir, 0o555);
      try {
        expect(
          (
            await runPlatformDenied(
              [walRoDir],
              inspectDatabase({ path: walRoDb, mode: "read" }),
            )
          ).status,
        ).toBe("unwritable");
      } finally {
        chmodSync(walRoDir, 0o755);
      }

      // 16b. Symlinked DB file accepted; broken/dir symlinks are path_error
      const validLink = join(tmpDir, "valid-link.db");
      symlinkSync(currentPath, validLink);
      expect(
        (await runPlatform(inspectDatabase({ path: validLink, mode: "read" })))
          .status,
      ).toBe("current");

      const dirLink = join(tmpDir, "dir-link");
      symlinkSync(tmpDir, dirLink);
      expect(
        (await runPlatform(inspectDatabase({ path: dirLink, mode: "read" })))
          .status,
      ).toBe("path_error");

      const brokenLink = join(tmpDir, "broken-link.db");
      symlinkSync(join(tmpDir, "does-not-exist.db"), brokenLink);
      expect(
        (await runPlatform(inspectDatabase({ path: brokenLink, mode: "read" })))
          .status,
      ).toBe("path_error");

      // 16b2. Directory with 0o000 -> unwritable
      const noExecDir = join(tmpDir, "no-exec-dir");
      mkdirSync(noExecDir);
      writeFileSync(join(noExecDir, "hidden.db"), "");
      chmodSync(noExecDir, 0o000);
      try {
        expect(
          (
            await runPlatformDenied(
              [noExecDir],
              inspectDatabase({
                path: join(noExecDir, "hidden.db"),
                mode: "read",
              }),
            )
          ).status,
        ).toBe("unwritable");
      } finally {
        chmodSync(noExecDir, 0o755);
      }

      // 16c. Corrupt error remediation derives backup directory from dbPath
      const corruptErr = new DatabaseCompatibilityError({
        reason: new DatabaseCorruptReason({
          dbPath: currentPath,
          description: "Database is corrupt.",
        }),
      });
      expect(corruptErr.remediation).toContain(resolveBackupDir(currentPath));
      expect(corruptErr.remediation).toContain("move the corrupted file aside");
      expect(corruptErr.remediation).not.toContain("remove");
      expect(corruptErr.remediation).not.toContain("~/.devtools/backups/");

      // 16d. Exhaustive assertInspectionCompatible & getPlatformErrorReason edge coverage
      expect(getPlatformErrorReason(null)).toEqual({ tag: "", causeCode: "" });
      expect(
        getPlatformErrorReason(
          Object.assign(new Error("boom"), { code: "EIO" }),
        ),
      ).toEqual({ tag: "", causeCode: "EIO" });
      for (const status of [
        "missing",
        "empty",
        "current",
        "outdated",
      ] as const) {
        expect(() => {
          assertInspectionCompatible({
            status,
            path: currentPath,
            pendingCount: 0,
            appliedCount: 0,
            writable: true,
          });
        }).not.toThrow();
      }
      for (const status of [
        "newer",
        "foreign",
        "diverged",
        "corrupt",
        "path_error",
        "locked",
        "unwritable",
      ] as const) {
        let compatErr: unknown;
        try {
          assertInspectionCompatible({
            status,
            path: currentPath,
            pendingCount: 0,
            appliedCount: 1,
            writable: false,
          });
        } catch (err) {
          compatErr = err;
        }
        expect(compatErr).toBeInstanceOf(DatabaseCompatibilityError);
        expect((compatErr as DatabaseCompatibilityError).kind).toBe(status);
      }

      // 17. Mid-page corruption fails PRAGMA quick_check(1)
      const midCorruptPath = join(tmpDir, "mid-corrupt.db");
      await withDatabase(
        { path: midCorruptPath, idleTimeoutMs: 0 },
        async (db) => {
          await Effect.runPromise(db.ensureReady);
          await Effect.runPromise(
            db.write((tx) => {
              tx.insert(systemMetadata)
                .values({ key: "k1", value: "v1", updatedAt: new Date() })
                .run();
            }),
          );
        },
      );
      const bytes = new Uint8Array(readFileSync(midCorruptPath));
      if (bytes.length > 4096) {
        for (let p = 4096; p < bytes.length; p += 4096) {
          bytes.fill(0xff, p, Math.min(p + 32, bytes.length));
        }
        writeFileSync(midCorruptPath, bytes);
        expect(
          (
            await runPlatform(
              inspectDatabase({ path: midCorruptPath, mode: "read" }),
            )
          ).status,
        ).toBe("corrupt");
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports read-only Database.read() on chmod 0444 current DB and rejects FK violations on migration", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-ro-fk-"));
    try {
      const roDbPath = join(tmpDir, "ro-current.db");
      await withDatabase({ path: roDbPath, idleTimeoutMs: 0 }, async (db) => {
        await Effect.runPromise(db.ensureReady);
      });
      chmodSync(roDbPath, 0o444);
      try {
        expect(
          (
            await runPlatformDenied(
              [roDbPath],
              inspectDatabase({ path: roDbPath, mode: "read" }),
            )
          ).writable,
        ).toBe(false);
        await withDatabase(
          { path: roDbPath, idleTimeoutMs: 0 },
          async (roHandle) => {
            expect(
              await Effect.runPromise(
                roHandle.read((db) => db.select().from(systemMetadata).all()),
              ),
            ).toEqual([]);
          },
        );
      } finally {
        chmodSync(roDbPath, 0o644);
      }

      const fkMem = new BunSqliteDatabase(":memory:");
      const m1 = await resolveEmbeddedMigrations([{ tag: "m1", when: 1000 }], {
        m1: "CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INTEGER REFERENCES p(id));",
      });
      const m2BadFk = await resolveEmbeddedMigrations(
        [
          { tag: "m1", when: 1000 },
          { tag: "m2", when: 2000 },
        ],
        {
          m1: "CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INTEGER REFERENCES p(id));",
          m2: "INSERT INTO c (id, p_id) VALUES (1, 999);",
        },
      );
      await runPlatform(initializeBaselineSchema(fkMem, m1));
      await expect(
        runPlatform(initializeBaselineSchema(fkMem, m2BadFk)),
      ).rejects.toThrow("Foreign key integrity check failed");
      const m2BadSql = await resolveEmbeddedMigrations(
        [
          { tag: "m1", when: 1000 },
          { tag: "m2", when: 2000 },
        ],
        {
          m1: "CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INTEGER REFERENCES p(id));",
          m2: "INVALID SQL SYNTAX;",
        },
      );
      await expect(
        runPlatform(initializeBaselineSchema(fkMem, m2BadSql)),
      ).rejects.toThrow(/syntax error/i);
      const origFkRun = fkMem.run.bind(fkMem);
      fkMem.run = (sqlText, ...args) => {
        if (sqlText === "INVALID SQL SYNTAX;") {
          // oxlint-disable-next-line typescript/only-throw-error -- exercises non-Error fallback message in migrator catch
          throw "non-error migration throw";
        }
        return origFkRun(sqlText, ...args);
      };
      try {
        await expect(
          runPlatform(initializeBaselineSchema(fkMem, m2BadSql)),
        ).rejects.toThrow("SQLite migration transaction failed.");
      } finally {
        fkMem.run = origFkRun;
      }
      fkMem.close(true);

      // Simulate VACUUM INTO ? failure on upgrade inside client-connection & migrator
      const vacuumFailDb = join(tmpDir, "vacuum-fail.db");
      const rawVacuum = new BunSqliteDatabase(vacuumFailDb, { create: true });
      const initOnly = await resolveEmbeddedMigrations(
        [{ tag: "0000_init", when: 1000 }],
        {
          "0000_init": readFileSync(
            join(import.meta.dir, "../drizzle/0000_init.sql"),
            "utf8",
          ),
        },
      );
      await runPlatform(initializeBaselineSchema(rawVacuum, initOnly));
      rawVacuum.close(true);
      const originalRun = Object.getOwnPropertyDescriptor(
        BunSqliteDatabase.prototype,
        "run",
      )?.value as typeof BunSqliteDatabase.prototype.run;
      const runSpy = BunSqliteDatabase.prototype;
      const patchedRun = function (
        this: BunSqliteDatabase,
        query: string,
        ...params: Parameters<typeof originalRun> extends [unknown, ...infer R]
          ? R
          : never
      ) {
        if (query.startsWith("VACUUM INTO")) {
          throw new Error("simulated vacuum failure");
        }
        return originalRun.call(this, query, ...params);
      };
      runSpy.run = patchedRun;
      try {
        await withDatabase(
          { path: vacuumFailDb, idleTimeoutMs: 0 },
          async (handle) => {
            await expect(
              Effect.runPromise(handle.ensureReady),
            ).rejects.toMatchObject({ kind: "corrupt" });
          },
        );
      } finally {
        runSpy.run = originalRun;
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("keeps read() strictly zero-file via cached readonly deserialized baseline bytes when missing or 0-byte empty", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-zerofile-"));
    try {
      const missingPath = join(tmpDir, "never-created", "devtools.db");
      await withDatabase(
        { path: missingPath, idleTimeoutMs: 0 },
        async (handle) => {
          const rows = await Effect.runPromise(
            handle.read((db) => db.select().from(systemMetadata).all()),
          );
          expect(rows).toEqual([]);
          // Second read reuses cached baseline bytes and rejects writes
          await expect(
            Effect.runPromise(
              handle.read((db) => {
                db.insert(systemMetadata)
                  .values({
                    key: "blocked",
                    value: "nope",
                    updatedAt: new Date(),
                  })
                  .run();
              }),
            ),
          ).rejects.toThrow(/readonly/i);
          expect(existsSync(missingPath)).toBe(false);
          expect(existsSync(join(tmpDir, "never-created"))).toBe(false);
        },
      );

      const emptyPath = join(tmpDir, "empty.db");
      writeFileSync(emptyPath, "");
      await withDatabase(
        { path: emptyPath, idleTimeoutMs: 0 },
        async (emptyHandle) => {
          expect(
            await Effect.runPromise(
              emptyHandle.read((db) => db.select().from(systemMetadata).all()),
            ),
          ).toEqual([]);
          expect(statSync(emptyPath).size).toBe(0);
        },
      );

      await withDatabase(
        { path: missingPath, autoInit: false, idleTimeoutMs: 0 },
        async (noInitHandle) => {
          await expect(
            Effect.runPromise(
              noInitHandle.read((db) => db.select().from(systemMetadata).all()),
            ),
          ).rejects.toThrow();
        },
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects outdated databases on read() with upgrade guidance without mutating or creating backups", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-outdated-ro-"));
    try {
      const dbPath = join(tmpDir, "outdated.db");
      const raw = new BunSqliteDatabase(dbPath, { create: true });
      const firstOnly = await resolveEmbeddedMigrations(
        [{ tag: "0000_init", when: 1000 }],
        {
          "0000_init": readFileSync(
            join(import.meta.dir, "../drizzle/0000_init.sql"),
            "utf8",
          ),
        },
      );
      await runPlatform(initializeBaselineSchema(raw, firstOnly));
      raw.close(true);

      await withDatabase({ path: dbPath, idleTimeoutMs: 0 }, async (handle) => {
        let caught: unknown;
        try {
          await Effect.runPromise(
            handle.read((db) => db.select().from(systemMetadata).all()),
          );
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(DatabaseCompatibilityError);
        expect((caught as DatabaseCompatibilityError).kind).toBe("outdated");
        expect((caught as DatabaseCompatibilityError).remediation).toContain(
          "devtools web",
        );
        expect(
          (await runPlatform(inspectDatabase({ path: dbPath, mode: "read" })))
            .status,
        ).toBe("outdated");
        expect(existsSync(resolveBackupDir(dbPath))).toBe(false);
      });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("creates hot parameterized VACUUM INTO ? backups (including quotes/spaces/Unicode) with 0o600, retains last 5, and toggles foreign_keys outside BEGIN IMMEDIATE", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-backup-"));
    try {
      const dbPath = join(tmpDir, "devtools.db");
      const m1 = await resolveEmbeddedMigrations([{ tag: "m1", when: 1000 }], {
        m1: "CREATE TABLE parent (id INTEGER PRIMARY KEY); CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id)); INSERT INTO parent VALUES (1); INSERT INTO child VALUES (10, 1);",
      });
      const m1And2 = await resolveEmbeddedMigrations(
        [
          { tag: "m1", when: 1000 },
          { tag: "m2", when: 2000 },
        ],
        {
          m1: "CREATE TABLE parent (id INTEGER PRIMARY KEY); CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id)); INSERT INTO parent VALUES (1); INSERT INTO child VALUES (10, 1);",
          m2: "ALTER TABLE child ADD COLUMN label TEXT DEFAULT 'ok';",
        },
      );

      const raw = new BunSqliteDatabase(dbPath, { create: true });
      raw.run("PRAGMA journal_mode = WAL;");
      await runPlatform(initializeBaselineSchema(raw, m1));

      // Verify parameterized VACUUM INTO ? safely handles single quotes, spaces, and Unicode
      const trickyDbPath = join(tmpDir, "user's db é.db");
      const trickyBackup = await runPlatform(
        createPreUpgradeBackup(raw, trickyDbPath),
      );
      expect(existsSync(trickyBackup)).toBe(true);

      const otherDbPath = join(tmpDir, "other.db");
      const otherBackup = await runPlatform(
        createPreUpgradeBackup(raw, otherDbPath),
      );
      expect(existsSync(otherBackup)).toBe(true);

      const spaceDbPath = join(tmpDir, "a b.db");
      const spaceBackup = await runPlatform(
        createPreUpgradeBackup(raw, spaceDbPath),
      );
      expect(existsSync(spaceBackup)).toBe(true);

      const underscoreDbPath = join(tmpDir, "a_b.db");
      for (let i = 0; i < 6; i++) {
        const b = await runPlatform(
          createPreUpgradeBackup(raw, underscoreDbPath),
        );
        expect(existsSync(b)).toBe(true);
      }
      expect(existsSync(spaceBackup)).toBe(true);

      for (let i = 0; i < 6; i++) {
        const b = await runPlatform(createPreUpgradeBackup(raw, dbPath));
        expect(existsSync(b)).toBe(true);
        expect(statSync(b).mode & 0o777).toBe(0o600);
      }
      const backupDir = join(tmpDir, "backups");
      expect(statSync(backupDir).mode & 0o777).toBe(0o700);
      expect(existsSync(otherBackup)).toBe(true);
      expect(existsSync(spaceBackup)).toBe(true);
      expect(existsSync(trickyBackup)).toBe(true);
      // 5 devtools.db + 5 a_b.db + 1 a b.db + 1 other.db + 1 user's db é.db = 13
      expect(readdirSync(backupDir)).toHaveLength(13);

      await runPlatform(initializeBaselineSchema(raw, m1And2, { dbPath }));
      const fkState = raw
        .query<{ foreign_keys: number }, []>("PRAGMA foreign_keys;")
        .get();
      expect(fkState?.foreign_keys).toBe(1);
      raw.close(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("tracks per-instance daemon PID files in daemons/ and blocks schema upgrades while a peer daemon is running", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-daemon-pid-"));
    try {
      const dbPath = join(tmpDir, "devtools.db");
      const pidDir = await runPlatform(resolveDaemonPidPath({ dbPath }));
      expect(pidDir).toBe(join(tmpDir, "daemons"));
      expect(
        await runPlatform(resolveDaemonPidPath({ env: { NODE_ENV: "test" } })),
      ).toBeNull();
      expect(
        await runPlatform(resolveDaemonPidPath({ isStandalone: false })),
      ).not.toBeNull();
      expect(
        await runPlatform(resolveDaemonPidPath({ dbPath: ":memory:" })),
      ).toBeNull();
      expect(await runPlatform(listLiveDaemons(null))).toEqual([]);
      await runPlatform(removeDaemonInfo(join(tmpDir, "missing-daemons-dir")));

      expect(isPidAlive(process.pid)).toBe(true);
      expect(
        isPidAlive(12345, () => {
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        }),
      ).toBe(true);
      expect(
        isPidAlive(12345, () => {
          throw Object.assign(new Error("ESRCH"), { code: "ESRCH" });
        }),
      ).toBe(false);
      expect(isPidAlive(-1)).toBe(false);

      const peerDaemon = Bun.spawn(["sleep", "30"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        const peerFile = await runPlatform(
          writeDaemonInfo(pidDir, {
            pid: peerDaemon.pid,
            port: 4000,
            hostname: "127.0.0.1",
            startedAt: new Date().toISOString(),
          }),
        );
        expect(peerFile).not.toBeNull();
        expect((await runPlatform(readLiveDaemonInfo(pidDir)))?.pid).toBe(
          peerDaemon.pid,
        );
        expect(await runPlatform(listLiveDaemons(pidDir))).toHaveLength(1);

        const raw = new BunSqliteDatabase(dbPath, { create: true });
        const firstOnly = await resolveEmbeddedMigrations(
          [{ tag: "0000_init", when: 1000 }],
          {
            "0000_init": readFileSync(
              join(import.meta.dir, "../drizzle/0000_init.sql"),
              "utf8",
            ),
          },
        );
        await runPlatform(initializeBaselineSchema(raw, firstOnly));
        raw.close(true);

        await withDatabase(
          { path: dbPath, idleTimeoutMs: 0 },
          async (handle) => {
            let caught: unknown;
            try {
              await Effect.runPromise(handle.ensureReady);
            } catch (err) {
              caught = err;
            }
            expect(caught).toBeInstanceOf(DatabaseCompatibilityError);
            expect((caught as DatabaseCompatibilityError).kind).toBe(
              "daemon_active",
            );
          },
        );
      } finally {
        peerDaemon.kill();
        await peerDaemon.exited;
        await runPlatform(removeDaemonInfo(pidDir, peerDaemon.pid));
      }

      // Per-instance isolation
      const selfFile1 = await runPlatform(
        writeDaemonInfo(pidDir, {
          pid: process.pid,
          port: 4001,
          hostname: "127.0.0.1",
          startedAt: new Date().toISOString(),
        }),
      );
      const selfFile2 = await runPlatform(
        writeDaemonInfo(pidDir, {
          pid: process.pid,
          port: 4002,
          hostname: "127.0.0.1",
          startedAt: new Date().toISOString(),
        }),
      );
      await runPlatform(removeDaemonInfo(null));
      expect(
        await runPlatform(
          writeDaemonInfo(null, {
            pid: process.pid,
            port: 4000,
            hostname: "127.0.0.1",
            startedAt: new Date().toISOString(),
          }),
        ),
      ).toBeNull();
      await runPlatform(removeDaemonInfo(selfFile1, process.pid + 1));
      expect(existsSync(selfFile1!)).toBe(true);
      await runPlatform(removeDaemonInfo(selfFile1, process.pid));
      expect(existsSync(selfFile1!)).toBe(false);
      expect(existsSync(selfFile2!)).toBe(true);
      await runPlatform(removeDaemonInfo(selfFile2, process.pid));
      expect(existsSync(selfFile2!)).toBe(false);

      // Corrupt and non-json entries
      const badJson = join(pidDir!, "corrupt.json");
      const scalarJson = join(pidDir!, "scalar.json");
      const badPidJson = join(pidDir!, "bad-pid.json");
      writeFileSync(badJson, "not-json");
      writeFileSync(scalarJson, JSON.stringify("scalar"));
      writeFileSync(badPidJson, JSON.stringify({ pid: -1 }));
      writeFileSync(join(pidDir!, ".tmp-ignored"), "partial");
      expect(await runPlatform(readLiveDaemonInfo(pidDir))).toBeNull();
      await runPlatform(removeDaemonInfo(pidDir, process.pid));
      expect(existsSync(badJson)).toBe(false);
      expect(existsSync(scalarJson)).toBe(false);
      expect(existsSync(badPidJson)).toBe(false);

      // writeDaemonInfo cleans up temp file and rethrows on write failure
      chmodSync(pidDir!, 0o555);
      try {
        await expect(
          runPlatformDenied(
            [pidDir!],
            writeDaemonInfo(pidDir, {
              pid: process.pid,
              port: 4000,
              hostname: "127.0.0.1",
              startedAt: new Date().toISOString(),
            }),
          ),
        ).rejects.toThrow();
      } finally {
        chmodSync(pidDir!, 0o700);
      }

      const deadFile = await runPlatform(
        writeDaemonInfo(pidDir, {
          pid: 999_999_999,
          port: 4000,
          hostname: "127.0.0.1",
          startedAt: new Date().toISOString(),
        }),
      );
      expect(
        await runPlatform(readLiveDaemonInfo(pidDir, () => false)),
      ).toBeNull();
      expect(existsSync(deadFile!)).toBe(false);

      // Self-PID guard
      await runPlatform(
        writeDaemonInfo(pidDir, {
          pid: process.pid,
          port: 4000,
          hostname: "127.0.0.1",
          startedAt: new Date().toISOString(),
        }),
      );
      expect((await runPlatform(readLiveDaemonInfo(pidDir)))?.pid).toBe(
        process.pid,
      );

      // Upgrade with initialInspection passed in works cleanly
      const inspection = await runPlatform(
        inspectDatabase({ path: dbPath, mode: "read-write" }),
      );
      expect(inspection.status).toBe("outdated");
      await withDatabase(
        { path: dbPath, idleTimeoutMs: 0, initialInspection: inspection },
        async (upgraded) => {
          await Effect.runPromise(upgraded.ensureReady);
          expect(
            await Effect.runPromise(
              upgraded.read((db) => db.select().from(systemMetadata).all()),
            ),
          ).toEqual([]);
          expect(readdirSync(join(tmpDir, "backups"))).toHaveLength(1);
        },
      );
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("canonicalizes existing symlinked database paths across inspection, daemon lookup, backups, and Database", async () => {
    const tmpDir = realpathSync(
      mkdtempSync(join(tmpdir(), "devtools-symlink-canon-")),
    );
    try {
      const realDir = join(tmpDir, "real");
      const aliasDir = join(tmpDir, "alias");
      mkdirSync(realDir, { recursive: true });
      mkdirSync(aliasDir, { recursive: true });

      const realDbPath = join(realDir, "devtools.db");
      const linkDbPath = join(aliasDir, "link.db");

      const raw = new BunSqliteDatabase(realDbPath, { create: true });
      const firstOnly = await resolveEmbeddedMigrations(
        [{ tag: "0000_init", when: 1000 }],
        {
          "0000_init": readFileSync(
            join(import.meta.dir, "../drizzle/0000_init.sql"),
            "utf8",
          ),
        },
      );
      await runPlatform(initializeBaselineSchema(raw, firstOnly));
      raw.close(true);

      symlinkSync(realDbPath, linkDbPath);

      const inspected = await runPlatform(
        inspectDatabase({ path: linkDbPath, mode: "read" }),
      );
      expect(inspected.status).toBe("outdated");
      expect(inspected.path).toBe(realDbPath);

      const realPidDir = await runPlatform(
        resolveDaemonPidPath({ dbPath: realDbPath }),
      );
      expect(
        await runPlatform(resolveDaemonPidPath({ dbPath: linkDbPath })),
      ).toBe(realPidDir);

      const peerDaemon = Bun.spawn(["sleep", "30"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        await runPlatform(
          writeDaemonInfo(realPidDir, {
            pid: peerDaemon.pid,
            port: 4000,
            hostname: "127.0.0.1",
            startedAt: new Date().toISOString(),
          }),
        );

        await withDatabase(
          { path: linkDbPath, idleTimeoutMs: 0 },
          async (blockedHandle) => {
            await expect(
              Effect.runPromise(blockedHandle.ensureReady),
            ).rejects.toThrow("devtools web");
          },
        );
      } finally {
        peerDaemon.kill();
        await peerDaemon.exited;
        await runPlatform(removeDaemonInfo(realPidDir, peerDaemon.pid));
      }

      await withDatabase(
        { path: linkDbPath, idleTimeoutMs: 0 },
        async (upgradeHandle) => {
          await Effect.runPromise(upgradeHandle.ensureReady);
          expect(upgradeHandle.path).toBe(realDbPath);
          expect(existsSync(join(realDir, "backups"))).toBe(true);
          expect(existsSync(join(aliasDir, "backups"))).toBe(false);
        },
      );

      // Foreign DB passed directly to initializeBaselineSchema is left untouched
      const foreignPath = join(tmpDir, "foreign-direct.db");
      const rawForeign = new BunSqliteDatabase(foreignPath, { create: true });
      rawForeign.run("CREATE TABLE external_data (id INTEGER PRIMARY KEY);");
      await runPlatform(initializeBaselineSchema(rawForeign));
      rawForeign.close(true);

      // Backup directory PlatformError maps to DatabaseUnwritableReason / DatabasePathErrorReason
      const backupFailPath = join(tmpDir, "backup-fail.db");
      const rawBackupFail = new BunSqliteDatabase(backupFailPath, {
        create: true,
      });
      await runPlatform(initializeBaselineSchema(rawBackupFail, firstOnly));
      rawBackupFail.close(true);
      const backupsFilePath = join(tmpDir, "backups");
      writeFileSync(backupsFilePath, "not-a-directory");
      await withDatabase(
        { path: backupFailPath, idleTimeoutMs: 0 },
        async (handle) => {
          await expect(
            Effect.runPromise(handle.ensureReady),
          ).rejects.toMatchObject({ kind: "path_error" });
        },
      );
      rmSync(backupsFilePath, { force: true });
      const roBackupParent = join(tmpDir, "ro-backup-parent");
      mkdirSync(roBackupParent);
      const roBackupDb = join(roBackupParent, "devtools.db");
      const rawRoBackup = new BunSqliteDatabase(roBackupDb, { create: true });
      await runPlatform(initializeBaselineSchema(rawRoBackup, firstOnly));
      rawRoBackup.close(true);
      const deniedFsLayer = Layer.effect(
        FileSystem.FileSystem,
        Effect.gen(function* () {
          const base = yield* FileSystem.FileSystem;
          return {
            ...base,
            makeDirectory: (dirPath, opts) =>
              dirPath.endsWith("backups")
                ? Effect.fail(
                    PlatformError.systemError({
                      _tag: "PermissionDenied",
                      module: "FileSystem",
                      method: "makeDirectory",
                      pathOrDescriptor: dirPath,
                    }),
                  )
                : base.makeDirectory(dirPath, opts),
          };
        }),
      ).pipe(Layer.provide(BunDbPlatformLayer));
      await expect(
        Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const db = yield* Database;
              yield* db.ensureReady;
            }).pipe(
              Effect.provide(
                Database.layer({ path: roBackupDb, idleTimeoutMs: 0 }).pipe(
                  Layer.provide(
                    Layer.mergeAll(BunDbPlatformLayer, deniedFsLayer),
                  ),
                ),
              ),
            ),
          ),
        ),
      ).rejects.toMatchObject({ kind: "unwritable" });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("resolvePath resolves nested workspace target without opening SQLite and stays consistent after initialization", async () => {
    const tmpDir = realpathSync(mkdtempSync(join(tmpdir(), "devtools-ws-")));
    const nestedDir = join(tmpDir, "packages", "nested");
    mkdirSync(join(tmpDir, ".git"), { recursive: true });
    mkdirSync(nestedDir, { recursive: true });
    const expectedDbPath = join(tmpDir, ".devtools", "devtools.db");

    const managed = createManagedDatabase({
      env: { NODE_ENV: "development" },
      cwd: () => nestedDir,
      isStandalone: false,
      idleTimeoutMs: 0,
    });
    try {
      expect(managed.db.path).toBe(join(nestedDir, ".devtools", "devtools.db"));
      const resolvedBefore = await Effect.runPromise(managed.db.resolvePath);
      expect(resolvedBefore).toBe(expectedDbPath);
      expect(managed.db.path).toBe(expectedDbPath);
      expect(existsSync(join(tmpDir, ".devtools"))).toBe(false);
      expect(existsSync(join(nestedDir, ".devtools"))).toBe(false);

      await Effect.runPromise(managed.db.ensureReady);
      expect(await Effect.runPromise(managed.db.resolvePath)).toBe(
        expectedDbPath,
      );
      expect(managed.db.path).toBe(expectedDbPath);
    } finally {
      await managed.dispose();
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
