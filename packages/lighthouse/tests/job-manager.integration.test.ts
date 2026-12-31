import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { API_ERROR_CODES } from "@devtools/core";
import { createManagedDatabase, type ManagedDatabase } from "@devtools/db";
import { BunServices } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import {
  AuditJobManagerShutdownError,
  type AuditJobManager,
  type AuditJobStreamEvent,
  type LighthouseAuditRunner,
  type LighthouseStore,
} from "../src/application";
import {
  AuditCancelledError,
  type LighthouseBatchExecutionResult,
  type NormalizedLighthouseAuditRequest,
} from "../src/contracts";
import { EMPTY_LIGHTHOUSE_RUN_SUMMARY } from "../src/domain";
import {
  createAuditJobManager,
  createAuditJobManagerEffect,
  createLighthouseStore,
  executeLighthouseBatchEffect,
  LighthouseService,
  LighthouseServiceLive,
} from "../src/wiring";

const DEFAULT_REQUEST: NormalizedLighthouseAuditRequest = {
  url: "https://example.com/",
  formFactor: "mobile",
  throttlingMethod: "simulate",
  runs: 1,
  categories: ["performance", "accessibility", "best-practices", "seo"],
};

function makeBatchResult(
  url = "https://example.com/",
): LighthouseBatchExecutionResult {
  return {
    validatedUrl: url,
    formFactor: "mobile",
    throttlingMethod: "simulate",
    representativeRunIndex: 1,
    totalRuns: 1,
    durationMs: 2500,
    reportJson: JSON.stringify({ finalDisplayedUrl: url }),
    reportHtml: "<!doctype html><html><body>OK</body></html>",
    normalized: {
      requestedUrl: url,
      finalUrl: url,
      scores: {
        performanceScore: 91,
        accessibilityScore: 98,
        bestPracticesScore: 100,
        seoScore: 90,
      },
      metrics: {
        lcpMs: 1400,
        cls: 0.02,
        tbtMs: 80,
        fcpMs: 900,
        siMs: 1300,
        ttfbMs: 110,
      },
      summary: { ...EMPTY_LIGHTHOUSE_RUN_SUMMARY },
    },
  };
}

function waitForTerminalEvent(
  manager: AuditJobManager,
  jobId: string,
): Promise<AuditJobStreamEvent[]> {
  const events: AuditJobStreamEvent[] = [];
  return new Promise((resolve) => {
    manager.subscribe(jobId, (ev) => {
      events.push(ev);
      if (ev.type === "complete" || ev.type === "error") {
        resolve(events);
      }
    });
  });
}

describe("AuditJobManager (packages/lighthouse)", () => {
  let tmpDir: string;
  let managedDb: ManagedDatabase;
  let artifactsDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "devtools-lh-job-"));
    artifactsDir = join(tmpDir, "artifacts");
    managedDb = createManagedDatabase({ memory: true });
  });

  afterEach(async () => {
    await managedDb.dispose();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  function createDeferred() {
    let resolveFn: ((value: LighthouseBatchExecutionResult) => void) | null =
      null;
    let rejectFn: ((reason?: unknown) => void) | null = null;
    const promise = new Promise<LighthouseBatchExecutionResult>((res, rej) => {
      resolveFn = res;
      rejectFn = rej;
    });
    return {
      promise,
      resolve: (val: LighthouseBatchExecutionResult) => resolveFn?.(val),
      reject: (err: unknown) => rejectFn?.(err),
    };
  }

  it("runs a job to completion, replays active/terminal SSE frames, and enforces single-job concurrency", async () => {
    const deferred = createDeferred();
    const liveProgressCallbacks: Array<() => void> = [];
    let capturedSignal: AbortSignal | undefined;
    const auditRunner: LighthouseAuditRunner = async (options) => {
      capturedSignal = options.signal;
      options.onProgress?.({
        stage: "navigating",
        message: "Navigating",
        runIndex: 1,
        totalRuns: 1,
      });
      options.onProgress?.({
        stage: "complete",
        message: "Ignored runner complete frame",
      });
      liveProgressCallbacks.push(() => {
        options.onProgress?.({
          stage: "analyzing",
          message: "Analyzing trace",
        });
      });
      return deferred.promise;
    };

    const store: LighthouseStore = createLighthouseStore({
      db: managedDb.db,
      artifactsDir,
    });
    const manager = createAuditJobManager({ store, auditRunner });

    const startResult = await manager.startJob(DEFAULT_REQUEST);
    expect(startResult.started).toBe(true);
    if (!startResult.started) {
      throw new Error("expected job to start");
    }
    expect(manager.getActiveJob()?.id).toBe(startResult.job.id);
    expect(manager.hasJob(startResult.job.id)).toBe(true);

    // Second concurrent job is rejected with activeJobId
    const second = await manager.startJob({
      ...DEFAULT_REQUEST,
      url: "https://example.com/other",
    });
    expect(second).toEqual({
      started: false,
      activeJobId: startResult.job.id,
    });

    // Late subscriber receives latestProgress replay immediately
    const events: AuditJobStreamEvent[] = [];
    let resolveComplete!: () => void;
    const completed = new Promise<void>((resolve) => {
      resolveComplete = resolve;
    });
    const sub = manager.subscribe(startResult.job.id, (ev) => {
      events.push(ev);
      if (ev.type === "complete" || ev.type === "error") {
        resolveComplete();
      }
    });
    expect(sub?.initialTerminal).toBe(false);
    expect(events.map((e) => e.type)).toEqual(["progress"]);

    liveProgressCallbacks[0]?.();
    expect(events.map((e) => e.type)).toEqual(["progress", "progress"]);

    deferred.resolve(makeBatchResult());
    await completed;

    expect(manager.getActiveJob()).toBeNull();
    expect(capturedSignal?.aborted).toBe(false);
    expect(events.at(-1)?.type).toBe("complete");

    // Retained terminal job replays complete event to new subscriber immediately
    const replayEvents: AuditJobStreamEvent[] = [];
    const replaySub = manager.subscribe(startResult.job.id, (ev) => {
      replayEvents.push(ev);
    });
    expect(replaySub?.initialTerminal).toBe(true);
    expect(replayEvents).toHaveLength(1);
    expect(replayEvents[0]?.type).toBe("complete");

    // Unknown job returns null
    expect(manager.subscribe("nonexistent", () => {})).toBeNull();
    sub?.unsubscribe();
    replaySub?.unsubscribe();
    await manager.shutdown();
  });

  it("aborts an active job on shutdown(), preserves AuditCancelledError, and prevents persistence", async () => {
    const cancelErr = new AuditCancelledError({
      message: "aborted by shutdown",
    });
    expect(cancelErr._tag).toBe("AuditCancelledError");
    const store = createLighthouseStore({
      db: managedDb.db,
      artifactsDir,
    });
    const manager = createAuditJobManager({
      store,
      auditRunner: async (options) =>
        new Promise<LighthouseBatchExecutionResult>((_resolve, reject) => {
          options.signal?.addEventListener(
            "abort",
            () => {
              reject(cancelErr);
            },
            { once: true },
          );
        }),
    });
    const res = await manager.startJob(DEFAULT_REQUEST);
    if (!res.started) throw new Error("expected start");

    const events: AuditJobStreamEvent[] = [];
    manager.subscribe(res.job.id, (ev) => events.push(ev));

    await manager.shutdown();

    expect(manager.isShuttingDown).toBe(true);
    expect(await store.listRuns()).toHaveLength(0);
    expect(events.at(-1)).toEqual({
      type: "error",
      data: {
        jobId: res.job.id,
        status: "failed",
        error: {
          code: cancelErr.code,
          message: "aborted by shutdown",
        },
      },
    });
  });

  it("closing the enclosing Effect Scope mid-flight aborts the active job and prevents persistence", async () => {
    const store = createLighthouseStore({
      db: managedDb.db,
      artifactsDir,
    });
    let runnerStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      runnerStarted = resolve;
    });
    let aborted = false;

    const scope = Effect.runSync(Scope.make("sequential"));
    const manager = await Effect.runPromise(
      createAuditJobManagerEffect({
        store,
        auditRunner: async (options) =>
          new Promise<LighthouseBatchExecutionResult>((_resolve, reject) => {
            runnerStarted();
            options.signal?.addEventListener(
              "abort",
              () => {
                aborted = true;
                reject(
                  new AuditCancelledError({
                    message: "scope closed mid-flight",
                  }),
                );
              },
              { once: true },
            );
          }),
      }).pipe(Effect.provideService(Scope.Scope, scope)),
    );

    const started = await manager.startJob(DEFAULT_REQUEST);
    if (!started.started) throw new Error("expected job to start");
    const events: AuditJobStreamEvent[] = [];
    manager.subscribe(started.job.id, (ev) => events.push(ev));

    await startedPromise;
    await Effect.runPromise(Scope.close(scope, Exit.void));

    expect(aborted).toBe(true);
    expect(manager.isShuttingDown).toBe(true);
    expect(await store.listRuns()).toHaveLength(0);
    expect(events.at(-1)).toEqual({
      type: "error",
      data: {
        jobId: started.job.id,
        status: "failed",
        error: {
          code: "AUDIT_CANCELLED",
          message: "scope closed mid-flight",
        },
      },
    });
  });

  it("propagates host AbortSignal cleanly during runner execution and before persistBatch writes", async () => {
    const hostController = new AbortController();
    let seenSignal: AbortSignal | undefined;
    const baseStore = createLighthouseStore({
      db: managedDb.db,
      artifactsDir,
    });

    const manager = createAuditJobManager({
      store: baseStore,
      signal: hostController.signal,
      auditRunner: async (options) =>
        new Promise<LighthouseBatchExecutionResult>((_resolve, reject) => {
          seenSignal = options.signal;
          options.signal?.addEventListener(
            "abort",
            () => {
              reject(new AuditCancelledError({ message: "host aborted" }));
            },
            { once: true },
          );
        }),
    });

    const res = await manager.startJob(DEFAULT_REQUEST);
    if (!res.started) throw new Error("expected start");
    const done = waitForTerminalEvent(manager, res.job.id);

    hostController.abort();
    await done;

    expect(seenSignal?.aborted).toBe(true);
    expect(manager.isShuttingDown).toBe(true);
    expect(await baseStore.listRuns()).toHaveLength(0);
    await expect(manager.startJob(DEFAULT_REQUEST)).rejects.toThrow(
      "AuditJobManager is shutting down",
    );
    await manager.shutdown();

    // Signal abort racing right after auditRunner resolves is blocked by persistBatch({ signal })
    const lateController = new AbortController();
    const lateStore = createLighthouseStore({
      db: managedDb.db,
      artifactsDir,
    });
    let releaseLate!: () => void;
    const lateGate = new Promise<void>((resolve) => {
      releaseLate = resolve;
    });
    const lateManager = createAuditJobManager({
      store: lateStore,
      signal: lateController.signal,
      auditRunner: async () => {
        await lateGate;
        lateController.abort();
        return makeBatchResult();
      },
    });
    const lateStart = await lateManager.startJob(DEFAULT_REQUEST);
    if (!lateStart.started) throw new Error("expected late start");

    const lateDone = waitForTerminalEvent(lateManager, lateStart.job.id);
    releaseLate();
    const lateEvents = await lateDone;

    expect(await lateStore.listRuns()).toHaveLength(0);
    const lastEvent = lateEvents.at(-1);
    expect(lastEvent?.type).toBe("error");
    if (lastEvent?.type === "error") {
      expect(lastEvent.data.error.code).toBe(
        new AuditCancelledError({ message: "cancelled" }).code,
      );
    }
    await lateManager.shutdown();

    // Pre-aborted signal immediately marks manager shuttingDown
    const preAborted = new AbortController();
    preAborted.abort();
    const preAbortedManager = createAuditJobManager({
      store: baseStore,
      signal: preAborted.signal,
    });
    expect(preAbortedManager.isShuttingDown).toBe(true);
    await expect(preAbortedManager.startJob(DEFAULT_REQUEST)).rejects.toThrow(
      "AuditJobManager is shutting down",
    );
    await preAbortedManager.shutdown();
  });

  it("wraps persistence failures into INTERNAL_ERROR, clears retained job deterministically via TestClock, and clears old retained job on next start", async () => {
    const throwingStore = createLighthouseStore({
      db: managedDb.db,
      artifactsDir,
    });
    const failingStore: LighthouseStore = {
      ...throwingStore,
      async persistBatch() {
        throw new Error("disk full");
      },
    };

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const errManager = yield* createAuditJobManagerEffect({
            store: failingStore,
            auditRunner: async () => makeBatchResult(),
            jobRetentionMs: 80,
          });
          const failStart = yield* Effect.promise(() =>
            errManager.startJob(DEFAULT_REQUEST),
          );
          if (!failStart.started) throw new Error("expected failStart");

          const failEvents = yield* Effect.promise(() =>
            waitForTerminalEvent(errManager, failStart.job.id),
          );
          expect(failEvents.at(-1)).toEqual({
            type: "error",
            data: {
              jobId: failStart.job.id,
              status: "failed",
              error: {
                code: API_ERROR_CODES.INTERNAL_ERROR,
                message: "Failed to persist completed audit results",
              },
            },
          });
          expect(errManager.hasJob(failStart.job.id)).toBe(true);

          yield* TestClock.adjust(79);
          expect(errManager.hasJob(failStart.job.id)).toBe(true);

          yield* TestClock.adjust(1);
          expect(errManager.hasJob(failStart.job.id)).toBe(false);
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );

    // AuditCancelledError thrown directly by persistBatch propagates without wrapping
    const abortCancelErr = new AuditCancelledError({
      message: "aborted inside persist",
    });
    const abortCancelStore: LighthouseStore = {
      ...throwingStore,
      async persistBatch() {
        throw abortCancelErr;
      },
    };
    const cancelPersistManager = createAuditJobManager({
      store: abortCancelStore,
      auditRunner: async () => makeBatchResult(),
    });
    const cancelPersistStart =
      await cancelPersistManager.startJob(DEFAULT_REQUEST);
    if (!cancelPersistStart.started) {
      throw new Error("expected cancelPersistStart");
    }
    const cancelPersistEvents = await waitForTerminalEvent(
      cancelPersistManager,
      cancelPersistStart.job.id,
    );
    expect(cancelPersistEvents.at(-1)).toEqual({
      type: "error",
      data: {
        jobId: cancelPersistStart.job.id,
        status: "failed",
        error: {
          code: abortCancelErr.code,
          message: "aborted inside persist",
        },
      },
    });
    await cancelPersistManager.shutdown();

    // Starting a second job clears previously retained job immediately
    const okStore = createLighthouseStore({
      db: managedDb.db,
      artifactsDir,
    });
    const okManager = createAuditJobManager({
      store: okStore,
      auditRunner: async () => makeBatchResult(),
    });
    const first = await okManager.startJob(DEFAULT_REQUEST);
    if (!first.started) throw new Error("expected first");
    await waitForTerminalEvent(okManager, first.job.id);
    expect(okManager.hasJob(first.job.id)).toBe(true);

    const second = await okManager.startJob(DEFAULT_REQUEST);
    if (!second.started) throw new Error("expected second");
    expect(okManager.hasJob(first.job.id)).toBe(false);
    await okManager.shutdown();
  });

  it("preserves a replacement job started inside a complete subscriber across the prior job's finally cleanup", async () => {
    const store = createLighthouseStore({ db: managedDb.db, artifactsDir });
    const firstDeferred = createDeferred();
    let secondAborted = false;
    let secondSettled = false;
    let resolveSecondStarted!: () => void;
    const secondStarted = new Promise<void>((resolve) => {
      resolveSecondStarted = resolve;
    });

    let runCount = 0;
    const manager = createAuditJobManager({
      store,
      auditRunner: async (opts) => {
        runCount += 1;
        if (runCount === 1) {
          return firstDeferred.promise;
        }
        resolveSecondStarted();
        return new Promise<LighthouseBatchExecutionResult>(
          (_resolve, reject) => {
            const finishAbort = () => {
              secondAborted = true;
              secondSettled = true;
              reject(
                new AuditCancelledError({
                  message: "second job aborted by shutdown",
                }),
              );
            };
            if (opts.signal?.aborted === true) {
              finishAbort();
              return;
            }
            opts.signal?.addEventListener("abort", finishAbort, { once: true });
          },
        );
      },
    });

    const first = await manager.startJob(DEFAULT_REQUEST);
    if (!first.started) throw new Error("expected first");

    let secondStartPromise: ReturnType<typeof manager.startJob> | undefined;
    let resolveFirstCompleted!: () => void;
    const firstCompleted = new Promise<void>((resolve) => {
      resolveFirstCompleted = resolve;
    });

    manager.subscribe(first.job.id, (ev) => {
      if (ev.type === "complete") {
        secondStartPromise = manager.startJob({
          ...DEFAULT_REQUEST,
          url: "https://example.com/queued-sync",
        });
        resolveFirstCompleted();
      }
    });

    firstDeferred.resolve(makeBatchResult());
    await firstCompleted;
    const secondStartResult = await secondStartPromise;
    await secondStarted;
    await Promise.resolve();

    expect(secondStartResult?.started).toBe(true);
    if (secondStartResult?.started === true) {
      expect(manager.getActiveJob()?.id).toBe(secondStartResult.job.id);
    }
    expect(secondAborted).toBe(false);
    expect(secondSettled).toBe(false);

    await manager.shutdown();
    expect(secondAborted).toBe(true);
    expect(secondSettled).toBe(true);
    expect(manager.getActiveJob()).toBeNull();
  });

  it("guards concurrent startJob() calls, shutdown, and errors across async store.ensureReady()", async () => {
    const deferred = createDeferred();
    let releaseReady!: () => void;
    let readyPromise = new Promise<void>((resolve) => {
      releaseReady = resolve;
    });
    let ensureReadyCalls = 0;
    const baseStore = createLighthouseStore({ db: managedDb.db, artifactsDir });
    const spyStore: LighthouseStore = {
      ...baseStore,
      async ensureReady() {
        ensureReadyCalls += 1;
        await readyPromise;
        await baseStore.ensureReady();
      },
    };
    const manager = createAuditJobManager({
      store: spyStore,
      auditRunner: async () => deferred.promise,
    });

    const firstPromise = manager.startJob(DEFAULT_REQUEST);
    expect(manager.getActiveJob()).toBeNull();
    const racingSecondPromise = manager.startJob(DEFAULT_REQUEST);
    expect(ensureReadyCalls).toBe(1);

    releaseReady();
    const [first, racingSecond] = await Promise.all([
      firstPromise,
      racingSecondPromise,
    ]);
    expect(first.started).toBe(true);
    expect(racingSecond.started).toBe(false);
    if (first.started && !racingSecond.started) {
      expect(racingSecond.activeJobId).toBe(first.job.id);
      expect(manager.hasJob(racingSecond.activeJobId)).toBe(true);
    }

    const duplicate = await manager.startJob(DEFAULT_REQUEST);
    expect(duplicate.started).toBe(false);
    expect(ensureReadyCalls).toBe(1);

    deferred.resolve(makeBatchResult());
    await manager.shutdown();

    // Concurrent caller waiting during a failing ensureReady() retries cleanly without a phantom ID.
    let failOnce = true;
    let releaseFailReady!: () => void;
    const failReadyPromise = new Promise<void>((resolve) => {
      releaseFailReady = resolve;
    });
    const retryStore: LighthouseStore = {
      ...baseStore,
      async ensureReady() {
        if (failOnce) {
          failOnce = false;
          await failReadyPromise;
          throw new Error("temporary lock");
        }
        await baseStore.ensureReady();
      },
    };
    const retryManager = createAuditJobManager({
      store: retryStore,
      auditRunner: async () => makeBatchResult(),
    });
    const failingFirst = retryManager.startJob(DEFAULT_REQUEST);
    const waitingSecond = retryManager.startJob(DEFAULT_REQUEST);
    const failingFirstOutcome = failingFirst.catch((err: unknown) => err);
    releaseFailReady();
    const [firstErr, recovered] = await Promise.all([
      failingFirstOutcome,
      waitingSecond,
    ]);
    expect(firstErr).toBeInstanceOf(Error);
    expect(firstErr instanceof Error ? firstErr.message : "").toBe(
      "temporary lock",
    );
    expect(recovered.started).toBe(true);
    if (recovered.started) {
      expect(retryManager.hasJob(recovered.job.id)).toBe(true);
    }
    await retryManager.shutdown();

    // shutdown() arriving during await store.ensureReady() rejects with AuditJobManagerShutdownError (also when ensureReady rejects).
    let releaseShutdownReady!: () => void;
    readyPromise = new Promise<void>((resolve) => {
      releaseShutdownReady = resolve;
    });
    const shutdownManager = createAuditJobManager({
      store: spyStore,
      auditRunner: async () => makeBatchResult(),
    });
    const inFlightStart = shutdownManager
      .startJob(DEFAULT_REQUEST)
      .catch((err: unknown) => err);
    const shutdownPromise = shutdownManager.shutdown();
    releaseShutdownReady();
    const shutdownErr = await inFlightStart;
    expect(shutdownErr).toBeInstanceOf(AuditJobManagerShutdownError);
    expect((shutdownErr as AuditJobManagerShutdownError)._tag).toBe(
      "AuditJobManagerShutdownError",
    );
    expect((shutdownErr as AuditJobManagerShutdownError).code).toBe(
      "AUDIT_JOB_MANAGER_SHUTDOWN",
    );
    await shutdownPromise;

    let rejectShutdownReady!: (err: Error) => void;
    const failingShutdownStore: LighthouseStore = {
      ...baseStore,
      ensureReady: () =>
        new Promise<void>((_resolve, reject) => {
          rejectShutdownReady = reject;
        }),
    };
    const rejectShutdownManager = createAuditJobManager({
      store: failingShutdownStore,
      auditRunner: async () => makeBatchResult(),
    });
    const inFlightReject = rejectShutdownManager
      .startJob(DEFAULT_REQUEST)
      .catch((err: unknown) => err);
    const secondWaiter = rejectShutdownManager
      .startJob(DEFAULT_REQUEST)
      .catch((err: unknown) => err);
    const rejectShutdownPromise = rejectShutdownManager.shutdown();
    rejectShutdownReady(new Error("db disposed during shutdown"));
    expect(await inFlightReject).toBeInstanceOf(AuditJobManagerShutdownError);
    expect(await secondWaiter).toBeInstanceOf(AuditJobManagerShutdownError);
    await rejectShutdownPromise;
  });

  it("exposes LighthouseServiceLive and executeLighthouseBatchEffect wired to runtime adapters", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const service = yield* LighthouseService;
          const store = service.createStore({
            db: managedDb.db,
            artifactsDir,
          });
          expect(yield* Effect.promise(() => store.resolveArtifactsDir())).toBe(
            artifactsDir,
          );

          const manager = yield* service.createJobManager({
            store,
            auditRunner: async () => makeBatchResult(),
          });
          expect(manager.getActiveJob()).toBeNull();

          const batch = yield* service.executeBatch({
            url: "https://example.com/service",
            executor: async () => ({
              lhr: { finalDisplayedUrl: "https://example.com/service" },
              reportJson: "{}",
              reportHtml: "<html>service</html>",
            }),
          });
          expect(batch.reportHtml).toBe("<html>service</html>");

          const direct = yield* executeLighthouseBatchEffect({
            url: "https://example.com/direct",
            executor: async () => ({
              lhr: { finalDisplayedUrl: "https://example.com/direct" },
              reportJson: "{}",
              reportHtml: "<html>direct</html>",
            }),
          });
          expect(direct.validatedUrl).toBe("https://example.com/direct");
        }),
      ).pipe(
        Effect.provide(
          Layer.mergeAll(LighthouseServiceLive, BunServices.layer),
        ),
      ),
    );
  });
});
