/**
 * Embedded SQLite persistence layer, Drizzle ORM schemas, and scoped Effect lifecycle management.
 *
 * @packageDocumentation
 */
export {
  BunDbPlatformLayer,
  createManagedDatabase,
  Database,
  type DatabaseOptions,
  type DatabaseService,
  type DevtoolsDb,
  type ManagedDatabase,
  type SyncOnly,
} from "./client";
export {
  canonicalizeExistingPath,
  resolveDatabasePath,
  resolveDatabaseTargetPath,
  resolveDatabaseTargetPathEffect,
  type ResolveDatabasePathOptions,
} from "./config";
export {
  DaemonPidRecordSchema,
  isPidAlive,
  listLiveDaemons,
  readLiveDaemonInfo,
  removeDaemonInfo,
  resolveDaemonPidPath,
  writeDaemonInfo,
  type DaemonPidRecord,
  type ResolveDaemonPidPathOptions,
} from "./daemon-pid";
export {
  DatabaseClosedError,
  DatabaseCompatibilityError,
  DatabaseMigrationError,
  DatabaseCompatibilityReasonSchema,
  DatabaseCorruptReason,
  DatabaseDaemonActiveReason,
  DatabaseDivergedReason,
  DatabaseForeignReason,
  DatabaseLockedReason,
  DatabaseNewerReason,
  DatabaseOutdatedReason,
  DatabasePathErrorReason,
  DatabaseUnwritableReason,
  resolveBackupDir,
  type DatabaseCompatibilityIssue,
  type DatabaseCompatibilityReason,
} from "./errors";
export {
  assertInspectionCompatible,
  inspectDatabase,
  inspectionToCompatibilityError,
  makeOutdatedDatabaseError,
  type DatabaseAccessMode,
  type DatabaseInspectionResult,
  type DatabaseInspectionStatus,
  type InspectDatabaseOptions,
} from "./inspector";
export {
  createPreUpgradeBackup,
  getEmbeddedMigrationsEffect,
  initializeBaselineSchema,
  resolveEmbeddedMigrations,
  resolveEmbeddedMigrationsEffect,
} from "./migrator";

// Schema exports
export {
  lighthouseRuns,
  schema,
  systemMetadata,
  type LighthouseRunRow,
} from "./schema/schema";

// Re-exported Drizzle primitives & helpers
export { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";

export { eq, ne, and, sql, desc, asc, gte, lt } from "drizzle-orm";
