# Performance auditing architecture

Direct in-process Lighthouse execution with `AbortSignal` cancellation, Representative Run selection, and 3-tier audit persistence for `packages/lighthouse`.

## Module responsibilities

`packages/lighthouse/package.json` exposes concern-based subpaths instead of a root barrel:

| Subpath                            | Source location                          | Responsibility                                                                                   |
| :--------------------------------- | :--------------------------------------- | :----------------------------------------------------------------------------------------------- |
| `@devtools/lighthouse/schemas`     | `packages/lighthouse/src/contracts/`     | Browser-safe Effect v4 Schema DTOs and SSE event contracts (`schemas.ts`).                       |
| `@devtools/lighthouse/contracts`   | `packages/lighthouse/src/contracts/`     | `Schema.TaggedError` errors (`AuditCancelledError`, `WorkerExecutionError`) and models.          |
| `@devtools/lighthouse/domain`      | `packages/lighthouse/src/domain/`        | Pure `AbortSignal` / Effect abort guards, pairwise `diff`, Euclidean `median`, and `normalizer`. |
| `@devtools/lighthouse/application` | `packages/lighthouse/src/application/`   | Effect-native batch orchestration (`execute-batch.ts`) and scoped `AuditJobManager`.             |
| `@devtools/lighthouse/config`      | `packages/lighthouse/src/config/`        | `FileSystem`/`Path` artifact resolution and symlink confinement (`artifacts-config.ts`).         |
| `@devtools/lighthouse/serializers` | `packages/lighthouse/src/serializers.ts` | Async API and CLI response mapping with symlink-confined report paths.                           |
| `@devtools/lighthouse/wiring`      | `packages/lighthouse/src/wiring.ts`      | `LighthouseService`, `LighthouseServiceLive`, Effect entrypoints, and thin Promise adapters.     |

Internal persistence (`infra/persistence/`) and Chrome adapters (`infra/runtime/`) stay private behind `wiring.ts`.

## Direct in-process iteration execution

```mermaid
sequenceDiagram
    participant App as "Application (CLI / API)"
    participant JobMgr as "AuditJobManager (application)"
    participant Store as "LighthouseStore (wiring.ts)"
    participant Batch as "execute-batch.ts"
    participant Browser as "@devtools/browser"
    participant Iter as "iteration.ts"
    participant Chrome as "Headless Chrome (port: 0)"
    participant Disk as "Report Artifacts"
    participant DB as "DatabaseService (@devtools/db)"

    App->>JobMgr: startJob(request) / store.runAudit(options)
    Store->>Batch: executeLighthouseBatch(options)
    Batch->>Browser: resolveBrowserPath(options) once
    loop Each Iteration (1..N)
        Batch->>Iter: executeIteration({ ..., browser })
        Iter->>Browser: launchBrowserSession({ browser, disableSandbox, signal })
        Browser->>Chrome: launch on port 0 (ignoreDefaultFlags, handleSIGINT: false)
        Iter->>Chrome: run programmatic Lighthouse audit
        Chrome-->>Iter: Lighthouse Result (LHR and JSON)
        Iter->>Browser: Scope / Effect.acquireRelease finalizer teardown
        Iter-->>Batch: SingleIterationResult
    end
    Batch->>Batch: select Representative Run and normalize Audit Summary
    Batch->>Iter: generateLighthouseHtmlReport(representative.lhr)
    Iter-->>Batch: standalone HTML report
    Store->>Disk: write report.json and report.html (inside rollback guard)
    Store->>DB: insert canonical row into lighthouse_runs
    Store-->>App: LighthouseAuditExecutionResult
```

### Execution lifecycle guarantees

1. **In-process execution (ADR 0005).** `executeIterationEffect` (`packages/lighthouse/src/infra/runtime/iteration.ts`) runs inside the active runtime with no `Bun.spawn` worker scripts and emits `devtools.lighthouse.*` spans. `loadLighthouseRuntime()` enables the synchronous `node:fs` virtual FS shim (`packages/lighthouse/src/infra/runtime/virtual-fs.ts`, the sole `node:fs` exemption in backend packages) only when `isStandaloneRuntime()` is true.
2. **Progress milestones and HTML rendering.** `executeIterationEffect` streams `navigating` and `analyzing` milestones from `lighthouse-logger` with `Effect.acquireRelease` listener cleanup. `executeBatchWithPortsEffect` yields a macrotask so SSE flushes `generating_report` before rendering the standalone HTML report once.
3. **Borrowed `DatabaseService` and rollback safety (ADR 0006).** `createLighthouseStore({ db })` borrows a caller-owned `DatabaseService` ([Persistence architecture](persistence.md)). `persistBatch` uses `Effect.FileSystem`/`Path` with `Effect.catchCause` rollback on typed failures and defects; `listRunsWithTotal` and `diffRuns` use `BEGIN DEFERRED` snapshot transactions.
4. **Domain-owned single-flight jobs.** `createAuditJobManagerWithPortsEffect` (`packages/lighthouse/src/application/job-manager.ts`) manages single-flight Audit Job state, progress replay, `Effect.sleep` 5-minute terminal retention (tested with `TestClock`), and `AbortSignal` shutdown so `apps/api` stays a thin adapter.
5. **Batch-once browser resolution and cancellation.** `executeLighthouseBatchEffect` resolves Chromium once per batch on `port: 0`, propagates `signal?: AbortSignal` through discovery, scoped `launchBrowserSessionEffect` (`handleSIGINT: false`), and persistence, and closes Chrome sessions via `Scope` finalizers.

## Representative Run selection

For multi-iteration batches (`--runs <N>`, $N > 1$), `computeRepresentativeRun` picks one real Iteration closest to the batch median rather than synthetic per-metric medians:

1. Compute median First Contentful Paint (`first-contentful-paint`) and median Time to Interactive (`interactive`, falling back to `total-blocking-time` when null).
2. Minimize squared Euclidean distance per Iteration:
   $$D^2 = (FCP_i - \widetilde{FCP})^2 + (TTI_i - \widetilde{TTI})^2$$
3. Break ties in favor of the earlier Iteration and store distribution stats in `summary_json.medianMetadata`.

## 3-tier storage architecture

Per [ADR 0003](../adr/0003-lighthouse-audit-isolation-and-tiered-storage.md), `LighthouseStore` partitions persisted data into three tiers:

| Tier     | Storage location                            | Contents                                                                                                 |
| :------- | :------------------------------------------ | :------------------------------------------------------------------------------------------------------- |
| **Hot**  | Indexed `lighthouse_runs` SQLite columns    | URLs, form factor, throttling profile, timestamps, 4 category scores (`0` to `100`), 6 Core Web Vitals.  |
| **Warm** | `summary_json` SQLite column (~5 to 15 KB)  | Normalized Audit Summary: LCP/CLS attributions, prioritized Insight Audits, failed checks, distribution. |
| **Cold** | `<artifactsDir>/<runId>/report.{json,html}` | Full Lighthouse JSON and standalone HTML Report Artifacts; removed automatically if DB insert fails.     |

- **Light list queries.** `listLighthouseRuns` omits `summary_json`; `resolveLighthouseRun` uses a Unicode scalar range scan (`id >= ? AND id < ? LIMIT 6`) for short-ID prefixes.
- **Symlink confinement.** Serializers hoist `resolveCanonicalArtifactsDir(artifactsDir)` once per response before checking per-row report confinement.
- **Tolerant `summary_json` reads.** `tolerantJsonText` (`packages/db/src/schema/lighthouse.ts`) and `parseRunSummary` (`packages/lighthouse/src/infra/persistence/sqlite-runs.ts`) treat invalid payloads as `null` (`computeRunDeltas` returns `clsCulpritDelta: null`); display boundaries apply `EMPTY_LIGHTHOUSE_RUN_SUMMARY`.

## Artifact configuration seam

`packages/lighthouse/src/config/artifacts-config.ts` resolves `<artifactsDir>` using injectable `env`, `cwd`, and `isStandalone` seams:

| Priority | Condition                                                  | Resolved directory                           |
| :------: | :--------------------------------------------------------- | :------------------------------------------- |
|    1     | `options.customDir` or `DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR` | Explicit override path                       |
|    2     | `NODE_ENV === "test"` or `BUN_ENV === "test"`              | `<tmpdir>/devtools-tests/lighthouse`         |
|    3     | Compiled standalone binary or `NODE_ENV === "production"`  | `~/.devtools/artifacts/lighthouse`           |
|    4     | Local workspace development (`!isStandaloneRuntime()`)     | `<repo_root>/.devtools/artifacts/lighthouse` |
