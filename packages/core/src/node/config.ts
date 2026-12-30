import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

import {
  type EnvMap,
  type RuntimeConfig,
  RuntimeConfigError,
  TrimmedNonEmptyStringSchema,
  ValidPortSchema,
} from "../config";
import { STRICT_DECODE_OPTIONS } from "../schema";

const StrictPortStringSchema = Schema.Trim.pipe(
  Schema.check(Schema.isPattern(/^-?\d+$/)),
  Schema.decodeTo(ValidPortSchema, {
    decode: SchemaGetter.transform((value) => Number.parseInt(value, 10)),
    encode: SchemaGetter.transform((value) => String(value)),
  }),
);

/**
 * Trims an optional environment string, returning `undefined` for empty or whitespace-only values.
 */
export function normalizeOptionalEnvString(
  value: string | undefined,
): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Effectful variant of {@link readOptionalEnvStrings} that reads optional trimmed
 * environment strings through `ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true })`
 * without calling `Effect.runSync`.
 */
export function readOptionalEnvStringsEffect<const K extends string>(
  env: EnvMap,
  keys: readonly K[],
): Effect.Effect<Partial<Record<K, string | undefined>>> {
  const provider = createEnvConfigProvider(env);
  return Effect.forEach(keys, (key) =>
    Config.option(Config.String(key)).pipe(
      Effect.map(
        (opt) =>
          [
            key,
            normalizeOptionalEnvString(Option.getOrUndefined(opt)),
          ] as const,
      ),
    ),
  ).pipe(
    Effect.map((entries) => {
      const result: Partial<Record<K, string | undefined>> = {};
      for (const [key, value] of entries) {
        result[key] = value;
      }
      return result;
    }),
    Effect.provideService(ConfigProvider.ConfigProvider, provider),
    Effect.orDie,
  );
}

/**
 * Reads a record of optional trimmed environment strings from an explicit `EnvMap`
 * through `ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true })`,
 * treating empty and whitespace-only values as `undefined`.
 */
export function readOptionalEnvStrings<const K extends string>(
  env: EnvMap,
  keys: readonly K[],
): Partial<Record<K, string | undefined>> {
  return Effect.runSync(readOptionalEnvStringsEffect(env, keys));
}

/**
 * Creates a strict Effect `ConfigProvider` over an explicit environment record
 * with `preserveEmptyStrings: true` so empty/whitespace server settings fail
 * instead of silently falling back to defaults.
 *
 * @param env - Explicit environment variable dictionary supplied by the caller.
 * @returns Configured `ConfigProvider` backed solely by `env`.
 */
export function createEnvConfigProvider(
  env: EnvMap,
): ConfigProvider.ConfigProvider {
  return ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true });
}

/**
 * Input options and seams for {@link loadRuntimeConfig}.
 */
export interface LoadRuntimeConfigOptions {
  /** Explicit environment variable dictionary (never reads `process.env` implicitly). */
  readonly env: EnvMap;
  /** Optional explicit host override taking precedence over `HOST`. */
  readonly host?: string;
  /** Human-facing label for explicit host overrides (e.g. `"--host"` or `"host"`). */
  readonly hostOptionLabel?: string;
  /** Optional explicit port override taking precedence over `PORT`. */
  readonly port?: number;
  /** Optional explicit static directory override taking precedence over `DEVTOOLS_STATIC_DIR`. */
  readonly staticDir?: string;
}

interface FieldResolutionSpec<A> {
  readonly override: unknown;
  readonly decodeOverride: (
    input: unknown,
  ) => Effect.Effect<A, Schema.SchemaError>;
  readonly envConfig: Config.Config<A>;
  readonly formatOverrideError: () => string;
  readonly formatEnvError: () => string;
}

function resolveRuntimeField<A>(
  spec: FieldResolutionSpec<A>,
): Effect.Effect<A, RuntimeConfigError> {
  if (spec.override !== undefined) {
    return spec.decodeOverride(spec.override).pipe(
      Effect.mapError(
        (cause) =>
          new RuntimeConfigError({
            message: spec.formatOverrideError(),
            cause,
          }),
      ),
    );
  }
  return spec.envConfig.pipe(
    Effect.mapError(
      (cause) =>
        new RuntimeConfigError({
          message: spec.formatEnvError(),
          cause,
        }),
    ),
  );
}

const decodeTrimmedString = Schema.decodeUnknownEffect(
  TrimmedNonEmptyStringSchema,
  STRICT_DECODE_OPTIONS,
);
const decodePort = Schema.decodeUnknownEffect(
  ValidPortSchema,
  STRICT_DECODE_OPTIONS,
);

/**
 * Loads and validates shared HTTP server / daemon runtime configuration through
 * `ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true })`.
 *
 * @param options - Explicit environment map and optional programmatic/CLI overrides.
 * @returns Effect producing a validated {@link RuntimeConfig} or failing with {@link RuntimeConfigError}.
 */
export const loadRuntimeConfig: (
  options: LoadRuntimeConfigOptions,
) => Effect.Effect<RuntimeConfig, RuntimeConfigError> = Effect.fn(
  "loadRuntimeConfig",
)(function* (options: LoadRuntimeConfigOptions) {
  const provider = createEnvConfigProvider(options.env);
  const host = yield* resolveRuntimeField({
    override: options.host,
    decodeOverride: decodeTrimmedString,
    envConfig: Config.schema(TrimmedNonEmptyStringSchema, "HOST").pipe(
      Config.withDefault("127.0.0.1"),
    ),
    formatOverrideError: () =>
      `Invalid ${options.hostOptionLabel ?? "host"} "${String(options.host)}": must be a non-empty hostname or IP address`,
    formatEnvError: () =>
      `Invalid environment variable HOST="${String(options.env.HOST)}": must be a non-empty hostname or IP address`,
  }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, provider));
  const port = yield* resolveRuntimeField({
    override: options.port,
    decodeOverride: decodePort,
    envConfig: Config.schema(StrictPortStringSchema, "PORT").pipe(
      Config.withDefault(4000),
    ),
    formatOverrideError: () =>
      `Invalid port number "${String(options.port)}": must be an integer between 0 and 65535`,
    formatEnvError: () =>
      `Invalid environment variable PORT="${String(options.env.PORT)}": must be an integer between 0 and 65535`,
  }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, provider));
  const staticDir = yield* resolveRuntimeField<string | undefined>({
    override: options.staticDir,
    decodeOverride: decodeTrimmedString,
    envConfig: Config.option(
      Config.schema(TrimmedNonEmptyStringSchema, "DEVTOOLS_STATIC_DIR"),
    ).pipe(Config.map(Option.getOrUndefined)),
    formatOverrideError: () => "Invalid staticDir: path must not be empty",
    formatEnvError: () =>
      "Invalid environment variable DEVTOOLS_STATIC_DIR: path must not be empty",
  }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, provider));
  return {
    host,
    port,
    ...(staticDir !== undefined ? { staticDir } : {}),
  };
});
