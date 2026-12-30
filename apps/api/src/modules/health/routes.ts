import {
  APP_VERSION,
  type HealthResponse,
  HealthResponseSchema,
  STRICT_DECODE_OPTIONS,
} from "@devtools/core";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

const encodeHealthResponse = HttpServerResponse.schemaJson(
  HealthResponseSchema,
  STRICT_DECODE_OPTIONS,
);

/**
 * Registers the `GET /health` route reporting liveness, uptime, and runtime version.
 */
export function registerHealthRoutes(
  router: HttpRouter.HttpRouter,
): Effect.Effect<void> {
  return router.add("GET", "/health", () =>
    Effect.gen(function* () {
      const nowMs = yield* Clock.currentTimeMillis;
      const payload: HealthResponse = {
        status: "ok",
        timestamp: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
        uptime: process.uptime(),
        version: APP_VERSION,
      };
      return yield* encodeHealthResponse(payload, { status: 200 }).pipe(
        Effect.orDie,
      );
    }),
  );
}
