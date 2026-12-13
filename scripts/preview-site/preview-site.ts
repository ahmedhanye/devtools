import { existsSync } from "node:fs";
import path from "node:path";
import { resolveStaticTarget } from "../verify-site/verify-site";

const DEFAULT_SITE_URL = "https://ahmedhanye.github.io/devtools";

/** Options for starting the local static preview server for `site/out`. */
export interface PreviewServerOptions {
  /** Directory containing exported static files (defaults to `site/out`). */
  outDir?: string;
  /** Base path where the site is mounted (defaults to `NEXT_PUBLIC_SITE_URL` pathname or `"/devtools"`). */
  basePath?: string;
  /** TCP port to bind (defaults to `PORT` env var or `3001`). */
  port?: number;
  /** Hostname to bind (defaults to `"127.0.0.1"`). */
  hostname?: string;
  /** Optional env map for resolving `PORT` and `NEXT_PUBLIC_SITE_URL`. */
  env?: Record<string, string | undefined>;
}

function normalizeBasePath(rawBasePath: string): string {
  const trimmed = rawBasePath.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") {
    return "";
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function resolveBasePath(
  explicitBasePath: string | undefined,
  env: Record<string, string | undefined>,
): string {
  if (explicitBasePath !== undefined) {
    return normalizeBasePath(explicitBasePath);
  }
  const rawSiteUrl = env.NEXT_PUBLIC_SITE_URL?.trim() || DEFAULT_SITE_URL;
  return normalizeBasePath(new URL(rawSiteUrl).pathname);
}

function createNotFoundResponse(outDir: string): Response {
  const notFoundPath = path.join(outDir, "404.html");
  if (existsSync(notFoundPath)) {
    return new Response(Bun.file(notFoundPath), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  return new Response("Not Found", { status: 404 });
}

/**
 * Starts a lightweight Bun HTTP server that serves `site/out` mounted at the configured `basePath`.
 *
 * @param options - Optional directory, mount path, host, and port overrides.
 */
export function startPreviewServer(
  options: PreviewServerOptions = {},
): ReturnType<typeof Bun.serve> {
  const repoRoot = path.resolve(import.meta.dir, "../..");
  const outDir = path.resolve(
    options.outDir ?? path.join(repoRoot, "site", "out"),
  );
  const env = options.env ?? process.env;
  const basePath = resolveBasePath(options.basePath, env);
  const parsedPort = Number.parseInt(env.PORT ?? "3001", 10);
  const port =
    options.port ?? (Number.isFinite(parsedPort) ? parsedPort : 3001);
  const hostname = options.hostname ?? "127.0.0.1";

  return Bun.serve({
    hostname,
    port,
    fetch(request) {
      const url = new URL(request.url);
      if (basePath) {
        if (url.pathname === "/" || url.pathname === basePath) {
          return Response.redirect(`${basePath}/`, 302);
        }
        if (!url.pathname.startsWith(`${basePath}/`)) {
          return createNotFoundResponse(outDir);
        }
      }
      const relativePath = basePath
        ? url.pathname.slice(basePath.length)
        : url.pathname;
      const target = resolveStaticTarget(outDir, relativePath);
      if (!target) {
        return createNotFoundResponse(outDir);
      }
      return new Response(Bun.file(target));
    },
  });
}

/**
 * Starts the preview server and writes its bound URL to stdout.
 *
 * @param options - Optional directory, mount path, host, and port overrides.
 */
export function startPreviewServerCli(
  options?: PreviewServerOptions,
): ReturnType<typeof Bun.serve> {
  const server = startPreviewServer(options);
  const env = options?.env ?? process.env;
  const basePath = resolveBasePath(options?.basePath, env);
  process.stdout.write(
    `Preview server listening at http://${server.hostname}:${server.port}${basePath}/\n`,
  );
  return server;
}

if (import.meta.main) startPreviewServerCli();
