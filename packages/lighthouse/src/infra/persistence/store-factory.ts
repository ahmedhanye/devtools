import { randomUUID } from "node:crypto";
import { BunServices } from "@effect/platform-bun";
import type { EnvMap } from "@devtools/core";
import { formatSpanName } from "@devtools/core/node";
import type { DatabaseService } from "@devtools/db";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import type {
  ExecuteLighthouseBatchOptions,
  LighthouseStore,
} from "../../application";
import {
  resolveArtifactsTargetDir,
  resolveArtifactsTargetDirEffect,
  resolveSafeHtmlReportPathEffect,
} from "../../config";
import type {
  LighthouseAuditExecutionResult,
  LighthouseBatchExecutionResult,
  LighthouseProgressEvent,
} from "../../contracts";
import { computeRunDeltas, failIfAborted, throwIfAborted } from "../../domain";
import {
  findPreviousLighthouseRun,
  getLatestLighthouseRun,
  insertLighthouseRun,
  listLighthouseRuns,
  listLighthouseRunsWithTotal,
  resolveLighthouseRun,
} from "./sqlite-runs";

/**
 * Configuration options for creating a {@link LighthouseStore} backed by a borrowed {@link DatabaseService}.
 */
export interface LighthouseStoreOptions {
  /** Caller-borrowed `@devtools/db` `Database` service (scope owned by the caller). */
  db: DatabaseService;
  /** Optional explicit artifacts base directory override. */
  artifactsDir?: string | undefined;
  /** Optional isolated environment variable map overriding `process.env`. */
  env?: EnvMap | undefined;
  /** Optional working directory getter seam overriding `process.cwd()`. */
  cwd?: (() => string) | undefined;
  /** Optional standalone binary runtime seam overriding `Bun.isStandaloneExecutable`. */
  isStandalone?: boolean | undefined;
}

function unwrapPlatformCause(err: unknown): unknown {
  if (PlatformError.isPlatformError(err) && err.reason.cause instanceof Error) {
    return err.reason.cause;
  }
  return err;
}

function writeBatchTransaction(
  dbService: DatabaseService,
  batch: LighthouseBatchExecutionResult,
  runId: string,
  jsonReportPath: string,
  htmlReportPath: string,
  signal: AbortSignal | undefined,
) {
  const { normalized } = batch;
  return dbService.write((tx) => {
    throwIfAborted(signal);
    const previous = findPreviousLighthouseRun(tx, {
      url: batch.validatedUrl,
      formFactor: batch.formFactor,
    });
    const inserted = insertLighthouseRun(tx, {
      id: runId,
      url: batch.validatedUrl,
      finalUrl: normalized.finalUrl || batch.validatedUrl,
      formFactor: batch.formFactor,
      throttlingMethod: batch.throttlingMethod,
      performanceScore: normalized.scores.performanceScore,
      accessibilityScore: normalized.scores.accessibilityScore,
      bestPracticesScore: normalized.scores.bestPracticesScore,
      seoScore: normalized.scores.seoScore,
      lcpMs: normalized.metrics.lcpMs,
      cls: normalized.metrics.cls,
      tbtMs: normalized.metrics.tbtMs,
      fcpMs: normalized.metrics.fcpMs,
      siMs: normalized.metrics.siMs,
      ttfbMs: normalized.metrics.ttfbMs,
      summaryJson: normalized.summary,
      jsonReportPath,
      htmlReportPath,
      durationMs: batch.durationMs,
    });
    return { run: inserted, previousRun: previous };
  });
}

/**
 * Creates a SQLite + artifact {@link LighthouseStore} over a borrowed {@link DatabaseService}
 * and an injected multi-run batch executor.
 *
 * @param options - Borrowed DB service and optional artifact directory seams.
 * @param runBatch - Batch execution runner used by {@link LighthouseStore.runAudit}.
 * @returns Stateful {@link LighthouseStore} without DB scope ownership.
 */
export function createSqliteLighthouseStore(
  options: LighthouseStoreOptions,
  runBatch: (
    batchOptions: ExecuteLighthouseBatchOptions,
  ) => Promise<LighthouseBatchExecutionResult>,
): LighthouseStore {
  const dbService = options.db;

  const getArtifactsTargetDirEffect = (overrideDir?: string) =>
    resolveArtifactsTargetDirEffect({
      customDir: overrideDir ?? options.artifactsDir,
      env: options.env,
      cwd: options.cwd,
      isStandalone: options.isStandalone,
    });

  const getArtifactsTargetDir = (overrideDir?: string): Promise<string> =>
    resolveArtifactsTargetDir({
      customDir: overrideDir ?? options.artifactsDir,
      env: options.env,
      cwd: options.cwd,
      isStandalone: options.isStandalone,
    });

  const getRun: LighthouseStore["getRun"] = (idOrPrefix) =>
    Effect.runPromise(
      dbService.read((db) =>
        idOrPrefix !== undefined
          ? resolveLighthouseRun(db, idOrPrefix)
          : getLatestLighthouseRun(db),
      ),
    );

  const persistBatchEffect = Effect.fn(
    formatSpanName("lighthouse", "store.persistBatch"),
  )(function* (
    batch: LighthouseBatchExecutionResult,
    persistOptions: {
      artifactsDir?: string | undefined;
      onProgress?: ((event: LighthouseProgressEvent) => void) | undefined;
      signal?: AbortSignal | undefined;
    },
  ) {
    yield* failIfAborted(persistOptions.signal);
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;

    const runId = randomUUID();
    const baseArtifactsDir = yield* getArtifactsTargetDirEffect(
      persistOptions.artifactsDir,
    );
    const runArtifactDir = pathService.join(baseArtifactsDir, runId);
    const jsonReportPath = pathService.join(runArtifactDir, "report.json");
    const htmlReportPath = pathService.join(runArtifactDir, "report.html");
    const { normalized } = batch;

    yield* Effect.annotateCurrentSpan({
      formFactor: batch.formFactor,
      throttlingMethod: batch.throttlingMethod,
      totalRuns: batch.totalRuns,
    });

    const txResult = yield* Effect.gen(function* () {
      yield* fs.makeDirectory(runArtifactDir, { recursive: true });
      yield* fs.writeFileString(jsonReportPath, batch.reportJson);
      yield* fs.writeFileString(htmlReportPath, batch.reportHtml);
      return yield* writeBatchTransaction(
        dbService,
        batch,
        runId,
        jsonReportPath,
        htmlReportPath,
        persistOptions.signal,
      );
    }).pipe(
      Effect.catchCause((cause) =>
        fs
          .remove(runArtifactDir, { recursive: true, force: true })
          .pipe(
            Effect.ignore,
            Effect.andThen(
              Cause.hasFails(cause)
                ? Effect.fail(unwrapPlatformCause(Cause.squash(cause)))
                : Effect.failCause(cause),
            ),
          ),
      ),
    );

    persistOptions.onProgress?.({
      stage: "complete",
      message: `Lighthouse audit complete (${runId})`,
      runIndex: batch.representativeRunIndex,
      totalRuns: batch.totalRuns,
    });

    return {
      run: txResult.run,
      previousRun: txResult.previousRun,
      normalized,
      representativeRunIndex: batch.representativeRunIndex,
    } satisfies LighthouseAuditExecutionResult;
  });

  const persistBatch: LighthouseStore["persistBatch"] = (
    batch,
    persistOptions = {},
  ) =>
    Effect.runPromise(
      persistBatchEffect(batch, persistOptions).pipe(
        Effect.provide(BunServices.layer),
      ),
    );

  return {
    get dbPath() {
      return dbService.path;
    },

    resolveArtifactsDir(overrideDir) {
      return getArtifactsTargetDir(overrideDir);
    },

    ensureReady() {
      return Effect.runPromise(dbService.ensureReady);
    },

    insertRun(row) {
      return Effect.runPromise(
        dbService.write((tx) => insertLighthouseRun(tx, row)),
      );
    },

    listRuns(listOptions) {
      return Effect.runPromise(
        dbService.read((db) => listLighthouseRuns(db, listOptions)),
      );
    },

    listRunsWithTotal(listOptions) {
      return Effect.runPromise(
        dbService.read((db) => listLighthouseRunsWithTotal(db, listOptions)),
      );
    },

    getRun,

    findPreviousRun(findOptions) {
      return Effect.runPromise(
        dbService.read((db) => findPreviousLighthouseRun(db, findOptions)),
      );
    },

    diffRuns(baselineIdOrPrefix, comparisonIdOrPrefix) {
      return Effect.runPromise(
        dbService.read((db) =>
          db.transaction(
            (tx) => {
              const baseline = resolveLighthouseRun(tx, baselineIdOrPrefix);
              const comparison = resolveLighthouseRun(tx, comparisonIdOrPrefix);
              return {
                baseline,
                comparison,
                deltas: computeRunDeltas(baseline, comparison),
              };
            },
            { behavior: "deferred" },
          ),
        ),
      );
    },

    async resolveReportHtmlPath(idOrPrefix) {
      const run = await getRun(idOrPrefix);
      const safePath = await Effect.runPromise(
        Effect.gen(function* () {
          const artifactsDir = yield* getArtifactsTargetDirEffect();
          return yield* resolveSafeHtmlReportPathEffect(
            run.htmlReportPath,
            artifactsDir,
          );
        }).pipe(Effect.provide(BunServices.layer)),
      );
      return { run, safePath };
    },

    persistBatch,

    async runAudit(auditOptions) {
      const resolvedEnv = auditOptions.env ?? options.env;
      const batch = await runBatch({
        ...auditOptions,
        ...(resolvedEnv !== undefined ? { env: resolvedEnv } : {}),
      });
      throwIfAborted(auditOptions.signal);
      return persistBatch(batch, {
        artifactsDir: auditOptions.artifactsDir,
        onProgress: auditOptions.onProgress,
        signal: auditOptions.signal,
      });
    },
  };
}
