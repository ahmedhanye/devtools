import { formatSpanName, type EnvMap } from "@devtools/core";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  AuditCancelledError,
  LighthouseRuntimeError,
  toLighthouseDomainError,
  type AuditJob,
  type AuditJobError,
  type AuditSseCompleteEvent,
  type AuditSseErrorEvent,
  type AuditSseProgressEvent,
  type LighthouseAuditExecutionResult,
  type LighthouseBatchExecutionResult,
  type LighthouseRunDetail,
  type LighthouseRunRecord,
  type NormalizedLighthouseAuditRequest,
} from "../contracts";
import type { ExecuteLighthouseBatchOptions, LighthouseStore } from "./ports";

export type LighthouseAuditRunner = (
  params: ExecuteLighthouseBatchOptions,
) => Promise<LighthouseBatchExecutionResult>;

export type AuditJobStreamEvent =
  | { type: "progress"; data: AuditSseProgressEvent }
  | { type: "complete"; data: AuditSseCompleteEvent }
  | { type: "error"; data: AuditSseErrorEvent };

export interface InternalAuditJob {
  snapshot: AuditJob;
  subscribers: Set<(event: AuditJobStreamEvent) => void>;
  terminalEvent:
    | { type: "complete"; data: AuditSseCompleteEvent }
    | { type: "error"; data: AuditSseErrorEvent }
    | null;
}

export interface JobExecutionContext {
  readonly store: LighthouseStore;
  readonly env: EnvMap | undefined;
  readonly auditRunner: LighthouseAuditRunner;
  readonly hostSignal: AbortSignal | undefined;
  readonly nowIso: () => string;
  readonly isShuttingDown: () => boolean;
  readonly serializeRunDetail: (
    row: LighthouseRunRecord,
    artifactsDir: string,
  ) => LighthouseRunDetail | Promise<LighthouseRunDetail>;
  readonly serializeError: (err: unknown) => AuditJobError;
  readonly finalizeJob: (
    job: InternalAuditJob,
    terminalEvent: NonNullable<InternalAuditJob["terminalEvent"]>,
  ) => void;
}

export function cloneAuditJob(job: AuditJob): AuditJob {
  return {
    ...job,
    categories: [...job.categories],
    latestProgress: job.latestProgress ? { ...job.latestProgress } : null,
    error: job.error ? { ...job.error } : null,
  };
}

export function runJobEffect(
  ctx: JobExecutionContext,
  job: InternalAuditJob,
  request: NormalizedLighthouseAuditRequest,
  abortController: AbortController,
): Effect.Effect<void> {
  const jobId = job.snapshot.id;
  const effectiveSignal = ctx.hostSignal
    ? AbortSignal.any([ctx.hostSignal, abortController.signal])
    : abortController.signal;

  return Effect.gen(function* () {
    yield* Effect.annotateCurrentSpan({
      formFactor: request.formFactor,
      throttlingMethod: request.throttlingMethod,
      runs: request.runs,
    });

    const batch = yield* Effect.tryPromise({
      try: () =>
        ctx.auditRunner({
          url: request.url,
          formFactor: request.formFactor,
          throttlingMethod: request.throttlingMethod,
          runs: request.runs,
          categories: request.categories,
          env: ctx.env,
          signal: effectiveSignal,
          onProgress: (event) => {
            if (
              event.stage === "complete" ||
              effectiveSignal.aborted ||
              ctx.isShuttingDown()
            ) {
              return;
            }
            const progressEvent: AuditSseProgressEvent = {
              jobId,
              status: "running",
              stage: event.stage,
              message: event.message,
              ...(event.runIndex !== undefined
                ? { runIndex: event.runIndex }
                : {}),
              ...(event.totalRuns !== undefined
                ? { totalRuns: event.totalRuns }
                : {}),
              timestamp: ctx.nowIso(),
            };
            job.snapshot = {
              ...job.snapshot,
              latestProgress: progressEvent,
            };
            for (const subscriber of job.subscribers) {
              subscriber({ type: "progress", data: progressEvent });
            }
          },
        }),
      catch: toLighthouseDomainError,
    });

    if (effectiveSignal.aborted || ctx.isShuttingDown()) {
      return yield* Effect.fail(
        new AuditCancelledError({
          message: "Lighthouse audit cancelled during shutdown",
        }),
      );
    }

    const { persisted, serializedRun } = yield* Effect.tryPromise({
      try: async () => {
        const nextPersisted: LighthouseAuditExecutionResult =
          await ctx.store.persistBatch(batch, {
            signal: effectiveSignal,
          });
        const nextSerialized: LighthouseRunDetail =
          await ctx.serializeRunDetail(
            nextPersisted.run,
            await ctx.store.resolveArtifactsDir(),
          );
        return { persisted: nextPersisted, serializedRun: nextSerialized };
      },
      catch: (persistErr: unknown) => {
        if (Schema.is(AuditCancelledError)(persistErr)) {
          return persistErr;
        }
        return new LighthouseRuntimeError({
          message: "Failed to persist completed audit results",
          cause: persistErr,
        });
      },
    });

    job.snapshot = {
      ...job.snapshot,
      status: "completed",
      completedAt: DateTime.formatIso(
        DateTime.makeUnsafe(yield* Clock.currentTimeMillis),
      ),
      runId: persisted.run.id,
    };

    ctx.finalizeJob(job, {
      type: "complete",
      data: {
        jobId,
        status: "completed",
        runId: persisted.run.id,
        run: serializedRun,
      },
    });
    return undefined;
  }).pipe(
    Effect.withSpan(formatSpanName("lighthouse", "job")),
    Effect.catch((err: unknown) =>
      Effect.flatMap(Clock.currentTimeMillis, (nowMs) =>
        Effect.sync(() => {
          const jobError = ctx.serializeError(err);
          job.snapshot = {
            ...job.snapshot,
            status: "failed",
            completedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
            error: jobError,
          };

          ctx.finalizeJob(job, {
            type: "error",
            data: {
              jobId,
              status: "failed",
              error: jobError,
            },
          });
        }),
      ),
    ),
  );
}
