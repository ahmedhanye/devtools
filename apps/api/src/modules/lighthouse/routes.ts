import {
  API_ERROR_CODES,
  STRICT_DECODE_OPTIONS,
  extractSchemaIssues,
} from "@devtools/core";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  AuditJobManagerShutdownError,
  type AuditJobManager,
  type AuditJobStreamEvent,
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
import {
  serializeLighthouseRunDetail,
  serializeLighthouseRunListItem,
} from "@devtools/lighthouse/serializers";
import { flattenSchemaError, jsonApiError } from "../../shared/http";
import { createHtmlReportResponse } from "./report-reader";

const DEFAULT_KEEPALIVE_INTERVAL_MS = 5000;

/**
 * Configuration seams for registering the `/lighthouse` API route module.
 */
export interface LighthouseRoutesOptions {
  /** Borrowed domain {@link LighthouseStore} owned by the composition root. */
  store: LighthouseStore;
  /** Injected scoped {@link AuditJobManager} created by the composition root. */
  jobManager: AuditJobManager;
  /** Injected `effect/FileSystem` used to read symlink-confined HTML report files. */
  fileSystem: FileSystem.FileSystem;
  /** Optional host cancellation signal linking teardown into 503 shutdown guards. */
  signal?: AbortSignal | undefined;
  /** SSE `: keepalive\n\n` interval in milliseconds (defaults to `5000`). */
  keepaliveIntervalMs?: number | undefined;
}

type StoreReadOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly response: HttpServerResponse.HttpServerResponse;
    };

function resolveStoreRead<T>(
  read: () => Promise<T>,
): Effect.Effect<StoreReadOutcome<T>> {
  return Effect.tryPromise({
    try: read,
    catch: (err) => err,
  }).pipe(
    Effect.map((value): StoreReadOutcome<T> => ({ ok: true, value })),
    Effect.catch((err: unknown) => {
      if (err instanceof LighthouseRunNotFoundError) {
        return Effect.succeed<StoreReadOutcome<T>>({
          ok: false,
          response: jsonApiError(404, API_ERROR_CODES.NOT_FOUND, err.message),
        });
      }
      if (err instanceof AmbiguousRunIdError) {
        return Effect.succeed<StoreReadOutcome<T>>({
          ok: false,
          response: jsonApiError(409, API_ERROR_CODES.CONFLICT, err.message),
        });
      }
      return Effect.die(err);
    }),
  );
}

function shutdownResponse(): HttpServerResponse.HttpServerResponse {
  return jsonApiError(
    503,
    API_ERROR_CODES.SERVICE_UNAVAILABLE,
    "Server is shutting down",
  );
}

function startAuditOrError(
  jobManager: AuditJobManager,
  normalized: NormalizedLighthouseAuditRequest,
): Effect.Effect<HttpServerResponse.HttpServerResponse> {
  return Effect.tryPromise({
    try: () => jobManager.startJob(normalized),
    catch: (err) => err,
  }).pipe(
    Effect.map((outcome) => {
      if (!outcome.started) {
        return jsonApiError(
          409,
          API_ERROR_CODES.CONFLICT,
          "An audit job is already in progress",
          { activeJobId: outcome.activeJobId },
        );
      }
      const validated = Schema.decodeUnknownSync(
        TriggerLighthouseAuditResponseSchema,
        STRICT_DECODE_OPTIONS,
      )({ job: outcome.job });
      return HttpServerResponse.jsonUnsafe(validated, { status: 202 });
    }),
    Effect.catch((err: unknown) =>
      err instanceof AuditJobManagerShutdownError
        ? Effect.succeed(shutdownResponse())
        : Effect.die(err),
    ),
  );
}

function extractQueryParams(
  request: HttpServerRequest.HttpServerRequest,
): Readonly<Record<string, string>> {
  const url = new URL(request.originalUrl, "http://127.0.0.1");
  const raw = HttpServerRequest.searchParamsFromURL(url);
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    // Match Hono c.req.query(): take the first value when a query key is repeated.
    const scalar = Array.isArray(value) ? (value[0] ?? "") : value;
    // Define via Object.defineProperty so keys like "__proto__" stay own enumerable properties.
    Object.defineProperty(normalized, key, {
      value: scalar,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return normalized;
}

function withParsedQuery<T>(
  request: HttpServerRequest.HttpServerRequest,
  schema: Schema.Decoder<T>,
  fallbackMessage: string,
  handler: (data: T) => Effect.Effect<HttpServerResponse.HttpServerResponse>,
): Effect.Effect<HttpServerResponse.HttpServerResponse> {
  const parsed = parseQueryParams(request, schema, fallbackMessage);
  if (!parsed.ok) {
    return Effect.succeed(parsed.response);
  }
  return handler(parsed.data);
}

function parseQueryParams<T>(
  request: HttpServerRequest.HttpServerRequest,
  schema: Schema.Decoder<T>,
  message: string,
):
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly response: HttpServerResponse.HttpServerResponse;
    } {
  const parsed = Schema.decodeUnknownResult(
    schema,
    STRICT_DECODE_OPTIONS,
  )(extractQueryParams(request));
  if (parsed._tag === "Failure") {
    return {
      ok: false,
      response: jsonApiError(
        422,
        API_ERROR_CODES.VALIDATION_ERROR,
        message,
        flattenSchemaError(parsed.failure),
      ),
    };
  }
  return { ok: true, data: parsed.success };
}

function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function createAuditSseStream(
  jobManager: AuditJobManager,
  jobId: string,
  keepaliveIntervalMs: number,
): Stream.Stream<Uint8Array> {
  const eventStream = Stream.callback<string>((queue) =>
    Effect.gen(function* () {
      let subscription: {
        initialTerminal: boolean;
        unsubscribe: () => void;
      } | null = null;
      let closed = false;

      const unsubscribe = () => {
        if (closed) return;
        closed = true;
        subscription?.unsubscribe();
        subscription = null;
      };

      // Guarantee unsubscribe on client disconnect/interrupt without cancelling the running job.
      yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));

      subscription = jobManager.subscribe(
        jobId,
        (event: AuditJobStreamEvent) => {
          if (closed) return;
          if (event.type === "progress") {
            Queue.offerUnsafe(queue, formatSseEvent("progress", event.data));
            return;
          }
          const eventName = event.type === "complete" ? "complete" : "error";
          Queue.offerUnsafe(queue, formatSseEvent(eventName, event.data));
          unsubscribe();
          Queue.endUnsafe(queue);
        },
      );

      if (!subscription) {
        // Job expired between hasJob() and subscribe(): close cleanly with empty 200 SSE stream.
        Queue.endUnsafe(queue);
      }
    }),
  );

  // Delay before the first heartbeat so retained terminal streams emit no spurious keepalive frame.
  const keepaliveStream = Stream.fromEffectRepeat(
    Effect.sleep(Duration.millis(keepaliveIntervalMs)).pipe(
      Effect.as(": keepalive\n\n"),
    ),
  );

  return eventStream.pipe(
    Stream.merge(keepaliveStream, { haltStrategy: "left" }),
    Stream.encodeText,
  );
}

function withResolvedStoreRead<T>(
  read: (id: string) => Promise<T>,
  handler: (value: T) => Effect.Effect<HttpServerResponse.HttpServerResponse>,
) {
  return Effect.gen(function* () {
    const routeParams = yield* HttpRouter.params;
    const id = routeParams.id ?? "";
    const resolved = yield* resolveStoreRead(() => read(id));
    if (!resolved.ok) {
      return resolved.response;
    }
    return yield* handler(resolved.value);
  });
}

/**
 * Registers the `/lighthouse` routes exposing Audit Job triggering, SSE streaming,
 * historical run inspection, isolated HTML report serving, and pairwise diffs.
 */
export function registerLighthouseRoutes(
  router: HttpRouter.HttpRouter,
  options: LighthouseRoutesOptions,
): Effect.Effect<void> {
  const { store, jobManager, fileSystem } = options;
  const keepaliveIntervalMs =
    options.keepaliveIntervalMs ?? DEFAULT_KEEPALIVE_INTERVAL_MS;
  const lh = router.prefixed("/lighthouse");

  const isShuttingDown = (): boolean =>
    options.signal?.aborted === true || jobManager.isShuttingDown;

  const resolveArtifactsContext = () =>
    Effect.gen(function* () {
      const artifactsDir = yield* Effect.promise(() =>
        store.resolveArtifactsDir(),
      );
      const canonicalArtifactsDir = yield* Effect.promise(() =>
        resolveCanonicalArtifactsDir(artifactsDir),
      );
      return { artifactsDir, canonicalArtifactsDir };
    });

  const withResolvedRun = (
    handler: (
      row: LighthouseRunRecord,
      artifactsDir: string,
    ) => Effect.Effect<HttpServerResponse.HttpServerResponse>,
  ) =>
    withResolvedStoreRead(
      (id) => store.getRun(id),
      (row) =>
        Effect.gen(function* () {
          const artifactsDir = yield* Effect.promise(() =>
            store.resolveArtifactsDir(),
          );
          return yield* handler(row, artifactsDir);
        }),
    );

  return Effect.gen(function* () {
    yield* lh.add("POST", "/audits", (request) =>
      Effect.gen(function* () {
        if (isShuttingDown()) {
          return shutdownResponse();
        }

        const bodyResult = yield* Effect.result(request.json);
        if (bodyResult._tag === "Failure") {
          return jsonApiError(
            400,
            API_ERROR_CODES.BAD_REQUEST,
            "Invalid JSON request body",
          );
        }

        const parsed = Schema.decodeUnknownResult(
          TriggerLighthouseAuditRequestSchema,
          STRICT_DECODE_OPTIONS,
        )(bodyResult.success);
        if (parsed._tag === "Failure") {
          const firstIssue = extractSchemaIssues(parsed.failure)[0];
          return jsonApiError(
            422,
            API_ERROR_CODES.VALIDATION_ERROR,
            firstIssue?.message ?? "Invalid audit request payload",
            flattenSchemaError(parsed.failure),
          );
        }

        if (isShuttingDown()) {
          return shutdownResponse();
        }

        const normalized = normalizeLighthouseAuditRequest(parsed.success);
        return yield* startAuditOrError(jobManager, normalized);
      }),
    );

    yield* lh.add("GET", "/audits/active", () =>
      Effect.sync(() => {
        const activeJob = jobManager.getActiveJob();
        const payload = activeJob
          ? { active: true as const, job: activeJob }
          : { active: false as const, job: null };
        const validated = Schema.decodeUnknownSync(
          ActiveAuditJobResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(payload);
        return HttpServerResponse.jsonUnsafe(validated, { status: 200 });
      }),
    );

    yield* lh.add("GET", "/audits/:jobId/stream", () =>
      Effect.gen(function* () {
        const routeParams = yield* HttpRouter.params;
        const jobId = routeParams.jobId ?? "";
        if (!jobManager.hasJob(jobId)) {
          return jsonApiError(
            404,
            API_ERROR_CODES.NOT_FOUND,
            `Audit job "${jobId}" not found or expired`,
          );
        }

        return HttpServerResponse.stream(
          createAuditSseStream(jobManager, jobId, keepaliveIntervalMs),
          {
            status: 200,
            contentType: "text/event-stream; charset=utf-8",
            headers: {
              "Cache-Control": "no-cache, no-transform",
              "X-Accel-Buffering": "no",
            },
          },
        );
      }),
    );

    yield* lh.add("GET", "/runs", (request) =>
      withParsedQuery(
        request,
        ListLighthouseRunsQuerySchema,
        "Invalid query parameters",
        (query) =>
          Effect.gen(function* () {
            const limit = query.limit ?? 50;
            const offset = query.offset ?? 0;
            const { artifactsDir, canonicalArtifactsDir } =
              yield* resolveArtifactsContext();
            const { runs, total } = yield* Effect.promise(() =>
              store.listRunsWithTotal({
                ...(query.url !== undefined ? { url: query.url } : {}),
                ...(query.search !== undefined ? { search: query.search } : {}),
                ...(query.formFactor !== undefined
                  ? { formFactor: query.formFactor }
                  : {}),
                ...(query.throttlingMethod !== undefined
                  ? { throttlingMethod: query.throttlingMethod }
                  : {}),
                limit,
                offset,
              }),
            );
            const serializedRuns = yield* Effect.promise(() =>
              Promise.all(
                runs.map((row) =>
                  serializeLighthouseRunListItem(
                    row,
                    artifactsDir,
                    canonicalArtifactsDir,
                  ),
                ),
              ),
            );
            const validated = Schema.decodeUnknownSync(
              ListLighthouseRunsResponseSchema,
              STRICT_DECODE_OPTIONS,
            )({
              runs: serializedRuns,
              total,
              limit,
              offset,
            });
            return HttpServerResponse.jsonUnsafe(validated, { status: 200 });
          }),
      ),
    );

    yield* lh.add("GET", "/runs/:id", () =>
      withResolvedRun((row, artifactsDir) =>
        Effect.gen(function* () {
          const detail = yield* Effect.promise(() =>
            serializeLighthouseRunDetail(row, artifactsDir),
          );
          const validated = Schema.decodeUnknownSync(
            LighthouseRunDetailSchema,
            STRICT_DECODE_OPTIONS,
          )(detail);
          return HttpServerResponse.jsonUnsafe(validated, { status: 200 });
        }),
      ),
    );

    yield* lh.add("GET", "/runs/:id/report", () =>
      withResolvedStoreRead(
        (id) => store.resolveReportHtmlPath(id),
        ({ run, safePath }) => {
          const missingReportResponse = () =>
            jsonApiError(
              404,
              API_ERROR_CODES.NOT_FOUND,
              `HTML report artifact not found for run "${run.id}"`,
            );
          if (!safePath) {
            return Effect.succeed(missingReportResponse());
          }

          return createHtmlReportResponse(safePath).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem),
            Effect.catchIf(
              (error) => error.reason._tag === "NotFound",
              () => Effect.succeed(missingReportResponse()),
            ),
            Effect.orDie,
          );
        },
      ),
    );

    yield* lh.add("GET", "/diff", (request) =>
      withParsedQuery(
        request,
        LighthouseDiffQuerySchema,
        "Both 'baseline' and 'comparison' query parameters are required",
        (query) =>
          Effect.gen(function* () {
            const diffResult = yield* resolveStoreRead(() =>
              store.diffRuns(query.baseline, query.comparison),
            );
            if (!diffResult.ok) {
              return diffResult.response;
            }

            const { artifactsDir, canonicalArtifactsDir } =
              yield* resolveArtifactsContext();
            const baseline = yield* Effect.promise(() =>
              serializeLighthouseRunDetail(
                diffResult.value.baseline,
                artifactsDir,
                canonicalArtifactsDir,
              ),
            );
            const comparison = yield* Effect.promise(() =>
              serializeLighthouseRunDetail(
                diffResult.value.comparison,
                artifactsDir,
                canonicalArtifactsDir,
              ),
            );
            const validated = Schema.decodeUnknownSync(
              LighthouseDiffResponseSchema,
              STRICT_DECODE_OPTIONS,
            )({
              baseline,
              comparison,
              deltas: diffResult.value.deltas,
            });
            return HttpServerResponse.jsonUnsafe(validated, { status: 200 });
          }),
      ),
    );
  });
}
