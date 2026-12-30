---
status: accepted
date: 2026-12-07
updates: ADR-0006 (adds outer-layer preflight, backup-backed upgrades, and daemon PID guard)
---

# CLI database preflight and backup-backed upgrades

DevTools enforces local SQLite compatibility through a two-layer contract: a side-effect-free `@devtools/db` Effect inspector (`inspectDatabase()` over `effect/FileSystem` and `effect/Path`) paired with declarative outer-layer `effect/cli` policies (`Command.provideEffectDiscard` for `none` | `read` | `read-write`), zero-file read-only paths backed by cached readonly deserialized baseline bytes, peer-only live Daemon PID guarding (`~/.devtools/daemons/<pid>-<id>.json`, decoded via `effect/Schema`), and automatic forward schema upgrades backed by parameterized `VACUUM INTO ?` hot snapshots in `~/.devtools/backups/`.

## Considered options

- **Dedicated `devtools db status` / `devtools db upgrade` command group:** Rejected because single-user local-SQLite CLIs should upgrade forward automatically and safely rather than blocking users behind manual migration commands.
- **Eager migration on every CLI invocation or `sqlite_master`-only checks:** Rejected because non-DB commands must stay zero-file, read-only commands must not create `~/.devtools/devtools.db`, `bun:sqlite` `{ create: false }` alone raises `SQLITE_MISUSE`, `chmod 0444` passes `new Database`, and mid-page corruption passes `SELECT sqlite_master`.
- **File-copy backups of live WAL databases:** Rejected because copying the main `.db` file without `-wal` frames risks inconsistent snapshots; `VACUUM INTO` produces a clean, self-contained atomic snapshot even under WAL mode.

## Consequences

- Commands declaring `none` (`--help`, `--version`, `browser *`, `update`) skip database preflight and never touch `~/.devtools/devtools.db`. `--help`, `--version`, and `browser *` never import `@devtools/db`; `update` dynamically imports `@devtools/db` solely via its injected `checkLiveDaemon` callback to warn when a live Daemon is running.
- Commands declaring `read` (`lighthouse list`, `lighthouse diff`, `lighthouse open`) and `GET /api/lighthouse/runs` treat missing or 0-byte databases as empty history without creating files on disk.
- Commands declaring `read-write` (`lighthouse <url>`, `devtools web`) and `openPhysicalConnection()` perform a single-pass inspection (threading verified `initialInspection` into the composition-root `Database` service without opening a transient upgrade handle), refuse incompatible (`newer`, `foreign`, `diverged`, `corrupt`, `locked`, `unwritable`, `path_error`) databases with typed `DatabaseCompatibilityError` reasons, refuse migrations while a live peer `devtools web` PID (`daemon.pid !== process.pid`) is active, snapshot outdated databases into `~/.devtools/backups/` via parameterized `VACUUM INTO ?` (retaining the last 5 chronologically), and toggle `PRAGMA foreign_keys = OFF` outside `BEGIN IMMEDIATE` (synchronous Drizzle transaction inside `db.write()`) with `PRAGMA foreign_key_check` verification before `COMMIT`.
