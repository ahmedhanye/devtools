import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import path from "node:path";

const SECURITY_SOURCE_PATTERN =
  /^(apps|packages|site)\/.*\.(ts|tsx|js|jsx|mjs|cjs)$/;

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

function collectUntrackedFiles(
  gitCommand: (args: string[]) => GitCommandResult,
): string[] {
  const status = gitCommand(["status", "--porcelain", "--untracked-files=all"]);
  if (status.status !== 0 || !status.stdout.trim()) {
    return [];
  }
  const files: string[] = [];
  for (const rawLine of status.stdout.split("\n")) {
    const line = rawLine.trim();
    if (!line.startsWith("?? ")) continue;
    let filePath = line.slice(3).trim();
    if (filePath.startsWith('"') && filePath.endsWith('"')) {
      filePath = filePath.slice(1, -1);
    }
    files.push(filePath);
  }
  return files;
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

  const diff = gitCommand(["diff", "--name-only", diffTarget]);
  if (diff.status !== 0) {
    error(
      `Error: Could not diff against "${diffTarget}": ${diff.stderr || diff.stdout || "unknown error"}`,
    );
    return 1;
  }

  const changedFiles = diff.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const untrackedFiles = collectUntrackedFiles(gitCommand);
  const allCandidates = [...changedFiles, ...untrackedFiles];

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
