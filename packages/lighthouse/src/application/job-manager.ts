import type { EnvMap } from "@devtools/core";
import * as Clock from "effect/Clock";
import { SecureRandom } from "effect/crypto";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import type {
  AuditJob,
  AuditJobError,
  LighthouseRunDetail,
  LighthouseRunRecord,
  NormalizedLighthouseAuditRequest,
} from "../contracts";
import {
  cloneAuditJob,
  runJobEffect,
  type AuditJobStreamEvent,
  type InternalAuditJob,
  type LighthouseAuditRunner,
} from "./job-runner";
import type { LighthouseStore } from "./ports";

export type { AuditJobStreamEvent, LighthouseAuditRunner };

const DEFAULT_JOB_RETENTION_MS = 5 * 60 * 1000;

/**
 * Error thrown when an Audit Job cannot start because the server or job manager is shutting down.
 */
export class AuditJobManagerShutdownError extends Schema.TaggedError<
  AuditJobManagerShutdownError,
  { readonly brand: unique symbol }
>()("AuditJobManagerShutdownError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  /** Machine-readable error code (`"AUDIT_JOB_MANAGER_SHUTDOWN"`). */
  readonly code = "AUDIT_JOB_MANAGER_SHUTDOWN" as const;
}

function makeShutdownError(
  message = "AuditJobManager is shutting down",
  cause?: unknown,
): AuditJobManagerShutdownError {
  return new AuditJobManagerShutdownError(
    cause !== undefined ? { message, cause } : { message },
  );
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
    const runPromise = Effect.runPromiseWith(context);
    const clock = yield* Clock.Clock;
    const nowIso = (): string =>
      DateTime.formatIso(DateTime.makeUnsafe(clock.currentTimeMillisUnsafe()));

    const { store, env, signal: hostSignal } = options;
    const auditRunner = options.auditRunner ?? ports.defaultAuditRunner;
    const jobRetentionMs = options.jobRetentionMs ?? DEFAULT_JOB_RETENTION_MS;

    let activeJob: InternalAuditJob | null = null;
    let pendingStartup: Promise<void> | null = null;
    let retainedJob: InternalAuditJob | null = null;
    let retentionFiber: Fiber.Fiber<void> | null = null;
    let activeAbortController: AbortController | null = null;
    let activeFiber: Fiber.Fiber<void> | null = null;
    let activeExecutionToken: object | null = null;
    let shuttingDown = hostSignal?.aborted === true;

    const isShuttingDownNow = (): boolean =>
      shuttingDown || hostSignal?.aborted === true;

    function clearRetainedJob(): void {
      retainedJob = null;
      if (retentionFiber !== null) {
        const fiber = retentionFiber;
        retentionFiber = null;
        fiber.interruptUnsafe();
      }
    }

    function findJob(jobId: string): InternalAuditJob | null {
      if (activeJob?.snapshot.id === jobId) return activeJob;
      if (retainedJob?.snapshot.id === jobId) return retainedJob;
      return null;
    }

    function finalizeJob(
      job: InternalAuditJob,
      terminalEvent: NonNullable<InternalAuditJob["terminalEvent"]>,
    ): void {
      job.terminalEvent = terminalEvent;
      activeJob = null;
      if (isShuttingDownNow()) {
        retainedJob = null;
      } else {
        retainedJob = job;
        const jobId = job.snapshot.id;
        const fiber = runFork(
          Effect.sleep(jobRetentionMs).pipe(
            Effect.andThen(
              Effect.sync(() => {
                if (retainedJob?.snapshot.id === jobId) retainedJob = null;
                if (retentionFiber === fiber) retentionFiber = null;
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

    const runnerCtx = {
      store,
      env,
      auditRunner,
      hostSignal,
      nowIso,
      isShuttingDown: () => shuttingDown,
      serializeRunDetail: ports.serializeRunDetail,
      serializeError: ports.serializeError,
      finalizeJob,
    };

    const waitForPendingStartup = async (): Promise<void> => {
      const current = pendingStartup;
      if (current !== null) {
        await current;
        await waitForPendingStartup();
      }
    };

    const ensureReadyForJob = async (): Promise<() => void> => {
      const deferred = Deferred.makeUnsafe<void>();
      pendingStartup = runPromise(Deferred.await(deferred));
      const releaseStartup = (): void => {
        pendingStartup = null;
        Deferred.doneUnsafe(deferred, Exit.void);
      };
      try {
        await store.ensureReady();
      } catch (err) {
        releaseStartup();
        throw isShuttingDownNow() ? makeShutdownError(undefined, err) : err;
      }
      if (isShuttingDownNow()) {
        releaseStartup();
        throw makeShutdownError();
      }
      return releaseStartup;
    };

    const manager: AuditJobManager = {
      get isShuttingDown(): boolean {
        return isShuttingDownNow();
      },

      async startJob(request) {
        if (isShuttingDownNow()) throw makeShutdownError();
        if (pendingStartup !== null) {
          await waitForPendingStartup();
          if (isShuttingDownNow()) throw makeShutdownError();
        }
        if (activeJob?.snapshot.status === "running") {
          return { started: false, activeJobId: activeJob.snapshot.id };
        }

        const jobId = SecureRandom.uuidV4Unsafe();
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
            startedAt: nowIso(),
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
          runJobEffect(runnerCtx, internalJob, request, abortController).pipe(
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
        if (activeExecutionToken === executionToken) activeFiber = fiber;
        return { started: true, job: cloneAuditJob(internalJob.snapshot) };
      },

      getActiveJob() {
        return activeJob?.snapshot.status === "running"
          ? cloneAuditJob(activeJob.snapshot)
          : null;
      },

      hasJob(jobId) {
        return findJob(jobId) !== null;
      },

      subscribe(jobId, listener) {
        const job = findJob(jobId);
        if (!job) return null;
        if (job.terminalEvent) {
          listener(job.terminalEvent);
          return { initialTerminal: true, unsubscribe: () => {} };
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

      async shutdown() {
        shuttingDown = true;
        hostSignal?.removeEventListener("abort", onHostAbort);
        clearRetainedJob();
        activeAbortController?.abort(new Error("Server shutdown requested"));
        const fiber = activeFiber;
        if (fiber !== null) {
          await runPromise(Fiber.join(fiber).pipe(Effect.ignore));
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
 */
export function createAuditJobManagerWithPorts(
  options: AuditJobManagerOptions,
  ports: AuditJobManagerPorts,
): AuditJobManager {
  const scope = Scope.makeUnsafe();
  return Effect.runSync(
    createAuditJobManagerWithPortsEffect(options, ports).pipe(
      Effect.provideService(Scope.Scope, scope),
    ),
  );
}
