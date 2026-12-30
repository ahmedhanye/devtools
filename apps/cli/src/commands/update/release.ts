import { Database } from "bun:sqlite";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { UpdateCancelledError, UpdateError } from "./errors";
import type { UpdateCommandDeps } from "./types";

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
    throw new UpdateError({
      message: `Unsupported platform for self-update: ${platform}/${arch}. Supported targets: linux-x64, linux-arm64, darwin-x64, darwin-arm64.`,
    });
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
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    const hash = match?.[1];
    if (
      hash !== undefined &&
      hash.length > 0 &&
      match?.[2]?.trim() === assetName
    ) {
      return hash.toLowerCase();
    }
  }
  throw new UpdateError({
    message: `Checksum for "${assetName}" not found in SHA256SUMS.txt.`,
  });
}

export function stripTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") {
    end -= 1;
  }
  return url.slice(0, end);
}

export function toUpdateError(
  err: unknown,
): UpdateError | UpdateCancelledError {
  if (Schema.is(UpdateError)(err) || Schema.is(UpdateCancelledError)(err)) {
    return err;
  }
  if (err instanceof Error && err.name === "AbortError") {
    return new UpdateCancelledError({ message: err.message, cause: err });
  }
  return new UpdateError({
    message: err instanceof Error ? err.message : String(err),
    cause: err,
  });
}

function extractTagFromUrl(rawUrl: string | null): string | null {
  const match = rawUrl?.match(/\/tag\/([^/?#]+)/);
  return match?.[1] ?? null;
}

function makeFetchInit(
  extra: RequestInit,
  signal: AbortSignal | undefined,
): RequestInit {
  return signal !== undefined ? { ...extra, signal } : extra;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const digestInput = new Uint8Array(bytes.byteLength);
  digestInput.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", digestInput);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function resolveLatestReleaseTag(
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
  if (tag !== null && tag.length > 0) {
    return tag;
  }
  throw new UpdateError({
    message: `Could not resolve latest release tag from ${latestUrl} (status ${res.status}). No published release may exist yet.`,
  });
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
      return yield* new UpdateError({
        message: `Failed to download ${label} from ${url} (status ${res.status}).`,
      });
    }
    return res;
  });
}

function checkAbortedEffect(
  signal: AbortSignal | undefined,
): Effect.Effect<void, UpdateCancelledError> {
  if (signal?.aborted === true) {
    return Effect.fail(
      new UpdateCancelledError({ message: "Update cancelled." }),
    );
  }
  return Effect.void;
}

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
      throw new UpdateError({
        message: `Another devtools update is already in progress (lockfile: ${lockPath}).`,
        cause: err,
      });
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
        return yield* new UpdateError({
          message: `Staged binary smoke test failed (exit ${exitCode}): ${stderr.trim()}`,
        });
      }
      return stdout.trim();
    }),
  ).pipe(Effect.mapError(toUpdateError));

const extractTarGzBinaryEffect = (
  archiveLabel: string,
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
        new UpdateError({
          message: `Failed to extract release archive "${archiveLabel}": ${err instanceof Error ? err.message : String(err)}`,
          cause: err,
        }),
    });
    const candidate = path.join(stageDir, "devtools");
    if (!(yield* fs.exists(candidate))) {
      return yield* new UpdateError({
        message: `Extracted archive at "${stageDir}" did not contain expected "devtools" binary.`,
      });
    }
    return candidate;
  }).pipe(Effect.mapError(toUpdateError));

export const downloadAndSwapBinaryEffect = (params: {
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
            return yield* new UpdateError({
              message: `SHA-256 verification failed for ${params.assetName}: expected ${expectedSha}, got ${actualSha}.`,
            });
          }

          yield* checkAbortedEffect(params.signal);
          const stagedBin = yield* extractTarGzBinaryEffect(
            params.assetName,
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
            return yield* new UpdateError({
              message: `Staged binary reported version "${smokeVersion}", expected "${params.targetVersion}".`,
            });
          }

          yield* checkAbortedEffect(params.signal);
          yield* fs
            .rename(stagedBin, params.resolvedExecPath)
            .pipe(Effect.mapError(toUpdateError));
          return undefined;
        }).pipe(
          Effect.ensuring(
            fs
              .remove(stageDir, { recursive: true, force: true })
              .pipe(Effect.ignore),
          ),
        ),
      (releaseLock) =>
        Effect.sync(() => {
          releaseLock();
        }),
    );
  });
