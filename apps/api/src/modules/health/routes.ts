import {
  APP_VERSION,
  type HealthResponse,
  HealthResponseSchema,
  STRICT_DECODE_OPTIONS,
} from "@devtools/core";
import * as Effect from "effect/Effect";
import type * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

/**
 * Registers the `GET /health` route reporting liveness, uptime, and runtime version.
 */
export function registerHealthRoutes(
  router: HttpRouter.HttpRouter,
): Effect.Effect<void> {
  return router.add("GET", "/health", () => {
    const payload: HealthResponse = {
      status: "ok",
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: APP_VERSION,
    };
    const validated = Schema.decodeUnknownSync(
      HealthResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(payload);
    return Effect.succeed(
      HttpServerResponse.jsonUnsafe(validated, { status: 200 }),
    );
  });
}
