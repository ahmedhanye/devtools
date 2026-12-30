---
status: accepted
date: 2026-11-17
supersedes: ADR-0001 (startup database initialization)
---

# Embedded SQLite lifecycle and scoped teardown

`@devtools/db` exposes a scoped Effect `Database` service (`Context.Service` + `Layer.effect` over `FileSystem`, `Path`, `Digest`, and `Scope`) with no `close()` method on the borrowed `DatabaseService` interface. Application composition roots (`apps/cli`, `apps/api`) own one Effect `Scope` / `ManagedRuntime` via `Database.live(options)` or `createManagedDatabase(options)`, initialize bundled SHA-256 migrations lazily on first physical open (hashed via `effect/crypto` `Digest`), close idle file-backed connections via a scoped `Effect.sleep` fiber interrupted on activity or `Scope.close`, and drain HTTP/API work before disposing the database scope.

## Considered options

- **Eager startup `runMigrations()` per caller ([ADR 0001](0001-embedded-database-foundation.md)):** Rejected because eager initialization creates `.devtools/devtools.db` on non-database CLI invocations.
- **Global connection pool and 3-phase `ShutdownCoordinator`:** Rejected because a process-global hook registry and pooled ref-counting caused cross-instance hook overwrites and premature connection-closure bugs while duplicating SQLite WAL concurrency guarantees.

## Consequences

- Non-database CLI commands (`--help`, `--version`, `browser status`) create zero database files on disk.
- Feature packages receive a borrowed `DatabaseService` and cannot close caller-owned scopes; see [Persistence architecture](../architecture/persistence.md) and [CLI and Daemon architecture](../architecture/cli-and-daemon.md) for pragmas, scoped idle-close fibers, and teardown ordering.
- `DatabaseService.read()` and `write()` enforce compile-time `SyncOnly<T>` callbacks (rejecting `async`, `PromiseLike`, and `{ then(...) }` thenables) and wrap savepoint rollback/release in `try/catch` so secondary rollback errors never mask the primary failure. Synchronous Drizzle `tx` callbacks remain inside `db.write()` while outer migrations and lifecycle calls compose asynchronously in Effect.
- Compatibility and lifecycle errors use Effect v4 `Schema.TaggedError` (`DatabaseCompatibilityError` wrapping a 9-variant typed `reason` union for `Effect.catchReason`/`Effect.catchReasons`/`Effect.unwrapReason`, `DatabaseClosedError`, and `DatabaseMigrationError`), while domain errors thrown inside `read`/`write` propagate untouched as defects.
