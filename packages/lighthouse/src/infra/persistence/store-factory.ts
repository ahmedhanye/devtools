import type { EnvMap } from "@devtools/core";
import { formatSpanName } from "@devtools/core/node";
import type { DatabaseService } from "@devtools/db";
import { BunServices } from "@effect/platform-bun";
import { SecureRandom } from "effect/crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import type {
  ExecuteLighthouseBatchOptions,
  LighthouseStore,
} from "../../application";
import {
  resolveArtifactsTargetDir,
  resolveArtifactsTargetDirEffect,
  resolveSafeHtmlReportPathEffect,
} from "../../config";
import {
  AmbiguousRunIdError,
  AuditCancelledError,
  LighthouseRunNotFoundError,
  LighthouseRuntimeError,
  toLighthouseDomainError,
  type LighthouseAuditExecutionResult,
  type LighthouseBatchExecutionResult,
  type LighthouseDomainError,
  type LighthouseProgressEvent,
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

type SyncOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly error:
        | LighthouseRunNotFoundError
        | AmbiguousRunIdError
        | AuditCancelledError;
    };

function captureDomainOutcome<T>(fn: () => T): SyncOutcome<T> {
  try {
    return { ok: true, value: fn() };
  } catch (err) {
    if (
      Schema.is(LighthouseRunNotFoundError)(err) ||
      Schema.is(AmbiguousRunIdError)(err) ||
      Schema.is(AuditCancelledError)(err)
    ) {
      return { ok: false, error: err };
    }
    throw err;
  }
}

function unwrapDomainOutcome<T>(
  outcome: SyncOutcome<T>,
): Effect.Effect<
  T,
  LighthouseRunNotFoundError | AmbiguousRunIdError | AuditCancelledError
> {
  return outcome.ok
    ? Effect.succeed(outcome.value)
    : Effect.fail(outcome.error);
}

function unwrapPlatformCause(err: unknown): LighthouseDomainError {
  if (PlatformError.isPlatformError(err) && err.reason.cause instanceof Error) {
    return toLighthouseDomainError(err.reason.cause);
  }
  return toLighthouseDomainError(err);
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
  return dbService
    .write((tx) =>
      captureDomainOutcome(() => {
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
      }),
    )
    .pipe(Effect.flatMap(unwrapDomainOutcome));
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
      dbService
        .read((db) =>
          captureDomainOutcome(() =>
            idOrPrefix !== undefined
              ? resolveLighthouseRun(db, idOrPrefix)
              : getLatestLighthouseRun(db),
          ),
        )
        .pipe(Effect.flatMap(unwrapDomainOutcome)),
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

    const runId = SecureRandom.uuidV4Unsafe();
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
      Effect.tapCause(() =>
        fs
          .remove(runArtifactDir, { recursive: true, force: true })
          .pipe(Effect.ignore),
      ),
      Effect.mapError(unwrapPlatformCause),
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
    ).catch((err: unknown) => {
      // Unwrap PlatformError cause for imperative callers matching raw ErrnoException codes/syscalls.
      if (
        Schema.is(LighthouseRuntimeError)(err) &&
        err.cause instanceof Error
      ) {
        throw err.cause;
      }
      throw err;
    });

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
        dbService
          .read((db) =>
            captureDomainOutcome(() =>
              db.transaction(
                (tx) => {
                  const baseline = resolveLighthouseRun(tx, baselineIdOrPrefix);
                  const comparison = resolveLighthouseRun(
                    tx,
                    comparisonIdOrPrefix,
                  );
                  return {
                    baseline,
                    comparison,
                    deltas: computeRunDeltas(baseline, comparison),
                  };
                },
                { behavior: "deferred" },
              ),
            ),
          )
          .pipe(Effect.flatMap(unwrapDomainOutcome)),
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
