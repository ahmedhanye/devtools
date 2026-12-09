import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  APP_VERSION,
  isPidAlive,
  UpdateCommandResultSchema,
  type EnvMap,
  type UpdateCommandResult,
} from "@devtools/core";
import type { Command } from "commander";
import { getColors, isStreamTTY } from "../../shared/terminal";
import { inspectBinaryOwnership } from "./ownership";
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
 *
 * @param platform - Node/Bun platform identifier (defaults to `process.platform`).
 * @param arch - CPU architecture identifier (defaults to `process.arch`).
 * @returns Release archive filename (for example, `devtools-linux-x64.tar.gz`).
 * @throws {@link Error} When the platform or architecture is unsupported.
 */
export function resolveReleaseAssetName(
  platform: string = process.platform,
  arch: string = process.arch,
): string {
  const osPart =
    platform === "linux" ? "linux" : platform === "darwin" ? "darwin" : null;
  const archPart = arch === "x64" ? "x64" : arch === "arm64" ? "arm64" : null;

  if (!osPart || !archPart) {
    throw new Error(
      `Unsupported platform for self-update: ${platform}/${arch}. Supported targets: linux-x64, linux-arm64, darwin-x64, darwin-arm64.`,
    );
  }

  return `devtools-${osPart}-${archPart}.tar.gz`;
}

/**
 * Extracts the expected lowercase SHA-256 hex digest for an asset from `SHA256SUMS.txt`.
 *
 * @param content - Raw `SHA256SUMS.txt` file contents.
 * @param assetName - Target release archive filename to match.
 * @returns Lowercase 64-character SHA-256 hex digest.
 * @throws {@link Error} When no matching checksum entry is found.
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
  throw new Error(`Checksum for "${assetName}" not found in SHA256SUMS.txt.`);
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

async function resolveLatestReleaseTag(
  releaseBaseUrl: string,
  fetchFn: NonNullable<UpdateCommandDeps["fetch"]>,
  signal?: AbortSignal,
): Promise<string> {
  const latestUrl = `${stripTrailingSlashes(releaseBaseUrl)}/latest`;
  const res = await fetchFn(latestUrl, { redirect: "manual", signal });
  const tag =
    extractTagFromUrl(res.headers.get("location")) ??
    (res.ok ? extractTagFromUrl(res.url) : null);
  if (tag) {
    return tag;
  }
  throw new Error(
    `Could not resolve latest release tag from ${latestUrl} (status ${res.status}). No published release may exist yet.`,
  );
}

async function defaultSmokeTest(stagedBinPath: string): Promise<string> {
  const proc = Bun.spawn([stagedBinPath, "--version"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const exitCode = await proc.exited;
  const stdout = await Bun.readableStreamToText(proc.stdout);
  const stderr = await Bun.readableStreamToText(proc.stderr);
  if (exitCode !== 0) {
    throw new Error(
      `Staged binary smoke test failed (exit ${exitCode}): ${stderr.trim()}`,
    );
  }
  return stdout.trim();
}

async function extractTarGzBinary(
  archivePath: string,
  stageDir: string,
): Promise<string> {
  mkdirSync(stageDir, { recursive: true });
  const proc = Bun.spawn(["tar", "-xzf", archivePath, "-C", stageDir], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stderr).text(),
  ]);
  if (exitCode !== 0) {
    throw new Error(
      `Failed to extract release archive (exit ${exitCode}): ${stderr.trim()}`,
    );
  }
  const candidate = join(stageDir, "devtools");
  if (!existsSync(candidate)) {
    throw new Error(
      `Extracted archive at "${stageDir}" did not contain expected "devtools" binary.`,
    );
  }
  return candidate;
}

function publishUpdateLock(lockPath: string): void {
  const tmpLock = `${lockPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmpLock, `${process.pid}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  try {
    linkSync(tmpLock, lockPath);
  } finally {
    rmSync(tmpLock, { force: true });
  }
}

function removeStaleLockIfUnchanged(lockPath: string): void {
  let beforeIno: number;
  let beforeDev: number;
  let existingPid: number;
  try {
    const before = statSync(lockPath);
    beforeIno = before.ino;
    beforeDev = before.dev;
    existingPid = Number.parseInt(readFileSync(lockPath, "utf8").trim(), 10);
  } catch {
    return;
  }
  if (isPidAlive(existingPid)) {
    throw new Error(
      `Another devtools update is already in progress (lockfile: ${lockPath}).`,
    );
  }
  try {
    const after = statSync(lockPath);
    if (after.ino === beforeIno && after.dev === beforeDev) {
      rmSync(lockPath, { force: true });
    }
  } catch {
    // Lock already disappeared concurrently.
  }
}

function acquireUpdateLock(lockPath: string): () => void {
  try {
    publishUpdateLock(lockPath);
  } catch (err) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String(err.code)
        : "";
    if (code !== "EEXIST") {
      throw err;
    }
    removeStaleLockIfUnchanged(lockPath);
    publishUpdateLock(lockPath);
  }

  return () => {
    try {
      const ownerPid = readFileSync(lockPath, "utf8").trim();
      if (ownerPid === String(process.pid)) {
        rmSync(lockPath, { force: true });
      }
    } catch {
      // Lock already removed or unreadable.
    }
  };
}

function emitResult(
  result: UpdateCommandResult,
  options: UpdateCommandOptions,
  log: (chunk: string) => void,
  error: (chunk: string) => void,
  pc: ReturnType<typeof getColors>,
): void {
  if (options.json) {
    log(JSON.stringify(UpdateCommandResultSchema.parse(result), null, 2));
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

async function downloadAndSwapBinary(params: {
  releaseBaseUrl: string;
  targetTag: string;
  targetVersion: string;
  assetName: string;
  resolvedExecPath: string;
  fetchFn: NonNullable<UpdateCommandDeps["fetch"]>;
  smokeTest: (stagedBinaryPath: string) => Promise<string>;
  signal?: AbortSignal;
}): Promise<void> {
  const execDir = dirname(params.resolvedExecPath);
  const lockPath = join(execDir, ".devtools-update.lock");
  const releaseLock = acquireUpdateLock(lockPath);
  const archivePath = join(execDir, `.devtools-download-${process.pid}.tar.gz`);
  const stageDir = join(execDir, `.devtools-stage-${process.pid}`);

  try {
    const sumsUrl = `${params.releaseBaseUrl}/download/${params.targetTag}/SHA256SUMS.txt`;
    const sumsRes = await params.fetchFn(sumsUrl, { signal: params.signal });
    if (!sumsRes.ok) {
      throw new Error(
        `Failed to download SHA256SUMS.txt from ${sumsUrl} (status ${sumsRes.status}).`,
      );
    }
    const expectedSha = parseSha256Sums(await sumsRes.text(), params.assetName);

    const archiveUrl = `${params.releaseBaseUrl}/download/${params.targetTag}/${params.assetName}`;
    const archiveRes = await params.fetchFn(archiveUrl, {
      signal: params.signal,
    });
    if (!archiveRes.ok) {
      throw new Error(
        `Failed to download ${params.assetName} from ${archiveUrl} (status ${archiveRes.status}).`,
      );
    }
    const archiveBytes = new Uint8Array(await archiveRes.arrayBuffer());
    const actualSha = createHash("sha256")
      .update(archiveBytes)
      .digest("hex")
      .toLowerCase();

    if (actualSha !== expectedSha) {
      throw new Error(
        `SHA-256 verification failed for ${params.assetName}: expected ${expectedSha}, got ${actualSha}.`,
      );
    }

    writeFileSync(archivePath, archiveBytes);
    const stagedBin = await extractTarGzBinary(archivePath, stageDir);
    chmodSync(stagedBin, 0o755);

    const smokeVersion = await params.smokeTest(stagedBin);
    if (smokeVersion !== params.targetVersion) {
      throw new Error(
        `Staged binary reported version "${smokeVersion}", expected "${params.targetVersion}".`,
      );
    }

    renameSync(stagedBin, params.resolvedExecPath);
  } finally {
    rmSync(archivePath, { force: true });
    rmSync(stageDir, { recursive: true, force: true });
    releaseLock();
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

async function executeUpdateFlow(params: {
  options: UpdateCommandOptions;
  deps?: UpdateCommandDeps;
  base: {
    currentVersion: string;
    execPath: string;
    daemonRunning: boolean;
    warnings: string[];
  };
  releaseBaseUrl: string;
  fetchFn: NonNullable<UpdateCommandDeps["fetch"]>;
}): Promise<UpdateCommandResult> {
  const { options, deps, base, releaseBaseUrl, fetchFn } = params;
  const assetName = resolveReleaseAssetName(deps?.platform, deps?.arch);
  const targetTag = await resolveLatestReleaseTag(
    releaseBaseUrl,
    fetchFn,
    deps?.signal,
  );
  const targetVersion = targetTag.replace(/^v/, "");

  const early = checkVersionStatus(base, targetVersion, assetName, options);
  if (early) {
    return early;
  }

  await downloadAndSwapBinary({
    releaseBaseUrl,
    targetTag,
    targetVersion,
    assetName,
    resolvedExecPath: base.execPath,
    fetchFn,
    smokeTest: deps?.smokeTest ?? defaultSmokeTest,
    signal: deps?.signal,
  });

  if (base.daemonRunning) {
    base.warnings.push(
      "A running `devtools web` daemon was detected. Restart `devtools web` to use the updated binary.",
    );
  }

  return buildUpdateResult(base, {
    status: "updated",
    targetVersion,
    assetName,
    updated: true,
    message: `Updated devtools from ${base.currentVersion} to ${targetVersion}.`,
  });
}

function resolveReleaseBaseUrl(
  deps?: UpdateCommandDeps,
  env: EnvMap = process.env,
): string {
  const raw =
    deps?.releaseBaseUrl ??
    env.DEVTOOLS_RELEASE_BASE_URL ??
    DEFAULT_RELEASE_BASE_URL;
  return stripTrailingSlashes(raw);
}

function resolveIoPorts(env: EnvMap, deps?: UpdateCommandDeps) {
  return {
    log: deps?.log ?? console.log,
    error: deps?.error ?? console.error,
    exit: deps?.exit ?? ((code: number) => process.exit(code)),
    pc: getColors({
      env,
      isTTY: deps?.isTTY ?? isStreamTTY(process.stderr),
    }),
  };
}

function resolveUpdateContext(
  options: UpdateCommandOptions,
  deps?: UpdateCommandDeps,
) {
  const env = options.env ?? deps?.env ?? process.env;
  return {
    ...resolveIoPorts(env, deps),
    env,
    currentVersion: deps?.currentVersion ?? APP_VERSION,
    fetchFn: deps?.fetch ?? globalThis.fetch,
    releaseBaseUrl: resolveReleaseBaseUrl(deps, env),
  };
}

function handleUpdateFailure(
  err: unknown,
  base: {
    currentVersion: string;
    execPath: string;
    daemonRunning: boolean;
    warnings: string[];
  },
  options: UpdateCommandOptions,
  ctx: ReturnType<typeof resolveUpdateContext>,
  signal?: AbortSignal,
): UpdateCommandResult {
  const aborted =
    (err instanceof Error && err.name === "AbortError") ||
    signal?.aborted === true;
  const failed = buildUpdateResult(base, {
    status: "error",
    message: aborted
      ? "Update cancelled."
      : err instanceof Error
        ? err.message
        : String(err),
  });
  if (!aborted) {
    emitResult(failed, options, ctx.log, ctx.error, ctx.pc);
  }
  ctx.exit(aborted ? 130 : 1);
  return failed;
}

/**
 * Executes `devtools update` with 4-tier ownership guards, SHA-256 verification,
 * same-directory staging, `--version` smoke testing, and atomic binary replacement.
 */
export async function runUpdateCommand(
  options: UpdateCommandOptions = {},
  deps?: UpdateCommandDeps,
): Promise<UpdateCommandResult> {
  const ctx = resolveUpdateContext(options, deps);
  const daemonRunning = await (deps?.checkLiveDaemon ?? (() => false))(ctx.env);
  const ownership = inspectBinaryOwnership({
    force: options.force,
    deps: deps?.ownership,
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
    ctx.exit(1);
    return blocked;
  }

  try {
    const result = await executeUpdateFlow({
      options,
      deps,
      base,
      releaseBaseUrl: ctx.releaseBaseUrl,
      fetchFn: ctx.fetchFn,
    });
    emitResult(result, options, ctx.log, ctx.error, ctx.pc);
    return result;
  } catch (err) {
    return handleUpdateFailure(err, base, options, ctx, deps?.signal);
  }
}

const UPDATE_CLI_FLAGS: ReadonlyArray<readonly [string, string]> = [
  ["--check", "Check for available updates without installing"],
  [
    "--force",
    "Force update even if already up to date or managed by mise/asdf/rtx/aqua",
  ],
  ["--json", "Emit machine-readable JSON output"],
];

/**
 * Registers the `devtools update` subcommand on the root Commander program.
 */
export function registerUpdateCommand(
  program: Command,
  deps?: UpdateCommandDeps,
): Command {
  const cmd = program
    .command("update")
    .description("Update the standalone devtools binary to the latest release");
  for (const [flags, description] of UPDATE_CLI_FLAGS) {
    cmd.option(flags, description);
  }
  return cmd.action(async (options: UpdateCommandOptions) => {
    const mergedOptions =
      deps?.env && !options.env ? { ...options, env: deps.env } : options;
    await runUpdateCommand(mergedOptions, deps);
  });
}
