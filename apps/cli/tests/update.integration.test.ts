import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { describe, expect, it } from "bun:test";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  runUpdateCommand,
  UpdateCommandResultSchema,
} from "../src/commands/update";

function createTarGzArchive(
  workDir: string,
  binaryContent: string,
  archiveName: string,
): { archiveBytes: Uint8Array; sha256: string } {
  const srcDir = join(workDir, "pkg");
  const binPath = join(srcDir, "devtools");
  const outTar = join(workDir, archiveName);
  Bun.spawnSync(["mkdir", "-p", srcDir]);
  writeFileSync(binPath, binaryContent, "utf8");
  chmodSync(binPath, 0o755);
  const tarRes = Bun.spawnSync([
    "tar",
    "-czf",
    outTar,
    "-C",
    srcDir,
    "devtools",
  ]);
  if (tarRes.exitCode !== 0) {
    throw new Error(`tar failed: ${tarRes.stderr.toString()}`);
  }
  const archiveBytes = new Uint8Array(readFileSync(outTar));
  const sha256 = createHash("sha256").update(archiveBytes).digest("hex");
  return { archiveBytes, sha256 };
}

describe("devtools update mock-server lifecycle (Integration)", () => {
  it("supports --check, SHA-256 verification, smoke-test, atomic swap, --json, and live daemon warning", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-update-int-"));
    const installDir = join(tmpDir, "bin");
    const buildDir = join(tmpDir, "release-build");
    Bun.spawnSync(["mkdir", "-p", installDir, buildDir]);
    const execPath = join(installDir, "devtools");
    writeFileSync(execPath, "#!/bin/sh\necho 0.1.0\n");
    chmodSync(execPath, 0o755);

    const newScript = "#!/bin/sh\necho 0.2.0\n";
    const { archiveBytes, sha256 } = createTarGzArchive(
      buildDir,
      newScript,
      "devtools-linux-x64.tar.gz",
    );
    const sumsText = `${sha256}  devtools-linux-x64.tar.gz\n`;

    let port = 0;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req): Response {
        const { pathname } = new URL(req.url);
        if (pathname === "/releases/latest") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: `http://127.0.0.1:${port}/releases/tag/v0.2.0`,
            },
          });
        }
        if (pathname === "/releases/download/v0.2.0/SHA256SUMS.txt") {
          return new Response(sumsText, { status: 200 });
        }
        if (
          pathname === "/releases/download/v0.2.0/devtools-linux-x64.tar.gz"
        ) {
          return new Response(Buffer.from(archiveBytes), { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    port = server.port ?? 0;

    try {
      const releaseBaseUrl = `http://127.0.0.1:${server.port}/releases`;

      // 1. --check mode
      const checkOut: string[] = [];
      const checkRes = await runUpdateCommand(
        { check: true, json: true },
        {
          ownership: { isStandalone: true, execPath },
          currentVersion: "0.1.0",
          platform: "linux",
          arch: "x64",
          releaseBaseUrl,
          checkLiveDaemon: () => false,
          log: (msg) => checkOut.push(msg),
          error: () => {},
          exit: () => {},
        },
      );
      expect(UpdateCommandResultSchema.parse(checkRes).status).toBe(
        "update_available",
      );
      expect(readFileSync(execPath, "utf8")).toContain("0.1.0");

      // 2. Full update with live daemon warning
      const updateOut: string[] = [];
      const updateRes = await runUpdateCommand(
        { json: true },
        {
          ownership: { isStandalone: true, execPath },
          currentVersion: "0.1.0",
          platform: "linux",
          arch: "x64",
          releaseBaseUrl,
          checkLiveDaemon: () => true,
          log: (msg) => updateOut.push(msg),
          error: () => {},
          exit: () => {},
        },
      );
      expect(updateRes.status).toBe("updated");
      expect(updateRes.updated).toBe(true);
      expect(updateRes.daemonRunning).toBe(true);
      expect(updateRes.warnings).toHaveLength(1);
      expect(readFileSync(execPath, "utf8")).toBe(newScript);
      expect(statSync(execPath).mode & 0o755).toBe(0o755);

      // 3. Already up to date
      const upToDateRes = await runUpdateCommand(
        { json: true },
        {
          ownership: { isStandalone: true, execPath },
          currentVersion: "0.2.0",
          platform: "linux",
          arch: "x64",
          releaseBaseUrl,
          checkLiveDaemon: () => false,
          log: () => {},
          error: () => {},
          exit: () => {},
        },
      );
      expect(upToDateRes.status).toBe("up_to_date");
      expect(upToDateRes.updated).toBe(false);
    } finally {
      await server.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("aborts cleanly when SHA-256 verification fails without replacing binary", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-update-sha-"));
    const installDir = join(tmpDir, "bin");
    const buildDir = join(tmpDir, "release-build");
    Bun.spawnSync(["mkdir", "-p", installDir, buildDir]);
    const execPath = join(installDir, "devtools");
    writeFileSync(execPath, "original-binary");
    chmodSync(execPath, 0o755);

    const { archiveBytes } = createTarGzArchive(
      buildDir,
      "#!/bin/sh\necho 0.2.0\n",
      "devtools-linux-x64.tar.gz",
    );

    let shaPort = 0;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req): Response {
        const { pathname } = new URL(req.url);
        if (pathname === "/releases/latest") {
          return new Response(null, {
            status: 302,
            headers: {
              Location: `http://127.0.0.1:${shaPort}/releases/tag/v0.2.0`,
            },
          });
        }
        if (pathname === "/releases/download/v0.2.0/SHA256SUMS.txt") {
          return new Response(`${"0".repeat(64)}  devtools-linux-x64.tar.gz\n`);
        }
        if (
          pathname === "/releases/download/v0.2.0/devtools-linux-x64.tar.gz"
        ) {
          return new Response(Buffer.from(archiveBytes));
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    shaPort = server.port ?? 0;

    try {
      const exitCodes: number[] = [];
      const res = await runUpdateCommand(
        {},
        {
          ownership: { isStandalone: true, execPath },
          currentVersion: "0.1.0",
          platform: "linux",
          arch: "x64",
          releaseBaseUrl: `http://127.0.0.1:${server.port}/releases`,
          checkLiveDaemon: () => false,
          log: () => {},
          error: () => {},
          exit: (code) => exitCodes.push(code),
        },
      );
      expect(res.status).toBe("error");
      expect(res.message).toContain("SHA-256 verification failed");
      expect(exitCodes).toEqual([1]);
      expect(readFileSync(execPath, "utf8")).toBe("original-binary");
    } finally {
      await server.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("handles human output, blocked ownership, lockfile conflict, smoke-test failure, and AbortSignal cancellation", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-update-edge-"));
    const installDir = join(tmpDir, "bin");
    const buildDir = join(tmpDir, "pkg");
    Bun.spawnSync(["mkdir", "-p", installDir, buildDir]);
    const execPath = join(installDir, "devtools");
    writeFileSync(execPath, "#!/bin/sh\necho 0.1.0\n");
    chmodSync(execPath, 0o755);

    const { archiveBytes, sha256 } = createTarGzArchive(
      buildDir,
      "#!/bin/sh\necho 9.9.9\n",
      "devtools-linux-x64.tar.gz",
    );

    const logs: string[] = [];
    const errs: string[] = [];
    const exits: number[] = [];

    // 1. Blocked non-standalone in human mode
    const blockedRes = await runUpdateCommand(
      {},
      {
        ownership: { isStandalone: false, execPath },
        log: (m) => logs.push(m),
        error: (m) => errs.push(m),
        exit: (c) => exits.push(c),
      },
    );
    expect(blockedRes.status).toBe("blocked");
    expect(exits).toEqual([1]);

    // 2. OS-backed exclusive lock contention
    const lockPath = join(installDir, ".devtools-update.lock");
    const activeLock = new Database(lockPath, { create: true });
    activeLock.run("PRAGMA busy_timeout = 0;");
    activeLock.run("PRAGMA locking_mode = EXCLUSIVE;");
    activeLock.run("BEGIN EXCLUSIVE;");
    try {
      const lockedRes = await runUpdateCommand(
        {},
        {
          ownership: { isStandalone: true, execPath },
          currentVersion: "0.1.0",
          platform: "linux",
          arch: "x64",
          fetch: async () =>
            new Response(null, {
              status: 302,
              headers: {
                Location:
                  "https://github.com/AhmedHanye/devtools/releases/tag/v0.2.0",
              },
            }),
          log: (m) => logs.push(m),
          error: (m) => errs.push(m),
          exit: (c) => exits.push(c),
        },
      );
      expect(lockedRes.status).toBe("error");
      expect(lockedRes.message).toContain("already in progress");
    } finally {
      activeLock.close(true);
    }

    // 3. Smoke test mismatch + AbortSignal cancellation
    let latestTag: string | null = "v0.2.0";
    let edgeMockPort = 0;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req): Response {
        const { pathname } = new URL(req.url);
        if (pathname === "/releases/latest" && latestTag !== null) {
          return new Response(null, {
            status: 302,
            headers: {
              Location: `http://127.0.0.1:${edgeMockPort}/releases/tag/${latestTag}`,
            },
          });
        }
        if (pathname === "/releases/download/v0.2.0/SHA256SUMS.txt") {
          return new Response(`${sha256}  devtools-linux-x64.tar.gz\n`);
        }
        if (
          pathname === "/releases/download/v0.2.0/devtools-linux-x64.tar.gz"
        ) {
          return new Response(Buffer.from(archiveBytes));
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    edgeMockPort = server.port ?? 0;

    try {
      const mismatchRes = await runUpdateCommand(
        {},
        {
          ownership: { isStandalone: true, execPath },
          currentVersion: "0.1.0",
          platform: "linux",
          arch: "x64",
          releaseBaseUrl: `http://127.0.0.1:${server.port}/releases///`,
          log: (m) => logs.push(m),
          error: (m) => errs.push(m),
          exit: (c) => exits.push(c),
        },
      );
      expect(mismatchRes.status).toBe("error");
      expect(mismatchRes.message).toContain("reported version");

      const abortLogs: string[] = [];
      const abortErrs: string[] = [];
      const abortExits: number[] = [];
      const ac = new AbortController();
      ac.abort();
      const abortRes = await runUpdateCommand(
        {},
        {
          ownership: { isStandalone: true, execPath },
          signal: ac.signal,
          releaseBaseUrl: `http://127.0.0.1:${server.port}/releases`,
          log: (m) => abortLogs.push(m),
          error: (m) => abortErrs.push(m),
          exit: (c) => abortExits.push(c),
        },
      );
      expect(abortRes.message).toBe("Update cancelled.");
      expect(abortExits).toEqual([130]);
      expect(abortLogs).toEqual([]);
      expect(abortErrs).toEqual([]);

      // Signal aborted with a non-AbortError thrown by fetch still cancels silently
      const acNonAbortErr = new AbortController();
      acNonAbortErr.abort();
      const abort2Logs: string[] = [];
      const abort2Errs: string[] = [];
      const abort2Exits: number[] = [];
      const abortNonAbortRes = await runUpdateCommand(
        {},
        {
          ownership: { isStandalone: true, execPath },
          signal: acNonAbortErr.signal,
          fetch: async () => {
            throw new Error("underlying network error");
          },
          log: (m) => abort2Logs.push(m),
          error: (m) => abort2Errs.push(m),
          exit: (c) => abort2Exits.push(c),
        },
      );
      expect(abortNonAbortRes.status).toBe("error");
      expect(abortNonAbortRes.message).toBe("Update cancelled.");
      expect(abort2Exits).toEqual([130]);
      expect(abort2Logs).toEqual([]);
      expect(abort2Errs).toEqual([]);

      // Non-Error rejection in human and JSON modes emits error output
      const nonErrLogs: string[] = [];
      const nonErrErrs: string[] = [];
      const nonErrExits: number[] = [];
      const nonErrRes = await runUpdateCommand(
        {},
        {
          ownership: { isStandalone: true, execPath },
          fetch: async () => {
            // oxlint-disable-next-line typescript/only-throw-error
            throw "plain-string-error";
          },
          log: (m) => nonErrLogs.push(m),
          error: (m) => nonErrErrs.push(m),
          exit: (c) => nonErrExits.push(c),
        },
      );
      expect(nonErrRes.status).toBe("error");
      expect(nonErrRes.message).toBe("plain-string-error");
      expect(nonErrExits).toEqual([1]);
      expect(nonErrLogs).toEqual([]);
      expect(nonErrErrs.some((e) => e.includes("plain-string-error"))).toBe(
        true,
      );

      const nonErrJsonLogs: string[] = [];
      const nonErrJsonErrs: string[] = [];
      const nonErrJsonRes = await runUpdateCommand(
        { json: true },
        {
          ownership: { isStandalone: true, execPath },
          fetch: async () => {
            // oxlint-disable-next-line typescript/only-throw-error
            throw "json-string-error";
          },
          log: (m) => nonErrJsonLogs.push(m),
          error: (m) => nonErrJsonErrs.push(m),
          exit: () => {},
        },
      );
      expect(nonErrJsonRes.status).toBe("error");
      expect(nonErrJsonRes.message).toBe("json-string-error");
      expect(nonErrJsonErrs).toEqual([]);
      expect(nonErrJsonLogs).toHaveLength(1);
      expect(nonErrJsonLogs[0]).toContain("json-string-error");

      // 4. 404 on /latest and SHA256SUMS.txt
      for (const tag of [null, "v0.9.9"]) {
        latestTag = tag;
        const errRes = await runUpdateCommand(
          {},
          {
            ownership: { isStandalone: true, execPath },
            currentVersion: "0.1.0",
            platform: "linux",
            arch: "x64",
            releaseBaseUrl: `http://127.0.0.1:${server.port}/releases`,
            log: (m) => logs.push(m),
            error: (m) => errs.push(m),
            exit: (c) => exits.push(c),
          },
        );
        expect(errRes.status).toBe("error");
        if (tag === null) {
          expect(errRes.message).toContain(
            "No published release may exist yet",
          );
        }
      }

      // 5. Human-mode updated output with daemonRunning warning
      const validTar = createTarGzArchive(
        buildDir,
        "#!/bin/sh\necho 0.2.0\n",
        "devtools-linux-x64-human.tar.gz",
      );
      let humanPort = 0;
      const humanServer = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(req): Response {
          const { pathname } = new URL(req.url);
          if (pathname === "/releases/latest") {
            return new Response(null, {
              status: 302,
              headers: {
                Location: `http://127.0.0.1:${humanPort}/releases/tag/v0.2.0`,
              },
            });
          }
          if (pathname === "/releases/download/v0.2.0/SHA256SUMS.txt") {
            return new Response(
              `${validTar.sha256}  devtools-linux-x64.tar.gz\n`,
            );
          }
          if (
            pathname === "/releases/download/v0.2.0/devtools-linux-x64.tar.gz"
          ) {
            return new Response(Buffer.from(validTar.archiveBytes));
          }
          return new Response("Not Found", { status: 404 });
        },
      });
      humanPort = humanServer.port ?? 0;
      try {
        const humanRes = await runUpdateCommand(
          {},
          {
            ownership: { isStandalone: true, execPath },
            currentVersion: "0.1.0",
            platform: "linux",
            arch: "x64",
            releaseBaseUrl: `http://127.0.0.1:${humanServer.port}/releases`,
            checkLiveDaemon: () => true,
            log: (m) => logs.push(m),
            error: (m) => errs.push(m),
            exit: (c) => exits.push(c),
          },
        );
        expect(humanRes.status).toBe("updated");
        expect(errs.some((e) => e.includes("Warning:"))).toBe(true);
        // 5b. Leftover lockfile from previously exited process does not block update, and cancellation during smokeTest aborts before swap
        const priorLock = new Database(lockPath, { create: true });
        priorLock.run("PRAGMA locking_mode = EXCLUSIVE;");
        priorLock.run("BEGIN EXCLUSIVE;");
        priorLock.close(true);

        const smokeAbortController = new AbortController();
        const smokeAbortExits: number[] = [];
        writeFileSync(execPath, "pre-smoke-abort-binary");
        const smokeAbortRes = await runUpdateCommand(
          {},
          {
            ownership: { isStandalone: true, execPath },
            currentVersion: "0.1.0",
            platform: "linux",
            arch: "x64",
            signal: smokeAbortController.signal,
            releaseBaseUrl: `http://127.0.0.1:${humanServer.port}/releases`,
            smokeTest: async () => {
              smokeAbortController.abort();
              return "0.2.0";
            },
            checkLiveDaemon: () => false,
            log: () => {},
            error: () => {},
            exit: (c) => smokeAbortExits.push(c),
          },
        );
        expect(smokeAbortRes.status).toBe("error");
        expect(smokeAbortRes.message).toBe("Update cancelled.");
        expect(smokeAbortExits).toEqual([130]);
        expect(readFileSync(execPath, "utf8")).toBe("pre-smoke-abort-binary");

        const recoveredLogs: string[] = [];
        const recoveredErrs: string[] = [];
        const recoveredRes = await runUpdateCommand(
          {},
          {
            ownership: { isStandalone: true, execPath },
            currentVersion: "0.1.0",
            platform: "linux",
            arch: "x64",
            releaseBaseUrl: `http://127.0.0.1:${humanServer.port}/releases`,
            checkLiveDaemon: () => false,
            log: (m) => recoveredLogs.push(m),
            error: (m) => recoveredErrs.push(m),
            exit: (c) => exits.push(c),
          },
        );
        expect(recoveredRes.status).toBe("updated");
        expect(recoveredRes.daemonRunning).toBe(false);
        expect(recoveredRes.warnings).toEqual([]);
        expect(recoveredErrs).toEqual([]);
        expect(recoveredLogs.some((m) => m.includes("Updated devtools"))).toBe(
          true,
        );
      } finally {
        await humanServer.stop(true);
      }

      // 6. Edge errors: followed redirect URL, tar extraction failure, missing binary in tar, smoke exit 1, archive 404
      const badTar = createTarGzArchive(
        buildDir,
        "#!/bin/sh\nexit 2\n",
        "bad-smoke.tar.gz",
      );
      const noBinDir = join(tmpDir, "no-bin-pkg");
      Bun.spawnSync(["mkdir", "-p", noBinDir]);
      writeFileSync(join(noBinDir, "other.txt"), "hi");
      const noBinTarPath = join(tmpDir, "no-bin.tar.gz");
      Bun.spawnSync(["tar", "-czf", noBinTarPath, "-C", noBinDir, "other.txt"]);
      const noBinBytes = new Uint8Array(readFileSync(noBinTarPath));
      const noBinSha = createHash("sha256").update(noBinBytes).digest("hex");
      const badBytes = Buffer.from("not-a-tar-gz");
      const badBytesSha = createHash("sha256").update(badBytes).digest("hex");

      let edgePort = 0;
      let edgeLatestTag = "v0.3.0";
      const edgeServer = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(req): Response {
          const { pathname } = new URL(req.url);
          if (pathname === "/releases/latest") {
            return new Response(null, {
              status: 302,
              headers: {
                Location: `http://127.0.0.1:${edgePort}/releases/tag/${edgeLatestTag}`,
              },
            });
          }
          if (pathname === "/releases/download/v0.3.0/SHA256SUMS.txt") {
            return new Response(
              `${badTar.sha256}  devtools-linux-x64.tar.gz\n`,
            );
          }
          if (pathname === "/releases/download/v0.4.0/SHA256SUMS.txt") {
            return new Response(`${badBytesSha}  devtools-linux-x64.tar.gz\n`);
          }
          if (
            pathname === "/releases/download/v0.4.0/devtools-linux-x64.tar.gz"
          ) {
            return new Response(badBytes);
          }
          if (pathname === "/releases/download/v0.5.0/SHA256SUMS.txt") {
            return new Response(`${noBinSha}  devtools-linux-x64.tar.gz\n`);
          }
          if (
            pathname === "/releases/download/v0.5.0/devtools-linux-x64.tar.gz"
          ) {
            return new Response(Buffer.from(noBinBytes));
          }
          if (pathname === "/releases/download/v0.6.0/SHA256SUMS.txt") {
            return new Response(
              `${badTar.sha256}  devtools-linux-x64.tar.gz\n`,
            );
          }
          if (
            pathname === "/releases/download/v0.6.0/devtools-linux-x64.tar.gz"
          ) {
            return new Response(Buffer.from(badTar.archiveBytes));
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      edgePort = edgeServer.port ?? 0;

      try {
        for (const ver of ["0.3.0", "0.4.0", "0.5.0", "0.6.0"]) {
          edgeLatestTag = `v${ver}`;
          const r = await runUpdateCommand(
            {},
            {
              ownership: { isStandalone: true, execPath },
              currentVersion: "0.1.0",
              platform: "linux",
              arch: "x64",
              releaseBaseUrl: `http://127.0.0.1:${edgeServer.port}/releases`,
              log: () => {},
              error: () => {},
              exit: () => {},
            },
          );
          expect(r.status).toBe("error");
        }

        // Mock fetch returning res.ok && res.url for /releases/latest
        const urlFallbackRes = await runUpdateCommand(
          { check: true },
          {
            ownership: { isStandalone: true, execPath },
            currentVersion: "0.1.0",
            platform: "linux",
            arch: "x64",
            releaseBaseUrl: "http://127.0.0.1/releases",
            fetch: async () => {
              const r = new Response(null, { status: 200 });
              Object.defineProperty(r, "url", {
                value:
                  "https://github.com/AhmedHanye/devtools/releases/tag/v0.8.0",
              });
              return r;
            },
            log: () => {},
            error: () => {},
            exit: () => {},
          },
        );
        expect(urlFallbackRes.status).toBe("update_available");
        expect(urlFallbackRes.targetVersion).toBe("0.8.0");

        // Non-contention lockfile error (non-SQLite garbage at lockPath throws inside lock setup)
        writeFileSync(lockPath, "not-a-sqlite-file");
        const corruptLockRes = await runUpdateCommand(
          {},
          {
            ownership: { isStandalone: true, execPath },
            currentVersion: "0.1.0",
            platform: "linux",
            arch: "x64",
            fetch: async () =>
              new Response(null, {
                status: 302,
                headers: {
                  Location:
                    "https://github.com/AhmedHanye/devtools/releases/tag/v0.2.0",
                },
              }),
            log: () => {},
            error: () => {},
            exit: () => {},
          },
        );
        expect(corruptLockRes.status).toBe("error");
        rmSync(lockPath, { force: true });

        // Non-EEXIST lockfile error (nonexistent parent directory)
        const enoentLockRes = await runUpdateCommand(
          {},
          {
            ownership: {
              isStandalone: true,
              execPath: join(tmpDir, "missing-dir", "devtools"),
              realpath: (p) => p,
              exists: () => false,
              checkWritable: () => true,
            },
            currentVersion: "0.1.0",
            platform: "linux",
            arch: "x64",
            fetch: async () =>
              new Response(null, {
                status: 302,
                headers: {
                  Location:
                    "https://github.com/AhmedHanye/devtools/releases/tag/v0.2.0",
                },
              }),
            log: () => {},
            error: () => {},
            exit: () => {},
          },
        );
        expect(enoentLockRes.status).toBe("error");
      } finally {
        await edgeServer.stop(true);
      }
    } finally {
      await server.stop(true);
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
