import * as CliError from "effect/cli/CliError";
import * as Flag from "effect/cli/Flag";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const ALLOWED_LIGHTHOUSE_CATEGORIES = new Set([
  "performance",
  "accessibility",
  "best-practices",
  "seo",
]);

export function makeInvalidFlagError(
  option: string,
  value: string,
  expected: string,
): CliError.InvalidValue {
  return new CliError.InvalidValue({
    option,
    value,
    expected,
    kind: "flag",
  });
}

export function parsePortFlag(
  raw: string,
): Effect.Effect<number, CliError.CliError> {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    return Effect.fail(
      makeInvalidFlagError("port", raw, "an integer between 0 and 65535"),
    );
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (parsed < 0 || parsed > 65535) {
    return Effect.fail(
      makeInvalidFlagError("port", raw, "an integer between 0 and 65535"),
    );
  }
  return Effect.succeed(parsed);
}

export function parseNonEmptyFlag(
  option: string,
  raw: string,
): Effect.Effect<string, CliError.CliError> {
  if (raw.trim().length === 0) {
    return Effect.fail(makeInvalidFlagError(option, raw, "a non-empty string"));
  }
  return Effect.succeed(raw);
}

export function parseIntFlag(
  option: string,
  raw: string,
  min: 0 | 1,
  expected: string,
): Effect.Effect<number, CliError.CliError> {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return Effect.fail(makeInvalidFlagError(option, raw, expected));
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (parsed < min) {
    return Effect.fail(makeInvalidFlagError(option, raw, expected));
  }
  return Effect.succeed(parsed);
}

export function parseCategoriesFlag(
  raw: string,
): Effect.Effect<string, CliError.CliError> {
  const allowedList =
    'comma-separated list of "performance", "accessibility", "best-practices", "seo"';
  for (const segment of raw.split(",")) {
    const trimmed = segment.trim();
    if (trimmed.length === 0 || !ALLOWED_LIGHTHOUSE_CATEGORIES.has(trimmed)) {
      return Effect.fail(makeInvalidFlagError("categories", raw, allowedList));
    }
  }
  return Effect.succeed(raw);
}

export function validateFailUnderSegments(
  rawItems: ReadonlyArray<string>,
): Effect.Effect<void, CliError.CliError> {
  const joined = rawItems.join(",");
  for (const item of rawItems) {
    if (item.trim().length === 0) {
      return Effect.fail(
        makeInvalidFlagError(
          "fail-under",
          joined,
          'non-empty rule(s) formatted as "<metric>:<threshold>" or "<metric>=<threshold>"',
        ),
      );
    }
    for (const segment of item.split(",")) {
      if (segment.trim().length === 0) {
        return Effect.fail(
          makeInvalidFlagError(
            "fail-under",
            joined,
            'non-empty comma-separated rule(s) formatted as "<metric>:<threshold>" or "<metric>=<threshold>"',
          ),
        );
      }
    }
  }
  return Effect.void;
}

export function optionalField<K extends string, V>(
  key: K,
  opt: Option.Option<V>,
): Partial<Record<K, V>> {
  if (Option.isNone(opt)) {
    return {};
  }
  const result: Partial<Record<K, V>> = {};
  result[key] = opt.value;
  return result;
}

export function makeBoolFlag(
  name: string,
  description: string,
): Flag.Flag<boolean> {
  return Flag.Boolean(name).pipe(
    Flag.withoutNegation,
    Flag.withDefault(false),
    Flag.withDescription(description),
  );
}

export function makeOptionalFlag<A>(
  name: string,
  metavar: string,
  description: string,
  parser: (raw: string) => Effect.Effect<A, CliError.CliError>,
  alias?: string,
): Flag.Flag<Option.Option<A>> {
  const base =
    alias !== undefined && alias.length > 0
      ? Flag.String(name).pipe(Flag.withAlias(alias))
      : Flag.String(name);
  return base.pipe(
    Flag.optional,
    Flag.withMetavar(metavar),
    Flag.withDescription(description),
    Flag.mapEffect((opt) =>
      Option.isSome(opt)
        ? Effect.map(parser(opt.value), Option.some)
        : Effect.succeed(Option.none<A>()),
    ),
  );
}

export function makeOptionalStringFlag(
  name: string,
  metavar: string,
  description: string,
  alias?: string,
): Flag.Flag<Option.Option<string>> {
  const base =
    alias !== undefined && alias.length > 0
      ? Flag.String(name).pipe(Flag.withAlias(alias))
      : Flag.String(name);
  return base.pipe(
    Flag.optional,
    Flag.withMetavar(metavar),
    Flag.withDescription(description),
  );
}
