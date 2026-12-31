# DevTools system architecture

Entry map to system topology, subsystem internals, and Architecture Decision Records across the DevTools monorepo. A single Bun Daemon (`devtools web`) mounts the Effect HTTP API (`/api/*`) and static Next.js frontend assets on one loopback port, lazily opens embedded SQLite (`@devtools/db`) as a scoped Effect `Database` service, and runs LIFO teardown via Effect `Scope`.

## Architecture guides

| Guide                                                                     | Read when                                                                                    |
| :------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------- |
| [Monorepo architecture](docs/architecture/monorepo.md)                    | Workspace dependency graph, browser-safe subpaths, or composition-root DB ownership rules.   |
| [CLI and Daemon architecture](docs/architecture/cli-and-daemon.md)        | `apps/cli`, `effect/cli` routing, programmatic seams, Daemon hosting, or binary bundling.    |
| [HTTP API architecture](docs/architecture/api.md)                         | `apps/api`, Effect HTTP routes, loopback security, SSE streaming, or status/error contracts. |
| [Frontend application architecture](docs/architecture/frontend.md)        | `apps/frontend`, FSD v2.1 topology, static export, theme boot, or Daemon asset delivery.     |
| [Persistence and database architecture](docs/architecture/persistence.md) | `packages/db`, scoped Effect `Database`, idle-close fibers, WAL pragmas, or migrations.      |
| [Browser automation architecture](docs/architecture/browser.md)           | `packages/browser`, Browser Resolution Waterfall, verification, or Managed Browser Cache.    |
| [Performance auditing architecture](docs/architecture/lighthouse.md)      | `packages/lighthouse`, in-process runs, Representative Run selection, or 3-tier storage.     |
| [Releases and distribution](docs/architecture/releases.md)                | Release Please triggers, release PRs, native binary builds, or GitHub Pages deployment.      |

> [!IMPORTANT]
> `packages/*` never import from `apps/*` or `site/`. Only composition roots own `@devtools/db` `Database` scopes; routes and CLI command slices stay DB-free. See [Dependency boundaries](docs/architecture/monorepo.md#dependency-boundaries) for enforced paths.

## Architecture decision records

| ADR                                                                                                                                 | Status                             | Decision                                                                                                                                                     |
| :---------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [0001: Embedded database foundation](docs/adr/0001-embedded-database-foundation.md)                                                 | `partially superseded by ADR-0006` | Embedded `bun:sqlite` + Drizzle in WAL mode instead of external DB or JSON files.                                                                            |
| [0002: Package configuration boundaries and environment seams](docs/adr/0002-package-configuration-and-environment-seams.md)        | `deprecated`                       | Replaced by zero-exemption `node/no-process-env` and `ConfigProvider.fromEnvRecord` ([config seams](docs/coding-standards/packages.md#configuration-seams)). |
| [0003: Lighthouse audit subprocess isolation and 3-tier storage](docs/adr/0003-lighthouse-audit-isolation-and-tiered-storage.md)    | `partially superseded by ADR-0005` | Single Euclidean Representative Run, hot/warm/cold storage, schemas outside `core`.                                                                          |
| [0004: Lighthouse daemon API isolation and SSE](docs/adr/0004-lighthouse-daemon-api-isolation-and-sse.md)                           | `accepted`                         | Split `POST` job creation from `GET` SSE; sandbox HTML reports under `null` CSP.                                                                             |
| [0005: In-process Lighthouse execution](docs/adr/0005-in-process-lighthouse-execution.md)                                           | `accepted`                         | Run Lighthouse in-process, not via `Bun.spawn`, for compiled binaries and `:memory:`.                                                                        |
| [0006: Embedded SQLite lifecycle and scoped teardown](docs/adr/0006-embedded-sqlite-lifecycle-and-scoped-teardown.md)               | `accepted`                         | Scoped Effect `Database`, borrowed `DatabaseService`, sync writes, idle-close fibers.                                                                        |
| [0007: Static-export query-parameter routing](docs/adr/0007-static-export-query-param-routing.md)                                   | `accepted`                         | Flat static routes with query params (`?id=`, `?job=`, `?runs=`) under static export.                                                                        |
| [0008: Standalone binary packaging and release verification](docs/adr/0008-standalone-binary-packaging-and-release-verification.md) | `accepted`                         | Single `Bun.build()` script with `/$bunfs/root/` assets and 4-runner release gate.                                                                           |
| [0009: CLI database preflight and backup-backed upgrades](docs/adr/0009-cli-database-preflight-and-backup-backed-upgrades.md)       | `accepted`                         | `none`/`read`/`read-write` preflights, zero-file reads, PID guards, `VACUUM INTO`.                                                                           |
| [0010: Effect v4 runtime baseline and Bun composition](docs/adr/0010-effect-v4-runtime-baseline-and-bun-composition.md)             | `accepted`                         | Effect v4.2+ GA subpaths, stderr-only opt-in observability, and `BunHttpServer` composition.                                                                 |
