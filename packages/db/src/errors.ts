import { BunPath } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/**
 * Resolves the sibling `backups/` directory path for a given SQLite database path.
 *
 * @param dbPath - Resolved filesystem path of the target database.
 * @param pathService - Optional Effect `Path` service seam (defaults to `BunPath.layer`).
 * @returns Absolute path to the database's `backups/` directory.
 */
export function resolveBackupDir(
  dbPath: string,
  pathService?: Pick<Path.Path, "dirname" | "join">,
): string {
  const path =
    pathService ??
    Effect.runSync(
      Effect.map(Path.Path, (service) => service).pipe(
        Effect.provide(BunPath.layer),
      ),
    );
  return path.join(path.dirname(dbPath), "backups");
}

/**
 * Classification of database compatibility and readiness failures.
 */
export type DatabaseCompatibilityIssue =
  | "outdated"
  | "newer"
  | "foreign"
  | "diverged"
  | "corrupt"
  | "path_error"
  | "locked"
  | "unwritable"
  | "daemon_active";

const baseReasonFields = {
  dbPath: Schema.String,
  description: Schema.String,
  remediation: Schema.optionalKey(Schema.String),
};

/**
 * Reason payload when a database schema is behind the embedded migrations.
 */
export class DatabaseOutdatedReason extends Schema.TaggedError<
  DatabaseOutdatedReason,
  { readonly brand: unique symbol }
>()("DatabaseOutdatedReason", {
  ...baseReasonFields,
  pendingCount: Schema.Number,
  appliedCount: Schema.optionalKey(Schema.Number),
}) {}

/**
 * Reason payload when a database schema was created by a newer CLI version.
 */
export class DatabaseNewerReason extends Schema.TaggedError<
  DatabaseNewerReason,
  { readonly brand: unique symbol }
>()("DatabaseNewerReason", {
  ...baseReasonFields,
  appliedCount: Schema.Number,
  knownCount: Schema.optionalKey(Schema.Number),
}) {}

/**
 * Reason payload when a SQLite file contains unrelated user tables.
 */
export class DatabaseForeignReason extends Schema.TaggedError<
  DatabaseForeignReason,
  { readonly brand: unique symbol }
>()("DatabaseForeignReason", baseReasonFields) {}

/**
 * Reason payload when migration history cannot be reconciled with embedded migrations.
 */
export class DatabaseDivergedReason extends Schema.TaggedError<
  DatabaseDivergedReason,
  { readonly brand: unique symbol }
>()("DatabaseDivergedReason", {
  ...baseReasonFields,
  appliedCount: Schema.Number,
}) {}

/**
 * Reason payload when a SQLite file is corrupted or invalid.
 */
export class DatabaseCorruptReason extends Schema.TaggedError<
  DatabaseCorruptReason,
  { readonly brand: unique symbol }
>()("DatabaseCorruptReason", baseReasonFields) {}

/**
 * Reason payload when the database path is invalid (directory, broken symlink, or `ENOTDIR`).
 */
export class DatabasePathErrorReason extends Schema.TaggedError<
  DatabasePathErrorReason,
  { readonly brand: unique symbol }
>()("DatabasePathErrorReason", baseReasonFields) {}

/**
 * Reason payload when another process holds an incompatible SQLite lock.
 */
export class DatabaseLockedReason extends Schema.TaggedError<
  DatabaseLockedReason,
  { readonly brand: unique symbol }
>()("DatabaseLockedReason", baseReasonFields) {}

/**
 * Reason payload when the database file or parent directory lacks required write permissions.
 */
export class DatabaseUnwritableReason extends Schema.TaggedError<
  DatabaseUnwritableReason,
  { readonly brand: unique symbol }
>()("DatabaseUnwritableReason", baseReasonFields) {}

/**
 * Reason payload when a live peer `devtools web` daemon blocks schema upgrade.
 */
export class DatabaseDaemonActiveReason extends Schema.TaggedError<
  DatabaseDaemonActiveReason,
  { readonly brand: unique symbol }
>()("DatabaseDaemonActiveReason", {
  ...baseReasonFields,
  daemonPid: Schema.Number,
}) {}

/**
 * Effect Schema union covering every typed {@link DatabaseCompatibilityError} reason.
 */
export const DatabaseCompatibilityReasonSchema = Schema.Union([
  DatabaseOutdatedReason,
  DatabaseNewerReason,
  DatabaseForeignReason,
  DatabaseDivergedReason,
  DatabaseCorruptReason,
  DatabasePathErrorReason,
  DatabaseLockedReason,
  DatabaseUnwritableReason,
  DatabaseDaemonActiveReason,
]);

/**
 * Union type of all typed {@link DatabaseCompatibilityError} reasons.
 */
export type DatabaseCompatibilityReason =
  typeof DatabaseCompatibilityReasonSchema.Type;

const ISSUE_REMEDIATION: Record<
  Exclude<DatabaseCompatibilityIssue, "corrupt">,
  string
> = {
  outdated:
    "Run a write command (such as `devtools web` or `devtools lighthouse <url>`) to back up and upgrade the database schema.",
  newer:
    "Upgrade the devtools CLI (`devtools update`) to a version compatible with this database schema.",
  foreign:
    "Move or remove the non-DevTools SQLite file, or point DEVTOOLS_DB_PATH to a dedicated path.",
  diverged:
    "Back up and remove the diverged database file, or point DEVTOOLS_DB_PATH to a clean path.",
  path_error:
    "Ensure the database path and all parent path components are valid directories/files.",
  locked:
    "Wait for the other process holding the SQLite lock to finish and retry.",
  unwritable:
    "Fix filesystem permissions on the database file and its parent directory.",
  daemon_active:
    "Stop the running `devtools web` daemon before upgrading the database schema.",
};

function defaultRemediation(
  kind: DatabaseCompatibilityIssue,
  dbPath: string,
): string {
  if (kind === "corrupt") {
    const backupDir = resolveBackupDir(dbPath);
    return `If you have a backup in "${backupDir}", restore it, or move the corrupted file aside (or point DEVTOOLS_DB_PATH to a clean path).`;
  }
  return ISSUE_REMEDIATION[kind];
}

const REASON_TO_ISSUE: Record<
  DatabaseCompatibilityReason["_tag"],
  DatabaseCompatibilityIssue
> = {
  DatabaseOutdatedReason: "outdated",
  DatabaseNewerReason: "newer",
  DatabaseForeignReason: "foreign",
  DatabaseDivergedReason: "diverged",
  DatabaseCorruptReason: "corrupt",
  DatabasePathErrorReason: "path_error",
  DatabaseLockedReason: "locked",
  DatabaseUnwritableReason: "unwritable",
  DatabaseDaemonActiveReason: "daemon_active",
};

function reasonToIssue(
  reason: DatabaseCompatibilityReason,
): DatabaseCompatibilityIssue {
  return REASON_TO_ISSUE[reason._tag];
}

/**
 * Typed Effect error raised when a local SQLite database fails compatibility, permission,
 * corruption, lock, or daemon-exclusivity checks.
 *
 * @remarks
 * Wraps a typed `reason` union so Effect callers can narrow failures via
 * `Effect.catchReason`, `Effect.catchReasons`, or `Effect.unwrapReason`, while
 * imperative callers can inspect `instanceof`, `.code`, `.kind`, `.dbPath`,
 * `.remediation`, and `.message`.
 */
export class DatabaseCompatibilityError extends Schema.TaggedError<
  DatabaseCompatibilityError,
  { readonly brand: unique symbol }
>()("DatabaseCompatibilityError", {
  reason: DatabaseCompatibilityReasonSchema,
}) {
  readonly code = "DATABASE_COMPATIBILITY_ERROR";

  get kind(): DatabaseCompatibilityIssue {
    return reasonToIssue(this.reason);
  }

  get dbPath(): string {
    return this.reason.dbPath;
  }

  get remediation(): string {
    return (
      this.reason.remediation ??
      defaultRemediation(this.kind, this.reason.dbPath)
    );
  }

  override get message(): string {
    return `${this.reason.description} ${this.remediation}`.trim();
  }
}

/**
 * Typed Effect error raised when a {@link Database} service method is invoked after its scope closes.
 */
export class DatabaseClosedError extends Schema.TaggedError<
  DatabaseClosedError,
  { readonly brand: unique symbol }
>()("DatabaseClosedError", {
  dbPath: Schema.String,
  detail: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    return this.detail ?? "Database handle is closed";
  }
}

/**
 * Typed Effect error raised when embedded SQL migrations are missing or fail post-migration integrity checks.
 */
export class DatabaseMigrationError extends Schema.TaggedError<
  DatabaseMigrationError,
  { readonly brand: unique symbol }
>()("DatabaseMigrationError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  readonly code = "DATABASE_MIGRATION_ERROR";
}
