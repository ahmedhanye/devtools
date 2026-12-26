# CLI and Daemon architecture

Command routing, programmatic CLI seams, Daemon hosting, scoped LIFO teardown, and standalone binary bundling for `apps/cli`.

## Module responsibilities

| Path                       | Responsibility                                                                             | Entrypoint                         |
| :------------------------- | :----------------------------------------------------------------------------------------- | :--------------------------------- |
| `apps/cli/bin/devtools.js` | 4-line shebang delegating to `executeCliMain(import.meta.main)`.                           | `apps/cli/bin/devtools.js`         |
| `apps/cli/src/app/`        | Commander tree, `createLazyLighthouseStore()` (`program.ts`), and host runner (`main.ts`). | `apps/cli/src/app/index.ts`        |
| `apps/cli/src/commands/`   | DB-free vertical slices for `browser`, `lighthouse`, `update`, and `web`.                  | `apps/cli/src/commands/*/index.ts` |
| `apps/cli/src/daemon/`     | Loopback Daemon (`startDaemon`, static asset serving, API mounting).                       | `apps/cli/src/daemon/index.ts`     |
| `apps/cli/src/shared/`     | `NO_COLOR`, `FORCE_COLOR`, TTY color guards (`colors.ts`), and embedded asset types.       | `apps/cli/src/shared/terminal/`    |
| `apps/cli/src/index.ts`    | Public programmatic CLI seam (`createProgram`, `runCli`, `startDaemon`).                   | `apps/cli/src/index.ts`            |

## Command tree

Commander registers metadata synchronously so `--help` avoids importing heavy packages. `createLazyLighthouseStore()` dynamically imports `@devtools/db` and `@devtools/lighthouse` only for `lighthouse` subcommands, keeping `--help`, `--version`, and `browser` SQLite-free.

| Command                                | Purpose                                                                                                 |
| :------------------------------------- | :------------------------------------------------------------------------------------------------------ |
| `devtools`                             | Root program providing `--help` (`-h`) and `--version` (`-V`).                                          |
| `devtools web`                         | Starts the local Daemon serving `/api/*` and static frontend assets on one loopback port.               |
| `devtools browser status`              | Queries Chromium status across the Managed Browser Cache and system probes.                             |
| `devtools browser install`             | Downloads and caches Chrome for Testing binaries with `AbortSignal` cancellation.                       |
| `devtools lighthouse [url]`            | Runs isolated Lighthouse Audit Runs with `--agent`, `--json`, and `--fail-under` budgets.               |
| `devtools lighthouse list`             | Lists persisted Audit Runs from SQLite (validates options before opening the DB).                       |
| `devtools lighthouse diff <id1> <id2>` | Computes score, Core Web Vitals, and Insight Audit deltas via `@devtools/lighthouse`.                   |
| `devtools lighthouse open [id]`        | Opens a persisted `report.html` Report Artifact (or prints its URI in headless environments).           |
| `devtools update`                      | Self-updates standalone binaries via `/releases/latest` + `SHA256SUMS.txt` with 4-tier ownership guard. |

## Programmatic CLI seams

`apps/cli/src/index.ts` exports in-process entrypoints decoupled from the executable wrapper:

- **`createProgram()`** builds the Commander tree without calling `parse()`, wiring `createLazyLighthouseStore()` and forwarding `signal`.
- **`runCli(argv)`** creates a scoped LIFO teardown, attaches host signals, shares one `ManagedDatabase` runtime across preflight upgrades and subcommands, hands ownership to `web` via `onDaemonStarted`, and runs `await teardown.run()` in `finally` when no daemon took over.
- **`startDaemon(options)`** mounts `createApp` (`/api/*`) via `bindManagedServer` (see [HTTP API architecture](api.md)), registers/removes its daemon PID record via `Effect` + `BunDbPlatformLayer`, and returns `.stop()`, `.port`, `.hostname`, and `.staticDir`.

Command slices export injectable handlers (`runBrowserStatusCommand`, `runBrowserInstallCommand`, `registerLighthouseCommands`, `runLighthouse*Command`, `createLighthouseCliContext`, `runWebCommand`) for in-process testing. In `devtools web`, `handlePortPromptError` (`apps/cli/src/commands/web/command.ts`) catches `ExitPromptError` or an aborted `signal` so `Ctrl+C` exits `130`.

## Daemon lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant User as Developer / Shell
  participant CLI as "apps/cli (runCli / runWebCommand)"
  participant Daemon as "apps/cli (startDaemon)"
  participant Teardown as "@devtools/core/node (Teardown)"
  participant API as "apps/api (createApp)"
  participant DB as "@devtools/db (Database)"
  participant UI as "apps/frontend (Static Assets)"

  User->>CLI: devtools web --port 4000
  CLI->>CLI: onDaemonStarted() detaches CLI signals
  CLI->>Daemon: startDaemon({ port, host, staticDir, signal })
  Daemon->>API: createApp({ basePath: "/api", signal, env })
  API->>DB: createManagedDatabase({ env }) (lazy, zero disk I/O until query)
  Daemon->>Teardown: defer api.shutdown() then bindManagedServer()
  Daemon-->>User: Listening on http://127.0.0.1:4000
  User->>Daemon: GET /api/lighthouse/runs
  Daemon->>API: api.fetch(req, { server })
  API->>DB: lazy open + read (30 s idle-close)
  API-->>User: 200 OK
  User->>Daemon: GET /
  Daemon->>UI: Serve index.html and static chunks
  UI-->>User: 200 OK
```

### Request multiplexing and port resolution

- **API routes (`/api/*`).** Handled in-process by `createApp()`, forwarding `{ server }` bindings for socket peer IP checks and SSE timeout disabling (`server.timeout(req, 0)`).
- **Static assets (`/*`).** `serveStaticAsset` checks `--static-dir`, `DEVTOOLS_STATIC_DIR`, embedded `/$bunfs/root/out`, then local `apps/frontend/out`. Path traversal (`../`) returns `403 Forbidden`; `*.html` uses `Cache-Control: no-cache`; `/_next/static/*` uses `Cache-Control: public, max-age=31536000, immutable`.
- **Port binding and PID record.** Defaults to `4000` (or `PORT`); `--port 0` binds an ephemeral port (`daemon.port`). `startDaemon` writes `<pid>-<id>.json` via `writeDaemonInfo` in `daemons/` beside the SQLite DB (`resolveDaemonPidPath`, cleaned up in teardown) so concurrent CLI upgrades refuse to migrate while `devtools web` runs.

### Scoped LIFO teardown

`apps/cli/src/app/main.ts`, `apps/cli/src/commands/web/command.ts`, and `apps/cli/src/daemon/daemon.ts` pair `attachHostSignals` with per-instance `createTeardown()` scopes from `@devtools/core/node`:

1. **Signal abort.** Intercepts `SIGINT` and `SIGTERM`, aborting `teardown.signal` so `POST /api/lighthouse/audits` rejects new jobs with `503` (a second signal force-exits `130` or `143`).
2. **Ingress stop.** Calls `server.stop(true)` (`bindManagedServer`) to stop accepting connections and close open sockets.
3. **Active work drain.** Awaits `api.shutdown()` (`AuditJobManager.shutdown()`) to cancel running Chromium audits and close SSE streams.
4. **Database dispose.** Disposes the composition-root `ManagedDatabase` runtime (`await ownedDb.dispose()`, or `await lazyStore.closeStore()`). See [Persistence architecture](persistence.md).

`startDaemon().stop()` returns without exiting the process. Signal-driven shutdown exits `0` for long-running servers (`130` or `143` for short-lived CLI commands), or `1` if teardown throws.

## Standalone binary compilation

`bun run build:bin` invokes [`scripts/build-bin/build-bin.ts`](../../scripts/build-bin/build-bin.ts) (`Bun.build()` with `minify`, `bytecode`, `esm`, disabled CWD autoloading, Lighthouse `BunPlugin` patches, and embedded `apps/frontend/out` assets) to emit `dist/devtools`. Chromium is not bundled; audits resolve it from the Managed Browser Cache (`~/.devtools/browsers/`), system `PATH`, or `DEVTOOLS_CHROME_PATH`. For release targets and checksums, see [Releases and distribution](../contributing/releases.md).
