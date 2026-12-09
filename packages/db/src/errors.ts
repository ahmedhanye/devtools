import { dirname, join } from "node:path";

/**
 * Resolves the sibling `backups/` directory path for a given SQLite database path.
 *
 * @param dbPath - Resolved filesystem path of the target database.
 * @returns Absolute path to the database's `backups/` directory.
 */
export function resolveBackupDir(dbPath: string): string {
  return join(dirname(dbPath), "backups");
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

/**
 * Typed error raised when a local SQLite database fails compatibility, permission,
 * corruption, lock, or daemon-exclusivity checks.
 */
export class DatabaseCompatibilityError extends Error {
  readonly code = "DATABASE_COMPATIBILITY_ERROR";
  readonly kind: DatabaseCompatibilityIssue;
  readonly dbPath: string;
  readonly remediation: string;

  /**
   * @param kind - Classified compatibility or readiness failure kind.
   * @param dbPath - Resolved filesystem path of the target database.
   * @param message - Human-readable description of the failure.
   * @param remediation - Actionable remediation guidance for the user.
   */
  constructor(
    kind: DatabaseCompatibilityIssue,
    dbPath: string,
    message: string,
    remediation: string = defaultRemediation(kind, dbPath),
  ) {
    super(`${message} ${remediation}`.trim());
    this.name = "DatabaseCompatibilityError";
    this.kind = kind;
    this.dbPath = dbPath;
    this.remediation = remediation;
  }
}
