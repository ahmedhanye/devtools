import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  ApiErrorResponseSchema,
  HealthResponseSchema,
  STRICT_DECODE_OPTIONS,
} from "@devtools/core";
import { createManagedDatabase } from "@devtools/db";
import { AuditCancelledError } from "@devtools/lighthouse/contracts";
import {
  ListLighthouseRunsResponseSchema,
  TriggerLighthouseAuditResponseSchema,
} from "@devtools/lighthouse/schemas";
import { createLighthouseStore } from "@devtools/lighthouse/wiring";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import {
  type DaemonInstance,
  type StartDaemonOptions,
  serveStaticAsset,
  startDaemon,
} from "../src/daemon/daemon";

interface GatedAuditControl {
  started: Promise<void>;
  release: () => void;
  isAborted: () => boolean;
  isFinished: () => boolean;
  runner: NonNullable<StartDaemonOptions["auditRunner"]>;
}

function createGatedAuditControl(): GatedAuditControl {
  let notifyStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });
  let release!: () => void;
  const cleanupGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let aborted = false;
  let finished = false;

  const runner: NonNullable<StartDaemonOptions["auditRunner"]> = async ({
    url,
    signal,
  }) => {
    signal?.addEventListener("abort", () => {
      aborted = true;
    });
    notifyStarted();
    await cleanupGate;
    finished = true;
    if (signal?.aborted === true) {
      throw new AuditCancelledError({
        message: "Audit cancelled during daemon shutdown",
      });
    }
    throw new Error(`Expected abort signal for ${url} before gate release`);
  };

  return {
    started,
    release,
    isAborted: () => aborted,
    isFinished: () => finished,
    runner,
  };
}

describe("Unified Loopback Daemon Lifecycle and Routing", () => {
  let activeDaemon: DaemonInstance | null = null;

  afterEach(async () => {
    if (activeDaemon) {
      await activeDaemon.stop();
      activeDaemon = null;
    }
  });

  test("defers SQLite initialization until the first database-backed API request", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-daemon-lazy-"));
    const lazyDbPath = join(tmpDir, "lazy.db");
    try {
      activeDaemon = await startDaemon({
        port: 0,
        host: "127.0.0.1",
        env: { DEVTOOLS_DB_PATH: lazyDbPath },
      });
      const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;

      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      expect(existsSync(lazyDbPath)).toBe(false);

      const runsRes = await fetch(`${baseUrl}/api/lighthouse/runs`);
      expect(runsRes.status).toBe(200);
      expect(
        Schema.decodeUnknownSync(
          ListLighthouseRunsResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await runsRes.json()).total,
      ).toBe(0);
      expect(existsSync(lazyDbPath)).toBe(false);
    } finally {
      if (activeDaemon) {
        await activeDaemon.stop();
        activeDaemon = null;
      }
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("keeps daemon healthy and reports API 409 CONFLICT when lazy database file is corrupt", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-daemon-corrupt-"));
    const corruptDbPath = join(tmpDir, "corrupt.db");
    writeFileSync(corruptDbPath, "not-a-sqlite-database\n");

    try {
      activeDaemon = await startDaemon({
        port: 0,
        host: "127.0.0.1",
        env: { DEVTOOLS_DB_PATH: corruptDbPath },
      });
      const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;

      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);

      const runsRes = await fetch(`${baseUrl}/api/lighthouse/runs`);
      expect(runsRes.status).toBe(409);
      expect(
        Schema.decodeUnknownSync(
          ApiErrorResponseSchema,
          STRICT_DECODE_OPTIONS,
        )(await runsRes.json()).error.code,
      ).toBe("CONFLICT");
    } finally {
      if (activeDaemon) {
        await activeDaemon.stop();
        activeDaemon = null;
      }
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("does not open or create SQLite files when port binding fails on an occupied port", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-daemon-port-"));
    const blockedDbPath = join(tmpDir, "blocked.db");
    const blocker = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("occupied"),
    });
    let unexpectedDaemon: DaemonInstance | undefined;

    try {
      let caughtError: unknown;
      try {
        unexpectedDaemon = await startDaemon({
          port: blocker.port,
          host: "127.0.0.1",
          env: { DEVTOOLS_DB_PATH: blockedDbPath },
        });
      } catch (err) {
        caughtError = err;
      }

      expect(caughtError).toBeInstanceOf(Error);
      expect(existsSync(blockedDbPath)).toBe(false);
    } finally {
      if (unexpectedDaemon) {
        await unexpectedDaemon.stop();
      }
      await blocker.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("stop() cancels active Lighthouse audit via api.shutdown() before closing database", async () => {
    const artifactsDir = mkdtempSync(
      join(tmpdir(), "devtools-daemon-lh-stop-"),
    );
    const audit = createGatedAuditControl();

    try {
      activeDaemon = await startDaemon({
        port: 0,
        host: "127.0.0.1",
        env: {
          DEVTOOLS_DB_PATH: ":memory:",
          DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR: artifactsDir,
        },
        auditRunner: audit.runner,
      });

      const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;
      const triggerRes = await fetch(`${baseUrl}/api/lighthouse/audits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/" }),
      });
      expect(triggerRes.status).toBe(202);
      Schema.decodeUnknownSync(
        TriggerLighthouseAuditResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await triggerRes.json());
      await audit.started;

      const daemonToStop = activeDaemon;
      activeDaemon = null;
      let stopResolved = false;
      const stopPromise = (async () => {
        await daemonToStop.stop();
        stopResolved = true;
      })();

      await Bun.sleep(15);
      expect(audit.isAborted()).toBe(true);
      expect(audit.isFinished()).toBe(false);
      expect(stopResolved).toBe(false);

      audit.release();
      await stopPromise;

      expect(stopResolved).toBe(true);
      expect(audit.isFinished()).toBe(true);
      expect(readdirSync(artifactsDir)).toHaveLength(0);
    } finally {
      audit.release();
      try {
        if (activeDaemon) {
          const daemonToStop = activeDaemon;
          activeDaemon = null;
          await daemonToStop.stop();
        }
      } finally {
        rmSync(artifactsDir, { recursive: true, force: true });
      }
    }
  });

  test("Scope.close() stops both HTTP listeners and cancels active audits when two startDaemon instances share one Scope", async () => {
    const artifactsDir1 = mkdtempSync(
      join(tmpdir(), "devtools-daemon-shared-1-"),
    );
    const artifactsDir2 = mkdtempSync(
      join(tmpdir(), "devtools-daemon-shared-2-"),
    );
    const audit1 = createGatedAuditControl();
    const audit2 = createGatedAuditControl();
    let daemon1: DaemonInstance | null = null;
    let daemon2: DaemonInstance | null = null;

    const db1 = createManagedDatabase({ memory: true });
    const db2 = createManagedDatabase({ memory: true });
    try {
      const store1 = createLighthouseStore({
        db: db1.db,
        artifactsDir: artifactsDir1,
      });
      const store2 = createLighthouseStore({
        db: db2.db,
        artifactsDir: artifactsDir2,
      });
      const scope = await Effect.runPromise(Scope.make("sequential"));
      const abortController = new AbortController();
      let closePromise: Promise<void> | undefined;
      const closeScope = (reason?: unknown): Promise<void> => {
        if (!abortController.signal.aborted) {
          abortController.abort(reason ?? new Error("Shutdown requested"));
        }
        closePromise ??= Effect.runPromise(Scope.close(scope, Exit.void));
        return closePromise;
      };

      daemon1 = await startDaemon({
        port: 0,
        host: "127.0.0.1",
        store: store1,
        signal: abortController.signal,
        env: {
          DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR: artifactsDir1,
        },
        auditRunner: audit1.runner,
      });
      await Effect.runPromise(
        Scope.addFinalizer(
          scope,
          Effect.promise(() => Promise.resolve(daemon1?.stop())),
        ),
      );
      daemon2 = await startDaemon({
        port: 0,
        host: "127.0.0.1",
        store: store2,
        signal: abortController.signal,
        env: {
          DEVTOOLS_LIGHTHOUSE_ARTIFACTS_DIR: artifactsDir2,
        },
        auditRunner: audit2.runner,
      });
      await Effect.runPromise(
        Scope.addFinalizer(
          scope,
          Effect.promise(() => Promise.resolve(daemon2?.stop())),
        ),
      );

      const port1 = daemon1.port;
      const port2 = daemon2.port;

      const [health1, health2] = await Promise.all([
        fetch(`http://127.0.0.1:${port1}/api/health`),
        fetch(`http://127.0.0.1:${port2}/api/health`),
      ]);
      expect(health1.status).toBe(200);
      expect(health2.status).toBe(200);

      const [triggerRes1, triggerRes2] = await Promise.all([
        fetch(`http://127.0.0.1:${port1}/api/lighthouse/audits`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: "https://example.com/daemon-1" }),
        }),
        fetch(`http://127.0.0.1:${port2}/api/lighthouse/audits`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: "https://example.com/daemon-2" }),
        }),
      ]);
      expect(triggerRes1.status).toBe(202);
      expect(triggerRes2.status).toBe(202);
      Schema.decodeUnknownSync(
        TriggerLighthouseAuditResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await triggerRes1.json());
      Schema.decodeUnknownSync(
        TriggerLighthouseAuditResponseSchema,
        STRICT_DECODE_OPTIONS,
      )(await triggerRes2.json());
      await Promise.all([audit1.started, audit2.started]);

      let shutdownResolved = false;
      const shutdownPromise = (async () => {
        await closeScope("SIGTERM");
        shutdownResolved = true;
      })();

      await Bun.sleep(15);
      expect(audit1.isAborted()).toBe(true);
      expect(audit2.isAborted()).toBe(true);
      expect(shutdownResolved).toBe(false);

      audit2.release();
      await Bun.sleep(15);
      expect(audit2.isFinished()).toBe(true);
      expect(audit1.isFinished()).toBe(false);
      expect(shutdownResolved).toBe(false);

      audit1.release();
      await shutdownPromise;

      expect(shutdownResolved).toBe(true);
      expect(audit1.isFinished()).toBe(true);
      expect(await store1.listRuns()).toHaveLength(0);
      expect(await store2.listRuns()).toHaveLength(0);
      expect(readdirSync(artifactsDir1)).toHaveLength(0);
      expect(readdirSync(artifactsDir2)).toHaveLength(0);

      await expect(
        fetch(`http://127.0.0.1:${port1}/api/health`),
      ).rejects.toThrow();
      await expect(
        fetch(`http://127.0.0.1:${port2}/api/health`),
      ).rejects.toThrow();
    } finally {
      audit1.release();
      audit2.release();
      await daemon1?.stop();
      await daemon2?.stop();
      await db1.dispose();
      await db2.dispose();
      rmSync(artifactsDir1, { recursive: true, force: true });
      rmSync(artifactsDir2, { recursive: true, force: true });
    }
  });

  test("boots on ephemeral port 0 and co-locates static assets and API routes", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    expect(activeDaemon.port).toBeGreaterThan(0);
    expect(activeDaemon.hostname).toBe("127.0.0.1");

    const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;

    // 1. Static asset: GET / serves index.html
    const indexRes = await fetch(`${baseUrl}/`);
    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get("content-type")).toContain("text/html");
    const indexHtml = await indexRes.text();
    expect(indexHtml).toContain("<!DOCTYPE html>");

    // 2. In-process API: GET /api/health routes to API service
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("content-type")).toContain("application/json");
    const healthJson: unknown = await healthRes.json();
    const validatedHealth = Schema.decodeUnknownSync(
      HealthResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(healthJson);
    expect(validatedHealth.status).toBe("ok");

    // 3. In-process API 404: GET /api/nonexistent returns validated error response
    const apiNotFoundRes = await fetch(`${baseUrl}/api/nonexistent`);
    expect(apiNotFoundRes.status).toBe(404);
    const apiNotFoundJson: unknown = await apiNotFoundRes.json();
    const validatedError = Schema.decodeUnknownSync(
      ApiErrorResponseSchema,
      STRICT_DECODE_OPTIONS,
    )(apiNotFoundJson);
    expect(validatedError.error.code).toBe("NOT_FOUND");
  });

  test("serves clean paths without requiring .html extension", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;

    // Frontend export contains _not-found.html
    const res = await fetch(`${baseUrl}/_not-found`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
  });

  test("serves 404.html with status 404 for unmatched static routes", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;

    const res = await fetch(`${baseUrl}/some/nonexistent/page`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("404");
  });

  test("blocks path traversal attempts with 403 Forbidden", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const res = await serveStaticAsset(
      activeDaemon.staticDir,
      "/../../package.json",
    );
    expect(res.status).toBe(403);
  });

  test("blocks single-encoded path traversal attempts with 403 Forbidden", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const res = await serveStaticAsset(
      activeDaemon.staticDir,
      "/%2e%2e/package.json",
    );
    expect(res.status).toBe(403);
    expect(res.headers.get("content-type")).toContain("text/plain");

    const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;
    const httpRes = await fetch(`${baseUrl}/%2e%2e%2fetc%2fpasswd`);
    expect(httpRes.status).toBe(403);
    expect(httpRes.headers.get("content-type")).toContain("text/plain");
  });

  test("confines double-encoded path traversal attempts returning 404 Not Found", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const res = await serveStaticAsset(
      activeDaemon.staticDir,
      "/%252e%252e/package.json",
    );
    expect(res.status).toBe(404);

    const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;
    const httpRes = await fetch(`${baseUrl}/%252e%252e/package.json`);
    expect(httpRes.status).toBe(404);
  });

  test("blocks sibling directory traversal attempts with 403 Forbidden", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const res = await serveStaticAsset(
      activeDaemon.staticDir,
      "/../dist-sibling/something.html",
    );
    expect(res.status).toBe(403);
  });

  test("rejects non-GET/HEAD methods on static assets with 405 Method Not Allowed", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;

    const res = await fetch(`${baseUrl}/index.html`, { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.get("content-type")).toContain("text/plain");
  });

  test("supports HEAD requests on static assets with true Content-Length", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;

    const indexSize = Bun.file(join(activeDaemon.staticDir, "index.html")).size;
    expect(indexSize).toBeGreaterThan(0);
    const res = await fetch(`${baseUrl}/`, { method: "HEAD" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("content-length")).toBe(String(indexSize));

    const notFoundSize = Bun.file(
      join(activeDaemon.staticDir, "404.html"),
    ).size;
    expect(notFoundSize).toBeGreaterThan(0);
    const notFoundRes = await fetch(`${baseUrl}/does-not-exist`, {
      method: "HEAD",
    });
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get("content-type")).toContain("text/html");
    expect(notFoundRes.headers.get("content-length")).toBe(
      String(notFoundSize),
    );
  });

  test("gracefully stops daemon and rejects subsequent connections", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const port = activeDaemon.port;

    const initialRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    expect(initialRes.status).toBe(200);

    await activeDaemon.stop();
    activeDaemon = null;

    expect(fetch(`http://127.0.0.1:${port}/api/health`)).rejects.toThrow();
  });

  test("serves from custom static directory when provided", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-test-daemon-"));
    writeFileSync(
      join(tmpDir, "index.html"),
      "<!DOCTYPE html><html><body>Custom Static</body></html>",
    );
    writeFileSync(join(tmpDir, "blob.bin"), "opaque");

    try {
      activeDaemon = await startDaemon({
        port: 0,
        host: "127.0.0.1",
        staticDir: tmpDir,
      });

      const res = await fetch(`http://127.0.0.1:${activeDaemon.port}/`);
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).toContain("Custom Static");

      const binRes = await fetch(
        `http://127.0.0.1:${activeDaemon.port}/blob.bin`,
      );
      expect(binRes.status).toBe(200);
      expect(binRes.headers.get("content-type")).toBe(
        "application/octet-stream",
      );

      const missingRes = await fetch(
        `http://127.0.0.1:${activeDaemon.port}/missing-route`,
      );
      expect(missingRes.status).toBe(404);
      expect(await missingRes.text()).toContain("Not Found");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("returns 400 Bad Request on malformed percent-encoding in static asset request", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const baseUrl = `http://127.0.0.1:${activeDaemon.port}`;

    const res = await fetch(`${baseUrl}/%E0%A4%A`);
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("text/plain");
  });

  test("blocks root filesystem traversal attempts with 403 Forbidden", async () => {
    activeDaemon = await startDaemon({ port: 0, host: "127.0.0.1" });
    const res = await serveStaticAsset(
      activeDaemon.staticDir,
      "/../../etc/passwd",
    );
    expect(res.status).toBe(403);
  });

  test("fails fast with actionable error message when static directory does not exist", async () => {
    await expect(
      startDaemon({
        port: 0,
        host: "127.0.0.1",
        staticDir: "/nonexistent/static/path",
      }),
    ).rejects.toThrow(
      'Static assets directory not found at "/nonexistent/static/path". Run "bun run build" in @devtools/frontend to generate static assets, or pass --static-dir <path>.',
    );
  });

  test("sets immutable Cache-Control on /_next/static/* and no-cache on *.html", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-daemon-cache-"));
    try {
      mkdirSync(join(tmpDir, "_next", "static"), { recursive: true });
      writeFileSync(join(tmpDir, "index.html"), "<html></html>");
      writeFileSync(
        join(tmpDir, "_next", "static", "chunk.js"),
        "console.log(1)",
      );

      const htmlRes = await serveStaticAsset(tmpDir, "/");
      expect(htmlRes.status).toBe(200);
      expect(htmlRes.headers.get("cache-control")).toBe("no-cache");

      const chunkRes = await serveStaticAsset(tmpDir, "/_next/static/chunk.js");
      expect(chunkRes.status).toBe(200);
      expect(chunkRes.headers.get("cache-control")).toBe(
        "public, max-age=31536000, immutable",
      );

      const chunkHeadRes = await serveStaticAsset(
        tmpDir,
        "/_next/static/chunk.js",
        "HEAD",
      );
      expect(chunkHeadRes.status).toBe(200);
      expect(chunkHeadRes.headers.get("content-length")).toBe(
        String(Buffer.byteLength("console.log(1)")),
      );
      expect(await chunkHeadRes.text()).toBe("");

      writeFileSync(join(tmpDir, "robots.txt"), "User-agent: *\n");
      const txtRes = await serveStaticAsset(tmpDir, "/robots.txt");
      expect(txtRes.status).toBe(200);
      expect(txtRes.headers.get("cache-control")).toBeNull();
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("stops bound HTTP server and runs teardown if daemon registration fails after binding", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-daemon-regfail-"));
    try {
      // Place a regular file at daemons/ so writeDaemonInfo throws EEXIST/ENOTDIR after serveManagedHttpEffect
      writeFileSync(join(tmpDir, "daemons"), "not-a-directory");
      await expect(
        startDaemon({
          port: 0,
          host: "127.0.0.1",
          env: { DEVTOOLS_DB_PATH: join(tmpDir, "devtools.db") },
        }),
      ).rejects.toThrow();
    } finally {
      await Bun.sleep(10);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("registers daemon PID beside workspace root database when passed an uninitialized db from a nested workspace directory", async () => {
    const tmpWorkspace = realpathSync(
      mkdtempSync(join(tmpdir(), "devtools-daemon-nested-ws-")),
    );
    const nestedDir = join(tmpWorkspace, "packages", "nested");
    const staticDir = join(tmpWorkspace, "static");
    mkdirSync(join(tmpWorkspace, ".git"), { recursive: true });
    mkdirSync(nestedDir, { recursive: true });
    mkdirSync(staticDir, { recursive: true });
    writeFileSync(join(staticDir, "index.html"), "<html></html>");

    const lazyDb = createManagedDatabase({
      env: { NODE_ENV: "development" },
      cwd: () => nestedDir,
      isStandalone: false,
      idleTimeoutMs: 0,
    });
    try {
      expect(lazyDb.db.path).toBe(join(nestedDir, ".devtools", "devtools.db"));
      activeDaemon = await startDaemon({
        port: 0,
        host: "127.0.0.1",
        staticDir,
        db: lazyDb.db,
        env: { NODE_ENV: "development" },
      });

      const rootDaemonsDir = join(tmpWorkspace, ".devtools", "daemons");
      const nestedDaemonsDir = join(nestedDir, ".devtools", "daemons");
      expect(existsSync(rootDaemonsDir)).toBe(true);
      expect(
        readdirSync(rootDaemonsDir).filter((name) => name.endsWith(".json")),
      ).toHaveLength(1);
      expect(existsSync(nestedDaemonsDir)).toBe(false);
      expect(existsSync(join(tmpWorkspace, ".devtools", "devtools.db"))).toBe(
        false,
      );
      expect(lazyDb.db.path).toBe(
        join(tmpWorkspace, ".devtools", "devtools.db"),
      );
    } finally {
      if (activeDaemon) {
        await activeDaemon.stop();
        activeDaemon = null;
      }
      await lazyDb.dispose();
      rmSync(tmpWorkspace, { recursive: true, force: true });
    }
  });
});
