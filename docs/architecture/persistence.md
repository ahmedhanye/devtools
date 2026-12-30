# Persistence and database architecture

Embedded SQLite foundation, scoped Effect `Database` service ownership, idle-close fibers, WAL concurrency, and path resolution for `packages/db`.

## Module responsibilities

| Path                            | Responsibility                                                                                                                                                                                                                   | Entrypoint                          |
| :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------- |
| `packages/db/drizzle/`          | Versioned Drizzle SQL migration files and `meta/_journal.json`.                                                                                                                                                                  | Statically bundled by `migrator.ts` |
| `packages/db/src/schema/`       | Drizzle tables (`system.ts` for `system_metadata`, `lighthouse.ts` for `lighthouse_runs`, `schema.ts` aggregator).                                                                                                               | `packages/db/src/schema/schema.ts`  |
| `packages/db/src/client.ts`     | Scoped Effect `Database` service (`Database.layer`, `Database.live`, `createManagedDatabase`), idle-close fiber, `SyncOnly<T>`, savepoints (`client-connection.ts`).                                                             | `packages/db/src/index.ts`          |
| `packages/db/src/errors.ts`     | `DatabaseCompatibilityError` (9 typed `Schema.TaggedError` reasons), `DatabaseClosedError`, `DatabaseMigrationError`, and `BunPath`-based `resolveBackupDir`.                                                                    | `packages/db/src/index.ts`          |
| `packages/db/src/config.ts`     | Multi-environment path resolution over `ConfigProvider.fromEnvRecord` and `FileSystem.realPath` (`resolveInitialDatabasePath`, `resolveDatabaseTargetPathEffect`, async `resolveDatabaseTargetPath`, and `resolveDatabasePath`). | `packages/db/src/index.ts`          |
| `packages/db/src/inspector.ts`  | Side-effect-free Effect `inspectDatabase()` classification over `FileSystem`/`Path` and `DatabaseAccessMode` preflight.                                                                                                          | `packages/db/src/index.ts`          |
| `packages/db/src/daemon-pid.ts` | Schema-validated `daemons/<pid>-<id>.json` PID tracking and stale-PID cleanup via Effect `FileSystem`/`Path`.                                                                                                                    | `packages/db/src/index.ts`          |
| `packages/db/src/migrator.ts`   | Bundled async `effect/crypto` `Digest` SHA-256 SQL lazy schema initialization, parameterized `VACUUM INTO ?` hot backups (last 5), and FK-safe upgrades.                                                                         | `packages/db/src/index.ts`          |

## Scoped Effect service and idle-close lifecycle

```mermaid
flowchart TD
  Open["Database.live(options) / createManagedDatabase(options)"] --> Lazy["Return scoped DatabaseService<br/>(zero files created)"]
  Lazy --> FirstUse["First .read() / .write() / .ensureReady"]
  FirstUse --> Kind{"memory: true?"}
  Kind -- Yes --> Mem["Isolated :memory: SQLite<br/>(no WAL, idle-close disabled)"]
  Kind -- No --> File["File-backed SQLite + WAL pragmas<br/>(30 s Effect.sleep fiber)"]
  Mem --> Init["initializeBaselineSchema()<br/>(single-pass migration state check)"]
  File --> Init
  Init --> Write["db.write(): BEGIN IMMEDIATE<br/>+ guarded SAVEPOINT"]
  File --> Idle["30 s idle or Scope.close<br/>(busy_timeout=0 -> optimize -> close(true))"]
  Idle -. "Subsequent read/write before Scope.close" .-> File
```

- **Ownership split.** `Database.layer(options)` and `Database.live(options)` return a scoped `DatabaseService` (`path`, `ensureReady`, `read`, `write`) with no `close()` method. Composition roots (`apps/cli`, `apps/api`) use `createManagedDatabase(options)` (`{ db, dispose }`) backed by one `ManagedRuntime`.
- **Lazy open and idle-close fiber.** File-backed services defer opening until first access. After 30 seconds idle (`idleTimeoutMs`; disabled for `0` or `:memory:`), a fiber forked via `Effect.forkIn(scope)` + `Effect.sleep` sets `PRAGMA busy_timeout = 0` (so `PRAGMA optimize` skips under external writers) and calls `sqlite.close(true)` to clean `-wal`/`-shm` sidecars. Closing the `Scope` interrupts the fiber and closes any active connection.
- **Sync-only callbacks and savepoints.** `DevtoolsDb` aliases `BaseSQLiteDatabase<"sync", void, typeof schema>` so connections and `SQLiteTransaction` share one type with zero casts. `SyncOnly<T>` rejects `async`, `PromiseLike`, and `{ then(...) }` at compile time. Nested savepoint rollback/release runs in `try/catch` so secondary errors never mask primary failures.
- **Statically bundled schema.** `packages/db/src/migrator.ts` statically imports `packages/db/drizzle/*.sql` (`with { type: "text" }`) and `drizzle/meta/_journal.json` (`with { type: "json" }`) so standalone binaries need no external SQL files.

## Preflight inspection and backup-backed upgrades

- **Single-pass inspection.** `inspectDatabase()` classifies `missing`, `empty`, `current`, `outdated`, `newer`, `foreign`, `diverged`, `corrupt`, `path_error`, `locked`, and `unwritable` states via `effect/FileSystem` and `effect/Path`. Verified `initialInspection` results pass straight into `openPhysicalConnection()` to avoid duplicate checks.
- **Zero-file reads.** `Database.read` on `missing` or 0-byte `empty` databases serves cached, lazily initialized `Database.deserialize(bytes, { readonly: true, strict: true })` snapshots with zero disk writes.
- **Backup-backed forward migrations.** Before migrating an `outdated` DB, `initializeBaselineSchema()` confirms no live peer `devtools web` PID (`daemon.pid !== process.pid`) exists in `daemons/<pid>-<id>.json`, writes a parameterized `VACUUM INTO ?` backup into `~/.devtools/backups/` (`0o600`, retaining last 5), sets `PRAGMA foreign_keys = OFF` outside `BEGIN IMMEDIATE`, runs `PRAGMA foreign_key_check` before commit, and restores `ON` in `finally`.
- **Typed compatibility errors.** Incompatible databases fail with `DatabaseCompatibilityError` reasons handled via `Effect.catchReason`, `Effect.catchReasons`, or `Effect.unwrapReason`.

## SQLite concurrency pragmas (ADR 0001)

Per [ADR 0001](../adr/0001-embedded-database-foundation.md), file-backed connections apply these pragmas on open (in-memory DBs skip WAL and `synchronous`):

| Pragma         | Value    | Purpose                                                                |
| :------------- | :------- | :--------------------------------------------------------------------- |
| `journal_mode` | `WAL`    | Concurrent readers alongside one active writer without read blocking.  |
| `synchronous`  | `NORMAL` | Crash safety in WAL mode without per-commit `fsync` stalls.            |
| `foreign_keys` | `ON`     | Engine-level referential integrity.                                    |
| `busy_timeout` | `5000`   | Waits up to 5 seconds on lock contention before raising `SQLITE_BUSY`. |

## Multi-environment path resolution

`packages/db/src/config.ts` consumes `@devtools/core/node` (`findWorkspaceRootEffect`, `isStandaloneRuntime`, `readOptionalEnvStrings`, `normalizeOptionalEnvString`) with injectable `env`, `cwd`, `memory`, and `isStandalone` seams (`drizzle.config.ts` computes its local URL directly without importing `src/config.ts`):

| Priority | Condition                                                  | Resolved target                                 |
| :------: | :--------------------------------------------------------- | :---------------------------------------------- |
|    1     | `memory: true`                                             | `:memory:`                                      |
|    2     | `customPath`, `DEVTOOLS_DB_PATH`, or `DATABASE_URL` is set | `:memory:` or path resolved from `cwd`          |
|    3     | `NODE_ENV === "test"` or `BUN_ENV === "test"`              | `:memory:`                                      |
|    4     | `isStandaloneRuntime()` or `NODE_ENV === "production"`     | `~/.devtools/devtools.db`                       |
|    5     | Local workspace development (fallback)                     | `<workspace_root or cwd>/.devtools/devtools.db` |

For the 3-tier `lighthouse_runs` schema, see [Performance auditing architecture](lighthouse.md#3-tier-storage-architecture). For `:memory:` test patterns, see [Integration testing](../testing/integration-tests.md).
