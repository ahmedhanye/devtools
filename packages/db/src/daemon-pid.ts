import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { isPidAlive, type EnvMap } from "@devtools/core";
import { canonicalizeExistingPath, resolveDatabaseTargetPath } from "./config";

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
 * Options for resolving the `daemons/` registration directory path.
 */
export interface ResolveDaemonPidPathOptions {
  /** Explicit database path used to derive sibling `daemons/`. */
  dbPath?: string;
  /** Isolated environment map overriding `process.env`. */
  env?: EnvMap;
  /** Optional working directory getter seam. */
  cwd?: () => string;
  /** Optional standalone runtime seam. */
  isStandalone?: boolean;
}

/**
 * Resolves the `daemons/` registration directory adjacent to the target SQLite database, or `null` for `:memory:`.
 *
 * @param options - Optional database path and environment seams.
 * @returns Absolute path to `daemons/`, or `null` when running in-memory.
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
  const resolvedDbPath = canonicalizeExistingPath(targetDbPath);
  return join(dirname(resolvedDbPath), "daemons");
}

function readDaemonRecordFile(filePath: string): DaemonPidRecord | null {
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
    return parseDaemonPidRecord(raw);
  } catch {
    return null;
  }
}

/**
 * Lists all active Daemon PID records in `daemonsDir`, cleaning up only dead entries.
 *
 * @param daemonsDir - Path to `daemons/` (or `null` for `:memory:`).
 * @param checkAlive - Optional liveness probe seam for testing.
 * @returns Active {@link DaemonPidRecord} list.
 */
export function listLiveDaemons(
  daemonsDir: string | null,
  checkAlive: (pid: number) => boolean = isPidAlive,
): DaemonPidRecord[] {
  if (!daemonsDir || !existsSync(daemonsDir)) {
    return [];
  }
  const live: DaemonPidRecord[] = [];
  for (const entry of readdirSync(daemonsDir)) {
    if (!entry.endsWith(".json")) {
      continue;
    }
    const entryPath = join(daemonsDir, entry);
    const parsed = readDaemonRecordFile(entryPath);
    if (!parsed) {
      continue;
    }
    if (!checkAlive(parsed.pid)) {
      rmSync(entryPath, { force: true });
      continue;
    }
    live.push(parsed);
  }
  return live;
}

/**
 * Reads and validates an active Daemon PID record, cleaning up stale records if their PID is dead.
 *
 * @param daemonsDir - Path to `daemons/` (or `null` for `:memory:`).
 * @param checkAlive - Optional liveness probe seam for testing.
 * @returns First active {@link DaemonPidRecord}, or `null` when none are running.
 */
export function readLiveDaemonInfo(
  daemonsDir: string | null,
  checkAlive: (pid: number) => boolean = isPidAlive,
): DaemonPidRecord | null {
  return listLiveDaemons(daemonsDir, checkAlive)[0] ?? null;
}

/**
 * Writes the current Daemon PID record atomically (`tmp` + `renameSync`) into `daemons/`.
 *
 * @param daemonsDir - Target `daemons/` directory path (no-op when `null`).
 * @param record - Daemon PID metadata to persist.
 * @returns Path to the created instance registration file, or `null` when `daemonsDir` is `null`.
 */
export function writeDaemonInfo(
  daemonsDir: string | null,
  record: DaemonPidRecord,
): string | null {
  if (!daemonsDir) {
    return null;
  }
  mkdirSync(daemonsDir, { recursive: true, mode: 0o700 });
  const id = randomUUID().slice(0, 8);
  const tmpPath = join(daemonsDir, `.tmp-${record.pid}-${id}`);
  const instancePath = join(daemonsDir, `${record.pid}-${id}.json`);
  try {
    writeFileSync(tmpPath, `${JSON.stringify(record, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    renameSync(tmpPath, instancePath);
    return instancePath;
  } catch (error) {
    rmSync(tmpPath, { force: true });
    throw error;
  }
}

function removeIfOwnedOrCorrupt(filePath: string, ownerPid: number): void {
  const parsed = readDaemonRecordFile(filePath);
  if (!parsed || parsed.pid === ownerPid) {
    rmSync(filePath, { force: true });
  }
}

/**
 * Removes a Daemon registration file (or matching entries in `daemons/`) on teardown
 * if owned by `ownerPid` (defaults to `process.pid`).
 *
 * @param targetPath - Instance file path or `daemons/` directory path (no-op when `null`).
 * @param ownerPid - Expected PID owner to avoid deleting another Daemon's record.
 */
export function removeDaemonInfo(
  targetPath: string | null,
  ownerPid: number = process.pid,
): void {
  if (!targetPath || !existsSync(targetPath)) {
    return;
  }
  try {
    const stats = statSync(targetPath);
    if (stats.isDirectory()) {
      for (const entry of readdirSync(targetPath)) {
        if (entry.endsWith(".json")) {
          removeIfOwnedOrCorrupt(join(targetPath, entry), ownerPid);
        }
      }
      return;
    }
    removeIfOwnedOrCorrupt(targetPath, ownerPid);
  } catch {
    // File or directory disappeared concurrently during teardown.
  }
}
