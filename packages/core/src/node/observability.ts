import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as LogLevel from "effect/LogLevel";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import { type EnvMap, RuntimeConfigError } from "../config";
import { createEnvConfigProvider } from "./config";

/**
 * Supported stderr output formats for opt-in Effect structured logging.
 */
export type LogFormat = "pretty" | "json" | "logfmt";

/**
 * Resolved structured logging configuration for backend Effect runtimes.
 */
export interface ObservabilityConfig {
  readonly logLevel: LogLevel.LogLevel;
  readonly logFormat: LogFormat;
}

const LOG_LEVEL_MAP: Readonly<Record<string, LogLevel.LogLevel>> = {
  all: "All",
  fatal: "Fatal",
  error: "Error",
  warn: "Warn",
  info: "Info",
  debug: "Debug",
  trace: "Trace",
  none: "None",
};

const LOG_FORMAT_MAP: Readonly<Record<string, LogFormat>> = {
  pretty: "pretty",
  json: "json",
  logfmt: "logfmt",
};

const OptionalTrimmedStringSchema = Schema.Trim;

function resolveOptionalEnumEnv<A>(
  envKey: string,
  lookup: Readonly<Record<string, A>>,
  defaultValue: A,
  expectedLabel: string,
): Effect.Effect<A, RuntimeConfigError> {
  return Effect.gen(function* () {
    const raw = yield* Config.option(
      Config.schema(OptionalTrimmedStringSchema, envKey),
    ).pipe(Effect.map(Option.getOrUndefined), Effect.orDie);
    if (raw === undefined || raw.length === 0) {
      return defaultValue;
    }
    const key = raw.toLowerCase();
    const mapped = Object.hasOwn(lookup, key) ? lookup[key] : undefined;
    if (!mapped) {
      return yield* Effect.fail(
        new RuntimeConfigError({
          message: `Invalid environment variable ${envKey}="${raw}": expected one of ${expectedLabel}`,
        }),
      );
    }
    return mapped;
  });
}

/**
 * Resolves opt-in observability settings from `DEVTOOLS_LOG_LEVEL` and
 * `DEVTOOLS_LOG_FORMAT` using `ConfigProvider.fromEnvRecord`.
 *
 * @remarks
 * Empty and whitespace-only values are treated as unset, defaulting to silent
 * mode (`logLevel: "None"`, `logFormat: "pretty"`). Non-empty unrecognized
 * values fail with {@link RuntimeConfigError}.
 *
 * @param env - Explicit environment variable dictionary supplied by the caller.
 * @returns Effect resolving {@link ObservabilityConfig} or failing with {@link RuntimeConfigError}.
 */
export const resolveObservabilityConfig = (
  env: EnvMap,
): Effect.Effect<ObservabilityConfig, RuntimeConfigError> => {
  const provider = createEnvConfigProvider(env);
  return Effect.gen(function* () {
    const logLevel = yield* resolveOptionalEnumEnv(
      "DEVTOOLS_LOG_LEVEL",
      LOG_LEVEL_MAP,
      "None",
      "All, Fatal, Error, Warn, Info, Debug, Trace, None",
    );
    const logFormat = yield* resolveOptionalEnumEnv(
      "DEVTOOLS_LOG_FORMAT",
      LOG_FORMAT_MAP,
      "pretty",
      "pretty, json, logfmt",
    );
    return { logLevel, logFormat };
  }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, provider));
};

function selectStderrLogger(
  logFormat: LogFormat,
): Logger.Logger<unknown, void> {
  if (logFormat === "json") {
    // Built-in Logger.consoleJson writes to stdout; bind formatJson to stderr explicitly.
    return Logger.withConsoleError(Logger.formatJson);
  }
  if (logFormat === "logfmt") {
    return Logger.withConsoleError(Logger.formatLogFmt);
  }
  return Logger.defaultLogger;
}

/**
 * Builds an Effect logging layer that stays silent by default and routes
 * opt-in structured logs strictly to stderr while preserving `tracerLogger`.
 *
 * @param config - Resolved {@link ObservabilityConfig}.
 * @returns Layer providing `References.MinimumLogLevel`, `Logger.LogToStderr`, and stderr loggers.
 */
export function createObservabilityLayer(
  config: ObservabilityConfig,
): Layer.Layer<never> {
  const stderrLogger = selectStderrLogger(config.logFormat);
  return Layer.mergeAll(
    Layer.succeed(References.MinimumLogLevel, config.logLevel),
    Layer.succeed(Logger.LogToStderr, true),
    Logger.layer([stderrLogger, Logger.tracerLogger], {
      mergeWithExisting: false,
    }),
  );
}

/**
 * Resolves `DEVTOOLS_LOG_LEVEL` and `DEVTOOLS_LOG_FORMAT` from an optional `env`
 * map (defaulting to silent pretty mode when omitted) and builds the matching
 * stderr observability layer so backend adapters can mount it directly.
 *
 * @param env - Optional explicit environment variable dictionary supplied by the caller.
 * @returns Layer providing `References.MinimumLogLevel`, `Logger.LogToStderr`, and stderr loggers, or failing with {@link RuntimeConfigError}.
 */
export function createObservabilityLayerFromEnv(
  env?: EnvMap,
): Layer.Layer<never, RuntimeConfigError> {
  return Layer.unwrap(
    Effect.map(resolveObservabilityConfig(env ?? {}), createObservabilityLayer),
  );
}

/**
 * Canonical `effect/Tracer` span namespace prefixes shared across backend packages.
 */
export const TRACER_SPAN_NAMESPACES = {
  browser: "devtools.browser",
  lighthouse: "devtools.lighthouse",
  db: "devtools.db",
} as const;

/**
 * Domain namespace key for {@link TRACER_SPAN_NAMESPACES}.
 */
export type TracerSpanNamespace = keyof typeof TRACER_SPAN_NAMESPACES;

/**
 * Formats a dot-separated `effect/Tracer` span name under a canonical backend namespace.
 *
 * @param namespace - Target backend domain namespace.
 * @param operation - Operation identifier within the namespace.
 * @returns Full span name such as `"devtools.browser.detect"`.
 */
export function formatSpanName(
  namespace: TracerSpanNamespace,
  operation: string,
): string {
  return `${TRACER_SPAN_NAMESPACES[namespace]}.${operation}`;
}
