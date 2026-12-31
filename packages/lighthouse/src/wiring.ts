import { resolveBrowserPath } from "@devtools/browser";
import { createObservabilityLayerFromEnv } from "@devtools/core/node";
import { BunServices } from "@effect/platform-bun";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import type { ChildProcessSpawner } from "effect/process";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import {
  createAuditJobManagerWithPorts,
  createAuditJobManagerWithPortsEffect,
  executeBatchWithPortsEffect,
  type AuditJobManager,
  type AuditJobManagerOptions,
  type ExecuteLighthouseBatchOptions,
  type LighthouseStore,
} from "./application";
import {
  LighthouseRuntimeError,
  type LighthouseBatchExecutionResult,
  type LighthouseDomainError,
} from "./contracts";
import {
  createSqliteLighthouseStore,
  type LighthouseStoreOptions,
} from "./infra/persistence/store-factory";
import {
  serializeAuditError,
  serializeLighthouseRunDetail,
} from "./serializers";
export type { LighthouseStoreOptions };
import {
  executeIteration,
  executeIterationEffect,
  generateLighthouseHtmlReport,
} from "./infra/runtime/iteration";

export { executeIterationEffect };

const DEFAULT_BATCH_PORTS = {
  executeIteration,
  executeIterationEffect,
  resolveBrowser: resolveBrowserPath,
  generateHtmlReport: generateLighthouseHtmlReport,
};

/**
 * Effect-native multi-run Lighthouse batch executor wired to default browser discovery,
 * iteration execution, and HTML report generation.
 */
export function executeLighthouseBatchEffect(
  options: ExecuteLighthouseBatchOptions,
): Effect.Effect<
  LighthouseBatchExecutionResult,
  LighthouseDomainError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> {
  return executeBatchWithPortsEffect(options, DEFAULT_BATCH_PORTS);
}

/**
 * Executes a multi-run Lighthouse batch (`--runs <N>`), selects the Representative Run,
 * and normalizes the LHR without touching SQLite or filesystem artifact storage.
 *
 * @param options - Audit target URL, emulation parameters, and optional executor seam.
 * @returns Serializable batch execution payload ready for parent-thread persistence.
 * @throws {@link InvalidAuditOptionsError} When `options` fails shared schema validation.
 * @throws {@link WorkerExecutionError} When browser launch or Lighthouse execution fails.
 */
export async function executeLighthouseBatch(
  options: ExecuteLighthouseBatchOptions,
): Promise<LighthouseBatchExecutionResult> {
  return Effect.runPromise(
    executeLighthouseBatchEffect(options).pipe(
      Effect.provide(
        Layer.mergeAll(
          BunServices.layer,
          createObservabilityLayerFromEnv(options.env),
        ),
      ),
    ),
  ).catch((err: unknown) => {
    // Re-throw underlying typed browser error (e.g. InvalidBrowserPathError) at the Promise boundary.
    if (Schema.is(LighthouseRuntimeError)(err) && err.cause instanceof Error) {
      throw err.cause;
    }
    throw err;
  });
}

const DEFAULT_JOB_MANAGER_PORTS = {
  defaultAuditRunner: executeLighthouseBatch,
  serializeRunDetail: serializeLighthouseRunDetail,
  serializeError: serializeAuditError,
};

/**
 * Composable Effect service exposing Lighthouse batch execution, store creation,
 * and scoped Audit Job orchestration.
 */
export class LighthouseService extends Context.Service<
  LighthouseService,
  {
    readonly executeBatch: (
      options: ExecuteLighthouseBatchOptions,
    ) => Effect.Effect<
      LighthouseBatchExecutionResult,
      LighthouseDomainError,
      | FileSystem.FileSystem
      | Path.Path
      | ChildProcessSpawner.ChildProcessSpawner
    >;
    readonly createStore: (options: LighthouseStoreOptions) => LighthouseStore;
    readonly createJobManager: (
      options: AuditJobManagerOptions,
    ) => Effect.Effect<AuditJobManager, never, Scope.Scope>;
  }
>()("@devtools/lighthouse/LighthouseService") {}

/**
 * Live layer providing {@link LighthouseService} wired to default runtime adapters.
 */
export const LighthouseServiceLive: Layer.Layer<LighthouseService> =
  Layer.succeed(
    LighthouseService,
    LighthouseService.of({
      executeBatch: executeLighthouseBatchEffect,
      createStore: (options) =>
        createSqliteLighthouseStore(options, executeLighthouseBatch),
      createJobManager: (options) =>
        createAuditJobManagerWithPortsEffect(
          options,
          DEFAULT_JOB_MANAGER_PORTS,
        ),
    }),
  );

/**
 * Creates a domain-level {@link LighthouseStore} backed by a caller-borrowed
 * {@link DatabaseService} and cold report artifact resolution without claiming SQLite ownership.
 *
 * @param options - Required borrowed `DatabaseService` and optional artifacts directory / environment seams.
 * @returns Stateful {@link LighthouseStore} bound to the borrowed service.
 */
export function createLighthouseStore(
  options: LighthouseStoreOptions,
): LighthouseStore {
  return createSqliteLighthouseStore(options, executeLighthouseBatch);
}

/**
 * Creates a request-ready {@link AuditJobManager} wired to the default batch runner
 * and domain serializers without opening SQLite eagerly.
 *
 * @param options - Unified Lighthouse store, runner seam, retention, and optional `AbortSignal`.
 * @returns Stateful single-flight {@link AuditJobManager}.
 */
export function createAuditJobManager(
  options: AuditJobManagerOptions,
): AuditJobManager {
  return createAuditJobManagerWithPorts(options, DEFAULT_JOB_MANAGER_PORTS);
}

/**
 * Effect-native scoped factory creating an {@link AuditJobManager} wired to default
 * Lighthouse adapters and bound to the enclosing `Scope`.
 */
export function createAuditJobManagerEffect(
  options: AuditJobManagerOptions,
): Effect.Effect<AuditJobManager, never, Scope.Scope> {
  return createAuditJobManagerWithPortsEffect(
    options,
    DEFAULT_JOB_MANAGER_PORTS,
  );
}
