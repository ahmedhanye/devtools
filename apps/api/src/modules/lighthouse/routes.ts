import {
  API_ERROR_CODES,
  STRICT_DECODE_OPTIONS,
  extractSchemaIssues,
  type EnvMap,
} from "@devtools/core";
import * as Schema from "effect/Schema";
import {
  AuditJobManagerShutdownError,
  type AuditJobManager,
  type AuditJobStreamEvent,
  type LighthouseAuditRunner,
  type LighthouseStore,
} from "@devtools/lighthouse/application";
import { resolveCanonicalArtifactsDir } from "@devtools/lighthouse/config";
import {
  AmbiguousRunIdError,
  LighthouseRunNotFoundError,
  type LighthouseRunRecord,
  type NormalizedLighthouseAuditRequest,
} from "@devtools/lighthouse/contracts";
import {
  serializeLighthouseRunDetail,
  serializeLighthouseRunListItem,
} from "@devtools/lighthouse/serializers";
import { createAuditJobManager } from "@devtools/lighthouse/wiring";
import {
  ActiveAuditJobResponseSchema,
  LighthouseDiffQuerySchema,
  LighthouseDiffResponseSchema,
  LighthouseRunDetailSchema,
  ListLighthouseRunsQuerySchema,
  ListLighthouseRunsResponseSchema,
  normalizeLighthouseAuditRequest,
  TriggerLighthouseAuditRequestSchema,
  TriggerLighthouseAuditResponseSchema,
} from "@devtools/lighthouse/schemas";
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import { flattenSchemaError, jsonApiError } from "../../shared/http";
import type { ApiBindings } from "../../shared/security";
import { createHtmlReportResponse } from "./report-reader";

const DEFAULT_KEEPALIVE_INTERVAL_MS = 5000;

/**
 * Configuration seams for instantiating the `/lighthouse` API route module.
 */
export interface LighthouseRoutesOptions {
  /** Borrowed domain {@link LighthouseStore} owned by the composition root. */
  store: LighthouseStore;
  /** Optional host cancellation signal linking teardown into audit jobs and 503 guards. */
  signal?: AbortSignal;
  /** Optional environment map seam forwarded to audit execution. */
  env?: EnvMap;
  /** Optional batch execution runner overriding `executeLighthouseBatch`. */
  auditRunner?: LighthouseAuditRunner;
  /** Retention duration (ms) for the latest completed/failed Audit Job SSE snapshot. */
  jobRetentionMs?: number;
  /** SSE `: keepalive\n\n` interval in milliseconds (defaults to `5000`). */
  keepaliveIntervalMs?: number;
}

async function resolveStoreRead<T>(
  c: Context<{ Bindings: ApiBindings }>,
  read: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; response: Response }> {
  try {
    return { ok: true, value: await read() };
  } catch (err: unknown) {
    if (err instanceof LighthouseRunNotFoundError) {
      return {
        ok: false,
        response: jsonApiError(c, 404, API_ERROR_CODES.NOT_FOUND, err.message),
      };
    }
    if (err instanceof AmbiguousRunIdError) {
      return {
        ok: false,
        response: jsonApiError(c, 409, API_ERROR_CODES.CONFLICT, err.message),
      };
    }
    throw err;
  }
}

function shutdownResponse(c: Context<{ Bindings: ApiBindings }>): Response {
  return jsonApiError(
    c,
    503,
    API_ERROR_CODES.SERVICE_UNAVAILABLE,
    "Server is shutting down",
  );
}

async function startAuditOrError(
  c: Context<{ Bindings: ApiBindings }>,
  jobManager: AuditJobManager,
  normalized: NormalizedLighthouseAuditRequest,
): Promise<Response> {
  let outcome: Awaited<ReturnType<typeof jobManager.startJob>>;
  try {
    outcome = await jobManager.startJob(normalized);
  } catch (err: unknown) {
    if (err instanceof AuditJobManagerShutdownError) {
      return shutdownResponse(c);
    }
    throw err;
  }
  if (!outcome.started) {
    return jsonApiError(
      c,
      409,
      API_ERROR_CODES.CONFLICT,
      "An audit job is already in progress",
      { activeJobId: outcome.activeJobId },
    );
  }
  return c.json(
    Schema.decodeUnknownSync(
      TriggerLighthouseAuditResponseSchema,
      STRICT_DECODE_OPTIONS,
    )({ job: outcome.job }),
    202,
  );
}

async function resolveRunByParam<T>(
  c: Context<{ Bindings: ApiBindings }>,
  read: (id: string) => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; response: Response }> {
  const id = c.req.param("id") ?? "";
  return resolveStoreRead(c, () => read(id));
}

function parseQueryParams<T>(
  c: Context<{ Bindings: ApiBindings }>,
  schema: Schema.Decoder<T>,
  message: string,
): { ok: true; data: T } | { ok: false; response: Response } {
  const parsed = Schema.decodeUnknownResult(
    schema,
    STRICT_DECODE_OPTIONS,
  )(c.req.query());
  if (parsed._tag === "Failure") {
    return {
      ok: false,
      response: jsonApiError(
        c,
        422,
        API_ERROR_CODES.VALIDATION_ERROR,
        message,
        flattenSchemaError(parsed.failure),
      ),
    };
  }
  return { ok: true, data: parsed.success };
}

/**
 * Creates the `/lighthouse` Hono route module exposing Audit Job triggering, SSE streaming,
 * historical run inspection, isolated HTML report serving, and pairwise diffs.
 *
 * @param options - Required borrowed {@link LighthouseStore} and optional test/signal seams.
 * @returns Chained Hono router preserving full RPC type inference.
 */
export function createLighthouseRoutes(options: LighthouseRoutesOptions) {
  const { store } = options;
  const keepaliveIntervalMs =
    options.keepaliveIntervalMs ?? DEFAULT_KEEPALIVE_INTERVAL_MS;

  const jobManager = createAuditJobManager({
    store,
    env: options.env,
    auditRunner: options.auditRunner,
    jobRetentionMs: options.jobRetentionMs,
    signal: options.signal,
  });

  const rejectIfShuttingDown = (
    c: Context<{ Bindings: ApiBindings }>,
  ): Response | null =>
    options.signal?.aborted || jobManager.isShuttingDown
      ? shutdownResponse(c)
      : null;

  const withResolvedRun = async (
    c: Context<{ Bindings: ApiBindings }>,
    handler: (
      row: LighthouseRunRecord,
      artifactsDir: string,
    ) => Response | Promise<Response>,
  ): Promise<Response> => {
    const resolved = await resolveRunByParam(c, (id) => store.getRun(id));
    if (!resolved.ok) {
      return resolved.response;
    }
    return handler(resolved.value, await store.resolveArtifactsDir());
  };

  const router = new Hono<{ Bindings: ApiBindings }>()
    .post("/audits", async (c) => {
      const earlyShutdown = rejectIfShuttingDown(c);
      if (earlyShutdown) {
        return earlyShutdown;
      }
      let rawBody: unknown;
      try {
        rawBody = await c.req.json();
      } catch {
        return jsonApiError(
          c,
          400,
          API_ERROR_CODES.BAD_REQUEST,
          "Invalid JSON request body",
        );
      }

      const parsed = Schema.decodeUnknownResult(
        TriggerLighthouseAuditRequestSchema,
        STRICT_DECODE_OPTIONS,
      )(rawBody);
      if (parsed._tag === "Failure") {
        const firstIssue = extractSchemaIssues(parsed.failure)[0];
        return jsonApiError(
          c,
          422,
          API_ERROR_CODES.VALIDATION_ERROR,
          firstIssue?.message ?? "Invalid audit request payload",
          flattenSchemaError(parsed.failure),
        );
      }

      const midBodyShutdown = rejectIfShuttingDown(c);
      if (midBodyShutdown) {
        return midBodyShutdown;
      }

      const normalized = normalizeLighthouseAuditRequest(parsed.success);
      return startAuditOrError(c, jobManager, normalized);
    })
    .get("/audits/active", (c) => {
      const activeJob = jobManager.getActiveJob();
      const payload = activeJob
        ? { active: true as const, job: activeJob }
        : { active: false as const, job: null };
      return c.json(
        Schema.decodeUnknownSync(
          ActiveAuditJobResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(payload),
        200,
      );
    })
    .get("/audits/:jobId/stream", (c) => {
      const jobId = c.req.param("jobId");
      if (!jobManager.hasJob(jobId)) {
        return jsonApiError(
          c,
          404,
          API_ERROR_CODES.NOT_FOUND,
          `Audit job "${jobId}" not found or expired`,
        );
      }

      c.env?.server?.timeout(c.req.raw, 0);

      const response = streamSSE(c, async (stream) => {
        let finished = false;
        let keepaliveTimer: ReturnType<typeof setInterval> | undefined;
        let unsubscribe: (() => void) | undefined;
        let resolveDone: (() => void) | undefined;

        const donePromise = new Promise<void>((resolve) => {
          resolveDone = resolve;
        });

        const cleanup = () => {
          if (finished) return;
          finished = true;
          if (keepaliveTimer !== undefined) {
            clearInterval(keepaliveTimer);
            keepaliveTimer = undefined;
          }
          unsubscribe?.();
          unsubscribe = undefined;
          resolveDone?.();
        };

        stream.onAbort(() => {
          cleanup();
        });

        let writeQueue = Promise.resolve();
        const enqueueWrite = (fn: () => Promise<unknown>) => {
          writeQueue = writeQueue.then(async () => {
            if (!finished && !stream.closed && !stream.aborted) {
              await fn();
            }
            return undefined;
          });
          return writeQueue;
        };

        const subscription = jobManager.subscribe(
          jobId,
          (event: AuditJobStreamEvent) => {
            if (event.type === "progress") {
              void enqueueWrite(() =>
                stream.writeSSE({
                  event: "progress",
                  data: JSON.stringify(event.data),
                }),
              );
              return;
            }
            const eventName = event.type === "complete" ? "complete" : "error";
            void enqueueWrite(() =>
              stream.writeSSE({
                event: eventName,
                data: JSON.stringify(event.data),
              }),
            ).finally(() => {
              cleanup();
            });
          },
        );

        if (!subscription) {
          cleanup();
        } else if (!subscription.initialTerminal) {
          unsubscribe = subscription.unsubscribe;
          keepaliveTimer = setInterval(() => {
            void enqueueWrite(() => stream.write(": keepalive\n\n"));
          }, keepaliveIntervalMs);
          keepaliveTimer.unref?.();
        }

        try {
          await donePromise;
          await writeQueue;
        } finally {
          cleanup();
        }
      });

      response.headers.set("Cache-Control", "no-cache, no-transform");
      response.headers.set("X-Accel-Buffering", "no");
      return response;
    })
    .get("/runs", async (c) => {
      const parsed = parseQueryParams(
        c,
        ListLighthouseRunsQuerySchema,
        "Invalid query parameters",
      );
      if (!parsed.ok) {
        return parsed.response;
      }

      const limit = parsed.data.limit ?? 50;
      const offset = parsed.data.offset ?? 0;
      const artifactsDir = await store.resolveArtifactsDir();
      const canonicalArtifactsDir =
        await resolveCanonicalArtifactsDir(artifactsDir);
      const { runs, total } = await store.listRunsWithTotal({
        url: parsed.data.url,
        search: parsed.data.search,
        formFactor: parsed.data.formFactor,
        throttlingMethod: parsed.data.throttlingMethod,
        limit,
        offset,
      });

      return c.json(
        Schema.decodeUnknownSync(
          ListLighthouseRunsResponseSchema,
          STRICT_DECODE_OPTIONS,
        )({
          runs: await Promise.all(
            runs.map((row) =>
              serializeLighthouseRunListItem(
                row,
                artifactsDir,
                canonicalArtifactsDir,
              ),
            ),
          ),
          total,
          limit,
          offset,
        }),
        200,
      );
    })
    .get("/runs/:id", (c) => {
      return withResolvedRun(c, async (row, artifactsDir) =>
        c.json(
          Schema.decodeUnknownSync(
            LighthouseRunDetailSchema,
            STRICT_DECODE_OPTIONS,
          )(await serializeLighthouseRunDetail(row, artifactsDir)),
          200,
        ),
      );
    })
    .get("/runs/:id/report", async (c) => {
      const resolved = await resolveRunByParam(c, (id) =>
        store.resolveReportHtmlPath(id),
      );
      if (!resolved.ok) {
        return resolved.response;
      }

      const { run, safePath } = resolved.value;
      if (!safePath) {
        return jsonApiError(
          c,
          404,
          API_ERROR_CODES.NOT_FOUND,
          `HTML report artifact not found for run "${run.id}"`,
        );
      }

      return createHtmlReportResponse(safePath);
    })
    .get("/diff", async (c) => {
      const parsed = parseQueryParams(
        c,
        LighthouseDiffQuerySchema,
        "Both 'baseline' and 'comparison' query parameters are required",
      );
      if (!parsed.ok) {
        return parsed.response;
      }

      const diffResult = await resolveStoreRead(c, () =>
        store.diffRuns(parsed.data.baseline, parsed.data.comparison),
      );
      if (!diffResult.ok) {
        return diffResult.response;
      }

      const artifactsDir = await store.resolveArtifactsDir();
      const canonicalArtifactsDir =
        await resolveCanonicalArtifactsDir(artifactsDir);
      return c.json(
        Schema.decodeUnknownSync(
          LighthouseDiffResponseSchema,
          STRICT_DECODE_OPTIONS,
        )({
          baseline: await serializeLighthouseRunDetail(
            diffResult.value.baseline,
            artifactsDir,
            canonicalArtifactsDir,
          ),
          comparison: await serializeLighthouseRunDetail(
            diffResult.value.comparison,
            artifactsDir,
            canonicalArtifactsDir,
          ),
          deltas: diffResult.value.deltas,
        }),
        200,
      );
    });

  return Object.assign(router, {
    shutdown: () => jobManager.shutdown(),
  });
}
