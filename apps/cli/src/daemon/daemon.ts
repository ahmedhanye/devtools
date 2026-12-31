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
import { BunServices } from "@effect/platform-bun";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

const STATIC_MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function getStaticContentType(filePath: string, path: Path.Path): string {
  const ext = path.extname(filePath).toLowerCase();
  return Object.hasOwn(STATIC_MIME_TYPES, ext)
    ? (STATIC_MIME_TYPES[ext] ?? "application/octet-stream")
    : "application/octet-stream";
}

function tryDecodeUriComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

class DaemonStartupError extends Schema.TaggedError<
  DaemonStartupError,
  { readonly brand: unique symbol }
>()("DaemonStartupError", {
  message: Schema.String,
}) {}

/**
 * Configuration options for starting the unified loopback daemon via {@link startDaemon}.
 */
export interface StartDaemonOptions {
  /** TCP port to bind (`0` for ephemeral port, `1–65535` for explicit port). */
  port?: number | undefined;
  /** Loopback or network hostname to bind. */
  host?: string | undefined;
  /** Explicit filesystem path to the pre-rendered frontend static asset directory. */
  staticDir?: string | undefined;
  /** Optional borrowed SQLite service forwarded to `@devtools/api` when `store` is omitted. */
  db?: DatabaseService | undefined;
  /** Optional injected {@link LighthouseStore} forwarded to `@devtools/api`. */
  store?: LighthouseStore | undefined;
  /** Optional cancellation signal linking outer teardown into active audit jobs and 503 guards. */
  signal?: AbortSignal | undefined;
  /** Optional environment variable map passed explicitly instead of ambient `process.env`. */
  env?: EnvMap | undefined;
  /** Optional audit runner seam passed through to {@link createAppEffect}. */
  auditRunner?: CreateAppOptions["auditRunner"] | undefined;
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

const defaultPath = Effect.runSync(Path.Path.pipe(Effect.provide(Path.layer)));

function buildStaticDirCandidates(
  path: Path.Path,
  isStandalone = isStandaloneRuntime(),
): readonly string[] {
  const cliRoot = path.resolve(import.meta.dir, "../..");
  return [
    ...(isStandalone
      ? [path.resolve(import.meta.dir, "out"), "/$bunfs/root/out"]
      : []),
    path.resolve(cliRoot, "static"),
    path.resolve(cliRoot, "../frontend/out"),
    path.resolve(cliRoot, "../../apps/frontend/out"),
  ];
}

function defaultStaticDirFallback(path: Path.Path): string {
  return path.resolve(import.meta.dir, "../../..", "frontend/out");
}

function resolveExplicitStaticDir(
  customPath: string | undefined,
  env: EnvMap,
  path: Path.Path,
): string | undefined {
  const explicit = customPath ?? env.DEVTOOLS_STATIC_DIR;
  if (explicit === undefined) {
    return undefined;
  }
  if (explicit.trim() === "") {
    const source =
      customPath !== undefined
        ? "--static-dir"
        : "environment variable DEVTOOLS_STATIC_DIR";
    throw new Error(`Invalid ${source}: path must not be empty`);
  }
  return path.resolve(process.cwd(), explicit);
}

/**
 * Resolves the absolute directory path containing pre-rendered frontend static assets.
 */
export function resolveStaticDir(
  customPath?: string,
  env: EnvMap = {},
  exists: (dirPath: string) => boolean = () => false,
  isStandalone = isStandaloneRuntime(),
): string {
  const explicit = resolveExplicitStaticDir(customPath, env, defaultPath);
  if (explicit !== undefined) {
    return explicit;
  }

  for (const candidate of buildStaticDirCandidates(defaultPath, isStandalone)) {
    if (exists(candidate)) {
      return candidate;
    }
  }

  return defaultStaticDirFallback(defaultPath);
}

const resolveStaticDirEffect = (
  customPath?: string,
  env: EnvMap = {},
): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const explicit = resolveExplicitStaticDir(customPath, env, path);
    if (explicit !== undefined) {
      return explicit;
    }
    const checks = yield* Effect.forEach(
      buildStaticDirCandidates(path),
      (candidate) =>
        fs.exists(candidate).pipe(
          Effect.catch(() => Effect.succeed(false)),
          Effect.map((exists) => ({ candidate, exists })),
        ),
    );
    const fallback = defaultStaticDirFallback(path);
    return checks.find((entry) => entry.exists)?.candidate ?? fallback;
  });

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
    ...(options.port !== undefined ? { portOverride: options.port } : {}),
    ...(currentEnv.PORT !== undefined ? { envPort: currentEnv.PORT } : {}),
    ...(options.host !== undefined ? { hostOverride: options.host } : {}),
    ...(currentEnv.HOST !== undefined ? { envHost: currentEnv.HOST } : {}),
    hostOptionLabel: "--host",
    fallbackMessage: "Invalid daemon configuration",
  });
}

/**
 * Resolves and validates daemon host, port, and static asset directory configuration
 * against {@link RuntimeConfigSchema}.
 */
export function resolveDaemonConfig(options: StartDaemonOptions = {}): {
  host: string;
  port: number;
  staticDir?: string;
} {
  const currentEnv = options.env ?? {};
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
  if (urlPath?.startsWith("/_next/static/") === true) {
    return "public, max-age=31536000, immutable";
  }
  return undefined;
}

const tryServeFileEffect = (
  filePath: string,
  status = 200,
  urlPath?: string,
  method = "GET",
): Effect.Effect<Response | null, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* fs
      .exists(filePath)
      .pipe(Effect.catch(() => Effect.succeed(false)));
    if (!exists) {
      return null;
    }
    const stat = yield* fs
      .stat(filePath)
      .pipe(Effect.catch(() => Effect.succeed(null)));
    if (stat?.type !== "File") {
      return null;
    }
    const path = yield* Path.Path;
    const contentType = getStaticContentType(filePath, path);
    const cacheControl = getStaticCacheControl(filePath, urlPath);
    const body =
      method === "HEAD"
        ? null
        : new Uint8Array(yield* fs.readFile(filePath).pipe(Effect.orDie));
    return new Response(body, {
      status,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(Number(stat.size)),
        ...(cacheControl !== undefined && cacheControl.length > 0
          ? { "Cache-Control": cacheControl }
          : {}),
      },
    });
  });

function buildStaticCandidatePaths(
  path: Path.Path,
  baseDir: string,
  decodedPath: string,
  safePath: string,
): string[] {
  if (decodedPath === "/" || decodedPath === "") {
    return [path.join(baseDir, "index.html")];
  }
  return [safePath, `${safePath}.html`, path.join(safePath, "index.html")];
}

/**
 * Serves a static asset using Effect `FileSystem` and `Path` services with path traversal protection.
 */
const serveStaticAssetEffect = (
  staticDir: string,
  urlPath: string,
  method: string = "GET",
): Effect.Effect<Response, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    if (method !== "GET" && method !== "HEAD") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: {
          Allow: "GET, HEAD",
          "Content-Type": "text/plain; charset=utf-8",
        },
      });
    }

    const path = yield* Path.Path;
    const baseDir = path.resolve(staticDir);
    const decodedPath = tryDecodeUriComponent(urlPath);
    if (decodedPath === null) {
      return new Response("Bad Request", {
        status: 400,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
    const safePath = path.resolve(baseDir, "." + decodedPath);

    if (safePath !== baseDir && !safePath.startsWith(baseDir + path.sep)) {
      return new Response("Forbidden", {
        status: 403,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    for (const candidate of buildStaticCandidatePaths(
      path,
      baseDir,
      decodedPath,
      safePath,
    )) {
      const res = yield* tryServeFileEffect(
        candidate,
        200,
        decodedPath,
        method,
      );
      if (res) return res;
    }

    const notFoundRes = yield* tryServeFileEffect(
      path.join(baseDir, "404.html"),
      404,
      "/404.html",
      method,
    );
    if (notFoundRes) return notFoundRes;

    return new Response("Not Found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  });

/**
 * Serves a static asset from `staticDir` with strict path traversal protection
 * and Next.js static export clean-path resolution.
 */
export async function serveStaticAsset(
  staticDir: string,
  urlPath: string,
  method: string = "GET",
): Promise<Response> {
  return Effect.runPromise(
    serveStaticAssetEffect(staticDir, urlPath, method).pipe(
      Effect.provide(BunServices.layer),
    ),
  );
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
    const webResponse = yield* serveStaticAssetEffect(
      staticDir,
      url.pathname,
      request.method,
    ).pipe(Effect.provide(BunServices.layer));
    return HttpServerResponse.fromWeb(webResponse);
  });
}

/**
 * Starts the unified single-process loopback daemon co-locating lazy SQLite persistence,
 * in-process `@devtools/api` routing (`/api/*`), and frontend static asset serving (`/*`).
 */
export async function startDaemon(
  options: StartDaemonOptions = {},
): Promise<DaemonInstance> {
  const currentEnv = options.env ?? {};
  const config = resolveDaemonConfig({ ...options, env: currentEnv });
  const staticDir = await Effect.runPromise(
    Effect.gen(function* () {
      const resolved = yield* resolveStaticDirEffect(
        config.staticDir,
        currentEnv,
      );
      const fs = yield* FileSystem.FileSystem;
      const exists = yield* fs
        .exists(resolved)
        .pipe(Effect.catch(() => Effect.succeed(false)));
      if (!exists) {
        return yield* Effect.fail(
          new DaemonStartupError({
            message: `Static assets directory not found at "${resolved}". Run "bun run build" in @devtools/frontend to generate static assets, or pass --static-dir <path>.`,
          }),
        );
      }
      return resolved;
    }).pipe(Effect.provide(BunServices.layer)),
  );

  const { scope, routeSignal, closeScope } = await createScopedServerLifecycle(
    options.signal,
  );
  let daemonInfoPath: string | null = null;

  try {
    const program = Effect.gen(function* () {
      // Register PID removal first so LIFO teardown deletes it last — after HTTP close and DB drain.
      yield* Scope.addFinalizer(
        scope,
        Effect.suspend(() => removeDaemonInfo(daemonInfoPath)).pipe(
          Effect.provide(BunDbPlatformLayer),
        ),
      );

      const api = yield* createAppEffect({
        basePath: "/api",
        db: options.db,
        store: options.store,
        signal: routeSignal,
        env: currentEnv,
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
        ...(resolvedDbPath !== undefined ? { dbPath: resolvedDbPath } : {}),
        env: currentEnv,
      }).pipe(Effect.provide(BunDbPlatformLayer));
      const nowMs = yield* Clock.currentTimeMillis;
      daemonInfoPath = yield* writeDaemonInfo(pidDir, {
        pid: process.pid,
        port: bound.port,
        hostname: bound.hostname,
        startedAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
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
    await closeScope(Exit.die(error)).catch(() => {});
    throw error;
  }
}
