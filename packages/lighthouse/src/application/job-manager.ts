import { randomUUID } from "node:crypto";
import type { EnvMap } from "@devtools/core";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import {
  AuditCancelledError,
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

const DEFAULT_JOB_RETENTION_MS = 5 * 60 * 1000;

/**
 * Error thrown when an Audit Job cannot start because the server or job manager is shutting down.
 */
export class AuditJobManagerShutdownError extends Schema.TaggedError<AuditJobManagerShutdownError>()(
  "AuditJobManagerShutdownError",
  {
    message: Schema.String,
    cause: Schema.optionalKey(Schema.Unknown),
  },
) {
  /** Machine-readable error code (`"AUDIT_JOB_MANAGER_SHUTDOWN"`). */
  readonly code = "AUDIT_JOB_MANAGER_SHUTDOWN" as const;
  override readonly name = "AuditJobManagerShutdownError";

  constructor(
    message = "AuditJobManager is shutting down",
    options?: ErrorOptions,
  ) {
    super(
      options?.cause !== undefined
        ? { message, cause: options.cause }
        : { message },
    );
  }
}

/**
 * Function signature for executing a Lighthouse batch either directly via
 * `executeLighthouseBatch` or an injected fast test seam on `CreateAppOptions.auditRunner`.
 */
export type LighthouseAuditRunner = (
  params: ExecuteLighthouseBatchOptions,
) => Promise<LighthouseBatchExecutionResult>;

/**
 * Discriminated SSE payload emitted by {@link AuditJobManager} subscribers.
 */
export type AuditJobStreamEvent =
  | { type: "progress"; data: AuditSseProgressEvent }
  | { type: "complete"; data: AuditSseCompleteEvent }
  | { type: "error"; data: AuditSseErrorEvent };

interface InternalAuditJob {
  snapshot: AuditJob;
  subscribers: Set<(event: AuditJobStreamEvent) => void>;
  terminalEvent:
    | { type: "complete"; data: AuditSseCompleteEvent }
    | { type: "error"; data: AuditSseErrorEvent }
    | null;
}

/**
 * Configuration seams for `createAuditJobManager`.
 */
export interface AuditJobManagerOptions {
  /** Unified Lighthouse domain store executed on the parent thread upon completion. */
  store: LighthouseStore;
  /** Optional environment map forwarded to execution. */
  env?: EnvMap | undefined;
  /** Injectable batch execution runner (defaults to `executeLighthouseBatch`). */
  auditRunner?: LighthouseAuditRunner | undefined;
  /** Duration in milliseconds to retain the latest terminal job snapshot for SSE replay. */
  jobRetentionMs?: number | undefined;
  /** Optional host cancellation signal linking teardown into running and new jobs. */
  signal?: AbortSignal | undefined;
}

/**
 * Infrastructure serializer and default-runner ports injected by `wiring.ts`.
 */
export interface AuditJobManagerPorts {
  /** Default batch execution runner used when `options.auditRunner` is omitted. */
  defaultAuditRunner: LighthouseAuditRunner;
  /** Maps a persisted run row to the public detail DTO. */
  serializeRunDetail: (
    row: LighthouseRunRecord,
    artifactsDir: string,
  ) => LighthouseRunDetail | Promise<LighthouseRunDetail>;
  /** Maps arbitrary runtime errors to a structured job error envelope. */
  serializeError: (err: unknown) => AuditJobError;
}

/**
 * Public single-flight Audit Job orchestration contract.
 */
export interface AuditJobManager {
  /** Whether shutdown or host signal abort has started and new jobs must be rejected. */
  readonly isShuttingDown: boolean;
  /** Starts a new Audit Job unless shutting down or another Audit Job is active or starting. */
  startJob(
    request: NormalizedLighthouseAuditRequest,
  ): Promise<
    { started: true; job: AuditJob } | { started: false; activeJobId: string }
  >;
  /** Returns a snapshot of the currently running Audit Job, or `null` when idle. */
  getActiveJob(): AuditJob | null;
  /** Checks whether `jobId` corresponds to the active or retained terminal Audit Job. */
  hasJob(jobId: string): boolean;
  /** Subscribes to SSE progress and terminal events for an active or retained Audit Job. */
  subscribe(
    jobId: string,
    listener: (event: AuditJobStreamEvent) => void,
  ): { initialTerminal: boolean; unsubscribe: () => void } | null;
  /** Cancels any running Lighthouse audit job, clears retained job timers, and waits for completion. */
  shutdown(): Promise<void>;
}

function cloneAuditJob(job: AuditJob): AuditJob {
  return {
    ...job,
    categories: [...job.categories],
    latestProgress: job.latestProgress ? { ...job.latestProgress } : null,
    error: job.error ? { ...job.error } : null,
  };
}

/**
 * Builds a scoped, Effect-native {@link AuditJobManager} using Effect fibers and
 * `Effect.sleep` for terminal retention expiry so tests can drive time via `TestClock`.
 */
export const createAuditJobManagerWithPortsEffect = (
  options: AuditJobManagerOptions,
  ports: AuditJobManagerPorts,
): Effect.Effect<AuditJobManager, never, Scope.Scope> =>
  Effect.gen(function* () {
    const context = yield* Effect.context();
    const runFork = Effect.runForkWith(context);

    const store = options.store;
    const env = options.env;
    const auditRunner = options.auditRunner ?? ports.defaultAuditRunner;
    const jobRetentionMs = options.jobRetentionMs ?? DEFAULT_JOB_RETENTION_MS;
    const hostSignal = options.signal;

    let activeJob: InternalAuditJob | null = null;
    let pendingStartup: Promise<void> | null = null;
    let retainedJob: InternalAuditJob | null = null;
    let retentionFiber: Fiber.Fiber<void> | null = null;
    let activeAbortController: AbortController | null = null;
    let activeFiber: Fiber.Fiber<void> | null = null;
    let activeExecutionToken: object | null = null;
    let shuttingDown = hostSignal?.aborted === true;

    function clearRetainedJob(): void {
      retainedJob = null;
      if (retentionFiber !== null) {
        const fiber = retentionFiber;
        retentionFiber = null;
        fiber.interruptUnsafe();
      }
    }

    function findJob(jobId: string): InternalAuditJob | null {
      if (activeJob?.snapshot.id === jobId) {
        return activeJob;
      }
      if (retainedJob?.snapshot.id === jobId) {
        return retainedJob;
      }
      return null;
    }

    function finalizeJob(
      job: InternalAuditJob,
      terminalEvent: NonNullable<InternalAuditJob["terminalEvent"]>,
    ): void {
      job.terminalEvent = terminalEvent;
      activeJob = null;

      if (shuttingDown || hostSignal?.aborted === true) {
        retainedJob = null;
      } else {
        retainedJob = job;
        const jobId = job.snapshot.id;
        const fiber = runFork(
          Effect.sleep(jobRetentionMs).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (retainedJob?.snapshot.id === jobId) {
                  retainedJob = null;
                }
                if (retentionFiber === fiber) {
                  retentionFiber = null;
                }
              }),
            ),
          ),
        );
        retentionFiber = fiber;
      }

      for (const subscriber of job.subscribers) {
        subscriber(terminalEvent);
      }
      job.subscribers.clear();
    }

    function runJobEffect(
      job: InternalAuditJob,
      request: NormalizedLighthouseAuditRequest,
      abortController: AbortController,
    ): Effect.Effect<void> {
      const jobId = job.snapshot.id;
      const effectiveSignal = hostSignal
        ? AbortSignal.any([hostSignal, abortController.signal])
        : abortController.signal;

      return Effect.gen(function* () {
        yield* Effect.annotateCurrentSpan({
          formFactor: request.formFactor,
          throttlingMethod: request.throttlingMethod,
          runs: request.runs,
        });

        const batch = yield* Effect.tryPromise({
          try: () =>
            auditRunner({
              url: request.url,
              formFactor: request.formFactor,
              throttlingMethod: request.throttlingMethod,
              runs: request.runs,
              categories: request.categories,
              env,
              signal: effectiveSignal,
              onProgress: (event) => {
                if (
                  event.stage === "complete" ||
                  effectiveSignal.aborted ||
                  shuttingDown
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
                  timestamp: new Date().toISOString(),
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
          catch: (err) => err,
        });

        if (effectiveSignal.aborted || shuttingDown) {
          return yield* Effect.fail(
            new AuditCancelledError(
              "Lighthouse audit cancelled during shutdown",
            ),
          );
        }

        const { persisted, serializedRun } = yield* Effect.tryPromise({
          try: async () => {
            const nextPersisted: LighthouseAuditExecutionResult =
              await store.persistBatch(batch, {
                signal: effectiveSignal,
              });
            const nextSerialized: LighthouseRunDetail =
              await ports.serializeRunDetail(
                nextPersisted.run,
                await store.resolveArtifactsDir(),
              );
            return { persisted: nextPersisted, serializedRun: nextSerialized };
          },
          catch: (persistErr: unknown) => {
            if (persistErr instanceof AuditCancelledError) {
              return persistErr;
            }
            return new Error("Failed to persist completed audit results", {
              cause: persistErr,
            });
          },
        });

        job.snapshot = {
          ...job.snapshot,
          status: "completed",
          completedAt: new Date().toISOString(),
          runId: persisted.run.id,
        };

        finalizeJob(job, {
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
        Effect.withSpan("devtools.lighthouse.job"),
        Effect.catch((err: unknown) =>
          Effect.sync(() => {
            const jobError = ports.serializeError(err);
            job.snapshot = {
              ...job.snapshot,
              status: "failed",
              completedAt: new Date().toISOString(),
              error: jobError,
            };

            finalizeJob(job, {
              type: "error",
              data: {
                jobId,
                status: "failed",
                error: jobError,
              },
            });
          }),
        ),
      );
    }

    const isShuttingDownNow = (): boolean =>
      shuttingDown || hostSignal?.aborted === true;

    const waitForPendingStartup = async (): Promise<void> => {
      const current = pendingStartup;
      if (current !== null) {
        await current;
        await waitForPendingStartup();
      }
    };

    const ensureReadyForJob = async (): Promise<() => void> => {
      let resolveStartup!: () => void;
      pendingStartup = new Promise<void>((resolve) => {
        resolveStartup = resolve;
      });
      const releaseStartup = (): void => {
        pendingStartup = null;
        resolveStartup();
      };
      try {
        await store.ensureReady();
      } catch (err) {
        releaseStartup();
        if (isShuttingDownNow()) {
          throw new AuditJobManagerShutdownError(undefined, { cause: err });
        }
        throw err;
      }
      if (isShuttingDownNow()) {
        releaseStartup();
        throw new AuditJobManagerShutdownError();
      }
      return releaseStartup;
    };

    const manager: AuditJobManager = {
      get isShuttingDown(): boolean {
        return isShuttingDownNow();
      },

      async startJob(
        request: NormalizedLighthouseAuditRequest,
      ): Promise<
        | { started: true; job: AuditJob }
        | { started: false; activeJobId: string }
      > {
        if (isShuttingDownNow()) {
          throw new AuditJobManagerShutdownError();
        }
        if (pendingStartup !== null) {
          await waitForPendingStartup();
          if (isShuttingDownNow()) {
            throw new AuditJobManagerShutdownError();
          }
        }
        if (activeJob && activeJob.snapshot.status === "running") {
          return {
            started: false,
            activeJobId: activeJob.snapshot.id,
          };
        }

        const jobId = randomUUID();
        const releaseStartup = await ensureReadyForJob();
        clearRetainedJob();

        const internalJob: InternalAuditJob = {
          snapshot: {
            id: jobId,
            url: request.url,
            formFactor: request.formFactor,
            throttlingMethod: request.throttlingMethod,
            runs: request.runs,
            categories: [...request.categories],
            status: "running",
            startedAt: new Date().toISOString(),
            completedAt: null,
            latestProgress: null,
            runId: null,
            error: null,
          },
          subscribers: new Set(),
          terminalEvent: null,
        };

        const abortController = new AbortController();
        activeJob = internalJob;
        activeAbortController = abortController;
        releaseStartup();

        const executionToken = {};
        activeExecutionToken = executionToken;
        const fiber = runFork(
          runJobEffect(internalJob, request, abortController).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                // Identity check prevents a prior job's cleanup from clobbering a replacement job started inside a subscriber.
                if (activeExecutionToken === executionToken) {
                  activeExecutionToken = null;
                  activeFiber = null;
                }
                if (activeAbortController === abortController) {
                  activeAbortController = null;
                }
              }),
            ),
          ),
        );
        if (activeExecutionToken === executionToken) {
          activeFiber = fiber;
        }

        return {
          started: true,
          job: cloneAuditJob(internalJob.snapshot),
        };
      },

      getActiveJob(): AuditJob | null {
        if (activeJob && activeJob.snapshot.status === "running") {
          return cloneAuditJob(activeJob.snapshot);
        }
        return null;
      },

      hasJob(jobId: string): boolean {
        return findJob(jobId) !== null;
      },

      subscribe(
        jobId: string,
        listener: (event: AuditJobStreamEvent) => void,
      ): { initialTerminal: boolean; unsubscribe: () => void } | null {
        const job = findJob(jobId);
        if (!job) {
          return null;
        }

        if (job.terminalEvent) {
          listener(job.terminalEvent);
          return {
            initialTerminal: true,
            unsubscribe: () => {},
          };
        }

        job.subscribers.add(listener);
        if (job.snapshot.latestProgress) {
          listener({ type: "progress", data: job.snapshot.latestProgress });
        }

        return {
          initialTerminal: false,
          unsubscribe: () => {
            job.subscribers.delete(listener);
          },
        };
      },

      async shutdown(): Promise<void> {
        shuttingDown = true;
        hostSignal?.removeEventListener("abort", onHostAbort);
        clearRetainedJob();
        activeAbortController?.abort(new Error("Server shutdown requested"));
        const fiber = activeFiber;
        if (fiber !== null) {
          await new Promise<void>((resolve) => {
            fiber.addObserver(() => {
              resolve();
            });
          });
        }
      },
    };

    function onHostAbort(): void {
      void manager.shutdown();
    }

    if (hostSignal && !hostSignal.aborted) {
      hostSignal.addEventListener("abort", onHostAbort, { once: true });
    }

    yield* Effect.addFinalizer(() => Effect.promise(() => manager.shutdown()));

    return manager;
  });

/**
 * Creates a port-injected {@link AuditJobManager} instance without direct dependency on infrastructure modules.
 *
 * @param options - Caller configuration seams and optional host `AbortSignal`.
 * @param ports - Infrastructure serializer and default-runner ports.
 * @returns Stateful {@link AuditJobManager} orchestrating single-flight audits and SSE streaming.
 */
export function createAuditJobManagerWithPorts(
  options: AuditJobManagerOptions,
  ports: AuditJobManagerPorts,
): AuditJobManager {
  const scope = Effect.runSync(Scope.make());
  return Effect.runSync(
    createAuditJobManagerWithPortsEffect(options, ports).pipe(
      Effect.provideService(Scope.Scope, scope),
    ),
  );
}
