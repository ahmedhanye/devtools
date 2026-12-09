# Persistence and database architecture

Embedded SQLite foundation, `DbSession` vs. `DbHandle` ownership, automatic idle-close, WAL concurrency, lazy schema initialization, and multi-environment path resolution for `packages/db`.

## Module responsibilities

| Path                            | Responsibility                                                                                                                               | Entrypoint                          |
| :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------- |
| `packages/db/drizzle/`          | Versioned Drizzle SQL migration files and `meta/_journal.json`.                                                                              | Statically bundled by `migrator.ts` |
| `packages/db/src/schema/`       | Drizzle tables (`system.ts` for `system_metadata`, `lighthouse.ts` for `lighthouse_runs`, `schema.ts` aggregator).                           | `packages/db/src/schema/schema.ts`  |
| `packages/db/src/client.ts`     | Lazy `openDb` (`DbSession` / `DbHandle`), 30 s idle-close, `BEGIN IMMEDIATE`, savepoints.                                                    | `packages/db/src/index.ts`          |
| `packages/db/src/config.ts`     | Multi-environment path resolution (`resolveDatabaseTargetPath`, `resolveDatabasePath`).                                                      | `packages/db/src/index.ts`          |
| `packages/db/src/inspector.ts`  | Side-effect-free `inspectDatabase()` classification and `DatabaseAccessMode` preflight.                                                      | `packages/db/src/index.ts`          |
| `packages/db/src/daemon-pid.ts` | Per-instance `daemons/<pid>-<id>.json` PID tracking and stale-PID cleanup (`resolveDaemonPidPath`, `writeDaemonInfo`, `readLiveDaemonInfo`). | `packages/db/src/index.ts`          |
| `packages/db/src/migrator.ts`   | Bundled SHA-256 SQL lazy schema initialization, `VACUUM INTO` hot backups (last 5), and FK-safe upgrades.                                    | `packages/db/src/index.ts`          |

## Lazy handle ownership and idle-close lifecycle

```mermaid
flowchart TD
  Open["openDb(options)"] --> Lazy["Return lazy DbHandle<br/>(zero files created; exposes DbSession)"]
  Lazy --> FirstUse["First .read() / .write() / .ensureReady()"]
  FirstUse --> Kind{"memory: true?"}
  Kind -- Yes --> Mem["Isolated :memory: SQLite<br/>(no WAL, idle-close disabled)"]
  Kind -- No --> File["File-backed SQLite + WAL pragmas<br/>(30 s .unref() idle timer)"]
  Mem --> Init["initializeBaselineSchema()<br/>(read-only SHA-256 hash check)"]
  File --> Init
  Init --> Write["handle.write(): BEGIN IMMEDIATE<br/>+ nestedTx SAVEPOINT"]
  File --> Idle["30 s idle or explicit handle.close()<br/>(busy_timeout=0 -> optimize -> close(true))"]
  Idle -. "Subsequent read/write before close()" .-> File
```

- **Ownership split (`DbSession` vs. `DbHandle`).** `openDb()` returns an owner-only `DbHandle` (`close()`, `[Symbol.dispose]()`) for composition roots (`apps/cli`, `apps/api`). Feature packages such as `@devtools/lighthouse` accept only a borrowed `DbSession` (`path`, `ensureReady()`, `read()`, `write()`).
- **Lazy open and 30 s idle-close.** File-backed handles defer opening SQLite until first access. After 30 seconds of inactivity (configured via `idleTimeoutMs` on `openDb` in `packages/db/src/client.ts`; disabled for `0` or `:memory:`), an `.unref()`'d timer sets `PRAGMA busy_timeout = 0` so `PRAGMA optimize` skips under external writers, then calls `sqlite.close(true)` to clean up `-wal`/`-shm` sidecars. Later calls before `handle.close()` reopen transparently.
- **Statically bundled schema.** `packages/db/src/migrator.ts` statically imports `packages/db/drizzle/*.sql` (`with { type: "text" }`) and `drizzle/meta/_journal.json` (`with { type: "json" }`) so standalone binaries initialize and upgrade tables without external SQL files.
- **Idempotent first-access init & backup-backed upgrades.** `inspectDatabase()` classifies `missing`, `empty`, `current`, `outdated`, `newer`, `foreign`, `diverged`, `corrupt`, `path_error`, `locked`, and `unwritable` states without creating files. Read-only queries (`DbSession.read()`) treat `missing` or 0-byte `empty` databases as empty history with zero disk writes. Before applying forward migrations on an `outdated` database, `initializeBaselineSchema()` verifies no live `devtools web` PID is recorded in `daemons/<pid>-<id>.json`, snapshots the database via `VACUUM INTO` into `~/.devtools/backups/` (`0o600`, retaining the 5 most recent), toggles `PRAGMA foreign_keys = OFF` outside `BEGIN IMMEDIATE`, verifies `PRAGMA foreign_key_check` before commit, and restores `ON` in `finally`. Incompatible databases raise `DatabaseCompatibilityError`.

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
> Pass `openDb({ memory: true })` in tests for isolated in-memory databases with zero disk I/O and explicit `using` / `.close()` cleanup.

For the 3-tier `lighthouse_runs` schema implemented in `packages/db/src/schema/lighthouse.ts`, see [Performance auditing architecture](lighthouse.md#3-tier-storage-architecture).
