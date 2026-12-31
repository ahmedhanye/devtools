import { API_ERROR_CODES, STRICT_DECODE_OPTIONS } from "@devtools/core";
import {
  AuditJobManagerShutdownError,
  type AuditJobManager,
} from "@devtools/lighthouse/application";
import {
  AmbiguousRunIdError,
  LighthouseRunNotFoundError,
  toLighthouseDomainError,
  type NormalizedLighthouseAuditRequest,
} from "@devtools/lighthouse/contracts";
import { TriggerLighthouseAuditResponseSchema } from "@devtools/lighthouse/schemas";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { flattenSchemaError, jsonApiError } from "../../shared/http";

const encodeTriggerAuditResponse = HttpServerResponse.schemaJson(
  TriggerLighthouseAuditResponseSchema,
  STRICT_DECODE_OPTIONS,
);

export type StoreReadOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly response: HttpServerResponse.HttpServerResponse;
    };

function isDbCompatCause(cause: unknown): boolean {
  return (
    typeof cause === "object" &&
    cause !== null &&
    "_tag" in cause &&
    cause._tag === "DatabaseCompatibilityError"
  );
}

export function shutdownResponse(): HttpServerResponse.HttpServerResponse {
  return jsonApiError(
    503,
    API_ERROR_CODES.SERVICE_UNAVAILABLE,
    "Server is shutting down",
  );
}

export function resolveStoreRead<T>(
  read: () => Promise<T>,
): Effect.Effect<StoreReadOutcome<T>> {
  return Effect.tryPromise({
    try: read,
    catch: toLighthouseDomainError,
  }).pipe(
    Effect.map((value): StoreReadOutcome<T> => ({ ok: true, value })),
    Effect.catch((err) => {
      if (Schema.is(LighthouseRunNotFoundError)(err)) {
        return Effect.succeed<StoreReadOutcome<T>>({
          ok: false,
          response: jsonApiError(404, API_ERROR_CODES.NOT_FOUND, err.message),
        });
      }
      if (Schema.is(AmbiguousRunIdError)(err)) {
        return Effect.succeed<StoreReadOutcome<T>>({
          ok: false,
          response: jsonApiError(409, API_ERROR_CODES.CONFLICT, err.message),
        });
      }
      // Preserve DatabaseCompatibilityError for handleApiError in create-app.ts without importing @devtools/db in routes.
      if (isDbCompatCause(err.cause)) {
        return Effect.die(err.cause);
      }
      return Effect.succeed<StoreReadOutcome<T>>({
        ok: false,
        response: jsonApiError(
          500,
          API_ERROR_CODES.INTERNAL_ERROR,
          err.message,
        ),
      });
    }),
  );
}

export function startAuditOrError(
  jobManager: AuditJobManager,
  normalized: NormalizedLighthouseAuditRequest,
): Effect.Effect<HttpServerResponse.HttpServerResponse> {
  return Effect.tryPromise({
    try: () => jobManager.startJob(normalized),
    catch: (err) =>
      Schema.is(AuditJobManagerShutdownError)(err)
        ? err
        : toLighthouseDomainError(err),
  }).pipe(
    Effect.flatMap((outcome) => {
      if (!outcome.started) {
        return Effect.succeed(
          jsonApiError(
            409,
            API_ERROR_CODES.CONFLICT,
            "An audit job is already in progress",
            { activeJobId: outcome.activeJobId },
          ),
        );
      }
      return encodeTriggerAuditResponse(
        { job: outcome.job },
        { status: 202 },
      ).pipe(Effect.orDie);
    }),
    Effect.catch((err) => {
      if (Schema.is(AuditJobManagerShutdownError)(err)) {
        return Effect.succeed(shutdownResponse());
      }
      if (isDbCompatCause(err.cause)) {
        return Effect.die(err.cause);
      }
      return Effect.succeed(
        jsonApiError(500, API_ERROR_CODES.INTERNAL_ERROR, err.message),
      );
    }),
  );
}

function extractQueryParams(
  request: HttpServerRequest.HttpServerRequest,
): Readonly<Record<string, string>> {
  const url = new URL(request.originalUrl, "http://127.0.0.1");
  const raw = HttpServerRequest.searchParamsFromURL(url);
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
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

export function withParsedQuery<T>(
  request: HttpServerRequest.HttpServerRequest,
  schema: Schema.Decoder<T>,
  fallbackMessage: string,
  handler: (data: T) => Effect.Effect<HttpServerResponse.HttpServerResponse>,
): Effect.Effect<HttpServerResponse.HttpServerResponse> {
  return Effect.gen(function* () {
    const parsed = yield* Effect.result(
      Schema.decodeUnknownEffect(
        schema,
        STRICT_DECODE_OPTIONS,
      )(extractQueryParams(request)),
    );
    if (parsed._tag === "Failure") {
      return jsonApiError(
        422,
        API_ERROR_CODES.VALIDATION_ERROR,
        fallbackMessage,
        flattenSchemaError(parsed.failure),
      );
    }
    return yield* handler(parsed.success);
  });
}

export function withResolvedStoreRead<T>(
  read: (id: string) => Promise<T>,
  handler: (value: T) => Effect.Effect<HttpServerResponse.HttpServerResponse>,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpRouter.RouteContext
> {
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
