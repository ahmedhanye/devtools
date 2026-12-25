# Persistence and database architecture

Embedded SQLite foundation, scoped Effect `Database` service ownership, idle-close fibers, WAL concurrency, lazy schema initialization, and multi-environment path resolution for `packages/db`.

## Module responsibilities

| Path                            | Responsibility                                                                                                                              | Entrypoint                          |
| :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------- |
| `packages/db/drizzle/`          | Versioned Drizzle SQL migration files and `meta/_journal.json`.                                                                             | Statically bundled by `migrator.ts` |
| `packages/db/src/schema/`       | Drizzle tables (`system.ts` for `system_metadata`, `lighthouse.ts` for `lighthouse_runs`, `schema.ts` aggregator).                          | `packages/db/src/schema/schema.ts`  |
| `packages/db/src/client.ts`     | Scoped Effect `Database` service (`Database.layer`, `Database.live`, `createManagedDatabase`), idle-close fiber, `SyncOnly<T>`, savepoints. | `packages/db/src/index.ts`          |
| `packages/db/src/errors.ts`     | `DatabaseCompatibilityError` (9 typed `Schema.TaggedError` reasons), `DatabaseClosedError`, and `resolveBackupDir`.                         | `packages/db/src/index.ts`          |
| `packages/db/src/config.ts`     | Multi-environment path resolution (sync `resolveDatabaseTargetPath` for `drizzle.config.ts`; Effect `resolveDatabasePath`).                 | `packages/db/src/index.ts`          |
| `packages/db/src/inspector.ts`  | Side-effect-free Effect `inspectDatabase()` classification over `FileSystem`/`Path` and `DatabaseAccessMode` preflight.                     | `packages/db/src/index.ts`          |
| `packages/db/src/daemon-pid.ts` | Schema-validated `daemons/<pid>-<id>.json` PID tracking and stale-PID cleanup via Effect `FileSystem`/`Path`.                               | `packages/db/src/index.ts`          |
| `packages/db/src/migrator.ts`   | Bundled SHA-256 SQL lazy schema initialization, parameterized `VACUUM INTO ?` hot backups (last 5), and FK-safe upgrades.                   | `packages/db/src/index.ts`          |

## Scoped Effect service and idle-close lifecycle

```mermaid
flowchart TD
  Open["Database.live(options) / createManagedDatabase(options)"] --> Lazy["Return scoped DatabaseService<br/>(zero files created)"]
  Lazy --> FirstUse["First .read() / .write() / .ensureReady"]
  FirstUse --> Kind{"memory: true?"}
  Kind -- Yes --> Mem["Isolated :memory: SQLite<br/>(no WAL, idle-close disabled)"]
  Kind -- No --> File["File-backed SQLite + WAL pragmas<br/>(30 s Clock.sleep fiber)"]
  Mem --> Init["initializeBaselineSchema()<br/>(single-pass migration state check)"]
  File --> Init
  Init --> Write["db.write(): BEGIN IMMEDIATE<br/>+ guarded SAVEPOINT"]
  File --> Idle["30 s idle or Scope.close<br/>(busy_timeout=0 -> optimize -> close(true))"]
  Idle -. "Subsequent read/write before Scope.close" .-> File
```

- **Ownership split (`DatabaseService` vs. `Scope` / `ManagedDatabase`).** `Database.layer(options)` and `Database.live(options)` return a scoped `DatabaseService` (`path`, `ensureReady`, `read`, `write`) without a `close()` method. Imperative composition roots (`apps/cli`, `apps/api`) use `createManagedDatabase(options)` (`{ db, dispose }`) backed by one `ManagedRuntime`.
- **Lazy open and scoped idle-close fiber.** File-backed services defer opening SQLite until first access. After 30 seconds of inactivity (configured via `idleTimeoutMs`; disabled for `0` or `:memory:`), a fiber forked into the service `Scope` (`Effect.forkIn(scope)` + `Clock.sleep`) sets `PRAGMA busy_timeout = 0` so `PRAGMA optimize` skips under external writers, then calls `sqlite.close(true)` to clean up `-wal`/`-shm` sidecars. Closing the `Scope` interrupts the idle fiber and closes any active connection.
- **Sync-only callbacks and savepoints.** `DevtoolsDb` aliases `BaseSQLiteDatabase<"sync", void, typeof schema>` so Drizzle connections and `SQLiteTransaction` callbacks share one type with zero casts. `SyncOnly<T>` rejects `async`, `PromiseLike`, and `{ then(...) }` thenables at compile time. Nested savepoint rollback/release runs inside `try/catch` so secondary rollback errors never mask the primary failure.
- **Statically bundled schema.** `packages/db/src/migrator.ts` statically imports `packages/db/drizzle/*.sql` (`with { type: "text" }`) and `drizzle/meta/_journal.json` (`with { type: "json" }`) so standalone binaries initialize and upgrade tables without external SQL files.
- **Single-pass inspection, zero-file reads & backup-backed upgrades.** `inspectDatabase()` classifies `missing`, `empty`, `current`, `outdated`, `newer`, `foreign`, `diverged`, `corrupt`, `path_error`, `locked`, and `unwritable` states via `effect/FileSystem` and `effect/Path`. Verified `initialInspection` results are threaded into `openPhysicalConnection()` to avoid duplicate inspections. Read-only queries (`Database.read`) on `missing` or 0-byte `empty` databases serve cached, lazily initialized `Database.deserialize(bytes, { readonly: true, strict: true })` snapshots with zero disk writes. Before applying forward migrations on an `outdated` database, `initializeBaselineSchema()` verifies no live peer `devtools web` PID (`daemon.pid !== process.pid`) is recorded in `daemons/<pid>-<id>.json`, creates a backup via parameterized `VACUUM INTO ?` into `~/.devtools/backups/` (`0o600`, retaining the 5 most recent), toggles `PRAGMA foreign_keys = OFF` outside `BEGIN IMMEDIATE`, verifies `PRAGMA foreign_key_check` before commit, and restores `ON` in `finally`. Incompatible databases fail with typed `DatabaseCompatibilityError` reasons (`Effect.catchReason`/`Effect.catchReasons`/`Effect.unwrapReason`).

## SQLite concurrency pragmas (ADR 0001)

Per [ADR 0001](../adr/0001-embedded-database-foundation.md), file-backed connections apply these pragmas on open (in-memory databases skip WAL and `synchronous`):

| Pragma         | Value    | Purpose                                                                      |
| :------------- | :------- | :--------------------------------------------------------------------------- |
| `journal_mode` | `WAL`    | Allows concurrent readers alongside one active writer without read blocking. |
| `synchronous`  | `NORMAL` | Preserves crash safety in WAL mode without per-commit `fsync` stalls.        |
| `foreign_keys` | `ON`     | Enforces referential integrity at the SQLite engine level.                   |
| `busy_timeout` | `5000`   | Waits up to 5 seconds on lock contention before raising `SQLITE_BUSY`.       |

## Multi-environment path resolution

`packages/db/src/config.ts` consumes `@devtools/core/node` (`findWorkspaceRoot`, `isStandaloneRuntime`) with injectable `env`, `cwd`, `memory`, and `isStandalone` configuration seams:

| Priority | Condition                                                  | Resolved target                                 |
| :------: | :--------------------------------------------------------- | :---------------------------------------------- |
|    1     | `memory: true`                                             | `:memory:`                                      |
|    2     | `customPath`, `DEVTOOLS_DB_PATH`, or `DATABASE_URL` is set | `:memory:` or path resolved from `cwd`          |
|    3     | `NODE_ENV === "test"` or `BUN_ENV === "test"`              | `:memory:`                                      |
|    4     | `isStandaloneRuntime()` or `NODE_ENV === "production"`     | `~/.devtools/devtools.db`                       |
|    5     | Local workspace development (fallback)                     | `<workspace_root or cwd>/.devtools/devtools.db` |

> [!TIP]
> Pass `Database.live({ memory: true })` (with `Effect.scoped`) or `createManagedDatabase({ memory: true })` (disposed with `await managed.dispose()`) in tests for isolated in-memory databases with zero disk I/O.

For the 3-tier `lighthouse_runs` schema implemented in `packages/db/src/schema/lighthouse.ts`, see [Performance auditing architecture](lighthouse.md#3-tier-storage-architecture).
