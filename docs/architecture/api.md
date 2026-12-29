# HTTP API architecture

Route topology, loopback security boundaries, SSE streaming, and HTTP status and error contracts for `apps/api`.

## Module responsibilities

| Path                    | Responsibility                                                                                                            | Entrypoint                             |
| :---------------------- | :------------------------------------------------------------------------------------------------------------------------ | :------------------------------------- |
| `apps/api/src/app/`     | Effect HTTP factory (`create-app.ts`), shared `serveManagedHttpEffect`, standalone server (`server.ts`, `server-cli.ts`). | `apps/api/src/app/index.ts`            |
| `apps/api/src/modules/` | Thin HTTP/SSE route adapters: `health/` probe and `lighthouse/` (`routes.ts`, `report-reader.ts`).                        | `apps/api/src/modules/*/index.ts`      |
| `apps/api/src/shared/`  | Canonical error envelope helpers (`http/`) and all-verb loopback guard (`security/`).                                     | `apps/api/src/shared/{http,security}/` |
| `apps/api/src/index.ts` | Curated public exports (`createApp`, `createAppEffect`, `serveManagedHttpEffect`, `startServer`, and associated types).   | `apps/api/src/index.ts`                |

In `apps/api/src/app/create-app.ts`, `createApp(options?: CreateAppOptions)` returns an `ApiApp` (`{ httpEffect, router, shutdown }`) synchronously, while `createAppEffect(options?: CreateAppOptions)` returns an `Effect` that requires a `Scope` and produces an `ApiApp` (failing with `RuntimeConfigError` on invalid runtime config):

- **Lazy composition-root wiring.** When neither `store` nor `db` is supplied, `createAppEffect` opens a lazy `ManagedDatabase` via `createManagedDatabase({ env })`, wires `createLighthouseStore({ db })`, registers database disposal before `createAuditJobManagerEffect` inside the active Effect `Scope`, and drains active audits before closing SQLite in LIFO order. `modules/*` receive injected `AuditJobManager` and `FileSystem` services and stay DB-free. See [Dependency boundaries](monorepo.md#dependency-boundaries) and [Persistence architecture](persistence.md).
- **Shared server binding.** `startServer` (`apps/api/src/app/server.ts`) and `startDaemon` (`apps/cli/src/daemon/daemon.ts`) both use `serveManagedHttpEffect` (`BunHttpServer.make` with `idleTimeout: 0` and `gracefulShutdownTimeout: Duration.zero`) for scoped LIFO teardown (`server.stop(true)` -> `jobManager.shutdown()` -> `ownedDb.dispose()`). Open SSE tabs close immediately before audit and database drain finalizers run.

## Request and SSE lifecycle

```mermaid
flowchart LR
  Req["HTTP Request (/api/*)"] --> Guard["Loopback Guard<br/>(Peer IP, Host, Origin, Sec-Fetch-Site, JSON)"]
  Guard -- Blocked --> Err403["403 / 415 ApiErrorResponse"]
  Guard -- Allowed --> Router["Effect HttpRouter"]
  Router --> Health["GET /health (200)"]
  Router --> Trigger["POST /lighthouse/audits (202 / 409 / 503)"]
  Router --> Stream["GET /lighthouse/audits/:jobId/stream (SSE)"]
  Router --> Runs["GET /lighthouse/runs, :id, :id/report, /diff"]
  Trigger --> JobMgr["AuditJobManager (@devtools/lighthouse)<br/>(Single-Flight + AbortSignal)"]
  JobMgr --> Stream
  Runs --> Store["LighthouseStore (borrowed DatabaseService)"]
```

In `GET /api/lighthouse/audits/:jobId/stream` (`apps/api/src/modules/lighthouse/routes.ts`):

- If a retained terminal job expires between `hasJob(jobId)` and `subscribe(jobId, ...)`, the stream emits a clean close without hanging or duplicating error frames.
- Sets `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no` so dev rewrites and proxies flush SSE frames without buffering.
- Merges job event emission with periodic `: keepalive\n\n` heartbeats (`keepaliveIntervalMs`, default `5000`) via Effect `Stream`, using `Effect.addFinalizer` to unsubscribe on client disconnect without cancelling the audit job.

## Mounted routes and SSE transport

| Method and path                            | Response                                                                                             | Purpose                                                                      |
| :----------------------------------------- | :--------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------- |
| `GET /api/health`                          | `200 OK` (`HealthResponseSchema`)                                                                    | Process liveness, uptime, and `APP_VERSION`.                                 |
| `POST /api/lighthouse/audits`              | `202 Accepted` (`TriggerLighthouseAuditResponseSchema`) / `409 Conflict` / `503 Service Unavailable` | Start a single-flight Audit Job unless shutting down.                        |
| `GET /api/lighthouse/audits/active`        | `200 OK` (`ActiveAuditJobResponseSchema`)                                                            | Discover the active Audit Job for dashboard reload recovery.                 |
| `GET /api/lighthouse/audits/:jobId/stream` | `200 OK` (`text/event-stream`)                                                                       | Replay latest snapshot and stream `progress`, `complete`, or `error` frames. |
| `GET /api/lighthouse/runs`                 | `200 OK` (`ListLighthouseRunsResponseSchema`)                                                        | Paginated, filtered historical Audit Run list.                               |
| `GET /api/lighthouse/runs/:id`             | `200 OK` (`LighthouseRunDetailSchema`) / `409 Conflict`                                              | Resolve full run detail by UUID or unique 6+ character prefix.               |
| `GET /api/lighthouse/runs/:id/report`      | `200 OK` (`text/html`)                                                                               | Serve symlink-confined `report.html` inside an opaque-origin CSP sandbox.    |
| `GET /api/lighthouse/diff`                 | `200 OK` (`LighthouseDiffResponseSchema`)                                                            | Compute score, Core Web Vitals, and Insight Audit deltas.                    |

## Loopback security boundary

> [!CAUTION]
> Never bind the API or Daemon to `0.0.0.0` by default. `apps/api/src/shared/security/middleware.ts` enforces peer IP, `Host`, `Origin`, and `Sec-Fetch-Site` checks across all `/api/*` verbs (including `GET`, SSE streams, and `report.html`).

1. **Interface binding.** Listens on `127.0.0.1`, `localhost`, or `[::1]` unless explicitly overridden.
2. **Socket peer verification.** Checks `HttpServerRequest.remoteAddress` / `peerAddress` (backed by `bunServer.requestIP(req)`) for IPv4, IPv6, IPv4-mapped `[::ffff:127.0.0.1]`, or container-local host NAT.
3. **DNS rebinding protection (`Host`).** Rejects non-loopback `Host` headers with `403 Forbidden`.
4. **CORS, `Origin`, and `Sec-Fetch-Site`.** Uses `HttpMiddleware.cors` with `isLoopbackOrigin` predicate to allow only loopback origins (`http://localhost:*`, `http://127.0.0.1:*`, `http://[::1]:*`, `http://[::ffff:127.0.0.1]:*`), rejects opaque `"null"` origins, and denies `Sec-Fetch-Site: cross-site` across all methods.
5. **Mutating content-type guard.** Requires `Content-Type: application/json` on `POST`, `PUT`, `DELETE`, and `PATCH` (`415 Unsupported Media Type` otherwise).

## HTTP status and error contracts

Shared schemas (`HealthResponseSchema`, `ApiErrorResponseSchema`, `API_ERROR_CODES`) and helpers (`STRICT_DECODE_OPTIONS`, `IsoDateTimeStringSchema`, `extractSchemaIssues`) live in `packages/core/src/`, validation flattening (`flattenSchemaError`, `FlattenedSchemaError`) lives in `apps/api/src/shared/http/error-envelope.ts`, and domain DTO/SSE schemas live in `@devtools/lighthouse/schemas` ([ADR 0003](../adr/0003-lighthouse-audit-isolation-and-tiered-storage.md), [ADR 0004](../adr/0004-lighthouse-daemon-api-isolation-and-sse.md)).

| Status | `API_ERROR_CODES`        | When returned                                                                    |
| :----- | :----------------------- | :------------------------------------------------------------------------------- |
| `200`  | _(none)_                 | Successful read, query, diff, or SSE stream.                                     |
| `201`  | _(none)_                 | Synchronous resource creation.                                                   |
| `202`  | _(none)_                 | Asynchronous Audit Job accepted (`POST /api/lighthouse/audits`).                 |
| `400`  | `BAD_REQUEST`            | Malformed JSON or syntax error.                                                  |
| `403`  | `FORBIDDEN`              | Blocked by loopback peer, `Host`, `Origin`, or `Sec-Fetch-Site` guard.           |
| `404`  | `NOT_FOUND`              | Unknown route or missing Audit Run / Audit Job.                                  |
| `409`  | `CONFLICT`               | Single-flight Audit Job already running or ambiguous short-ID prefix.            |
| `415`  | `UNSUPPORTED_MEDIA_TYPE` | Missing `application/json` `Content-Type` on a mutating request.                 |
| `422`  | `VALIDATION_ERROR`       | Request body or query parameter failed Effect Schema validation.                 |
| `500`  | `INTERNAL_ERROR`         | Unhandled server exception.                                                      |
| `503`  | `SERVICE_UNAVAILABLE`    | Server shutting down (rejects new Audit Jobs) or backing dependency unavailable. |

For Effect HTTP route authoring and error envelopes, see [HTTP API standards](../coding-standards/api.md).
