# Performance auditing architecture

Direct in-process Lighthouse execution with `AbortSignal` cancellation, Representative Run selection, and 3-tier audit persistence for `packages/lighthouse`.

## Module responsibilities

`packages/lighthouse/package.json` exposes concern-based subpaths rather than a single root barrel:

| Subpath                            | Source location                          | Responsibility                                                                                |
| :--------------------------------- | :--------------------------------------- | :-------------------------------------------------------------------------------------------- |
| `@devtools/lighthouse/schemas`     | `packages/lighthouse/src/contracts/`     | Browser-safe Effect v4 Schema DTOs and SSE event contracts (`schemas.ts`).                    |
| `@devtools/lighthouse/contracts`   | `packages/lighthouse/src/contracts/`     | Actionable errors (`AuditCancelledError`, `WorkerExecutionError`) and domain models.          |
| `@devtools/lighthouse/domain`      | `packages/lighthouse/src/domain/`        | Pure `AbortSignal` guard, pairwise `diff`, Euclidean `median`, and LHR `normalizer`.          |
| `@devtools/lighthouse/application` | `packages/lighthouse/src/application/`   | Pure multi-run batch orchestration (`execute-batch.ts`) and single-flight `AuditJobManager`.  |
| `@devtools/lighthouse/config`      | `packages/lighthouse/src/config/`        | Artifact directory resolution and symlink confinement (`artifacts-config.ts`).                |
| `@devtools/lighthouse/serializers` | `packages/lighthouse/src/serializers.ts` | API and CLI response mapping with symlink-confined report paths.                              |
| `@devtools/lighthouse/wiring`      | `packages/lighthouse/src/wiring.ts`      | `createLighthouseStore`, `createAuditJobManager`, and `executeLighthouseBatch` over `infra/`. |

Internal SQLite persistence (`infra/persistence/`) and Chrome runtime adapters (`infra/runtime/`) stay private behind `wiring.ts`.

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
        Iter->>Browser: session.kill() (finally block)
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

1. **In-process execution (ADR 0005).** `executeIteration` (`packages/lighthouse/src/infra/runtime/iteration.ts`) runs inside the active runtime with no `Bun.spawn` worker scripts. `loadLighthouseRuntime()` enables the virtual FS shim only when `isStandaloneRuntime()` is true.
2. **Progress milestones and HTML rendering.** `executeIteration` streams `navigating` and `analyzing` milestones from `lighthouse-logger`. `executeBatchWithPorts` yields a macrotask so queued SSE writes can flush `generating_report` before rendering the standalone HTML report once for the Representative Run.
3. **Borrowed `DatabaseService` and rollback safety (ADR 0006).** `createLighthouseStore({ db })` (`packages/lighthouse/src/wiring.ts`) borrows a caller-owned `DatabaseService` (see [Persistence architecture](persistence.md)). `persistBatch` wraps artifact directory creation and writes inside `try/catch` with cleanup on failure, while `listRunsWithTotal` and `diffRuns` use `BEGIN DEFERRED` snapshot transactions.
4. **Domain-owned single-flight jobs.** `createAuditJobManager` (`packages/lighthouse/src/application/job-manager.ts`) coordinates single-flight Audit Job state, progress replay, 5-minute terminal retention, and `AbortSignal` shutdown so `apps/api` stays a thin HTTP/SSE adapter.
5. **Batch-once browser resolution and cancellation.** `executeLighthouseBatch` resolves Chromium once per batch on ephemeral `port: 0`, propagates `signal?: AbortSignal` through discovery, launch (`handleSIGINT: false`), and persistence, and always runs `session.kill()` in `finally`.

## Representative Run selection

When an Audit Run batch executes multiple Iterations (`--runs <N>`, $N > 1$), `computeRepresentativeRun` selects one actual Iteration closest to the batch median rather than synthesizing contradictory per-metric medians:

1. Compute median First Contentful Paint (`first-contentful-paint`) and median Time to Interactive (`interactive`, falling back to `total-blocking-time` when null).
2. Minimize squared Euclidean distance per Iteration:
   $$D^2 = (FCP_i - \widetilde{FCP})^2 + (TTI_i - \widetilde{TTI})^2$$
3. Break ties deterministically in favor of the earlier Iteration, and retain distribution statistics inside `summary_json.medianMetadata`.

## 3-tier storage architecture

Per [ADR 0003](../adr/0003-lighthouse-audit-isolation-and-tiered-storage.md), `LighthouseStore` partitions persisted audit data across three tiers:

| Tier     | Storage location                            | Contents                                                                                                 |
| :------- | :------------------------------------------ | :------------------------------------------------------------------------------------------------------- |
| **Hot**  | Indexed `lighthouse_runs` SQLite columns    | URLs, form factor, throttling profile, timestamps, 4 category scores (`0` to `100`), 6 Core Web Vitals.  |
| **Warm** | `summary_json` SQLite column (~5 to 15 KB)  | Normalized Audit Summary: LCP/CLS attributions, prioritized Insight Audits, failed checks, distribution. |
| **Cold** | `<artifactsDir>/<runId>/report.{json,html}` | Full Lighthouse JSON and standalone HTML Report Artifacts; removed automatically if DB insert fails.     |

- **Light list queries.** `listLighthouseRuns` omits `summary_json` and `resolveLighthouseRun` uses a Unicode scalar range scan (`id >= ? AND id < ? LIMIT 6`) for short-ID prefix matching.
- **Symlink confinement.** Serializers hoist `resolveCanonicalArtifactsDir(artifactsDir)` once per response before checking per-row report confinement.
- **Tolerant `summary_json` reads.** `tolerantJsonText` (`packages/db/src/schema/lighthouse.ts`) and `parseRunSummary` (`packages/lighthouse/src/infra/persistence/sqlite-runs.ts`) load invalid payloads as `null` so `computeRunDeltas` returns neutral diffs (`clsCulpritDelta: null`), while display boundaries apply `EMPTY_LIGHTHOUSE_RUN_SUMMARY`.

## Artifact configuration seam

`packages/lighthouse/src/config/artifacts-config.ts` resolves `<artifactsDir>` using injectable `env`, `cwd`, and `isStandalone` configuration seams:

| Priority | Condition                                                  | Resolved directory                           |
| :------: | :--------------------------------------------------------- | :------------------------------------------- |
|    1     | `options.customDir` or `DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR` | Explicit override path                       |
|    2     | `NODE_ENV === "test"` or `BUN_ENV === "test"`              | `<tmpdir>/devtools-tests/lighthouse`         |
|    3     | Compiled standalone binary or `NODE_ENV === "production"`  | `~/.devtools/artifacts/lighthouse`           |
|    4     | Local workspace development (`!isStandaloneRuntime()`)     | `<repo_root>/.devtools/artifacts/lighthouse` |
