import type {
  BrowserResolution,
  ResolveBrowserOptions,
} from "@devtools/browser";
import type { EnvMap } from "@devtools/core";
import type * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type { ChildProcessSpawner } from "effect/process";

import type {
  FindPreviousRunOptions,
  LighthouseAuditExecutionResult,
  LighthouseBatchExecutionResult,
  LighthouseDiffDeltas,
  LighthouseDomainError,
  LighthouseFormFactor,
  LighthouseProgressEvent,
  LighthouseRunListRecord,
  LighthouseRunRecord,
  LighthouseThrottlingMethod,
  ListLighthouseRunsOptions,
  NewLighthouseRunRecord,
  RawLighthouseResult,
  SingleIterationResult,
} from "../contracts";

/**
 * Input parameters passed to the single-iteration executor (`executeIteration`).
 */
export interface ExecuteIterationParams {
  url: string;
  formFactor: LighthouseFormFactor;
  throttlingMethod: LighthouseThrottlingMethod;
  categories: readonly string[];
  browser?: BrowserResolution | undefined;
  chromePath?: string | undefined;
  disableSandbox?: boolean | undefined;
  env?: EnvMap | undefined;
  runIndex: number;
  totalRuns: number;
  onProgress?: ((event: LighthouseProgressEvent) => void) | undefined;
  signal?: AbortSignal | undefined;
}

/**
 * Injectable executor function signature for running a single Lighthouse iteration.
 */
export type LighthouseIterationExecutor = (
  params: ExecuteIterationParams,
) => Promise<SingleIterationResult>;

/**
 * Port signature for resolving an available Chromium executable before batch execution.
 */
export type BrowserResolverPort = (
  options?: ResolveBrowserOptions,
) => Promise<BrowserResolution>;

/**
 * Runtime ports injected by composition wiring into {@link executeBatchWithPorts}.
 */
export interface ExecuteBatchPorts<
  R =
    | FileSystem.FileSystem
    | Path.Path
    | ChildProcessSpawner.ChildProcessSpawner,
> {
  /** Default single-iteration executor when `options.executor` is omitted. */
  executeIteration: LighthouseIterationExecutor;
  /** Optional Effect-native single-iteration executor composed directly inside the batch fiber. */
  executeIterationEffect?:
    | ((
        params: ExecuteIterationParams,
      ) => Effect.Effect<SingleIterationResult, LighthouseDomainError, R>)
    | undefined;
  /** Default browser discovery resolver when `options.resolveBrowser` is omitted. */
  resolveBrowser: BrowserResolverPort;
  /** Optional HTML report renderer invoked once for the winning representative run. */
  generateHtmlReport?:
    | ((lhr: RawLighthouseResult) => Promise<string> | string)
    | undefined;
}

/**
 * Options for executing a full Lighthouse audit via {@link LighthouseStore.runAudit}.
 */
export interface RunLighthouseAuditOptions {
  /** Target URL to audit (`http://` or `https://`). */
  url: string;
  /** Device emulation preset (`"mobile"` or `"desktop"`). Defaults to `"mobile"`. */
  formFactor?: LighthouseFormFactor | undefined;
  /** Network/CPU throttling method. Defaults to `"simulate"`. */
  throttlingMethod?: LighthouseThrottlingMethod | undefined;
  /** Number of audit iterations to run before selecting the Representative Run. Defaults to `1`. */
  runs?: number | undefined;
  /** Explicit list of Lighthouse categories to audit. Defaults to the 4 standard categories. */
  categories?: readonly string[] | undefined;
  /** Optional pre-resolved browser metadata overriding discovery across multi-run batches. */
  browser?: BrowserResolution | undefined;
  /** Optional explicit Chromium binary path override (`--chrome-path`). */
  chromePath?: string | undefined;
  /** Optional flag to force disable or enable Chromium sandboxing (`--no-sandbox`). */
  disableSandbox?: boolean | undefined;
  /** Optional explicit artifacts base directory override. */
  artifactsDir?: string | undefined;
  /** Optional isolated environment map seam overriding `process.env`. */
  env?: EnvMap | undefined;
  /** Optional browser resolver seam overriding default Chromium discovery. */
  resolveBrowser?: BrowserResolverPort | undefined;
  /** Optional progress callback invoked across audit stages and multi-run iterations. */
  onProgress?: ((event: LighthouseProgressEvent) => void) | undefined;
  /** Optional cancellation signal aborting Chrome launch and multi-run iteration loops. */
  signal?: AbortSignal | undefined;
  /** Optional injectable single-iteration executor seam for hermetic unit testing. */
  executor?: LighthouseIterationExecutor | undefined;
}

/**
 * Options for executing a SQLite-free multi-run Lighthouse batch via `executeLighthouseBatch`.
 */
export type ExecuteLighthouseBatchOptions = Omit<
  RunLighthouseAuditOptions,
  "artifactsDir"
>;

/**
 * Domain persistence and audit orchestration interface over a borrowed `DatabaseService`.
 */
export interface LighthouseStore {
  /** Resolved SQLite target path (`":memory:"` or absolute filesystem path). */
  readonly dbPath: string;
  /** Resolves the cold report artifacts root directory path without creating directories on disk. */
  resolveArtifactsDir(overrideDir?: string): Promise<string>;
  /** Eagerly opens the underlying SQLite handle and verifies schema readiness. */
  ensureReady(): Promise<void>;
  /** Inserts a canonical {@link NewLighthouseRunRecord} inside an immediate write transaction. */
  insertRun(row: NewLighthouseRunRecord): Promise<LighthouseRunRecord>;
  /** Lists persisted runs (without heavy `summaryJson`) ordered by `createdAt` descending. */
  listRuns(
    options?: ListLighthouseRunsOptions,
  ): Promise<LighthouseRunListRecord[]>;
  /** Lists paginated runs alongside total matching count in one read snapshot. */
  listRunsWithTotal(options?: ListLighthouseRunsOptions): Promise<{
    runs: LighthouseRunListRecord[];
    total: number;
  }>;
  /** Resolves a run by full ID or 6+ char prefix, or the latest run when `idOrPrefix` is omitted. */
  getRun(idOrPrefix?: string): Promise<LighthouseRunRecord>;
  /** Finds the most recent prior run for the same `url` and `formFactor`. */
  findPreviousRun(
    options: FindPreviousRunOptions,
  ): Promise<LighthouseRunRecord | null>;
  /** Resolves both runs and computes score, metric, and insight deltas in one read snapshot. */
  diffRuns(
    baselineIdOrPrefix: string,
    comparisonIdOrPrefix: string,
  ): Promise<{
    baseline: LighthouseRunRecord;
    comparison: LighthouseRunRecord;
    deltas: LighthouseDiffDeltas;
  }>;
  /** Resolves a run and validates its confined `report.html` path inside `artifactsDir`. */
  resolveReportHtmlPath(idOrPrefix?: string): Promise<{
    run: LighthouseRunRecord;
    safePath: string | null;
  }>;
  /** Writes cold `report.{json,html}` artifacts and inserts the run row + previous baseline atomically. */
  persistBatch(
    batch: LighthouseBatchExecutionResult,
    options?: {
      artifactsDir?: string | undefined;
      onProgress?: ((event: LighthouseProgressEvent) => void) | undefined;
      signal?: AbortSignal | undefined;
    },
  ): Promise<LighthouseAuditExecutionResult>;
  /** Executes a multi-run Lighthouse audit batch and persists its representative run unless aborted. */
  runAudit(
    options: RunLighthouseAuditOptions,
  ): Promise<LighthouseAuditExecutionResult>;
}
