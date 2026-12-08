import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { isPidAlive, type EnvMap } from "@devtools/core";
import { resolveDatabaseTargetPath } from "./config";

export { isPidAlive };

/**
 * Parsed Daemon PID record stored while `devtools web` is running.
 */
export interface DaemonPidRecord {
  pid: number;
  port: number;
  hostname: string;
  startedAt: string;
}

function isPositiveInt(val: unknown): val is number {
  return typeof val === "number" && Number.isInteger(val) && val > 0;
}

function isNonNegativeInt(val: unknown): val is number {
  return typeof val === "number" && Number.isInteger(val) && val >= 0;
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === "string" && val.length > 0;
}

function parseDaemonPidRecord(raw: unknown): DaemonPidRecord | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const pid = Reflect.get(raw, "pid");
  const port = Reflect.get(raw, "port");
  const hostname = Reflect.get(raw, "hostname");
  const startedAt = Reflect.get(raw, "startedAt");
  if (
    !isPositiveInt(pid) ||
    !isNonNegativeInt(port) ||
    !isNonEmptyString(hostname) ||
    !isNonEmptyString(startedAt)
  ) {
    return null;
  }
  return { pid, port, hostname, startedAt };
}

/**
 * Options for resolving the `daemon.json` PID file path.
 */
export interface ResolveDaemonPidPathOptions {
  /** Explicit database path used to derive sibling `daemon.json`. */
  dbPath?: string;
  /** Isolated environment map overriding `process.env`. */
  env?: EnvMap;
  /** Optional working directory getter seam. */
  cwd?: () => string;
  /** Optional standalone runtime seam. */
  isStandalone?: boolean;
}

/**
 * Resolves the `daemon.json` path adjacent to the target SQLite database, or `null` for `:memory:`.
 *
 * @param options - Optional database path and environment seams.
 * @returns Absolute path to `daemon.json`, or `null` when running in-memory.
 */
export function resolveDaemonPidPath(
  options: ResolveDaemonPidPathOptions = {},
): string | null {
  const targetDbPath =
    options.dbPath ??
    resolveDatabaseTargetPath({
      env: options.env,
      cwd: options.cwd,
      isStandalone: options.isStandalone,
    });
  if (targetDbPath === ":memory:") {
    return null;
  }
  return join(dirname(targetDbPath), "daemon.json");
}

/**
 * Reads and validates the active Daemon PID record, cleaning up stale records if the PID is dead.
 *
 * @param pidFilePath - Path to `daemon.json` (or `null` for `:memory:`).
 * @param checkAlive - Optional liveness probe seam for testing.
 * @returns Active {@link DaemonPidRecord}, or `null` when absent, invalid, or stale.
 */
export function readLiveDaemonInfo(
  pidFilePath: string | null,
  checkAlive: (pid: number) => boolean = isPidAlive,
): DaemonPidRecord | null {
  if (!pidFilePath || !existsSync(pidFilePath)) {
    return null;
  }
  try {
    const raw = JSON.parse(readFileSync(pidFilePath, "utf8")) as unknown;
    const parsed = parseDaemonPidRecord(raw);
    if (!parsed) {
      return null;
    }
    if (!checkAlive(parsed.pid)) {
      rmSync(pidFilePath, { force: true });
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Writes the current Daemon PID record atomically to `daemon.json`.
 *
 * @param pidFilePath - Target `daemon.json` path (no-op when `null`).
 * @param record - Daemon PID metadata to persist.
 */
export function writeDaemonInfo(
  pidFilePath: string | null,
  record: DaemonPidRecord,
): void {
  if (!pidFilePath) {
    return;
  }
  mkdirSync(dirname(pidFilePath), { recursive: true });
  writeFileSync(pidFilePath, `${JSON.stringify(record, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

/**
 * Removes `daemon.json` on Daemon teardown if it belongs to `ownerPid` (defaults to `process.pid`).
 *
 * @param pidFilePath - Target `daemon.json` path (no-op when `null`).
 * @param ownerPid - Expected PID owner to avoid deleting a newer Daemon's record.
 */
export function removeDaemonInfo(
  pidFilePath: string | null,
  ownerPid: number = process.pid,
): void {
  if (!pidFilePath || !existsSync(pidFilePath)) {
    return;
  }
  try {
    const raw = JSON.parse(readFileSync(pidFilePath, "utf8")) as unknown;
    const parsed = parseDaemonPidRecord(raw);
    if (!parsed || parsed.pid === ownerPid) {
      rmSync(pidFilePath, { force: true });
    }
  } catch {
    rmSync(pidFilePath, { force: true });
  }
}
