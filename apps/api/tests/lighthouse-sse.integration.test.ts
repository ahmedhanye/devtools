import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  API_ERROR_CODES,
  ApiErrorResponseSchema,
  STRICT_DECODE_OPTIONS,
} from "@devtools/core";
import {
  createManagedDatabase,
  DatabaseCompatibilityError,
  DatabaseLockedReason,
  type ManagedDatabase,
} from "@devtools/db";
import type {
  AuditJobManager,
  AuditJobStreamEvent,
  LighthouseStore,
} from "@devtools/lighthouse/application";
import type { LighthouseBatchExecutionResult } from "@devtools/lighthouse/contracts";
import {
  AuditSseCompleteEventSchema,
  AuditSseErrorEventSchema,
  AuditSseProgressEventSchema,
  TriggerLighthouseAuditResponseSchema,
} from "@devtools/lighthouse/schemas";
import { createLighthouseStore } from "@devtools/lighthouse/wiring";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as PlatformError from "effect/PlatformError";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";

import { createApp } from "../src/index";
import { registerLighthouseRoutes } from "../src/modules/lighthouse";
import { executeApiRequest } from "./http-test-helper";

interface ParsedSseFrame {
  event?: string | undefined;
  data?: string | undefined;
  comment?: string | undefined;
}

function parseSseFrames(raw: string): ParsedSseFrame[] {
  const frames: ParsedSseFrame[] = [];
  for (const chunk of raw.split("\n\n")) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(":")) {
      frames.push({ comment: trimmed.slice(1).trim() });
      continue;
    }
    let event: string | undefined;
    const dataLines: string[] = [];
    for (const line of chunk.split("\n")) {
      if (line.startsWith("event:")) {
        event = line.slice("event:".length).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice("data:".length).trim());
      }
    }
    frames.push({ event, data: dataLines.join("\n") });
  }
  return frames;
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeBatchResult(url: string): LighthouseBatchExecutionResult {
  return {
    validatedUrl: url,
    formFactor: "mobile",
    throttlingMethod: "simulate",
    totalRuns: 1,
    normalized: {
      requestedUrl: url,
      finalUrl: url,
      scores: {
        performanceScore: 91,
        accessibilityScore: 100,
        bestPracticesScore: 95,
        seoScore: 96,
      },
      metrics: {
        lcpMs: 1300,
        cls: 0.01,
        tbtMs: 25,
        fcpMs: 700,
        siMs: 1150,
        ttfbMs: 65,
      },
      summary: {
        lcpElement: null,
        lcpPhases: null,
        clsCulprits: [],
        insights: [],
        failedAudits: [],
        runWarnings: [],
        runtimeError: null,
        medianMetadata: null,
      },
    },
    reportJson: JSON.stringify({ url }),
    reportHtml: "<!doctype html><html><body>SSE Report</body></html>",
    representativeRunIndex: 0,
    durationMs: 900,
  };
}

describe("Lighthouse Audit Job SSE Streaming (/api/lighthouse/audits/:jobId/stream)", () => {
  let managedDb: ManagedDatabase;
  let store: LighthouseStore;
  let artifactsDir: string;

  beforeEach(() => {
    artifactsDir = mkdtempSync(join(tmpdir(), "devtools-api-sse-"));
    managedDb = createManagedDatabase({ memory: true });
    store = createLighthouseStore({ db: managedDb.db, artifactsDir });
  });

  afterEach(async () => {
    await managedDb.dispose();
    rmSync(artifactsDir, { recursive: true, force: true });
  });

  it("returns 404 for unknown or expired jobId", async () => {
    const app = createApp({ store, artifactsDir });
    const res = await executeApiRequest(
      app.httpEffect,
      "/api/lighthouse/audits/unknown-job/stream",
    );
    expect(res.status).toBe(404);
    expect(
      Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await res.json()).error.code,
    ).toBe(API_ERROR_CODES.NOT_FOUND);
  });

  it("streams live progress, keepalive comments, completion event, and persists artifacts", async () => {
    const deferred = createDeferred<LighthouseBatchExecutionResult>();

    const app = createApp({
      store,
      artifactsDir,
      keepaliveIntervalMs: 20,
      auditRunner: async (params) => {
        params.onProgress?.({
          stage: "locating_browser",
          message: "Finding Chromium",
          runIndex: 0,
          totalRuns: 1,
        });
        // Also emit a terminal "complete" progress marker to verify SSE does not duplicate it
        params.onProgress?.({
          stage: "complete",
          message: "Batch finished",
          runIndex: 0,
          totalRuns: 1,
        });
        return deferred.promise;
      },
    });

    const triggerRes = await executeApiRequest(
      app.httpEffect,
      "/api/lighthouse/audits",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/" }),
      },
    );
    const { job } = Schema.decodeUnknownSync(
      TriggerLighthouseAuditResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(await triggerRes.json());

    const streamRes = await executeApiRequest(
      app.httpEffect,
      new Request(
        `http://127.0.0.1:4000/api/lighthouse/audits/${job.id}/stream`,
      ),
      { remoteAddress: "127.0.0.1" },
    );

    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get("content-type")).toContain(
      "text/event-stream",
    );
    expect(streamRes.headers.get("cache-control")).toBe(
      "no-cache, no-transform",
    );
    expect(streamRes.headers.get("x-accel-buffering")).toBe("no");

    const textPromise = streamRes.text();
    // Wait long enough for >= 1 keepalive comment, then resolve job
    await new Promise((r) => setTimeout(r, 55));
    deferred.resolve(makeBatchResult("https://example.com/"));

    const rawSse = await textPromise;
    const frames = parseSseFrames(rawSse);

    const progressFrames = frames.filter((f) => f.event === "progress");
    expect(progressFrames).toHaveLength(1);
    const progressPayload = Schema.decodeUnknownSync(
      AuditSseProgressEventSchema,
      STRICT_DECODE_OPTIONS,
    )(JSON.parse(progressFrames[0]!.data!));
    expect(progressPayload.stage).toBe("locating_browser");

    const keepalives = frames.filter((f) => f.comment === "keepalive");
    expect(keepalives.length).toBeGreaterThanOrEqual(1);

    const completeFrames = frames.filter((f) => f.event === "complete");
    expect(completeFrames).toHaveLength(1);
    const completePayload = Schema.decodeUnknownSync(
      AuditSseCompleteEventSchema,
      STRICT_DECODE_OPTIONS,
    )(JSON.parse(completeFrames[0]!.data!));
    expect(completePayload.jobId).toBe(job.id);
    expect(completePayload.run.performanceScore).toBe(91);

    const persistedRows = await store.listRuns();
    expect(persistedRows).toHaveLength(1);
    expect(existsSync(persistedRows[0]!.htmlReportPath)).toBe(true);
  });

  it("keeps running audit alive on client SSE abort and replays terminal snapshot within retention window", async () => {
    const deferred = createDeferred<LighthouseBatchExecutionResult>();
    const app = createApp({
      store,
      artifactsDir,
      jobRetentionMs: 60,
      keepaliveIntervalMs: 1000,
      auditRunner: async (params) => {
        params.onProgress?.({
          stage: "navigating",
          message: "Navigating to page",
          runIndex: 0,
          totalRuns: 1,
        });
        return deferred.promise;
      },
    });

    const triggerRes = await executeApiRequest(
      app.httpEffect,
      "/api/lighthouse/audits",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/reconnect" }),
      },
    );
    const { job } = Schema.decodeUnknownSync(
      TriggerLighthouseAuditResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(await triggerRes.json());

    // Connect and cancel stream reader mid-audit (simulating browser tab refresh/disconnect)
    const firstStreamRes = await executeApiRequest(
      app.httpEffect,
      `/api/lighthouse/audits/${job.id}/stream`,
    );
    const reader = firstStreamRes.body!.getReader();
    const firstChunk = await reader.read();
    expect(new TextDecoder().decode(firstChunk.value)).toContain("navigating");
    await reader.cancel();

    // Second subscriber connecting mid-flight immediately replays latestProgress before completion
    const secondStreamRes = await executeApiRequest(
      app.httpEffect,
      `/api/lighthouse/audits/${job.id}/stream`,
    );
    const secondReader = secondStreamRes.body!.getReader();
    const replayProgressChunk = await secondReader.read();
    expect(new TextDecoder().decode(replayProgressChunk.value)).toContain(
      "navigating",
    );

    // Job finishes in background despite first client disconnect
    deferred.resolve(makeBatchResult("https://example.com/reconnect"));
    const secondTail = await new Response(
      new ReadableStream({
        async start(controller) {
          // oxlint-disable-next-line typescript/no-unnecessary-condition -- stream read loop exits on done/break
          while (true) {
            const { done, value } = await secondReader.read();
            if (done) break;
            controller.enqueue(value);
          }
          controller.close();
        },
      }),
    ).text();
    expect(secondTail).toContain("complete");
    expect(await store.listRuns()).toHaveLength(1);

    // Late/reconnected subscriber immediately receives terminal complete event
    const replayRes = await executeApiRequest(
      app.httpEffect,
      `/api/lighthouse/audits/${job.id}/stream`,
    );
    expect(replayRes.status).toBe(200);
    const replayFrames = parseSseFrames(await replayRes.text());
    expect(replayFrames).toHaveLength(1);
    expect(replayFrames[0]?.event).toBe("complete");
    Schema.decodeUnknownSync(
      AuditSseCompleteEventSchema,
      STRICT_DECODE_OPTIONS,
    )(JSON.parse(replayFrames[0]!.data!));

    // After retention expires, stream returns 404
    await new Promise((r) => setTimeout(r, 80));
    const expiredRes = await executeApiRequest(
      app.httpEffect,
      `/api/lighthouse/audits/${job.id}/stream`,
    );
    expect(expiredRes.status).toBe(404);
  });

  it("emits a single structured error SSE event without duplicate error frames on failure", async () => {
    const app = createApp({
      store,
      artifactsDir,
      jobRetentionMs: 5000,
      auditRunner: async () => {
        throw Object.assign(new Error("Chromium executable not found"), {
          code: "BROWSER_NOT_FOUND",
        });
      },
    });

    const triggerRes = await executeApiRequest(
      app.httpEffect,
      "/api/lighthouse/audits",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/fail" }),
      },
    );
    const { job } = Schema.decodeUnknownSync(
      TriggerLighthouseAuditResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(await triggerRes.json());

    const streamRes = await executeApiRequest(
      app.httpEffect,
      `/api/lighthouse/audits/${job.id}/stream`,
    );
    expect(streamRes.status).toBe(200);
    const frames = parseSseFrames(await streamRes.text());

    const errorFrames = frames.filter((f) => f.event === "error");
    expect(errorFrames).toHaveLength(1);
    const errPayload = Schema.decodeUnknownSync(
      AuditSseErrorEventSchema,
      STRICT_DECODE_OPTIONS,
    )(JSON.parse(errorFrames[0]!.data!));
    expect(errPayload.error.code).toBe("BROWSER_NOT_FOUND");
    expect(errPayload.error.message).toBe("Chromium executable not found");

    // Starting a new Audit Job immediately clears the retained terminal job snapshot
    const secondTrigger = await executeApiRequest(
      app.httpEffect,
      "/api/lighthouse/audits",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/second" }),
      },
    );
    expect(secondTrigger.status).toBe(202);
    const oldStreamRes = await executeApiRequest(
      app.httpEffect,
      `/api/lighthouse/audits/${job.id}/stream`,
    );
    expect(oldStreamRes.status).toBe(404);
  });

  it("emits SSE error and clears active job when parent-thread persistence fails", async () => {
    const fileInsteadOfDir = join(artifactsDir, "not-a-directory");
    writeFileSync(fileInsteadOfDir, "occupied");
    const brokenDb = createManagedDatabase({ memory: true });
    try {
      const brokenStore = createLighthouseStore({
        db: brokenDb.db,
        artifactsDir: fileInsteadOfDir,
      });

      const app = createApp({
        store: brokenStore,
        artifactsDir: fileInsteadOfDir,
        auditRunner: async () =>
          makeBatchResult("https://example.com/persist-fail"),
      });

      const triggerRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: "https://example.com/persist-fail" }),
        },
      );
      expect(triggerRes.status).toBe(202);
      const { job } = Schema.decodeUnknownSync(
        TriggerLighthouseAuditResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await triggerRes.json());

      const streamRes = await executeApiRequest(
        app.httpEffect,
        `/api/lighthouse/audits/${job.id}/stream`,
      );
      expect(streamRes.status).toBe(200);
      const frames = parseSseFrames(await streamRes.text());
      const errorFrames = frames.filter((f) => f.event === "error");
      expect(errorFrames).toHaveLength(1);
      const errPayload = Schema.decodeUnknownSync(
        AuditSseErrorEventSchema,
        STRICT_DECODE_OPTIONS,
      )(JSON.parse(errorFrames[0]!.data!));
      expect(errPayload.error.code).toBe(API_ERROR_CODES.INTERNAL_ERROR);

      const activeRes = await executeApiRequest(
        app.httpEffect,
        "/api/lighthouse/audits/active",
      );
      expect(((await activeRes.json()) as { active?: boolean }).active).toBe(
        false,
      );
    } finally {
      await brokenDb.dispose();
    }
  });

  it("cancels active audit and settles stream cleanly when app.shutdown() is called", async () => {
    const started = createDeferred<void>();
    const gate = createDeferred<void>();
    let signalAborted = false;

    const app = createApp({
      store,
      artifactsDir,
      auditRunner: async (params) => {
        params.signal?.addEventListener("abort", () => {
          signalAborted = true;
          gate.reject(new Error("aborted"));
        });
        started.resolve();
        await gate.promise;
        return makeBatchResult(params.url);
      },
    });

    const triggerRes = await executeApiRequest(
      app.httpEffect,
      "/api/lighthouse/audits",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/shutdown-sse" }),
      },
    );
    expect(triggerRes.status).toBe(202);
    const { job } = Schema.decodeUnknownSync(
      TriggerLighthouseAuditResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(await triggerRes.json());

    await started.promise;
    const streamRes = await executeApiRequest(
      app.httpEffect,
      `/api/lighthouse/audits/${job.id}/stream`,
    );
    const textPromise = streamRes.text();
    await app.shutdown();

    expect(signalAborted).toBe(true);
    expect(streamRes.status).toBe(200);
    const frames = parseSseFrames(await textPromise);
    expect(frames.some((f) => f.event === "error")).toBe(true);
    expect(await store.listRuns()).toHaveLength(0);
  });

  it("closes SSE stream promptly if retained job disappears before subscribe()", async () => {
    const expiringJobManager: AuditJobManager = {
      isShuttingDown: false,
      startJob: async () => ({ started: false, activeJobId: "none" }),
      getActiveJob: () => null,
      hasJob: () => true,
      subscribe: () => null,
      shutdown: async () => {},
    };

    const httpEffect = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* HttpRouter.make;
        const fileSystem = yield* FileSystem.FileSystem.pipe(
          Effect.provide(BunFileSystem.layer),
        );
        yield* registerLighthouseRoutes(router.prefixed("/api"), {
          store,
          jobManager: expiringJobManager,
          fileSystem,
          keepaliveIntervalMs: 50,
        });
        return router.asHttpEffect().pipe(Effect.orDie);
      }),
    );

    const streamRes = await executeApiRequest(
      httpEffect,
      "/api/lighthouse/audits/expiring-job/stream",
    );

    expect(streamRes.status).toBe(200);
    const body = await Promise.race([
      streamRes.text(),
      new Promise<string>((_, reject) =>
        setTimeout(() => {
          reject(new Error("SSE stream hung"));
        }, 500),
      ),
    ]);
    expect(body).toBe("");

    // Unsubscribes cleanly when Queue.offerUnsafe rejects a progress event
    let unsubscribed = false;
    let progressCb: ((event: AuditJobStreamEvent) => void) | null = null;
    const offerSpy = spyOn(Queue, "offerUnsafe").mockReturnValueOnce(false);
    try {
      const backpressureHttp = await Effect.runPromise(
        Effect.gen(function* () {
          const router = yield* HttpRouter.make;
          const fileSystem = yield* FileSystem.FileSystem.pipe(
            Effect.provide(BunFileSystem.layer),
          );
          yield* registerLighthouseRoutes(router.prefixed("/api"), {
            store,
            jobManager: {
              isShuttingDown: false,
              startJob: async () => ({ started: false, activeJobId: "none" }),
              getActiveJob: () => null,
              hasJob: () => true,
              subscribe: (_id, cb) => {
                progressCb = cb;
                queueMicrotask(() => {
                  cb({
                    type: "progress",
                    data: {
                      jobId: "bp-job",
                      status: "running",
                      stage: "locating_browser",
                      message: "backpressure",
                      runIndex: 0,
                      totalRuns: 1,
                      timestamp: new Date().toISOString(),
                    },
                  });
                });
                return {
                  initialTerminal: false,
                  unsubscribe: () => {
                    unsubscribed = true;
                  },
                };
              },
              shutdown: async () => {},
            },
            fileSystem,
            keepaliveIntervalMs: 50,
          });
          return router.asHttpEffect().pipe(Effect.orDie);
        }),
      );
      const bpRes = await executeApiRequest(
        backpressureHttp,
        "/api/lighthouse/audits/bp-job/stream",
      );
      expect(bpRes.status).toBe(200);
      await Promise.resolve();
      await bpRes.body?.cancel();
      expect(progressCb).not.toBeNull();
      expect(unsubscribed).toBe(true);
    } finally {
      offerSpy.mockRestore();
    }
  });

  it("returns 500 INTERNAL_ERROR when reading an HTML report fails with a non-NotFound PlatformError", async () => {
    const htmlPath = join(artifactsDir, "report.html");
    writeFileSync(htmlPath, "<html></html>");
    const run = await store.insertRun({
      id: "html-err-run",
      url: "https://example.com",
      finalUrl: "https://example.com/",
      formFactor: "mobile",
      throttlingMethod: "simulate",
      performanceScore: 90,
      accessibilityScore: 95,
      bestPracticesScore: 95,
      seoScore: 95,
      lcpMs: 1200,
      cls: 0.01,
      tbtMs: 10,
      fcpMs: 700,
      siMs: 1100,
      ttfbMs: 80,
      summaryJson: makeBatchResult("https://example.com").normalized.summary,
      jsonReportPath: join(artifactsDir, "report.json"),
      htmlReportPath: htmlPath,
      durationMs: 1000,
      createdAt: new Date("2026-11-20T00:00:00Z"),
    });

    const deniedFs = FileSystem.makeNoop({
      readFileString: (target) =>
        Effect.fail(
          PlatformError.systemError({
            _tag: "PermissionDenied",
            module: "FileSystem",
            method: "readFileString",
            pathOrDescriptor: target,
            description: "permission denied",
          }),
        ),
    });

    const httpEffect = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* HttpRouter.make;
        yield* registerLighthouseRoutes(router.prefixed("/api"), {
          store,
          jobManager: {
            isShuttingDown: false,
            startJob: async () => ({ started: false, activeJobId: "none" }),
            getActiveJob: () => null,
            hasJob: () => false,
            subscribe: () => null,
            shutdown: async () => {},
          },
          fileSystem: deniedFs,
          keepaliveIntervalMs: 50,
        });
        return router.asHttpEffect().pipe(Effect.orDie);
      }),
    );

    const res = await executeApiRequest(
      httpEffect,
      `/api/lighthouse/runs/${run.id}/report`,
    );
    expect(res.status).toBe(500);
    const parsed = Schema.decodeUnknownSync(
      ApiErrorResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(await res.json());
    expect(parsed.error.code).toBe(API_ERROR_CODES.INTERNAL_ERROR);

    // Trigger startAuditOrError's DatabaseCompatibilityError -> Effect.die path
    const compatErr = new DatabaseCompatibilityError({
      reason: new DatabaseLockedReason({
        dbPath: "/tmp/devtools.db",
        description: "locked during startJob",
      }),
    });
    const compatHttp = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* HttpRouter.make;
        yield* registerLighthouseRoutes(router.prefixed("/api"), {
          store,
          jobManager: {
            isShuttingDown: false,
            startJob: async () => {
              throw compatErr;
            },
            getActiveJob: () => null,
            hasJob: () => false,
            subscribe: () => null,
            shutdown: async () => {},
          },
          fileSystem: deniedFs,
          keepaliveIntervalMs: 50,
        });
        return router.asHttpEffect().pipe(Effect.orDie);
      }),
    );
    await expect(
      executeApiRequest(compatHttp, "/api/lighthouse/audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com" }),
      }),
    ).rejects.toThrow();

    // Trigger startAuditOrError's generic 500 INTERNAL_ERROR response path
    const genericErrHttp = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* HttpRouter.make;
        yield* registerLighthouseRoutes(router.prefixed("/api"), {
          store,
          jobManager: {
            isShuttingDown: false,
            startJob: async () => {
              throw new Error("startJob boom");
            },
            getActiveJob: () => null,
            hasJob: () => false,
            subscribe: () => null,
            shutdown: async () => {},
          },
          fileSystem: deniedFs,
          keepaliveIntervalMs: 50,
        });
        return router.asHttpEffect().pipe(Effect.orDie);
      }),
    );
    const genericRes = await executeApiRequest(
      genericErrHttp,
      "/api/lighthouse/audits",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com" }),
      },
    );
    expect(genericRes.status).toBe(500);
  });

  it("returns consistent job NOT_FOUND for unknown :jobId segments >= 127 chars, including > 512 chars", async () => {
    const app = createApp({ store, artifactsDir });
    try {
      for (const length of [127, 200, 512, 513]) {
        const longJobId = "a".repeat(length);
        const res = await executeApiRequest(
          app.httpEffect,
          `/api/lighthouse/audits/${longJobId}/stream`,
        );
        expect(res.status).toBe(404);
        const parsed = Schema.decodeUnknownSync(
          ApiErrorResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await res.json());
        expect(parsed.error.code).toBe(API_ERROR_CODES.NOT_FOUND);
        expect(parsed.error.message).toBe(
          `Audit job "${longJobId}" not found or expired`,
        );
      }

      // Trailing slash matches FindMyWay ignoreTrailingSlash semantics on over-limit stream URLs.
      const trailingSlashJobId = "c".repeat(513);
      const trailingSlashRes = await executeApiRequest(
        app.httpEffect,
        `/api/lighthouse/audits/${trailingSlashJobId}/stream/`,
      );
      expect(trailingSlashRes.status).toBe(404);
      const trailingSlashParsed = Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await trailingSlashRes.json());
      expect(trailingSlashParsed.error.code).toBe(API_ERROR_CODES.NOT_FOUND);
      expect(trailingSlashParsed.error.message).toBe(
        `Audit job "${trailingSlashJobId}" not found or expired`,
      );

      // General router maxParamLength limit stays active for other routes.
      const overLimitRunId = "b".repeat(513);
      const otherRes = await executeApiRequest(
        app.httpEffect,
        `/api/lighthouse/runs/${overLimitRunId}`,
      );
      expect(otherRes.status).toBe(404);
      const otherParsed = Schema.decodeUnknownSync(
        ApiErrorResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await otherRes.json());
      expect(otherParsed.error.code).toBe(API_ERROR_CODES.NOT_FOUND);
      expect(otherParsed.error.message).toBe(
        `Route not found: GET /api/lighthouse/runs/${overLimitRunId}`,
      );
    } finally {
      await app.shutdown();
    }
  });
});
