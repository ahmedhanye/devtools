import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import path from "node:path";

const SECURITY_SOURCE_PATTERN =
  /^(apps|packages|site)\/.*\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/s;

export interface GitCommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export type SpawnSyncFn = (
  command: string,
  args: readonly string[],
  options: SpawnSyncOptions,
) => { status: number | null; stdout?: unknown; stderr?: unknown };

export interface VerifySecurityDiffOptions {
  baseRef?: string;
  spawn?: SpawnSyncFn;
  gitCommand?: (args: string[]) => GitCommandResult;
  runFallow?: (baseRef: string) => number;
  log?: (message: string) => void;
  error?: (message: string) => void;
}

/**
 * Returns true if the repository-relative path is a JS/TS source file under apps/, packages/, or site/.
 */
export function isSecurityScannedSourceFile(filePath: string): boolean {
  const normalized = filePath.replaceAll("\\", "/");
  return SECURITY_SOURCE_PATTERN.test(normalized);
}

/**
 * Executes a git command synchronously and returns normalized status and text streams.
 */
export function defaultGitCommand(
  args: string[],
  spawn: SpawnSyncFn = spawnSync,
): GitCommandResult {
  const res = spawn("git", args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: res.status,
    stdout: typeof res.stdout === "string" ? res.stdout : "",
    stderr: typeof res.stderr === "string" ? res.stderr : "",
  };
}

/**
 * Runs the local fallow binary for security diff checking without bunx or update-check overhead.
 */
export function defaultRunFallow(
  baseRef: string,
  spawn: SpawnSyncFn = spawnSync,
): number {
  const fallowBin = path.resolve(process.cwd(), "node_modules/.bin/fallow");
  const res = spawn(
    fallowBin,
    [
      "security",
      "--gate",
      "new",
      "--changed-since",
      baseRef,
      "--workspace",
      "apps/*,packages/*,site",
    ],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        FALLOW_UPDATE_CHECK: "off",
        FALLOW_TELEMETRY_DISABLED: "1",
      },
    },
  );
  return res.status ?? 1;
}

type UntrackedFilesResult =
  | { ok: true; files: string[] }
  | { ok: false; error: string };

function collectUntrackedFiles(
  gitCommand: (args: string[]) => GitCommandResult,
): UntrackedFilesResult {
  const status = gitCommand([
    "status",
    "--porcelain",
    "-z",
    "--untracked-files=all",
  ]);
  if (status.status !== 0) {
    return {
      ok: false,
      error: status.stderr || status.stdout || "unknown error",
    };
  }
  if (!status.stdout) {
    return { ok: true, files: [] };
  }
  const files: string[] = [];
  for (const entry of status.stdout.split("\0")) {
    if (!entry.startsWith("?? ")) continue;
    files.push(entry.slice(3));
  }
  return { ok: true, files };
}

/**
 * Runs `fallow security --gate new` only when JS/TS files under apps/, packages/, or site/ changed.
 */
export function verifySecurityDiff(
  options: VerifySecurityDiffOptions = {},
): number {
  const baseRef = options.baseRef || "origin/main";
  const spawn = options.spawn ?? spawnSync;
  const gitCommand =
    options.gitCommand ?? ((args) => defaultGitCommand(args, spawn));
  const runFallow =
    options.runFallow ?? ((targetBase) => defaultRunFallow(targetBase, spawn));
  const log = options.log ?? console.log;
  const error = options.error ?? console.error;

  const mb = gitCommand(["merge-base", baseRef, "HEAD"]);
  const diffTarget =
    mb.status === 0 && mb.stdout.trim() ? mb.stdout.trim() : baseRef;

  const diff = gitCommand(["diff", "--name-only", "-z", diffTarget]);
  if (diff.status !== 0) {
    error(
      `Error: Could not diff against "${diffTarget}": ${diff.stderr || diff.stdout || "unknown error"}`,
    );
    return 1;
  }

  const changedFiles = diff.stdout.split("\0").filter(Boolean);
  const untrackedResult = collectUntrackedFiles(gitCommand);
  if (!untrackedResult.ok) {
    error(`Error: Could not list untracked files: ${untrackedResult.error}`);
    return 1;
  }
  const allCandidates = [...changedFiles, ...untrackedResult.files];

  if (!allCandidates.some(isSecurityScannedSourceFile)) {
    log(
      "Security gate: SKIPPED (no JS/TS source files changed under apps/, packages/, or site/).",
    );
    return 0;
  }

  return runFallow(baseRef);
}

/**
 * CLI entry point reading BASE_REF from environment.
 */
export function runCli(
  options: Omit<VerifySecurityDiffOptions, "baseRef"> = {},
): number {
  return verifySecurityDiff({
    ...options,
    baseRef: process.env.BASE_REF || "origin/main",
  });
}

if (import.meta.main) process.exit(runCli());
