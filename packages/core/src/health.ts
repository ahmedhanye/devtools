import * as Schema from "effect/Schema";

import { IsoDateTimeStringSchema } from "./schema";

/**
 * Effect Schema enum representing the operational health state of the DevTools daemon.
 *
 * - `"ok"`: All subsystems are healthy and serving traffic normally.
 * - `"degraded"`: Core HTTP serving is active, but an auxiliary subsystem is impaired.
 * - `"error"`: The service is unhealthy and unable to fulfill core requests.
 */
export const HealthStatusSchema = Schema.Literals(["ok", "degraded", "error"]);

/**
 * Operational health state literal inferred from {@link HealthStatusSchema}.
 */
export type HealthStatus = typeof HealthStatusSchema.Type;

/**
 * Effect Schema validating the `/api/health` readiness and liveness response payload.
 *
 * @remarks
 * Used by both `@devtools/api` on response serialization and `@devtools/cli` /
 * E2E probes to verify daemon readiness. Decode with `STRICT_DECODE_OPTIONS`.
 */
export const HealthResponseSchema = Schema.Struct({
  /** Overall operational status of the daemon. */
  status: HealthStatusSchema,
  /** ISO-8601 UTC timestamp when the health check was generated. */
  timestamp: IsoDateTimeStringSchema,
  /** Process uptime in seconds (non-negative finite float). */
  uptime: Schema.Finite.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  /** Semantic version string of the running DevTools instance. */
  version: Schema.String.pipe(Schema.check(Schema.isMinLength(1))),
});

/**
 * Validated health check response payload inferred from {@link HealthResponseSchema}.
 */
export type HealthResponse = typeof HealthResponseSchema.Type;
