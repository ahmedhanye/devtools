import {
  chmodSync,
  cpSync,
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { parseCliFlags } from "../shared/parse-cli-flags";

/**
 * Parsed CLI options for `verify-bin.ts`.
 */
export interface VerifyBinOptions {
  readonly binPath?: string;
  readonly archivePath?: string;
  readonly withLighthouse?: boolean;
  readonly chromePath?: string;
  readonly webStartupTimeoutMs?: number;
}

/**
 * Parses CLI flags for `verify-bin.ts`.
 */
export function parseVerifyBinArgs(argv: readonly string[]): VerifyBinOptions {
  const flags = parseCliFlags(argv, new Set(["with-lighthouse"]));
  const str = (k: string): string | undefined => {
    const v = flags.get(k);
    return typeof v === "string" ? v : undefined;
  };
  const binPath = str("bin");
  const archivePath = str("archive");
  const chromePath = str("chrome-path");
  return {
    ...(binPath !== undefined ? { binPath } : {}),
    ...(archivePath !== undefined ? { archivePath } : {}),
    withLighthouse: flags.get("with-lighthouse") === true,
    ...(chromePath !== undefined ? { chromePath } : {}),
  };
}

function assertCheck(cond: unknown, message: string): asserts cond {
  if (cond === false || cond == null || cond === "" || cond === 0) {
    throw new Error(message);
  }
}

function assertJsonField(raw: string, field: string, expected?: unknown): void {
  const parsed: unknown = JSON.parse(raw);
  const actual: unknown =
    typeof parsed === "object" && parsed !== null
      ? Reflect.get(parsed, field)
      : undefined;
  assertCheck(
    expected !== undefined ? actual === expected : Boolean(actual),
    `Unexpected ${field} in JSON output: ${raw}`,
  );
}

function assertApiNotFoundResponse(raw: string): void {
  const parsed: unknown = JSON.parse(raw);
  assertCheck(
    typeof parsed === "object" &&
      parsed !== null &&
      Object.keys(parsed).length === 1,
    `Unexpected API 404 error envelope: ${raw}`,
  );
  const errorObj: unknown = Reflect.get(parsed, "error");
  assertCheck(
    typeof errorObj === "object" && errorObj !== null,
    `Unexpected API 404 error envelope: ${raw}`,
  );
  const errorKeys = Object.keys(errorObj);
  const hasValidKeys =
    errorKeys.length > 0 &&
    errorKeys.every((k) => k === "code" || k === "message" || k === "details");
  const code: unknown = Reflect.get(errorObj, "code");
  const message: unknown = Reflect.get(errorObj, "message");
  assertCheck(
    hasValidKeys &&
      code === "NOT_FOUND" &&
      typeof message === "string" &&
      message.length > 0,
    `Unexpected API 404 error envelope: ${raw}`,
  );
}

/**
 * Ensures `verify-bin.ts` only sends HTTP requests to the local loopback address.
 */
export function assertLoopbackUrl(url: string): void {
  const parsedUrl = new URL(url);
  assertCheck(
    parsedUrl.hostname === "127.0.0.1",
    `Refusing to fetch non-loopback URL: ${url}`,
  );
}

async function fetchChecked(
  url: string,
  expectedStatus: number,
  contentTypeIncludes?: string,
): Promise<Response> {
  assertLoopbackUrl(url);
  // fallow-ignore-next-line security-sink -- fetchChecked enforces loopback 127.0.0.1 host before calling fetch
  const res = await fetch(url);
  assertCheck(
    res.status === expectedStatus,
    `GET ${url} returned ${res.status} (expected ${expectedStatus})`,
  );
  if (contentTypeIncludes !== undefined && contentTypeIncludes.length > 0) {
    const contentType = res.headers.get("content-type") ?? "";
    assertCheck(
      contentType.includes(contentTypeIncludes),
      `GET ${url} content-type was ${contentType} (expected ${contentTypeIncludes})`,
    );
  }
  return res;
}

async function runCmd(
  cmd: string[],
  cwd: string,
  env: Record<string, string | undefined>,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(cmd, { cwd, env, stdout: "pipe", stderr: "pipe" });
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
}

async function readChunkWithTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  remainingMs: number,
): Promise<{ value?: Uint8Array | undefined; done: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const result = await Promise.race([
      reader.read(),
      new Promise<{ value?: Uint8Array | undefined; done: boolean }>(
        (resolveTimeout) => {
          timer = setTimeout(
            () => {
              timedOut = true;
              resolveTimeout({ done: true });
            },
            Math.max(0, remainingMs),
          );
        },
      ),
    ]);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- timedOut flips inside setTimeout callback while stream read awaits
    if (timedOut) {
      await reader.cancel();
    }
    return result;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes an outside-the-repo smoke verification suite against a compiled `devtools` binary or `.tar.gz` archive.
 */
export async function verifyStandaloneBinary(
  options: VerifyBinOptions = {},
): Promise<void> {
  const tmpDir = mkdtempSync(join(tmpdir(), "devtools-outside-verify-"));
  const homeDir = join(tmpDir, "home");
  const workDir = join(tmpDir, "work");
  Bun.spawnSync(["mkdir", "-p", homeDir, workDir]);

  try {
    const targetBin = join(tmpDir, "devtools");
    if (options.archivePath !== undefined && options.archivePath.length > 0) {
      const resolvedArchive = resolve(options.archivePath);
      assertCheck(
        existsSync(resolvedArchive),
        `Release archive not found: ${resolvedArchive}`,
      );
      const archive = new Bun.Archive(await Bun.file(resolvedArchive).bytes());
      await archive.extract(tmpDir, { glob: "devtools" });
      assertCheck(
        existsSync(targetBin),
        `Archive extraction failed: "devtools" binary not found in ${resolvedArchive}`,
      );
    } else {
      const resolvedBin = resolve(options.binPath ?? "dist/devtools");
      assertCheck(
        existsSync(resolvedBin),
        `Compiled binary not found: ${resolvedBin}`,
      );
      cpSync(resolvedBin, targetBin);
    }
    chmodSync(targetBin, 0o755);

    // Plant hostile CWD files to verify autoloadDotenv: false & autoloadBunfig: false
    // fallow-ignore-next-line security-sink -- static filename inside mkdtempSync temp directory
    writeFileSync(
      join(workDir, ".env"),
      "PORT=59999\nDEVTOOLS_STATIC_DIR=/nonexistent-hostile\n",
    );
    // fallow-ignore-next-line security-sink -- static filename inside mkdtempSync temp directory
    writeFileSync(join(workDir, "bunfig.toml"), 'preload = ["./evil.js"]\n');
    // fallow-ignore-next-line security-sink -- static filename inside mkdtempSync temp directory
    writeFileSync(
      join(workDir, "evil.js"),
      'throw new Error("Hostile bunfig preload executed!");\n',
    );

    const isolatedEnv: Record<string, string | undefined> = {
      HOME: homeDir,
      PATH: process.env.PATH,
      ...(process.env.DEVTOOLS_BROWSERS_DIR !== undefined &&
      process.env.DEVTOOLS_BROWSERS_DIR.length > 0
        ? { DEVTOOLS_BROWSERS_DIR: process.env.DEVTOOLS_BROWSERS_DIR }
        : {}),
    };

    // 1. --version & --help
    const ver = await runCmd([targetBin, "--version"], workDir, isolatedEnv);
    assertCheck(
      ver.exitCode === 0 && ver.stdout.trim().length > 0,
      `--version failed (${ver.exitCode}): ${ver.stderr}`,
    );

    const help = await runCmd([targetBin, "--help"], workDir, isolatedEnv);
    assertCheck(
      help.exitCode === 0 && help.stdout.includes("devtools"),
      `--help failed (${help.exitCode}): ${help.stderr}`,
    );

    // 2. devtools browser status --json
    const browserStatus = await runCmd(
      [targetBin, "browser", "status", "--json"],
      workDir,
      isolatedEnv,
    );
    assertCheck(
      browserStatus.stdout.trim().length > 0,
      "browser status --json produced empty stdout",
    );
    JSON.parse(browserStatus.stdout);

    // 3. devtools update --check --json against local mock server
    let mockPort = 0;
    const mockRelease = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req): Response {
        const { pathname } = new URL(req.url);
        return pathname === "/releases/latest"
          ? new Response(null, {
              status: 302,
              headers: {
                Location: `http://127.0.0.1:${mockPort}/releases/tag/v99.0.0`,
              },
            })
          : new Response("Not Found", { status: 404 });
      },
    });
    mockPort = mockRelease.port ?? 0;
    try {
      const upd = await runCmd(
        [targetBin, "update", "--check", "--json"],
        workDir,
        {
          ...isolatedEnv,
          DEVTOOLS_RELEASE_BASE_URL: `http://127.0.0.1:${mockPort}/releases`,
        },
      );
      assertCheck(
        upd.exitCode === 0,
        `update --check failed (${upd.exitCode}): ${upd.stderr}`,
      );
      assertJsonField(upd.stdout, "status", "update_available");
    } finally {
      void mockRelease.stop(true);
    }

    // 4. devtools web --port 0 (embedded frontend HTML + /api/health)
    const webProc = Bun.spawn([targetBin, "web", "--port", "0"], {
      cwd: workDir,
      env: isolatedEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const reader = webProc.stdout.getReader();
      let buf = "";
      let port = "";
      const deadline = Date.now() + (options.webStartupTimeoutMs ?? 10_000);
      let streamDone = false;
      while (!port && !streamDone && Date.now() < deadline) {
        // oxlint-disable-next-line no-await-in-loop -- Incremental stream read until port banner appears.
        const { value, done } = await readChunkWithTimeout(
          reader,
          deadline - Date.now(),
        );
        streamDone = done;
        buf += new TextDecoder().decode(value);
        port = /http:\/\/127\.0\.0\.1:(\d+)/.exec(buf)?.[1] ?? "";
      }
      assertCheck(
        Boolean(port),
        `devtools web failed to bind port. stdout=${buf}`,
      );
      const baseUrl = `http://127.0.0.1:${port}`;
      const htmlRes = await fetchChecked(`${baseUrl}/`, 200, "text/html");
      const htmlBody = await htmlRes.text();
      const staticAssetPath = /\/_next\/static\/[^"'\s)\\]+/.exec(
        htmlBody,
      )?.[0];
      assertCheck(
        Boolean(staticAssetPath),
        "GET / HTML did not reference an embedded /_next/static/ asset",
      );
      const assetRes = await fetchChecked(`${baseUrl}${staticAssetPath}`, 200);
      assertCheck(
        (await assetRes.arrayBuffer()).byteLength > 0,
        `GET ${staticAssetPath} returned empty body`,
      );

      const static404Res = await fetchChecked(
        `${baseUrl}/__devtools_verify_missing__`,
        404,
        "text/html",
      );
      assertCheck(
        (await static404Res.text()).trim().length > 0,
        "GET /__devtools_verify_missing__ returned empty 404.html body",
      );

      await fetchChecked(`${baseUrl}/api/health`, 200);

      const activeRes = await fetchChecked(
        `${baseUrl}/api/lighthouse/audits/active`,
        200,
        "application/json",
      );
      assertJsonField(await activeRes.text(), "active", false);

      const api404Res = await fetchChecked(
        `${baseUrl}/api/__devtools_verify_missing__`,
        404,
        "application/json",
      );
      assertApiNotFoundResponse(await api404Res.text());
    } finally {
      webProc.kill("SIGTERM");
      await webProc.exited;
    }

    // 5. Optional 1-fixture headless Chromium Lighthouse audit
    if (options.withLighthouse === true) {
      const fixtureServer = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch() {
          return new Response(
            '<!doctype html><html lang="en"><head><title>Verify</title></head><body><main><h1>OK</h1></main></body></html>',
            { headers: { "Content-Type": "text/html; charset=utf-8" } },
          );
        },
      });
      try {
        const lhArgs = [
          targetBin,
          "lighthouse",
          `http://127.0.0.1:${fixtureServer.port}/`,
          "--no-sandbox",
          "--json",
          ...(options.chromePath !== undefined && options.chromePath.length > 0
            ? ["--chrome-path", options.chromePath]
            : []),
        ];
        const lh = await runCmd(lhArgs, workDir, isolatedEnv);
        assertCheck(
          lh.exitCode === 0,
          `lighthouse failed (${lh.exitCode}): ${lh.stderr}`,
        );
        assertJsonField(lh.stdout, "finalUrl");
      } finally {
        void fixtureServer.stop(true);
      }
    }
  } finally {
    // fallow-ignore-next-line security-sink -- removes only mkdtempSync temp directory created in this function
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function runVerifyBinMain(
  isMain: boolean,
  argv: readonly string[] = process.argv.slice(2),
  verifyFn: typeof verifyStandaloneBinary = verifyStandaloneBinary,
): Promise<boolean> {
  if (!isMain) return false;
  await verifyFn(parseVerifyBinArgs(argv));
  console.log("Outside-repo binary verification passed.");
  return true;
}

void runVerifyBinMain(import.meta.main);
