import {
  IsoDateTimeStringSchema,
  STRICT_DECODE_OPTIONS,
  ValidPortSchema,
  isPidAlive,
  type EnvMap,
} from "@devtools/core";
import { SecureRandom } from "effect/crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import {
  canonicalizeExistingPath,
  fsExistsSafe,
  fsRemoveSafe,
  resolveDatabaseTargetPathEffect,
} from "./config";

export { isPidAlive };

/**
 * Effect Schema validating persisted Daemon PID registration records.
 */
export const DaemonPidRecordSchema = Schema.Struct({
  pid: Schema.Int.check(Schema.isGreaterThan(0)),
  port: ValidPortSchema,
  hostname: Schema.String.check(Schema.isMinLength(1)),
  startedAt: IsoDateTimeStringSchema,
});

/**
 * Parsed Daemon PID record stored while `devtools web` is running.
 */
export type DaemonPidRecord = typeof DaemonPidRecordSchema.Type;

const DaemonPidJsonSchema = Schema.fromJsonString(DaemonPidRecordSchema);

const decodeDaemonPidJson: (
  input: string,
) => Effect.Effect<DaemonPidRecord, Schema.SchemaError> = Schema.decodeEffect(
  DaemonPidJsonSchema,
  STRICT_DECODE_OPTIONS,
);

const encodeDaemonPidJson: (
  input: DaemonPidRecord,
) => Effect.Effect<string, Schema.SchemaError> =
  Schema.encodeEffect(DaemonPidJsonSchema);

/**
 * Options for resolving the `daemons/` registration directory path.
 */
export interface ResolveDaemonPidPathOptions {
  /** Explicit database path used to derive sibling `daemons/`. */
  dbPath?: string;
  /** Explicit environment map (defaults to `{}`; never reads `process.env`). */
  env?: EnvMap;
  /** Optional working directory getter seam. */
  cwd?: () => string;
  /** Optional standalone runtime seam. */
  isStandalone?: boolean;
}

/**
 * Resolves the `daemons/` registration directory adjacent to the target SQLite database,
 * or `null` for `:memory:`.
 */
export const resolveDaemonPidPath = Effect.fn("db.resolveDaemonPidPath")(
  function* (options: ResolveDaemonPidPathOptions = {}) {
    const targetDbPath =
      options.dbPath ??
      (yield* resolveDatabaseTargetPathEffect({
        env: options.env,
        cwd: options.cwd,
        isStandalone: options.isStandalone,
      }));
    if (targetDbPath === ":memory:") {
      return null;
    }
    const path = yield* Path.Path;
    const resolvedDbPath = yield* canonicalizeExistingPath(targetDbPath);
    return path.join(path.dirname(resolvedDbPath), "daemons");
  },
);

const readDaemonRecordFile = Effect.fnUntraced(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const content = yield* fs
    .readFileString(filePath, "utf8")
    .pipe(Effect.catch(() => Effect.succeed<string | null>(null)));
  if (content === null) {
    return null;
  }
  return yield* decodeDaemonPidJson(content).pipe(
    Effect.catch(() => Effect.succeed<DaemonPidRecord | null>(null)),
  );
});

/**
 * Lists all active Daemon PID records in `daemonsDir`, cleaning up only dead entries.
 */
export const listLiveDaemons = Effect.fn("db.listLiveDaemons")(function* (
  daemonsDir: string | null,
  checkAlive: (pid: number) => boolean = isPidAlive,
) {
  if (daemonsDir === null || daemonsDir.length === 0) {
    return [] as DaemonPidRecord[];
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!(yield* fsExistsSafe(daemonsDir))) {
    return [] as DaemonPidRecord[];
  }
  const entries = yield* fs
    .readDirectory(daemonsDir)
    .pipe(Effect.catch(() => Effect.succeed([] as string[])));
  const live: DaemonPidRecord[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json")) {
      continue;
    }
    const entryPath = path.join(daemonsDir, entry);
    const parsed = yield* readDaemonRecordFile(entryPath);
    if (!parsed) {
      continue;
    }
    if (!checkAlive(parsed.pid)) {
      yield* fsRemoveSafe(entryPath);
      continue;
    }
    live.push(parsed);
  }
  return live;
});

/**
 * Reads and validates an active Daemon PID record, cleaning up stale records if their PID is dead.
 */
export const readLiveDaemonInfo = Effect.fn("db.readLiveDaemonInfo")(function* (
  daemonsDir: string | null,
  checkAlive: (pid: number) => boolean = isPidAlive,
) {
  const live = yield* listLiveDaemons(daemonsDir, checkAlive);
  return live[0] ?? null;
});

/**
 * Writes the current Daemon PID record atomically (`tmp` + `rename`) into `daemons/`.
 */
export const writeDaemonInfo = Effect.fn("db.writeDaemonInfo")(function* (
  daemonsDir: string | null,
  record: DaemonPidRecord,
) {
  if (daemonsDir === null || daemonsDir.length === 0) {
    return null;
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(daemonsDir, { recursive: true, mode: 0o700 });
  const id = SecureRandom.uuidV4Unsafe().slice(0, 8);
  const tmpPath = path.join(daemonsDir, `.tmp-${record.pid}-${id}`);
  const instancePath = path.join(daemonsDir, `${record.pid}-${id}.json`);
  const encoded = yield* encodeDaemonPidJson(record).pipe(Effect.orDie);
  const payload = `${encoded}\n`;
  let renamed = false;
  return yield* Effect.gen(function* () {
    yield* fs.writeFileString(tmpPath, payload, { mode: 0o600 });
    yield* fs.rename(tmpPath, instancePath);
    renamed = true;
    return instancePath;
  }).pipe(
    Effect.ensuring(
      Effect.suspend(() => (renamed ? Effect.void : fsRemoveSafe(tmpPath))),
    ),
  );
});

const removeIfOwnedOrCorrupt = Effect.fnUntraced(function* (
  filePath: string,
  ownerPid: number,
) {
  const parsed = yield* readDaemonRecordFile(filePath);
  if (!parsed || parsed.pid === ownerPid) {
    yield* fsRemoveSafe(filePath);
  }
});

/**
 * Removes a Daemon registration file (or matching entries in `daemons/`) on teardown
 * if owned by `ownerPid` (defaults to `process.pid`).
 */
export const removeDaemonInfo = Effect.fn("db.removeDaemonInfo")(function* (
  targetPath: string | null,
  ownerPid: number = process.pid,
) {
  if (
    targetPath === null ||
    targetPath.length === 0 ||
    !(yield* fsExistsSafe(targetPath))
  ) {
    return;
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* Effect.gen(function* () {
    const info = yield* fs.stat(targetPath);
    if (info.type === "Directory") {
      const entries = yield* fs.readDirectory(targetPath);
      for (const entry of entries) {
        if (entry.endsWith(".json")) {
          yield* removeIfOwnedOrCorrupt(path.join(targetPath, entry), ownerPid);
        }
      }
      return;
    }
    yield* removeIfOwnedOrCorrupt(targetPath, ownerPid);
  }).pipe(
    // File or directory disappeared concurrently during teardown.
    Effect.catch(() => Effect.void),
  );
});
