import {
  API_ERROR_CODES,
  type EnvMap,
  type RuntimeConfigError,
} from "@devtools/core";
import {
  createObservabilityLayer,
  resolveObservabilityConfig,
} from "@devtools/core/node";
import {
  createManagedDatabase,
  DatabaseCompatibilityError,
  type DatabaseService,
  type ManagedDatabase,
} from "@devtools/db";
import type {
  LighthouseAuditRunner,
  LighthouseStore,
} from "@devtools/lighthouse/application";
import {
  createAuditJobManagerEffect,
  createLighthouseStore,
} from "@devtools/lighthouse/wiring";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { registerHealthRoutes } from "../modules/health";
import { registerLighthouseRoutes } from "../modules/lighthouse";
import { jsonApiError } from "../shared/http";
import {
  createLoopbackProtectionMiddleware,
  isLoopbackOrigin,
} from "../shared/security";

/**
 * Composed Effect HTTP application type accepted by the managed Bun HTTP server runner.
 */
export type ApiHttpEffect = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest | Scope.Scope
>;

/**
 * Configuration options for instantiating the Effect HTTP API application via {@link createApp}
 * or {@link createAppEffect}.
 */
export interface CreateAppOptions {
  /**
   * URL prefix under which all API routes are mounted.
   * Pass `""` to mount routes at the root path `/`.
   * @defaultValue "/api"
   */
  basePath?: string | undefined;
  /** Optional borrowed SQLite service used when `store` is omitted. */
  db?: DatabaseService | undefined;
  /** Optional injected {@link LighthouseStore} instance (defaults to creating one from `db` or lazy managed `Database`). */
  store?: LighthouseStore | undefined;
  /** Optional cancellation signal linking teardown into audit jobs and 503 shutdown guards. */
  signal?: AbortSignal | undefined;
  /** Optional environment variable map (defaults to `{}` for programmatic callers). */
  env?: EnvMap | undefined;
  /** Optional explicit Lighthouse artifacts root directory override. */
  artifactsDir?: string | undefined;
  /** Optional audit batch runner seam overriding `executeLighthouseBatch`. */
  auditRunner?: LighthouseAuditRunner | undefined;
  /** Duration in milliseconds to retain the latest terminal Audit Job SSE snapshot. */
  jobRetentionMs?: number | undefined;
  /** Interval in milliseconds for SSE `: keepalive\n\n` heartbeats. */
  keepaliveIntervalMs?: number | undefined;
}

/**
 * Constructed API application handle exposing the composed Effect HTTP effect,
 * prefixed router, and idempotent cooperative `shutdown()` hook.
 */
export interface ApiApp {
  /** Composed Effect HTTP application with CORS, loopback guard, JSON errors, and observability. */
  readonly httpEffect: ApiHttpEffect;
  /** Prefixed router mounted at `basePath` (for extending routes in tests). */
  readonly router: HttpRouter.HttpRouter;
  /** Drains active audit jobs and disposes any owned database handle in LIFO order. */
  readonly shutdown: () => Promise<void>;
}

function normalizeBasePath(rawBasePath: string): string {
  let end = rawBasePath.length;
  while (end > 0 && rawBasePath.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return rawBasePath.slice(0, end);
}

function getRouteNotFoundReason(
  error: unknown,
): HttpServerError.RouteNotFound | undefined {
  return HttpServerError.isHttpServerError(error) &&
    error.reason._tag === "RouteNotFound"
    ? error.reason
    : undefined;
}

function extractOverLimitAuditStreamJobId(
  reason: HttpServerError.RouteNotFound,
  pathname: string,
  basePath: string,
): string | undefined {
  if (
    reason.request.method !== "GET" ||
    reason.description?.startsWith(
      "path parameter is longer than maxParamLength",
    ) !== true
  ) {
    return undefined;
  }
  const normalizedPathname = pathname.endsWith("/")
    ? pathname.slice(0, -1)
    : pathname;
  const prefix = `${basePath}/lighthouse/audits/`;
  const suffix = "/stream";
  const rawJobId =
    normalizedPathname.startsWith(prefix) && normalizedPathname.endsWith(suffix)
      ? normalizedPathname.slice(
          prefix.length,
          normalizedPathname.length - suffix.length,
        )
      : "";
  return rawJobId && !rawJobId.includes("/")
    ? decodeURIComponent(rawJobId)
    : undefined;
}

function handleApiError(
  error: unknown,
  request: HttpServerRequest.HttpServerRequest,
  basePath: string,
): HttpServerResponse.HttpServerResponse {
  const routeNotFound = getRouteNotFoundReason(error);
  if (routeNotFound) {
    const pathname = request.url.split("?", 1)[0] ?? request.url;
    // Keep general maxParamLength enforcement while preserving job-specific 404s on SSE stream lookups.
    const overLimitJobId = extractOverLimitAuditStreamJobId(
      routeNotFound,
      pathname,
      basePath,
    );
    if (overLimitJobId !== undefined) {
      return jsonApiError(
        404,
        API_ERROR_CODES.NOT_FOUND,
        `Audit job "${overLimitJobId}" not found or expired`,
      );
    }
    return jsonApiError(
      404,
      API_ERROR_CODES.NOT_FOUND,
      `Route not found: ${request.method} ${pathname}`,
    );
  }
  if (Schema.is(DatabaseCompatibilityError)(error)) {
    const isTransient =
      error.reason._tag === "DatabaseLockedReason" ||
      error.reason._tag === "DatabaseDaemonActiveReason";
    return jsonApiError(
      isTransient ? 503 : 409,
      isTransient
        ? API_ERROR_CODES.SERVICE_UNAVAILABLE
        : API_ERROR_CODES.CONFLICT,
      error.message,
      { kind: error.kind, remediation: error.remediation },
    );
  }
  const message =
    error instanceof Error ? error.message : "Internal Server Error";
  return jsonApiError(500, API_ERROR_CODES.INTERNAL_ERROR, message);
}

function resolveStore(
  options: CreateAppOptions,
  hostEnv: EnvMap,
): { store: LighthouseStore; ownedDb: ManagedDatabase | undefined } {
  if (options.store) {
    return { store: options.store, ownedDb: undefined };
  }
  const storeExtras = {
    ...(options.artifactsDir !== undefined
      ? { artifactsDir: options.artifactsDir }
      : {}),
    env: hostEnv,
  };
  if (options.db) {
    return {
      store: createLighthouseStore({ db: options.db, ...storeExtras }),
      ownedDb: undefined,
    };
  }
  const ownedDb = createManagedDatabase({ env: hostEnv });
  return {
    store: createLighthouseStore({ db: ownedDb.db, ...storeExtras }),
    ownedDb,
  };
}

function buildJobManagerOptions(
  store: LighthouseStore,
  hostEnv: EnvMap,
  options: CreateAppOptions,
) {
  return {
    store,
    env: hostEnv,
    ...(options.auditRunner !== undefined
      ? { auditRunner: options.auditRunner }
      : {}),
    ...(options.jobRetentionMs !== undefined
      ? { jobRetentionMs: options.jobRetentionMs }
      : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  };
}

function buildLighthouseRouteExtras(options: CreateAppOptions) {
  return {
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
    ...(options.keepaliveIntervalMs !== undefined
      ? { keepaliveIntervalMs: options.keepaliveIntervalMs }
      : {}),
  };
}

function composeApiHttpEffect(
  rootRouter: HttpRouter.HttpRouter,
  observabilityLayer: ReturnType<typeof createObservabilityLayer>,
  basePath: string,
): ApiHttpEffect {
  const corsMiddleware = HttpMiddleware.cors({
    allowedOrigins: (origin) => isLoopbackOrigin(origin),
    allowedMethods: [
      "GET",
      "POST",
      "PUT",
      "DELETE",
      "PATCH",
      "OPTIONS",
      "HEAD",
    ],
    allowedHeaders: ["Content-Type", "Authorization"],
  });
  const loopbackMiddleware = createLoopbackProtectionMiddleware();

  // Handle RouteNotFound and errors outside HttpRouter.addGlobalMiddleware,
  // whose type signature forbids converting errors.
  const handledRouterEffect = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    return yield* Effect.catchCause(rootRouter.asHttpEffect(), (cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.succeed(
            handleApiError(Cause.squash(cause), request, basePath),
          ),
    );
  });

  return loopbackMiddleware(corsMiddleware(handledRouterEffect)).pipe(
    Effect.provide(observabilityLayer),
  );
}

/**
 * Builds the Effect HTTP API application inside the active `Scope`, registering
 * database disposal before `AuditJobManager` creation so LIFO teardown drains
 * active audit jobs before closing owned SQLite handles.
 */
export function createAppEffect(
  options: CreateAppOptions = {},
): Effect.Effect<ApiApp, RuntimeConfigError, Scope.Scope> {
  return Effect.gen(function* () {
    const hostEnv = options.env ?? {};
    const observabilityConfig = yield* resolveObservabilityConfig(hostEnv);
    const observabilityLayer = createObservabilityLayer(observabilityConfig);

    const outerScope = yield* Effect.scope;
    const appScope = yield* Scope.fork(outerScope, "sequential");

    const { store, ownedDb } = resolveStore(options, hostEnv);
    // Register DB disposal before AuditJobManager finalizer so LIFO drains audits first.
    if (ownedDb) {
      yield* Scope.addFinalizer(
        appScope,
        Effect.promise(() => ownedDb.dispose()),
      );
    }

    const jobManager = yield* createAuditJobManagerEffect(
      buildJobManagerOptions(store, hostEnv, options),
    ).pipe(Effect.provideService(Scope.Scope, appScope));

    const basePath = normalizeBasePath(options.basePath ?? "/api");
    const fileSystem = yield* FileSystem.FileSystem.pipe(
      Effect.provide(BunFileSystem.layer),
    );
    const rootRouter = yield* HttpRouter.make.pipe(
      Effect.provideService(HttpRouter.RouterConfig, { maxParamLength: 512 }),
    );
    const apiRouter = basePath ? rootRouter.prefixed(basePath) : rootRouter;

    yield* registerHealthRoutes(apiRouter);
    yield* registerLighthouseRoutes(apiRouter, {
      store,
      jobManager,
      fileSystem,
      ...buildLighthouseRouteExtras(options),
    });

    const httpEffect = composeApiHttpEffect(
      rootRouter,
      observabilityLayer,
      basePath,
    );

    let shutdownPromise: Promise<void> | undefined;
    const context = yield* Effect.context();
    const runPromise = Effect.runPromiseWith(context);
    const shutdown = (): Promise<void> => {
      shutdownPromise ??= runPromise(Scope.close(appScope, Exit.void));
      return shutdownPromise;
    };

    return {
      httpEffect,
      router: apiRouter,
      shutdown,
    };
  });
}

/**
 * Synchronously creates a standalone {@link ApiApp} backed by its own Effect `Scope`.
 *
 * @param options - Optional route mounting prefix and dependency injection seams.
 * @returns Configured {@link ApiApp} exposing `httpEffect`, `router`, and `shutdown()`.
 */
export function createApp(options: CreateAppOptions = {}): ApiApp {
  const scope = Scope.makeUnsafe("sequential");
  try {
    return Effect.runSync(
      createAppEffect(options).pipe(Effect.provideService(Scope.Scope, scope)),
    );
  } catch (error) {
    void Effect.runPromise(
      Scope.close(scope, Exit.fail(error)).pipe(Effect.ignore),
    );
    throw error;
  }
}
