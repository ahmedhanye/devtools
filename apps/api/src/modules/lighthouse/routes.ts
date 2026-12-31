import {
  API_ERROR_CODES,
  STRICT_DECODE_OPTIONS,
  extractSchemaIssues,
} from "@devtools/core";
import type {
  AuditJobManager,
  LighthouseStore,
} from "@devtools/lighthouse/application";
import { resolveCanonicalArtifactsDir } from "@devtools/lighthouse/config";
import type { LighthouseRunRecord } from "@devtools/lighthouse/contracts";
import {
  ActiveAuditJobResponseSchema,
  LighthouseDiffQuerySchema,
  LighthouseDiffResponseSchema,
  LighthouseRunDetailSchema,
  ListLighthouseRunsQuerySchema,
  ListLighthouseRunsResponseSchema,
  normalizeLighthouseAuditRequest,
  TriggerLighthouseAuditRequestSchema,
} from "@devtools/lighthouse/schemas";
import {
  serializeLighthouseRunDetail,
  serializeLighthouseRunListItem,
} from "@devtools/lighthouse/serializers";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { flattenSchemaError, jsonApiError } from "../../shared/http";
import { createHtmlReportResponse } from "./report-reader";
import {
  resolveStoreRead,
  shutdownResponse,
  startAuditOrError,
  withParsedQuery,
  withResolvedStoreRead,
} from "./route-helpers";
import { createAuditSseStream } from "./sse";

const DEFAULT_KEEPALIVE_INTERVAL_MS = 5000;

const encodeActiveAuditJobResponse = HttpServerResponse.schemaJson(
  ActiveAuditJobResponseSchema,
  STRICT_DECODE_OPTIONS,
);
const encodeListRunsResponse = HttpServerResponse.schemaJson(
  ListLighthouseRunsResponseSchema,
  STRICT_DECODE_OPTIONS,
);
const encodeRunDetailResponse = HttpServerResponse.schemaJson(
  LighthouseRunDetailSchema,
  STRICT_DECODE_OPTIONS,
);
const encodeDiffResponse = HttpServerResponse.schemaJson(
  LighthouseDiffResponseSchema,
  STRICT_DECODE_OPTIONS,
);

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
        if (isShuttingDown()) return shutdownResponse();
        const bodyResult = yield* Effect.result(request.json);
        if (bodyResult._tag === "Failure") {
          return jsonApiError(
            400,
            API_ERROR_CODES.BAD_REQUEST,
            "Invalid JSON request body",
          );
        }
        const parsed = yield* Effect.result(
          Schema.decodeUnknownEffect(
            TriggerLighthouseAuditRequestSchema,
            STRICT_DECODE_OPTIONS,
          )(bodyResult.success),
        );
        if (parsed._tag === "Failure") {
          const firstIssue = extractSchemaIssues(parsed.failure)[0];
          return jsonApiError(
            422,
            API_ERROR_CODES.VALIDATION_ERROR,
            firstIssue?.message ?? "Invalid audit request payload",
            flattenSchemaError(parsed.failure),
          );
        }
        if (isShuttingDown()) return shutdownResponse();
        return yield* startAuditOrError(
          jobManager,
          normalizeLighthouseAuditRequest(parsed.success),
        );
      }),
    );

    yield* lh.add("GET", "/audits/active", () =>
      Effect.gen(function* () {
        const activeJob = jobManager.getActiveJob();
        const payload = activeJob
          ? { active: true as const, job: activeJob }
          : { active: false as const, job: null };
        return yield* encodeActiveAuditJobResponse(payload, {
          status: 200,
        }).pipe(Effect.orDie);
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
            const serializedRuns = yield* Effect.forEach(
              runs,
              (row) =>
                Effect.promise(() =>
                  serializeLighthouseRunListItem(
                    row,
                    artifactsDir,
                    canonicalArtifactsDir,
                  ),
                ),
              { concurrency: "unbounded" },
            );
            return yield* encodeListRunsResponse(
              { runs: serializedRuns, total, limit, offset },
              { status: 200 },
            ).pipe(Effect.orDie);
          }),
      ),
    );

    yield* lh.add("GET", "/runs/:id", () =>
      withResolvedRun((row, artifactsDir) =>
        Effect.gen(function* () {
          const detail = yield* Effect.promise(() =>
            serializeLighthouseRunDetail(row, artifactsDir),
          );
          return yield* encodeRunDetailResponse(detail, { status: 200 }).pipe(
            Effect.orDie,
          );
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
          if (safePath === null || safePath.length === 0) {
            return Effect.succeed(missingReportResponse());
          }
          return createHtmlReportResponse(safePath).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem),
            Effect.catchIf(
              (error) => error.reason._tag === "NotFound",
              () => Effect.succeed(missingReportResponse()),
            ),
            Effect.catch((error) =>
              Effect.succeed(
                jsonApiError(
                  500,
                  API_ERROR_CODES.INTERNAL_ERROR,
                  error.message || "Failed to read HTML report artifact",
                ),
              ),
            ),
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
            if (!diffResult.ok) return diffResult.response;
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
            return yield* encodeDiffResponse(
              {
                baseline,
                comparison,
                deltas: diffResult.value.deltas,
              },
              { status: 200 },
            ).pipe(Effect.orDie);
          }),
      ),
    );
  });
}
