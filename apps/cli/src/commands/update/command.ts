import {
  APP_VERSION,
  STRICT_DECODE_OPTIONS,
  UpdateCommandResultSchema,
  type EnvMap,
  type UpdateCommandResult,
} from "@devtools/core";
import { BunServices } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { getColors } from "../../shared/terminal";
import { UpdateCancelledError } from "./errors";
import { inspectBinaryOwnershipEffect } from "./ownership";
import {
  downloadAndSwapBinaryEffect,
  parseSha256Sums,
  resolveLatestReleaseTag,
  resolveReleaseAssetName,
  stripTrailingSlashes,
  toUpdateError,
} from "./release";
import type { UpdateCommandDeps, UpdateCommandOptions } from "./types";

const DEFAULT_RELEASE_BASE_URL =
  "https://github.com/AhmedHanye/devtools/releases";

export {
  UpdateCommandResultSchema,
  parseSha256Sums,
  resolveReleaseAssetName,
  type UpdateCommandDeps,
  type UpdateCommandOptions,
  type UpdateCommandResult,
};

const encodeUpdateResultJson = Schema.encodeUnknownResult(
  Schema.fromJsonString(UpdateCommandResultSchema, { space: 2 }),
  STRICT_DECODE_OPTIONS,
);

function emitResult(
  result: UpdateCommandResult,
  options: UpdateCommandOptions,
  log: (chunk: string) => void,
  error: (chunk: string) => void,
  pc: ReturnType<typeof getColors>,
): void {
  if (options.json === true) {
    const encoded = encodeUpdateResultJson(result);
    if (Result.isFailure(encoded)) {
      throw encoded.failure;
    }
    log(encoded.success);
    return;
  }

  if (result.status === "blocked" || result.status === "error") {
    error(pc.red(result.message));
  } else {
    log(pc.green(result.message));
  }
  for (const warning of result.warnings) {
    error(pc.yellow(`Warning: ${warning}`));
  }
}

function buildUpdateResult(
  base: {
    currentVersion: string;
    execPath: string;
    daemonRunning: boolean;
    warnings: string[];
  },
  overrides: Partial<UpdateCommandResult> & {
    status: UpdateCommandResult["status"];
    message: string;
  },
): UpdateCommandResult {
  return {
    currentVersion: base.currentVersion,
    targetVersion: null,
    assetName: null,
    execPath: base.execPath,
    updated: false,
    daemonRunning: base.daemonRunning,
    warnings: base.warnings,
    ...overrides,
  };
}

function checkVersionStatus(
  base: {
    currentVersion: string;
    execPath: string;
    daemonRunning: boolean;
    warnings: string[];
  },
  targetVersion: string,
  assetName: string,
  options: UpdateCommandOptions,
): UpdateCommandResult | null {
  if (base.currentVersion === targetVersion && options.force !== true) {
    return buildUpdateResult(base, {
      status: "up_to_date",
      targetVersion,
      assetName,
      message: `devtools ${base.currentVersion} is already up to date.`,
    });
  }
  if (options.check === true) {
    return buildUpdateResult(base, {
      status: "update_available",
      targetVersion,
      assetName,
      message: `Update available: ${base.currentVersion} -> ${targetVersion} (${assetName}). Run "devtools update" to install.`,
    });
  }
  return null;
}

function resolveReleaseBaseUrl(
  deps: UpdateCommandDeps | undefined,
  env: EnvMap,
): string {
  const raw =
    deps?.releaseBaseUrl ??
    env.DEVTOOLS_RELEASE_BASE_URL ??
    DEFAULT_RELEASE_BASE_URL;
  return stripTrailingSlashes(raw);
}

function resolveUpdateContext(
  options: UpdateCommandOptions,
  deps: UpdateCommandDeps,
) {
  const env = options.env ?? deps.env ?? {};
  return {
    log: deps.log ?? (() => {}),
    error: deps.error ?? (() => {}),
    pc: getColors({ env, isTTY: deps.isTTY ?? false }),
    env,
    currentVersion: deps.currentVersion ?? APP_VERSION,
    fetchFn: deps.fetch ?? globalThis.fetch,
    releaseBaseUrl: resolveReleaseBaseUrl(deps, env),
  };
}

/**
 * Outcome returned by {@link runUpdateCommand} and {@link runUpdateCommandEffect}.
 */
export interface UpdateCommandOutcome {
  readonly exitCode: number;
  readonly result: UpdateCommandResult;
}

/**
 * Effectful implementation of `devtools update` using Effect `FileSystem`, `Path`,
 * and `ChildProcessSpawner` services.
 */
export const runUpdateCommandEffect = (
  options: UpdateCommandOptions = {},
  deps: UpdateCommandDeps = {},
): Effect.Effect<
  UpdateCommandOutcome,
  never,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const ctx = resolveUpdateContext(options, deps);
    const daemonRunning = yield* Effect.promise(async () =>
      (deps.checkLiveDaemon ?? (() => false))(ctx.env),
    );
    const ownership = yield* inspectBinaryOwnershipEffect({
      force: options.force,
      deps: deps.ownership,
    });
    const base = {
      currentVersion: ctx.currentVersion,
      execPath: ownership.resolvedExecPath,
      daemonRunning,
      warnings: [] as string[],
    };

    if (!ownership.allowed) {
      const blocked = buildUpdateResult(base, {
        status: "blocked",
        message:
          `${ownership.reason ?? "Self-update blocked."} ${ownership.remediation ?? ""}`.trim(),
      });
      emitResult(blocked, options, ctx.log, ctx.error, ctx.pc);
      return { exitCode: 1, result: blocked };
    }

    return yield* Effect.gen(function* () {
      const assetName = yield* Effect.try({
        try: () => resolveReleaseAssetName(deps.platform, deps.arch),
        catch: toUpdateError,
      });
      const targetTag = yield* Effect.tryPromise({
        try: () =>
          resolveLatestReleaseTag(ctx.releaseBaseUrl, ctx.fetchFn, deps.signal),
        catch: toUpdateError,
      });
      const targetVersion = targetTag.replace(/^v/, "");

      const early = checkVersionStatus(base, targetVersion, assetName, options);
      if (early) {
        emitResult(early, options, ctx.log, ctx.error, ctx.pc);
        return { exitCode: 0, result: early };
      }

      yield* downloadAndSwapBinaryEffect({
        releaseBaseUrl: ctx.releaseBaseUrl,
        targetTag,
        targetVersion,
        assetName,
        resolvedExecPath: base.execPath,
        fetchFn: ctx.fetchFn,
        smokeTest: deps.smokeTest,
        signal: deps.signal,
      });

      if (base.daemonRunning) {
        base.warnings.push(
          "A running `devtools web` daemon was detected. Restart `devtools web` to use the updated binary.",
        );
      }

      const updated = buildUpdateResult(base, {
        status: "updated",
        targetVersion,
        assetName,
        updated: true,
        message: `Updated devtools from ${base.currentVersion} to ${targetVersion}.`,
      });
      emitResult(updated, options, ctx.log, ctx.error, ctx.pc);
      return { exitCode: 0, result: updated };
    }).pipe(
      Effect.catch((err) => {
        const aborted =
          Schema.is(UpdateCancelledError)(err) || deps.signal?.aborted === true;
        const failed = buildUpdateResult(base, {
          status: "error",
          message: aborted ? "Update cancelled." : err.message,
        });
        if (!aborted) {
          emitResult(failed, options, ctx.log, ctx.error, ctx.pc);
        }
        return Effect.succeed({ exitCode: aborted ? 130 : 1, result: failed });
      }),
    );
  });

/**
 * Executes `devtools update` with 4-tier ownership guards, SHA-256 verification,
 * same-directory staging, `--version` smoke testing, and atomic binary replacement.
 */
export async function runUpdateCommand(
  options: UpdateCommandOptions = {},
  deps: UpdateCommandDeps = {},
): Promise<UpdateCommandOutcome> {
  return Effect.runPromise(
    runUpdateCommandEffect(options, deps).pipe(
      Effect.provide(BunServices.layer),
    ),
  );
}
