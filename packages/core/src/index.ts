/**
 * Shared domain schemas, configuration contracts, and error envelopes for DevTools.
 *
 * @packageDocumentation
 */
export { createLinkedAbortController } from "./abort";
export {
  DEVTOOLS_LOGO_CSS_PALETTE,
  DEVTOOLS_LOGO_GLYPH_PATH,
  DEVTOOLS_LOGO_HEX_PALETTE,
  DEVTOOLS_LOGO_STROKE_WIDTH,
  DEVTOOLS_LOGO_VIEW_BOX,
  getDevToolsLogoRects,
  type DevToolsLogoPalette,
  type DevToolsLogoRectSpec,
} from "./brand";
export {
  APP_VERSION,
  RuntimeConfigError,
  RuntimeConfigSchema,
  ValidPortSchema,
  formatRuntimeConfigError,
  parsePortFromEnv,
  type EnvMap,
  type RuntimeConfig,
} from "./config";
export {
  API_ERROR_CODES,
  ApiErrorResponseSchema,
  type ApiErrorCode,
  type ApiErrorResponse,
} from "./errors";
export {
  HealthResponseSchema,
  HealthStatusSchema,
  type HealthResponse,
  type HealthStatus,
} from "./health";
export { isPidAlive } from "./process";
export {
  IsoDateTimeStringSchema,
  STRICT_DECODE_OPTIONS,
  extractSchemaIssues,
  type FormattedSchemaIssue,
} from "./schema";
export {
  TRACER_SPAN_NAMESPACES,
  formatSpanName,
  type TracerSpanNamespace,
} from "./tracer";
export { UpdateCommandResultSchema, type UpdateCommandResult } from "./update";
