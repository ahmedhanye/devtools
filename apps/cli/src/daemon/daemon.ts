import { existsSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import {
  createAppEffect,
  createScopedServerLifecycle,
  serveManagedHttpEffect,
  type ApiHttpEffect,
  type CreateAppOptions,
} from "@devtools/api";
import {
  type EnvMap,
  RuntimeConfigSchema,
  STRICT_DECODE_OPTIONS,
  extractSchemaIssues,
  formatRuntimeConfigError,
  parsePortFromEnv,
} from "@devtools/core";
import { isStandaloneRuntime } from "@devtools/core/node";
import {
  BunDbPlatformLayer,
  removeDaemonInfo,
  resolveDaemonPidPath,
  writeDaemonInfo,
  type DatabaseService,
} from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

/**
 * Configuration options for starting the unified loopback daemon via {@link startDaemon}.
 */
export interface StartDaemonOptions {
  /** TCP port to bind (`0` for ephemeral port, `1–65535` for explicit port). */
  port?: number;
  /** Loopback or network hostname to bind. */
  host?: string;
  /** Explicit filesystem path to the pre-rendered frontend static asset directory. */
  staticDir?: string;
  /** Optional borrowed SQLite service forwarded to `@devtools/api` when `store` is omitted. */
  db?: DatabaseService;
  /** Optional injected {@link LighthouseStore} forwarded to `@devtools/api`. */
  store?: LighthouseStore;
  /** Optional cancellation signal linking outer teardown into active audit jobs and 503 guards. */
  signal?: AbortSignal;
  /** Optional environment variable map overriding `process.env`. */
  env?: EnvMap;
  /** Optional audit runner seam passed through to {@link createAppEffect}. */
  auditRunner?: CreateAppOptions["auditRunner"];
}

/**
 * Running loopback daemon handle returned by {@link startDaemon}.
 */
export interface DaemonInstance {
  /** Bound TCP port number. */
  port: number;
  /** Bound interface hostname. */
  hostname: string;
  /** Resolved absolute path to the static asset root directory. */
  staticDir: string;
  /** Stops the HTTP server, drains active jobs, and closes persistence handles cleanly. */
  stop: () => Promise<void> | void;
}

/**
 * Resolves the absolute directory path containing pre-rendered frontend static assets.
 *
 * @param customPath - Optional explicit directory path override.
 * @param env - Optional environment variable map overriding `process.env`.
 * @returns Resolved absolute path to the static asset directory.
 */
export function resolveStaticDir(
  customPath?: string,
  env: EnvMap = process.env,
  exists: (dirPath: string) => boolean = existsSync,
): string {
  const explicit = customPath ?? env.DEVTOOLS_STATIC_DIR;
  if (explicit !== undefined) {
    if (explicit.trim() === "") {
      const source =
        customPath !== undefined
          ? "--static-dir"
          : "environment variable DEVTOOLS_STATIC_DIR";
      throw new Error(`Invalid ${source}: path must not be empty`);
    }
    return resolve(process.cwd(), explicit);
  }

  const cliRoot = resolve(import.meta.dir, "../..");
  const candidates = [
    ...(isStandaloneRuntime()
      ? [resolve(import.meta.dir, "out"), "/$bunfs/root/out"]
      : []),
    resolve(cliRoot, "static"),
    resolve(cliRoot, "../frontend/out"),
    resolve(cliRoot, "../../apps/frontend/out"),
  ];

  for (const candidate of candidates) {
    if (exists(candidate)) {
      return candidate;
    }
  }

  return resolve(cliRoot, "../frontend/out");
}

function formatDaemonValidationError(
  error: Schema.SchemaError,
  options: StartDaemonOptions,
  currentEnv: EnvMap,
): Error {
  const staticDirIssue = extractSchemaIssues(error).find((issue) =>
    issue.path.includes("staticDir"),
  );
  if (staticDirIssue) {
    const source =
      options.staticDir !== undefined
        ? "--static-dir"
        : "environment variable DEVTOOLS_STATIC_DIR";
    return new Error(`Invalid ${source}: path must not be empty`, {
      cause: error,
    });
  }

  return formatRuntimeConfigError(error, {
    portOverride: options.port,
    envPort: currentEnv.PORT,
    hostOverride: options.host,
    envHost: currentEnv.HOST,
    hostOptionLabel: "--host",
    fallbackMessage: "Invalid daemon configuration",
  });
}

/**
 * Resolves and validates daemon host, port, and static asset directory configuration
 * against {@link RuntimeConfigSchema}.
 *
 * @param options - Explicit daemon options and optional `env` seam override.
 * @returns Validated `{ host, port, staticDir }` configuration.
 * @throws {@link Error} When `port`, `host`, or `staticDir` fails {@link RuntimeConfigSchema} validation.
 */
export function resolveDaemonConfig(options: StartDaemonOptions = {}): {
  host: string;
  port: number;
  staticDir?: string;
} {
  const currentEnv = options.env ?? process.env;
  const rawPort = options.port ?? parsePortFromEnv(currentEnv.PORT);
  const rawHost = options.host ?? currentEnv.HOST;
  const rawStaticDir = options.staticDir ?? currentEnv.DEVTOOLS_STATIC_DIR;

  const result = Schema.decodeUnknownResult(
    RuntimeConfigSchema,
    STRICT_DECODE_OPTIONS,
  )({
    ...(rawPort !== undefined ? { port: rawPort } : {}),
    ...(rawHost !== undefined ? { host: rawHost } : {}),
    ...(rawStaticDir !== undefined ? { staticDir: rawStaticDir } : {}),
  });

  if (result._tag === "Failure") {
    throw formatDaemonValidationError(result.failure, options, currentEnv);
  }

  const validated = result.success;

  return {
    host: validated.host,
    port: validated.port,
    ...(validated.staticDir !== undefined
      ? { staticDir: validated.staticDir }
      : {}),
  };
}

function getStaticCacheControl(
  filePath: string,
  urlPath?: string,
): string | undefined {
  if (filePath.endsWith(".html")) {
    return "no-cache";
  }
  if (urlPath?.startsWith("/_next/static/")) {
    return "public, max-age=31536000, immutable";
  }
  return undefined;
}

/**
 * Attempts to serve a regular file from disk with its inferred MIME type.
 */
function tryServeFile(
  filePath: string,
  status = 200,
  urlPath?: string,
  method = "GET",
): Response | null {
  try {
    if (!existsSync(filePath)) {
      return null;
    }
    const stat = statSync(filePath);
    if (stat.isFile()) {
      const file = Bun.file(filePath);
      const cacheControl = getStaticCacheControl(filePath, urlPath);
      return new Response(method === "HEAD" ? null : file, {
        status,
        headers: {
          "Content-Type": file.type || "application/octet-stream",
          "Content-Length": String(stat.size),
          ...(cacheControl ? { "Cache-Control": cacheControl } : {}),
        },
      });
    }
  } catch {
    // Ignore filesystem errors
  }
  return null;
}

/**
 * Resolves the Ordered Candidate file paths for a clean static URL path.
 */
function buildStaticCandidatePaths(
  baseDir: string,
  decodedPath: string,
  safePath: string,
): string[] {
  if (decodedPath === "/" || decodedPath === "") {
    return [join(baseDir, "index.html")];
  }
  return [safePath, `${safePath}.html`, join(safePath, "index.html")];
}

/**
 * Serves a static asset from `staticDir` with strict path traversal protection
 * and Next.js static export clean-path resolution (`<path>`, `<path>.html`, `<path>/index.html`, `404.html`).
 *
 * @param staticDir - Absolute or relative root directory containing static assets.
 * @param urlPath - Raw URL pathname from the incoming HTTP request.
 * @param method - HTTP request method (`"GET"` or `"HEAD"`). Defaults to `"GET"`.
 * @returns HTTP `Response` containing the matched asset, `403 Forbidden`, `404 Not Found`, or `405 Method Not Allowed`.
 */
export async function serveStaticAsset(
  staticDir: string,
  urlPath: string,
  method: string = "GET",
): Promise<Response> {
  if (method !== "GET" && method !== "HEAD") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: {
        Allow: "GET, HEAD",
        "Content-Type": "text/plain; charset=utf-8",
      },
    });
  }

  const baseDir = resolve(staticDir);
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch {
    return new Response("Bad Request", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const safePath = resolve(baseDir, "." + decodedPath);

  if (safePath !== baseDir && !safePath.startsWith(baseDir + sep)) {
    return new Response("Forbidden", {
      status: 403,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  for (const candidate of buildStaticCandidatePaths(
    baseDir,
    decodedPath,
    safePath,
  )) {
    const res = tryServeFile(candidate, 200, decodedPath, method);
    if (res) return res;
  }

  const notFoundRes = tryServeFile(
    join(baseDir, "404.html"),
    404,
    "/404.html",
    method,
  );
  if (notFoundRes) return notFoundRes;

  return new Response("Not Found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

function createDaemonHttpEffect(
  apiHttpEffect: ApiHttpEffect,
  staticDir: string,
): ApiHttpEffect {
  // Dispatch by prefix before routing so unknown /api/* paths return JSON 404 instead of 404.html.
  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = new URL(request.originalUrl, "http://127.0.0.1");
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return yield* apiHttpEffect;
    }
    const webResponse = yield* Effect.promise(() =>
      serveStaticAsset(staticDir, url.pathname, request.method),
    );
    return HttpServerResponse.fromWeb(webResponse);
  });
}

/**
 * Starts the unified single-process loopback daemon co-locating lazy SQLite persistence,
 * in-process `@devtools/api` routing (`/api/*`), and frontend static asset serving (`/*`).
 *
 * @param options - Optional port, host, static directory, store, shutdown, env, and audit runner overrides.
 * @returns Running {@link DaemonInstance} handle.
 * @throws {@link Error} When configuration validation fails or the static asset directory is missing.
 */
export async function startDaemon(
  options: StartDaemonOptions = {},
): Promise<DaemonInstance> {
  const config = resolveDaemonConfig(options);
  const staticDir = resolveStaticDir(config.staticDir, options.env);

  if (!existsSync(staticDir)) {
    throw new Error(
      `Static assets directory not found at "${staticDir}". Run "bun run build" in @devtools/frontend to generate static assets, or pass --static-dir <path>.`,
    );
  }

  const { scope, routeSignal, closeScope } = await createScopedServerLifecycle(
    options.signal,
  );
  let daemonInfoPath: string | null = null;

  try {
    const program = Effect.gen(function* () {
      // Register PID removal first so LIFO teardown deletes it last — after HTTP close and DB drain.
      yield* Scope.addFinalizer(
        scope,
        Effect.promise(() =>
          Effect.runPromise(
            removeDaemonInfo(daemonInfoPath).pipe(
              Effect.provide(BunDbPlatformLayer),
            ),
          ),
        ),
      );

      const api = yield* createAppEffect({
        basePath: "/api",
        db: options.db,
        store: options.store,
        signal: routeSignal,
        env: options.env ?? process.env,
        auditRunner: options.auditRunner,
      });

      const bound = yield* serveManagedHttpEffect({
        port: config.port,
        hostname: config.host,
        httpEffect: createDaemonHttpEffect(api.httpEffect, staticDir),
      });

      // Resolve lazy database targets before registering the PID file so nested workspace CWDs agree with upgrade checks.
      const resolvedDbPath = options.db
        ? yield* options.db.resolvePath
        : undefined;
      const pidDir = yield* resolveDaemonPidPath({
        dbPath: resolvedDbPath,
        env: options.env ?? process.env,
      }).pipe(Effect.provide(BunDbPlatformLayer));
      daemonInfoPath = yield* writeDaemonInfo(pidDir, {
        pid: process.pid,
        port: bound.port,
        hostname: bound.hostname,
        startedAt: new Date().toISOString(),
      }).pipe(Effect.provide(BunDbPlatformLayer));

      return bound;
    }).pipe(Effect.provideService(Scope.Scope, scope));

    const bound = await Effect.runPromise(program);
    return {
      port: bound.port,
      hostname: bound.hostname,
      staticDir,
      stop: () => closeScope(Exit.void),
    };
  } catch (error) {
    await closeScope(Exit.fail(error)).catch(() => {});
    throw error;
  }
}
