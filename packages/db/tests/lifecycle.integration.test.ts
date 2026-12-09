import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  accessSync,
  chmodSync,
  constants,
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
import {
  createPreUpgradeBackup,
  DatabaseCompatibilityError,
  inspectDatabase,
  isPidAlive,
  listLiveDaemons,
  openDb,
  readLiveDaemonInfo,
  removeDaemonInfo,
  resolveDaemonPidPath,
  systemMetadata,
  writeDaemonInfo,
} from "../src";
import { resolveBackupDir } from "../src/errors";
import {
  initializeBaselineSchema,
  resolveEmbeddedMigrations,
} from "../src/migrator";

function deniesWriteAccess(targetPath: string): boolean {
  try {
    accessSync(targetPath, constants.W_OK);
    return false;
  } catch {
    return true;
  }
}

describe("Database preflight inspection, backups, and daemon PID guard (packages/db)", () => {
  it("classifies missing, empty, current, outdated, newer, foreign, diverged, corrupt, path_error, locked, and unwritable states", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-inspect-"));
    try {
      // 0. :memory:
      expect(inspectDatabase({ path: ":memory:", mode: "read" }).status).toBe(
        "missing",
      );

      // 1. Missing
      const missingPath = join(tmpDir, "nested", "missing.db");
      expect(inspectDatabase({ path: missingPath, mode: "read" }).status).toBe(
        "missing",
      );
      expect(existsSync(join(tmpDir, "nested"))).toBe(false);

      // 2. Empty 0-byte
      const emptyZeroPath = join(tmpDir, "empty-zero.db");
      writeFileSync(emptyZeroPath, "");
      expect(
        inspectDatabase({ path: emptyZeroPath, mode: "read" }).status,
      ).toBe("empty");

      // 3. Current
      const currentPath = join(tmpDir, "current.db");
      {
        using db = openDb({ path: currentPath, idleTimeoutMs: 0 });
        db.ensureReady();
      }
      expect(inspectDatabase({ path: currentPath, mode: "read" }).status).toBe(
        "current",
      );

      // 4. Read-only (chmod 0444) passes read mode but fails read-write mode (when OS enforces mode bits)
      chmodSync(currentPath, 0o444);
      expect(inspectDatabase({ path: currentPath, mode: "read" }).status).toBe(
        "current",
      );
      if (deniesWriteAccess(currentPath)) {
        expect(
          inspectDatabase({ path: currentPath, mode: "read-write" }).status,
        ).toBe("unwritable");
      }
      chmodSync(currentPath, 0o644);

      // 5. Outdated (1 of 2 migrations)
      const outdatedPath = join(tmpDir, "outdated.db");
      const twoMigrations = resolveEmbeddedMigrations(
        [
          { tag: "m1", when: 1000 },
          { tag: "m2", when: 2000 },
        ],
        {
          m1: "CREATE TABLE t1 (id INTEGER PRIMARY KEY);",
          m2: "CREATE TABLE t2 (id INTEGER PRIMARY KEY);",
        },
      );
      const rawOutdated = new Database(outdatedPath, { create: true });
      initializeBaselineSchema(rawOutdated, [twoMigrations[0]!]);
      rawOutdated.close(true);
      const outdatedRes = inspectDatabase({
        path: outdatedPath,
        mode: "read-write",
        migrations: twoMigrations,
      });
      expect(outdatedRes.status).toBe("outdated");
      expect(outdatedRes.pendingCount).toBe(1);

      // 6. Newer (has extra unknown migration after known ones)
      const newerPath = join(tmpDir, "newer.db");
      const threeMigrations = resolveEmbeddedMigrations(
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
      const rawNewer = new Database(newerPath, { create: true });
      initializeBaselineSchema(rawNewer, threeMigrations);
      rawNewer.close(true);
      expect(
        inspectDatabase({
          path: newerPath,
          mode: "read",
          migrations: twoMigrations,
        }).status,
      ).toBe("newer");

      // 7. Foreign
      const foreignPath = join(tmpDir, "foreign.db");
      const rawForeign = new Database(foreignPath, { create: true });
      rawForeign.run("CREATE TABLE other (id INTEGER PRIMARY KEY);");
      rawForeign.close(true);
      expect(inspectDatabase({ path: foreignPath, mode: "read" }).status).toBe(
        "foreign",
      );

      // 8. Diverged (unknown hash without prefix)
      const divergedPath = join(tmpDir, "diverged.db");
      const rawDiverged = new Database(divergedPath, { create: true });
      rawDiverged.run(
        'CREATE TABLE "__devtools_migrations" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric);',
      );
      rawDiverged.run(
        `INSERT INTO "__devtools_migrations" ("hash", "created_at") VALUES ('unknown-hash', 1000);`,
      );
      rawDiverged.close(true);
      expect(
        inspectDatabase({
          path: divergedPath,
          mode: "read",
          migrations: twoMigrations,
        }).status,
      ).toBe("diverged");

      // 9. Corrupt
      const corruptPath = join(tmpDir, "corrupt.db");
      writeFileSync(corruptPath, "not a sqlite database");
      expect(inspectDatabase({ path: corruptPath, mode: "read" }).status).toBe(
        "corrupt",
      );

      // 10. Path error (directory as dbPath, and file as parent dir)
      const dirAsDb = join(tmpDir, "subdir");
      mkdirSync(dirAsDb);
      expect(inspectDatabase({ path: dirAsDb, mode: "read" }).status).toBe(
        "path_error",
      );
      const fileAsParent = join(corruptPath, "devtools.db");
      expect(inspectDatabase({ path: fileAsParent, mode: "read" }).status).toBe(
        "path_error",
      );

      // 11. Locked (BEGIN EXCLUSIVE held on DELETE-mode DB blocks readers with SQLITE_BUSY)
      const lockedPath = join(tmpDir, "locked.db");
      {
        using db = openDb({ path: lockedPath, idleTimeoutMs: 0 });
        db.ensureReady();
      }
      const lockHolder = new Database(lockedPath);
      lockHolder.run("PRAGMA journal_mode = DELETE;");
      lockHolder.run("BEGIN EXCLUSIVE;");
      try {
        expect(inspectDatabase({ path: lockedPath, mode: "read" }).status).toBe(
          "locked",
        );
      } finally {
        lockHolder.run("ROLLBACK;");
        lockHolder.close(true);
      }

      // 12. Empty SQLite DB (0 tables, >0 bytes) & unwritable 0-byte file in read-write
      const emptySqlitePath = join(tmpDir, "empty-sqlite.db");
      const rawEmptySqlite = new Database(emptySqlitePath, { create: true });
      rawEmptySqlite.run(
        "CREATE TABLE temp_x (id INTEGER); DROP TABLE temp_x;",
      );
      rawEmptySqlite.close(true);
      expect(
        inspectDatabase({ path: emptySqlitePath, mode: "read" }).status,
      ).toBe("empty");

      const roZeroPath = join(tmpDir, "ro-zero.db");
      writeFileSync(roZeroPath, "");
      chmodSync(roZeroPath, 0o444);
      if (deniesWriteAccess(roZeroPath)) {
        expect(
          inspectDatabase({ path: roZeroPath, mode: "read-write" }).status,
        ).toBe("unwritable");
      }
      chmodSync(roZeroPath, 0o644);

      // 13. Unwritable parent directory for missing DB in read-write mode
      const roDir = join(tmpDir, "ro-dir");
      mkdirSync(roDir);
      chmodSync(roDir, 0o555);
      try {
        if (deniesWriteAccess(roDir)) {
          expect(
            inspectDatabase({
              path: join(roDir, "new.db"),
              mode: "read-write",
            }).status,
          ).toBe("unwritable");
        }
      } finally {
        chmodSync(roDir, 0o755);
      }

      // 14. Set-based known migration classification (subset -> outdated, reordered -> current, duplicate -> diverged)
      const subsetOrderPath = join(tmpDir, "subset-order.db");
      const rawSubset = new Database(subsetOrderPath, { create: true });
      initializeBaselineSchema(rawSubset, [twoMigrations[1]!]);
      rawSubset.close(true);
      const subsetRes = inspectDatabase({
        path: subsetOrderPath,
        mode: "read",
        migrations: twoMigrations,
      });
      expect(subsetRes.status).toBe("outdated");
      expect(subsetRes.pendingCount).toBe(1);

      const reorderedPath = join(tmpDir, "reordered.db");
      const rawReordered = new Database(reorderedPath, { create: true });
      initializeBaselineSchema(rawReordered, [twoMigrations[1]!]);
      initializeBaselineSchema(rawReordered, [twoMigrations[0]!]);
      rawReordered.close(true);
      expect(
        inspectDatabase({
          path: reorderedPath,
          mode: "read",
          migrations: twoMigrations,
        }).status,
      ).toBe("current");

      const dupPath = join(tmpDir, "duplicate-mig.db");
      const rawDup = new Database(dupPath, { create: true });
      initializeBaselineSchema(rawDup, [twoMigrations[0]!]);
      rawDup.run(
        'INSERT INTO "__devtools_migrations" (hash, created_at) VALUES (?, ?)',
        [twoMigrations[0]!.hash, Date.now()],
      );
      rawDup.close(true);
      expect(
        inspectDatabase({
          path: dupPath,
          mode: "read",
          migrations: twoMigrations,
        }).status,
      ).toBe("diverged");

      // 15. Empty __devtools_migrations table alongside user tables
      const emptyMigPath = join(tmpDir, "empty-mig.db");
      const rawEmptyMig = new Database(emptyMigPath, { create: true });
      rawEmptyMig.run(
        'CREATE TABLE "__devtools_migrations" (id INTEGER PRIMARY KEY AUTOINCREMENT, hash text NOT NULL, created_at numeric);',
      );
      rawEmptyMig.close(true);
      expect(
        inspectDatabase({
          path: emptyMigPath,
          mode: "read",
          migrations: twoMigrations,
        }).status,
      ).toBe("diverged");

      // 16. WAL DB inside chmod 0555 directory -> unwritable (SQLITE_READONLY_DIRECTORY)
      const walRoDir = join(tmpDir, "wal-ro-dir");
      mkdirSync(walRoDir);
      const walRoDb = join(walRoDir, "wal.db");
      {
        const rawWal = new Database(walRoDb, { create: true });
        rawWal.run("PRAGMA journal_mode = WAL;");
        initializeBaselineSchema(rawWal);
        rawWal.close(true);
      }
      chmodSync(walRoDir, 0o555);
      try {
        if (deniesWriteAccess(walRoDir)) {
          expect(inspectDatabase({ path: walRoDb, mode: "read" }).status).toBe(
            "unwritable",
          );
        }
      } finally {
        chmodSync(walRoDir, 0o755);
      }

      // 16b. Symlinked database file is accepted, while broken/dir symlinks are path_error
      const validLink = join(tmpDir, "valid-link.db");
      symlinkSync(currentPath, validLink);
      expect(inspectDatabase({ path: validLink, mode: "read" }).status).toBe(
        "current",
      );

      const dirLink = join(tmpDir, "dir-link");
      symlinkSync(tmpDir, dirLink);
      expect(inspectDatabase({ path: dirLink, mode: "read" }).status).toBe(
        "path_error",
      );

      const brokenLink = join(tmpDir, "broken-link.db");
      symlinkSync(join(tmpDir, "does-not-exist.db"), brokenLink);
      expect(inspectDatabase({ path: brokenLink, mode: "read" }).status).toBe(
        "path_error",
      );

      // 16b2. Directory with 0o000 causes EACCES on statSync -> unwritable
      const noExecDir = join(tmpDir, "no-exec-dir");
      mkdirSync(noExecDir);
      writeFileSync(join(noExecDir, "hidden.db"), "");
      chmodSync(noExecDir, 0o000);
      try {
        if (deniesWriteAccess(noExecDir)) {
          expect(
            inspectDatabase({
              path: join(noExecDir, "hidden.db"),
              mode: "read",
            }).status,
          ).toBe("unwritable");
        }
      } finally {
        chmodSync(noExecDir, 0o755);
      }

      // 16c. Corrupt error remediation derives backup directory from dbPath
      const corruptErr = new DatabaseCompatibilityError(
        "corrupt",
        currentPath,
        "Database is corrupt.",
      );
      expect(corruptErr.remediation).toContain(resolveBackupDir(currentPath));
      expect(corruptErr.remediation).toContain("move the corrupted file aside");
      expect(corruptErr.remediation).not.toContain("remove");
      expect(corruptErr.remediation).not.toContain("~/.devtools/backups/");

      // 17. Mid-page corruption fails PRAGMA quick_check(1)
      const midCorruptPath = join(tmpDir, "mid-corrupt.db");
      {
        using db = openDb({ path: midCorruptPath, idleTimeoutMs: 0 });
        db.ensureReady();
        db.write((tx) => {
          tx.insert(systemMetadata)
            .values({ key: "k1", value: "v1", updatedAt: new Date() })
            .run();
        });
      }
      const bytes = new Uint8Array(readFileSync(midCorruptPath));
      if (bytes.length > 4096) {
        for (let p = 4096; p < bytes.length; p += 4096) {
          bytes.fill(0xff, p, Math.min(p + 32, bytes.length));
        }
        writeFileSync(midCorruptPath, bytes);
        expect(
          inspectDatabase({ path: midCorruptPath, mode: "read" }).status,
        ).toBe("corrupt");
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("supports read-only openDb.read() on chmod 0444 current DB and rejects FK violations on migration", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-ro-fk-"));
    try {
      const roDbPath = join(tmpDir, "ro-current.db");
      {
        using db = openDb({ path: roDbPath, idleTimeoutMs: 0 });
        db.ensureReady();
      }
      chmodSync(roDbPath, 0o444);
      try {
        if (deniesWriteAccess(roDbPath)) {
          expect(
            inspectDatabase({ path: roDbPath, mode: "read" }).writable,
          ).toBe(false);
          using roHandle = openDb({ path: roDbPath, idleTimeoutMs: 0 });
          expect(
            roHandle.read((db) => db.select().from(systemMetadata).all()),
          ).toEqual([]);
        }
      } finally {
        chmodSync(roDbPath, 0o644);
      }

      // FK violation during migration rolls back
      const fkMem = new Database(":memory:");
      const m1 = resolveEmbeddedMigrations([{ tag: "m1", when: 1000 }], {
        m1: "CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INTEGER REFERENCES p(id));",
      });
      const m2BadFk = resolveEmbeddedMigrations(
        [
          { tag: "m1", when: 1000 },
          { tag: "m2", when: 2000 },
        ],
        {
          m1: "CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INTEGER REFERENCES p(id));",
          m2: "INSERT INTO c (id, p_id) VALUES (1, 999);",
        },
      );
      initializeBaselineSchema(fkMem, m1);
      expect(() => initializeBaselineSchema(fkMem, m2BadFk)).toThrow(
        "Foreign key integrity check failed",
      );
      fkMem.close(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("keeps read() strictly zero-file when database is missing or 0-byte empty", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-zerofile-"));
    try {
      const missingPath = join(tmpDir, "never-created", "devtools.db");
      using handle = openDb({ path: missingPath, idleTimeoutMs: 0 });
      const rows = handle.read((db) => db.select().from(systemMetadata).all());
      expect(rows).toEqual([]);
      expect(existsSync(missingPath)).toBe(false);
      expect(existsSync(join(tmpDir, "never-created"))).toBe(false);

      const emptyPath = join(tmpDir, "empty.db");
      writeFileSync(emptyPath, "");
      using emptyHandle = openDb({ path: emptyPath, idleTimeoutMs: 0 });
      expect(
        emptyHandle.read((db) => db.select().from(systemMetadata).all()),
      ).toEqual([]);
      expect(statSync(emptyPath).size).toBe(0);

      // autoInit: false skips ephemeral schema creation on missing/empty reads
      using noInitHandle = openDb({
        path: missingPath,
        autoInit: false,
        idleTimeoutMs: 0,
      });
      expect(() =>
        noInitHandle.read((db) => db.select().from(systemMetadata).all()),
      ).toThrow();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects outdated databases on read() with upgrade guidance without mutating or creating backups", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-outdated-ro-"));
    try {
      const dbPath = join(tmpDir, "outdated.db");
      const raw = new Database(dbPath, { create: true });
      const firstOnly = resolveEmbeddedMigrations(
        [{ tag: "0000_init", when: 1000 }],
        {
          "0000_init": readFileSync(
            join(import.meta.dir, "../drizzle/0000_init.sql"),
            "utf8",
          ),
        },
      );
      initializeBaselineSchema(raw, firstOnly);
      raw.close(true);

      using handle = openDb({ path: dbPath, idleTimeoutMs: 0 });
      let caught: unknown;
      try {
        handle.read((db) => db.select().from(systemMetadata).all());
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(DatabaseCompatibilityError);
      expect((caught as DatabaseCompatibilityError).kind).toBe("outdated");
      expect((caught as DatabaseCompatibilityError).remediation).toContain(
        "devtools web",
      );
      expect(inspectDatabase({ path: dbPath, mode: "read" }).status).toBe(
        "outdated",
      );
      expect(existsSync(resolveBackupDir(dbPath))).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("creates hot VACUUM INTO pre-upgrade backups with 0o600, retains last 5, and toggles foreign_keys outside BEGIN IMMEDIATE", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-backup-"));
    try {
      const dbPath = join(tmpDir, "devtools.db");
      const m1 = resolveEmbeddedMigrations([{ tag: "m1", when: 1000 }], {
        m1: "CREATE TABLE parent (id INTEGER PRIMARY KEY); CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id)); INSERT INTO parent VALUES (1); INSERT INTO child VALUES (10, 1);",
      });
      const m1And2 = resolveEmbeddedMigrations(
        [
          { tag: "m1", when: 1000 },
          { tag: "m2", when: 2000 },
        ],
        {
          m1: "CREATE TABLE parent (id INTEGER PRIMARY KEY); CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id)); INSERT INTO parent VALUES (1); INSERT INTO child VALUES (10, 1);",
          m2: "ALTER TABLE child ADD COLUMN label TEXT DEFAULT 'ok';",
        },
      );

      const raw = new Database(dbPath, { create: true });
      raw.run("PRAGMA journal_mode = WAL;");
      initializeBaselineSchema(raw, m1);

      // Create 6 backups for devtools.db, 1 for other.db, and verify collision-resistant retention (a b.db vs a_b.db)
      const otherDbPath = join(tmpDir, "other.db");
      const otherBackup = createPreUpgradeBackup(raw, otherDbPath);
      expect(existsSync(otherBackup)).toBe(true);

      const spaceDbPath = join(tmpDir, "a b.db");
      const spaceBackup = createPreUpgradeBackup(raw, spaceDbPath);
      expect(existsSync(spaceBackup)).toBe(true);

      const underscoreDbPath = join(tmpDir, "a_b.db");
      for (let i = 0; i < 6; i++) {
        const b = createPreUpgradeBackup(raw, underscoreDbPath);
        expect(existsSync(b)).toBe(true);
      }
      expect(existsSync(spaceBackup)).toBe(true);

      for (let i = 0; i < 6; i++) {
        const b = createPreUpgradeBackup(raw, dbPath);
        expect(existsSync(b)).toBe(true);
        expect(statSync(b).mode & 0o777).toBe(0o600);
      }
      const backupDir = join(tmpDir, "backups");
      expect(statSync(backupDir).mode & 0o777).toBe(0o700);
      expect(existsSync(otherBackup)).toBe(true);
      expect(existsSync(spaceBackup)).toBe(true);
      // 5 for devtools.db + 5 for a_b.db + 1 for a b.db + 1 for other.db = 12
      expect(readdirSync(backupDir)).toHaveLength(12);

      // Now upgrade m1 -> m1And2 with automatic backup + foreign_keys toggle
      initializeBaselineSchema(raw, m1And2, { dbPath });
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
      const pidDir = resolveDaemonPidPath({ dbPath });
      expect(pidDir).toBe(join(tmpDir, "daemons"));
      expect(resolveDaemonPidPath({ dbPath: ":memory:" })).toBeNull();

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
        const peerFile = writeDaemonInfo(pidDir, {
          pid: peerDaemon.pid,
          port: 4000,
          hostname: "127.0.0.1",
          startedAt: new Date().toISOString(),
        });
        expect(peerFile).not.toBeNull();
        expect(readLiveDaemonInfo(pidDir)?.pid).toBe(peerDaemon.pid);
        expect(listLiveDaemons(pidDir)).toHaveLength(1);

        // Seed an outdated DB and verify openDb refuses upgrade while another daemon is live
        const raw = new Database(dbPath, { create: true });
        const firstOnly = resolveEmbeddedMigrations(
          [{ tag: "0000_init", when: 1000 }],
          {
            "0000_init": readFileSync(
              join(import.meta.dir, "../drizzle/0000_init.sql"),
              "utf8",
            ),
          },
        );
        initializeBaselineSchema(raw, firstOnly);
        raw.close(true);

        using handle = openDb({ path: dbPath, idleTimeoutMs: 0 });
        let caught: unknown;
        try {
          handle.ensureReady();
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(DatabaseCompatibilityError);
        expect((caught as DatabaseCompatibilityError).kind).toBe(
          "daemon_active",
        );
      } finally {
        peerDaemon.kill();
        await peerDaemon.exited;
        removeDaemonInfo(pidDir, peerDaemon.pid);
      }

      // Per-instance isolation: removing one instance leaves sibling registrations intact
      const selfFile1 = writeDaemonInfo(pidDir, {
        pid: process.pid,
        port: 4001,
        hostname: "127.0.0.1",
        startedAt: new Date().toISOString(),
      });
      const selfFile2 = writeDaemonInfo(pidDir, {
        pid: process.pid,
        port: 4002,
        hostname: "127.0.0.1",
        startedAt: new Date().toISOString(),
      });
      removeDaemonInfo(null);
      expect(
        writeDaemonInfo(null, {
          pid: process.pid,
          port: 4000,
          hostname: "127.0.0.1",
          startedAt: new Date().toISOString(),
        }),
      ).toBeNull();
      removeDaemonInfo(selfFile1, process.pid + 1);
      expect(existsSync(selfFile1!)).toBe(true);
      removeDaemonInfo(selfFile1, process.pid);
      expect(existsSync(selfFile1!)).toBe(false);
      expect(existsSync(selfFile2!)).toBe(true);
      removeDaemonInfo(selfFile2, process.pid);
      expect(existsSync(selfFile2!)).toBe(false);

      // Corrupt and non-json entries are ignored on scan and cleaned on removeDaemonInfo
      const badJson = join(pidDir!, "corrupt.json");
      const scalarJson = join(pidDir!, "scalar.json");
      const badPidJson = join(pidDir!, "bad-pid.json");
      writeFileSync(badJson, "not-json");
      writeFileSync(scalarJson, JSON.stringify("scalar"));
      writeFileSync(badPidJson, JSON.stringify({ pid: -1 }));
      writeFileSync(join(pidDir!, ".tmp-ignored"), "partial");
      expect(readLiveDaemonInfo(pidDir)).toBeNull();
      removeDaemonInfo(pidDir, process.pid);
      expect(existsSync(badJson)).toBe(false);
      expect(existsSync(scalarJson)).toBe(false);
      expect(existsSync(badPidJson)).toBe(false);

      // writeDaemonInfo cleans up temp file and rethrows on write failure
      chmodSync(pidDir!, 0o555);
      try {
        if (deniesWriteAccess(pidDir!)) {
          expect(() =>
            writeDaemonInfo(pidDir, {
              pid: process.pid,
              port: 4000,
              hostname: "127.0.0.1",
              startedAt: new Date().toISOString(),
            }),
          ).toThrow();
        }
      } finally {
        chmodSync(pidDir!, 0o700);
      }

      const deadFile = writeDaemonInfo(pidDir, {
        pid: 999_999_999,
        port: 4000,
        hostname: "127.0.0.1",
        startedAt: new Date().toISOString(),
      });
      expect(readLiveDaemonInfo(pidDir, () => false)).toBeNull();
      expect(existsSync(deadFile!)).toBe(false);

      // Self-PID guard: a daemon registration owned by the current process must not block itself
      writeDaemonInfo(pidDir, {
        pid: process.pid,
        port: 4000,
        hostname: "127.0.0.1",
        startedAt: new Date().toISOString(),
      });
      expect(readLiveDaemonInfo(pidDir)?.pid).toBe(process.pid);

      // Now openDb upgrades cleanly with automatic backup
      using upgraded = openDb({ path: dbPath, idleTimeoutMs: 0 });
      upgraded.ensureReady();
      expect(
        upgraded.read((db) => db.select().from(systemMetadata).all()),
      ).toEqual([]);
      expect(readdirSync(join(tmpDir, "backups"))).toHaveLength(1);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("canonicalizes existing symlinked database paths across inspection, daemon lookup, backups, and openDb", async () => {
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

      const raw = new Database(realDbPath, { create: true });
      const firstOnly = resolveEmbeddedMigrations(
        [{ tag: "0000_init", when: 1000 }],
        {
          "0000_init": readFileSync(
            join(import.meta.dir, "../drizzle/0000_init.sql"),
            "utf8",
          ),
        },
      );
      initializeBaselineSchema(raw, firstOnly);
      raw.close(true);

      symlinkSync(realDbPath, linkDbPath);

      const inspected = inspectDatabase({ path: linkDbPath, mode: "read" });
      expect(inspected.status).toBe("outdated");
      expect(inspected.path).toBe(realDbPath);

      const realPidDir = resolveDaemonPidPath({ dbPath: realDbPath });
      expect(resolveDaemonPidPath({ dbPath: linkDbPath })).toBe(realPidDir);

      const peerDaemon = Bun.spawn(["sleep", "30"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        writeDaemonInfo(realPidDir, {
          pid: peerDaemon.pid,
          port: 4000,
          hostname: "127.0.0.1",
          startedAt: new Date().toISOString(),
        });

        using blockedHandle = openDb({ path: linkDbPath, idleTimeoutMs: 0 });
        expect(() => blockedHandle.ensureReady()).toThrow("devtools web");
      } finally {
        peerDaemon.kill();
        await peerDaemon.exited;
        removeDaemonInfo(realPidDir, peerDaemon.pid);
      }

      using upgradeHandle = openDb({ path: linkDbPath, idleTimeoutMs: 0 });
      expect(upgradeHandle.path).toBe(realDbPath);
      upgradeHandle.ensureReady();
      expect(existsSync(join(realDir, "backups"))).toBe(true);
      expect(existsSync(join(aliasDir, "backups"))).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
