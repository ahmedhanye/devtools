import { Database } from "bun:sqlite";
import {
  APP_VERSION,
  STRICT_DECODE_OPTIONS,
  UpdateCommandResultSchema,
  type EnvMap,
  type UpdateCommandResult,
} from "@devtools/core";
import { BunServices } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { getColors } from "../../shared/terminal";
import { UpdateCancelledError, UpdateError } from "./errors";
import { inspectBinaryOwnershipEffect } from "./ownership";
import type { UpdateCommandDeps, UpdateCommandOptions } from "./types";

const DEFAULT_RELEASE_BASE_URL =
  "https://github.com/AhmedHanye/devtools/releases";

export {
  UpdateCommandResultSchema,
  type UpdateCommandDeps,
  type UpdateCommandOptions,
  type UpdateCommandResult,
};

/**
 * Resolves the release tarball asset filename for the given OS and CPU architecture.
 */
export function resolveReleaseAssetName(
  platform: string = process.platform,
  arch: string = process.arch,
): string {
  const osPart =
    platform === "linux" ? "linux" : platform === "darwin" ? "darwin" : null;
  const archPart = arch === "x64" ? "x64" : arch === "arm64" ? "arm64" : null;

  if (!osPart || !archPart) {
    throw new UpdateError(
      `Unsupported platform for self-update: ${platform}/${arch}. Supported targets: linux-x64, linux-arm64, darwin-x64, darwin-arm64.`,
    );
  }

  return `devtools-${osPart}-${archPart}.tar.gz`;
}

/**
 * Extracts the expected lowercase SHA-256 hex digest for an asset from `SHA256SUMS.txt`.
 */
export function parseSha256Sums(content: string, assetName: string): string {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    const hash = match?.[1];
    if (hash && match[2]?.trim() === assetName) {
      return hash.toLowerCase();
    }
  }
  throw new UpdateError(
    `Checksum for "${assetName}" not found in SHA256SUMS.txt.`,
  );
}

function extractTagFromUrl(rawUrl: string | null): string | null {
  const match = rawUrl?.match(/\/tag\/([^/?#]+)/);
  return match?.[1] ?? null;
}

function stripTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") {
    end -= 1;
  }
  return url.slice(0, end);
}

function toUpdateError(err: unknown): UpdateError | UpdateCancelledError {
  if (err instanceof UpdateError || err instanceof UpdateCancelledError) {
    return err;
  }
  if (err instanceof Error && err.name === "AbortError") {
    return new UpdateCancelledError(err.message, { cause: err });
  }
  return new UpdateError(err instanceof Error ? err.message : String(err), {
    cause: err,
  });
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const digestInput = new Uint8Array(bytes.byteLength);
  digestInput.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", digestInput);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function makeFetchInit(
  extra: RequestInit,
  signal: AbortSignal | undefined,
): RequestInit {
  return signal !== undefined ? { ...extra, signal } : extra;
}

async function resolveLatestReleaseTag(
  releaseBaseUrl: string,
  fetchFn: NonNullable<UpdateCommandDeps["fetch"]>,
  signal: AbortSignal | undefined,
): Promise<string> {
  const latestUrl = `${stripTrailingSlashes(releaseBaseUrl)}/latest`;
  const res = await fetchFn(
    latestUrl,
    makeFetchInit({ redirect: "manual" }, signal),
  );
  const tag =
    extractTagFromUrl(res.headers.get("location")) ??
    (res.ok ? extractTagFromUrl(res.url) : null);
  if (tag) {
    return tag;
  }
  throw new UpdateError(
    `Could not resolve latest release tag from ${latestUrl} (status ${res.status}). No published release may exist yet.`,
  );
}

const defaultSmokeTestEffect = (
  stagedBinPath: string,
): Effect.Effect<
  string,
  UpdateError | UpdateCancelledError,
  ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const cmd = ChildProcess.make(stagedBinPath, ["--version"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const handle = yield* spawner.spawn(cmd);
      const [exitCode, stdout, stderr] = yield* Effect.all(
        [
          handle.exitCode,
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
        ],
        { concurrency: "unbounded" },
      );
      if (exitCode !== 0) {
        return yield* new UpdateError(
          `Staged binary smoke test failed (exit ${exitCode}): ${stderr.trim()}`,
        );
      }
      return stdout.trim();
    }),
  ).pipe(Effect.mapError(toUpdateError));

const extractTarGzBinaryEffect = (
  archivePath: string,
  archiveBytes: Uint8Array,
  stageDir: string,
): Effect.Effect<
  string,
  UpdateError | UpdateCancelledError,
  FileSystem.FileSystem | Path.Path
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(stageDir, { recursive: true });
    yield* Effect.tryPromise({
      try: async () => {
        const archive = new Bun.Archive(archiveBytes);
        await archive.extract(stageDir);
      },
      catch: (err) =>
        new UpdateError(
          `Failed to extract release archive "${archivePath}": ${err instanceof Error ? err.message : String(err)}`,
          { cause: err },
        ),
    });
    const candidate = path.join(stageDir, "devtools");
    const found = yield* fs.exists(candidate);
    if (!found) {
      return yield* new UpdateError(
        `Extracted archive at "${stageDir}" did not contain expected "devtools" binary.`,
      );
    }
    return candidate;
  }).pipe(Effect.mapError(toUpdateError));

function isLockContentionError(err: unknown): boolean {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String(err.code)
      : "";
  const msg = err instanceof Error ? err.message : String(err);
  return (
    code === "SQLITE_BUSY" ||
    code === "SQLITE_LOCKED" ||
    /database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(msg)
  );
}

function acquireUpdateLock(lockPath: string): () => void {
  const db = new Database(lockPath, { create: true });
  try {
    db.run("PRAGMA busy_timeout = 0;");
    db.run("PRAGMA locking_mode = EXCLUSIVE;");
    db.run("BEGIN EXCLUSIVE;");
  } catch (err) {
    db.close(true);
    if (isLockContentionError(err)) {
      throw new UpdateError(
        `Another devtools update is already in progress (lockfile: ${lockPath}).`,
        { cause: err },
      );
    }
    throw toUpdateError(err);
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      db.run("ROLLBACK;");
    } catch {
      // Lock transaction may already be inactive.
    }
    db.close(true);
  };
}

function checkAbortedEffect(
  signal: AbortSignal | undefined,
): Effect.Effect<void, UpdateCancelledError> {
  if (signal?.aborted) {
    return Effect.fail(new UpdateCancelledError("Update cancelled."));
  }
  return Effect.void;
}

function emitResult(
  result: UpdateCommandResult,
  options: UpdateCommandOptions,
  log: (chunk: string) => void,
  error: (chunk: string) => void,
  pc: ReturnType<typeof getColors>,
): void {
  if (options.json) {
    log(
      JSON.stringify(
        Schema.decodeUnknownSync(
          UpdateCommandResultSchema,
          STRICT_DECODE_OPTIONS,
        )(result),
        null,
        2,
      ),
    );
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

function fetchCheckedResponseEffect(
  fetchFn: NonNullable<UpdateCommandDeps["fetch"]>,
  url: string,
  label: string,
  signal: AbortSignal | undefined,
): Effect.Effect<Response, UpdateError | UpdateCancelledError> {
  return Effect.gen(function* () {
    const res = yield* Effect.tryPromise({
      try: () => fetchFn(url, makeFetchInit({}, signal)),
      catch: toUpdateError,
    });
    if (!res.ok) {
      return yield* new UpdateError(
        `Failed to download ${label} from ${url} (status ${res.status}).`,
      );
    }
    return res;
  });
}

const downloadAndSwapBinaryEffect = (params: {
  releaseBaseUrl: string;
  targetTag: string;
  targetVersion: string;
  assetName: string;
  resolvedExecPath: string;
  fetchFn: NonNullable<UpdateCommandDeps["fetch"]>;
  smokeTest: UpdateCommandDeps["smokeTest"];
  signal: AbortSignal | undefined;
}): Effect.Effect<
  void,
  UpdateError | UpdateCancelledError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const execDir = path.dirname(params.resolvedExecPath);
    const lockPath = path.join(execDir, ".devtools-update.lock");
    const archivePath = path.join(
      execDir,
      `.devtools-download-${process.pid}.tar.gz`,
    );
    const stageDir = path.join(execDir, `.devtools-stage-${process.pid}`);

    yield* Effect.acquireUseRelease(
      Effect.try({
        try: () => acquireUpdateLock(lockPath),
        catch: toUpdateError,
      }),
      () =>
        Effect.gen(function* () {
          const sumsUrl = `${params.releaseBaseUrl}/download/${params.targetTag}/SHA256SUMS.txt`;
          const sumsRes = yield* fetchCheckedResponseEffect(
            params.fetchFn,
            sumsUrl,
            "SHA256SUMS.txt",
            params.signal,
          );
          const sumsText = yield* Effect.tryPromise({
            try: () => sumsRes.text(),
            catch: toUpdateError,
          });
          const expectedSha = yield* Effect.try({
            try: () => parseSha256Sums(sumsText, params.assetName),
            catch: toUpdateError,
          });

          const archiveUrl = `${params.releaseBaseUrl}/download/${params.targetTag}/${params.assetName}`;
          const archiveRes = yield* fetchCheckedResponseEffect(
            params.fetchFn,
            archiveUrl,
            params.assetName,
            params.signal,
          );
          const archiveBytes = new Uint8Array(
            yield* Effect.tryPromise({
              try: () => archiveRes.arrayBuffer(),
              catch: toUpdateError,
            }),
          );
          const actualSha = (yield* Effect.tryPromise({
            try: () => computeSha256Hex(archiveBytes),
            catch: toUpdateError,
          })).toLowerCase();

          if (actualSha !== expectedSha) {
            return yield* new UpdateError(
              `SHA-256 verification failed for ${params.assetName}: expected ${expectedSha}, got ${actualSha}.`,
            );
          }

          yield* checkAbortedEffect(params.signal);
          yield* fs
            .writeFile(archivePath, archiveBytes)
            .pipe(Effect.mapError(toUpdateError));
          const stagedBin = yield* extractTarGzBinaryEffect(
            archivePath,
            archiveBytes,
            stageDir,
          );
          yield* fs
            .chmod(stagedBin, 0o755)
            .pipe(Effect.mapError(toUpdateError));

          yield* checkAbortedEffect(params.signal);
          const customSmokeTest = params.smokeTest;
          const smokeVersion = customSmokeTest
            ? yield* Effect.tryPromise({
                try: () => customSmokeTest(stagedBin),
                catch: toUpdateError,
              })
            : yield* defaultSmokeTestEffect(stagedBin);
          if (smokeVersion !== params.targetVersion) {
            return yield* new UpdateError(
              `Staged binary reported version "${smokeVersion}", expected "${params.targetVersion}".`,
            );
          }

          yield* checkAbortedEffect(params.signal);
          yield* fs
            .rename(stagedBin, params.resolvedExecPath)
            .pipe(Effect.mapError(toUpdateError));
          return undefined;
        }).pipe(
          Effect.ensuring(
            Effect.all([
              fs.remove(archivePath, { force: true }).pipe(Effect.ignore),
              fs
                .remove(stageDir, { recursive: true, force: true })
                .pipe(Effect.ignore),
            ]),
          ),
        ),
      (releaseLock) =>
        Effect.sync(() => {
          releaseLock();
        }),
    );
  });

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
  if (base.currentVersion === targetVersion && !options.force) {
    return buildUpdateResult(base, {
      status: "up_to_date",
      targetVersion,
      assetName,
      message: `devtools ${base.currentVersion} is already up to date.`,
    });
  }
  if (options.check) {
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
    pc: getColors({
      env,
      isTTY: deps.isTTY ?? false,
    }),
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
          err instanceof UpdateCancelledError || deps.signal?.aborted === true;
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
