import {
  type EnvMap,
  RuntimeConfigError,
  RuntimeConfigSchema,
  STRICT_DECODE_OPTIONS,
  formatRuntimeConfigError,
  parsePortFromEnv,
} from "@devtools/core";
import {
  attachHostSignals,
  createConsoleOutput,
  type ExitPort,
  type OutputPort,
  type SignalSourcePort,
} from "@devtools/core/node";
import type { DatabaseService } from "@devtools/db";
import type {
  LighthouseAuditRunner,
  LighthouseStore,
} from "@devtools/lighthouse/application";
import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as HttpServerError from "effect/http/HttpServerError";
import * as NetAddress from "effect/net/NetAddress";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { type ApiApp, type ApiHttpEffect, createAppEffect } from "./create-app";

/**
 * Options for configuring and booting the standalone `@devtools/api` HTTP server.
 */
export interface StartServerOptions {
  /** TCP port number (`0` for ephemeral OS-assigned port, `1–65535` for explicit port). */
  port?: number | undefined;
  /** Loopback or network hostname to bind. */
  host?: string | undefined;
  /** Alias for `host` supported for `Bun.serve` compatibility. */
  hostname?: string | undefined;
  /** Optional environment variable map (defaults to `{}` for programmatic callers). */
  env?: EnvMap | undefined;
  /**
   * Optional pre-configured Effect HTTP application or {@link ApiApp} handle.
   * Defaults to creating an isolated instance via {@link createAppEffect}.
   */
  app?: ApiHttpEffect | ApiApp | undefined;
  /** Optional borrowed SQLite service forwarded to {@link createAppEffect} when `store` and `app` are omitted. */
  db?: DatabaseService | undefined;
  /** Optional injected {@link LighthouseStore} forwarded to {@link createAppEffect}. */
  store?: LighthouseStore | undefined;
  /** Optional cancellation signal linking outer teardown into active audit jobs and 503 guards. */
  signal?: AbortSignal | undefined;
  /** Optional explicit Lighthouse artifacts root directory override. */
  artifactsDir?: string | undefined;
  /** Optional audit runner seam passed through to {@link createAppEffect}. */
  auditRunner?: LighthouseAuditRunner | undefined;
}

/**
 * Active standalone HTTP server handle returned by {@link startServer}.
 */
export interface ServerInstance {
  /** Bound interface hostname. */
  hostname: string;
  /** Bound TCP port number. */
  port: number;
  /** Stops the HTTP listener, aborts/drains active jobs, and closes owned DB handles in LIFO order. */
  stop: () => Promise<void> | void;
}

/**
 * Options for binding a managed Effect HTTP listener onto an active `Scope`.
 */
export interface ServeManagedHttpOptions {
  /** TCP port number (`0` for ephemeral OS-assigned port). */
  readonly port: number;
  /** Hostname or IP address to bind. */
  readonly hostname: string;
  /** Effect HTTP application to serve. */
  readonly httpEffect: ApiHttpEffect;
  /** Bun idle timeout in seconds (`0` disables idle timeout so quiet SSE streams stay open). */
  readonly idleTimeout?: number | undefined;
  /** Timeout before forceful `server.stop(true)` (`Duration.zero` closes open SSE sockets immediately). */
  readonly gracefulShutdownTimeout?: Duration.Input | undefined;
}

/**
 * Network binding metadata returned by {@link serveManagedHttpEffect}.
 */
export interface BoundHttpServer {
  /** Bound interface hostname. */
  readonly hostname: string;
  /** Bound TCP port number. */
  readonly port: number;
}

/**
 * Resolves and validates standalone API server host and port settings against {@link RuntimeConfigSchema}.
 *
 * @param options - Explicit host/port options and optional `env` seam override (defaults to `{}`).
 * @returns Validated `{ host, port }` configuration.
 * @throws {@link RuntimeConfigError} When `port` or `host` fails {@link RuntimeConfigSchema} validation.
 */
export function resolveServerConfig(options: StartServerOptions = {}): {
  host: string;
  port: number;
} {
  const currentEnv = options.env ?? {};
  const explicitHost = options.host ?? options.hostname;
  const hostInput = explicitHost ?? currentEnv.HOST;
  const rawPort = options.port ?? parsePortFromEnv(currentEnv.PORT);

  const result = Schema.decodeUnknownResult(
    RuntimeConfigSchema,
    STRICT_DECODE_OPTIONS,
  )({
    ...(rawPort !== undefined ? { port: rawPort } : {}),
    ...(hostInput !== undefined ? { host: hostInput } : {}),
  });

  if (result._tag === "Failure") {
    throw formatRuntimeConfigError(result.failure, {
      ...(options.port !== undefined ? { portOverride: options.port } : {}),
      ...(currentEnv.PORT !== undefined ? { envPort: currentEnv.PORT } : {}),
      ...(explicitHost !== undefined ? { hostOverride: explicitHost } : {}),
      ...(currentEnv.HOST !== undefined ? { envHost: currentEnv.HOST } : {}),
      fallbackMessage: "Invalid server configuration",
    });
  }

  return {
    host: result.success.host,
    port: result.success.port,
  };
}

/**
 * Extracts `{ hostname, port }` from a bound `SocketAddress`, falling back to the
 * requested values for non-TCP Unix socket addresses.
 */
export function resolveBoundHttpServer(
  address: NetAddress.SocketAddress,
  fallback: BoundHttpServer,
): BoundHttpServer {
  return address._tag === "UnixPathAddress"
    ? fallback
    : { hostname: NetAddress.formatIp(address.address), port: address.port };
}

/**
 * Binds a `BunHttpServer` listener onto the active Effect `Scope` with `idleTimeout: 0`
 * and `gracefulShutdownTimeout: Duration.zero` so open SSE tabs close immediately before
 * audit and database drain finalizers run.
 */
export function serveManagedHttpEffect(
  options: ServeManagedHttpOptions,
): Effect.Effect<BoundHttpServer, HttpServerError.ServeError, Scope.Scope> {
  return Effect.gen(function* () {
    const server = yield* BunHttpServer.make({
      port: options.port,
      hostname: options.hostname,
      idleTimeout: options.idleTimeout ?? 0,
      gracefulShutdownTimeout: options.gracefulShutdownTimeout ?? Duration.zero,
    });
    yield* server.serve(options.httpEffect);
    return resolveBoundHttpServer(server.address, {
      hostname: options.hostname,
      port: options.port,
    });
  }).pipe(Effect.provide(BunHttpServer.layerHttpServices));
}

/**
 * Shared sequential `Scope` and linked shutdown `AbortSignal` controller used by
 * {@link startServer} and the CLI daemon host.
 */
export interface ScopedServerLifecycle {
  /** Sequential Effect scope owning listener, audit job, and database finalizers. */
  readonly scope: Scope.Closeable;
  /** Signal aborted when either the caller signal or `closeScope` fires. */
  readonly routeSignal: AbortSignal;
  /** Idempotently aborts `routeSignal` and closes `scope` in LIFO order. */
  readonly closeScope: (exit?: Exit.Exit<void>) => Promise<void>;
}

/**
 * Allocates a sequential Effect `Scope` linked to an optional outer `AbortSignal`.
 */
export async function createScopedServerLifecycle(
  signal?: AbortSignal,
): Promise<ScopedServerLifecycle> {
  const scope = await Effect.runPromise(Scope.make("sequential"));
  const abortController = new AbortController();
  const routeSignal = signal
    ? AbortSignal.any([signal, abortController.signal])
    : abortController.signal;

  let closePromise: Promise<void> | undefined;
  const closeScope = (exit: Exit.Exit<void> = Exit.void) => {
    abortController.abort(new Error("Shutdown requested"));
    closePromise ??= Effect.runPromise(Scope.close(scope, exit));
    return closePromise;
  };

  return { scope, routeSignal, closeScope };
}

function isApiApp(app: ApiHttpEffect | ApiApp): app is ApiApp {
  return typeof app === "object" && "httpEffect" in app;
}

/**
 * Boots the standalone `BunHttpServer` hosting the `@devtools/api` Effect HTTP application.
 *
 * Registers scoped LIFO teardown (`server.stop(true)` -> `jobManager.shutdown()` -> `ownedDb.dispose()`).
 */
export async function startServer(
  options: StartServerOptions = {},
): Promise<ServerInstance> {
  const config = resolveServerConfig(options);
  const { scope, routeSignal, closeScope } = await createScopedServerLifecycle(
    options.signal,
  );

  try {
    const program = Effect.gen(function* () {
      let httpEffect: ApiHttpEffect;
      if (options.app === undefined) {
        const app = yield* createAppEffect({
          ...options,
          basePath: "/api",
          signal: routeSignal,
        });
        httpEffect = app.httpEffect;
      } else if (isApiApp(options.app)) {
        const shutdownApp = options.app.shutdown;
        yield* Scope.addFinalizer(
          scope,
          Effect.promise(() => shutdownApp()),
        );
        httpEffect = options.app.httpEffect;
      } else {
        httpEffect = options.app;
      }

      return yield* serveManagedHttpEffect({
        port: config.port,
        hostname: config.host,
        httpEffect,
      });
    }).pipe(Effect.provideService(Scope.Scope, scope));

    const bound = await Effect.runPromise(program);
    return {
      hostname: bound.hostname,
      port: bound.port,
      stop: () => closeScope(Exit.void),
    };
  } catch (error) {
    await closeScope(Exit.die(error)).catch(() => {});
    throw error;
  }
}

/**
 * Dependency injection seams for testing standalone API server startup in {@link runServerCli}.
 */
export interface ServerCliDeps {
  /** Override environment map forwarded to config resolution and server startup. */
  env?: EnvMap | undefined;
  /** Override server configuration resolution. */
  resolveConfig?: () => { host: string; port: number };
  /** Override server booting. */
  start?: (
    options?: StartServerOptions,
  ) => ServerInstance | Promise<ServerInstance>;
  /** Override OS signal source port (`process` by default). */
  signals?: SignalSourcePort | undefined;
  /** Override stdout/stderr output port (`createConsoleOutput()` by default). */
  output?: OutputPort | undefined;
  /** Process exit handler invoked on startup failures and signal shutdown. */
  exit: ExitPort;
}

interface StartupErrorShape {
  issues?: Array<{ message?: string }>;
  code?: string;
  message?: unknown;
}

function formatConfigValidationError(record: StartupErrorShape): string | null {
  if (!Array.isArray(record.issues)) {
    return null;
  }
  const messages = record.issues
    .map((i) => i.message)
    .filter(Boolean)
    .join(", ");
  return `Invalid server configuration: ${messages}`;
}

function isAddressInUseError(record: StartupErrorShape): boolean {
  return (
    record.code === "EADDRINUSE" ||
    (typeof record.message === "string" && record.message.includes("in use"))
  );
}

function formatServerStartupError(
  err: unknown,
  port?: number,
): { message: string; raw?: unknown } {
  if (Schema.is(RuntimeConfigError)(err)) {
    return { message: `Invalid server configuration: ${err.message}` };
  }
  const record =
    err != null && typeof err === "object" ? (err as StartupErrorShape) : {};
  const configError = formatConfigValidationError(record);
  if (configError !== null && configError.length > 0) {
    return { message: configError };
  }
  if (isAddressInUseError(record)) {
    return {
      message: `Port ${port ?? "unknown"} is already in use. Set PORT=<port> to use an alternate port.`,
    };
  }
  return { message: "Failed to start server:", raw: err };
}

/**
 * Boots the standalone HTTP server application using environment configuration and registers process signal handlers.
 *
 * @param deps - Host dependency injection seams (including required `exit`).
 * @returns Promise resolving to the active {@link ServerInstance} handle or `undefined` if startup failed.
 */
export async function runServerCli(
  deps: ServerCliDeps,
): Promise<ServerInstance | undefined> {
  const resolveConfig =
    deps.resolveConfig ?? (() => resolveServerConfig({ env: deps.env }));
  const start = deps.start ?? startServer;
  const output = deps.output ?? createConsoleOutput();
  const exit = deps.exit;
  const { scope, routeSignal, closeScope } =
    await createScopedServerLifecycle();

  let config: { host: string; port: number } | undefined;
  try {
    config = resolveConfig();
    const instance = await start({
      ...config,
      ...(deps.env !== undefined ? { env: deps.env } : {}),
      signal: routeSignal,
    });
    await Effect.runPromise(
      Scope.addFinalizer(
        scope,
        Effect.promise(async () => {
          await instance.stop();
        }),
      ),
    );
    output.writeStdout(
      `Server listening on http://${instance.hostname}:${instance.port}`,
    );

    const signalHandle = attachHostSignals({
      onShutdown: async () => {
        output.writeStdout("Shutting down server...");
        await closeScope(Exit.void);
      },
      ...(deps.signals !== undefined ? { signals: deps.signals } : {}),
      output,
      exit,
      exitCodeOnSignal: 0,
      forceExitOnSecondSignal: true,
      formatFirstSignalMessage: () => null,
      formatErrorMessage: (err) =>
        `Failed to shut down server cleanly: ${err instanceof Error ? err.message : String(err)}`,
    });

    return {
      hostname: instance.hostname,
      port: instance.port,
      stop: async () => {
        signalHandle.detach();
        await closeScope(Exit.void);
      },
    };
  } catch (err: unknown) {
    await closeScope(Exit.die(err)).catch(() => {});
    const formatted = formatServerStartupError(err, config?.port);
    if ("raw" in formatted) {
      const detail =
        formatted.raw instanceof Error
          ? formatted.raw.message
          : String(formatted.raw);
      output.writeStderr(`${formatted.message} ${detail}`);
    } else {
      output.writeStderr(formatted.message);
    }
    exit(1);
    return undefined;
  }
}
