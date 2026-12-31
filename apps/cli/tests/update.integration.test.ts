import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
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

import { STRICT_DECODE_OPTIONS } from "@devtools/core";
import * as Schema from "effect/Schema";

import {
  runUpdateCommand,
  UpdateCommandResultSchema,
} from "../src/commands/update";

async function createTarGzArchive(
  workDir: string,
  binaryContent: string,
  archiveName: string,
): Promise<{ archiveBytes: Uint8Array; sha256: string }> {
  const outTar = join(workDir, archiveName);
  await Bun.Archive.write(
    outTar,
    { devtools: binaryContent },
    { compress: "gzip" },
  );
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
    const { archiveBytes, sha256 } = await createTarGzArchive(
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
      const { result: checkRes, exitCode: checkExit } = await runUpdateCommand(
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
        },
      );
      expect(checkExit).toBe(0);
      expect(
        Schema.decodeUnknownSync(
          UpdateCommandResultSchema,
          STRICT_DECODE_OPTIONS,
        )(checkRes).status,
      ).toBe("update_available");
      expect(readFileSync(execPath, "utf8")).toContain("0.1.0");

      // 2. Full update with live daemon warning
      const updateOut: string[] = [];
      const { result: updateRes, exitCode: updateExit } =
        await runUpdateCommand(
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
          },
        );
      expect(updateExit).toBe(0);
      expect(updateRes.status).toBe("updated");
      expect(updateRes.updated).toBe(true);
      expect(updateRes.daemonRunning).toBe(true);
      expect(updateRes.warnings).toHaveLength(1);
      expect(readFileSync(execPath, "utf8")).toBe(newScript);
      expect(statSync(execPath).mode & 0o755).toBe(0o755);

      // 3. Already up to date
      const { result: upToDateRes, exitCode: upToDateExit } =
        await runUpdateCommand(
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
          },
        );
      expect(upToDateExit).toBe(0);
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

    const { archiveBytes } = await createTarGzArchive(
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
      const { result: res, exitCode } = await runUpdateCommand(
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
        },
      );
      expect(res.status).toBe("error");
      expect(res.message).toContain("SHA-256 verification failed");
      expect(exitCode).toBe(1);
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

    const { archiveBytes, sha256 } = await createTarGzArchive(
      buildDir,
      "#!/bin/sh\necho 9.9.9\n",
      "devtools-linux-x64.tar.gz",
    );

    const logs: string[] = [];
    const errs: string[] = [];

    // 1. Blocked non-standalone in human mode
    const { result: blockedRes, exitCode: blockedExit } =
      await runUpdateCommand(
        {},
        {
          ownership: { isStandalone: false, execPath },
          log: (m) => logs.push(m),
          error: (m) => errs.push(m),
        },
      );
    expect(blockedRes.status).toBe("blocked");
    expect(blockedExit).toBe(1);

    // 2. OS-backed exclusive lock contention
    const lockPath = join(installDir, ".devtools-update.lock");
    const activeLock = new Database(lockPath, { create: true });
    activeLock.run("PRAGMA busy_timeout = 0;");
    activeLock.run("PRAGMA locking_mode = EXCLUSIVE;");
    activeLock.run("BEGIN EXCLUSIVE;");
    try {
      const { result: lockedRes, exitCode: lockedExit } =
        await runUpdateCommand(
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
          },
        );
      expect(lockedExit).toBe(1);
      expect(lockedRes.status).toBe("error");
      expect(lockedRes.message).toContain("already in progress");
    } finally {
      activeLock.close(true);
    }

    // 2b. Non-contention lock error without `.code` & ROLLBACK failure during lock release
    const origDbRun = Object.getOwnPropertyDescriptor(Database.prototype, "run")
      ?.value as typeof Database.prototype.run;
    try {
      Database.prototype.run = function (this: Database, query, ...args) {
        if (query === "BEGIN EXCLUSIVE;") {
          throw new Error("plain lock failure");
        }
        return origDbRun.call(this, query, ...args);
      };
      const { result: plainErrRes, exitCode: plainErrExit } =
        await runUpdateCommand(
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
          },
        );
      expect(plainErrExit).toBe(1);
      expect(plainErrRes.message).toContain("plain lock failure");
    } finally {
      Database.prototype.run = origDbRun;
    }

    // 2c. Schema encode failure in --json mode (malformed currentVersion via test seam)
    await expect(
      runUpdateCommand(
        { json: true },
        {
          ownership: { isStandalone: false, execPath },
          currentVersion: 123 as unknown as string,
          log: () => {},
          error: () => {},
        },
      ),
    ).rejects.toThrow();

    // 2d. Rollback error ignored cleanly during lock release
    try {
      Database.prototype.run = function (this: Database, query, ...args) {
        if (query === "ROLLBACK;") {
          throw new Error("no transaction active");
        }
        return origDbRun.call(this, query, ...args);
      };
      const { exitCode: rollbackExit } = await runUpdateCommand(
        {},
        {
          ownership: { isStandalone: true, execPath },
          currentVersion: "0.1.0",
          platform: "linux",
          arch: "x64",
          fetch: async (input) => {
            const url =
              typeof input === "string"
                ? input
                : input instanceof URL
                  ? input.href
                  : input.url;
            if (url.endsWith("/releases/latest")) {
              return new Response(null, {
                status: 302,
                headers: {
                  Location:
                    "https://github.com/AhmedHanye/devtools/releases/tag/v0.2.0",
                },
              });
            }
            return new Response("missing", { status: 404 });
          },
          log: () => {},
          error: () => {},
        },
      );
      expect(rollbackExit).toBe(1);
    } finally {
      Database.prototype.run = origDbRun;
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
      const { result: mismatchRes, exitCode: mismatchExit } =
        await runUpdateCommand(
          {},
          {
            ownership: { isStandalone: true, execPath },
            currentVersion: "0.1.0",
            platform: "linux",
            arch: "x64",
            releaseBaseUrl: `http://127.0.0.1:${server.port}/releases///`,
            log: (m) => logs.push(m),
            error: (m) => errs.push(m),
          },
        );
      expect(mismatchExit).toBe(1);
      expect(mismatchRes.status).toBe("error");
      expect(mismatchRes.message).toContain("reported version");

      const abortLogs: string[] = [];
      const abortErrs: string[] = [];
      const ac = new AbortController();
      ac.abort();
      const { result: abortRes, exitCode: abortExit } = await runUpdateCommand(
        {},
        {
          ownership: { isStandalone: true, execPath },
          signal: ac.signal,
          releaseBaseUrl: `http://127.0.0.1:${server.port}/releases`,
          log: (m) => abortLogs.push(m),
          error: (m) => abortErrs.push(m),
        },
      );
      expect(abortRes.message).toBe("Update cancelled.");
      expect(abortExit).toBe(130);
      expect(abortLogs).toEqual([]);
      expect(abortErrs).toEqual([]);

      // Signal aborted with a non-AbortError thrown by fetch still cancels silently
      const acNonAbortErr = new AbortController();
      acNonAbortErr.abort();
      const abort2Logs: string[] = [];
      const abort2Errs: string[] = [];
      const { result: abortNonAbortRes, exitCode: abort2Exit } =
        await runUpdateCommand(
          {},
          {
            ownership: { isStandalone: true, execPath },
            signal: acNonAbortErr.signal,
            fetch: async () => {
              throw new Error("underlying network error");
            },
            log: (m) => abort2Logs.push(m),
            error: (m) => abort2Errs.push(m),
          },
        );
      expect(abortNonAbortRes.status).toBe("error");
      expect(abortNonAbortRes.message).toBe("Update cancelled.");
      expect(abort2Exit).toBe(130);
      expect(abort2Logs).toEqual([]);
      expect(abort2Errs).toEqual([]);

      // Non-Error rejection in human and JSON modes emits error output
      const nonErrLogs: string[] = [];
      const nonErrErrs: string[] = [];
      const { result: nonErrRes, exitCode: nonErrExit } =
        await runUpdateCommand(
          {},
          {
            ownership: { isStandalone: true, execPath },
            fetch: async () => {
              // oxlint-disable-next-line typescript/only-throw-error -- intentional non-Error rejection test
              throw "plain-string-error";
            },
            log: (m) => nonErrLogs.push(m),
            error: (m) => nonErrErrs.push(m),
          },
        );
      expect(nonErrRes.status).toBe("error");
      expect(nonErrRes.message).toBe("plain-string-error");
      expect(nonErrExit).toBe(1);
      expect(nonErrLogs).toEqual([]);
      expect(nonErrErrs.some((e) => e.includes("plain-string-error"))).toBe(
        true,
      );

      const nonErrJsonLogs: string[] = [];
      const nonErrJsonErrs: string[] = [];
      const { result: nonErrJsonRes, exitCode: nonErrJsonExit } =
        await runUpdateCommand(
          { json: true },
          {
            ownership: { isStandalone: true, execPath },
            fetch: async () => {
              // oxlint-disable-next-line typescript/only-throw-error -- intentional non-Error rejection test
              throw "json-string-error";
            },
            log: (m) => nonErrJsonLogs.push(m),
            error: (m) => nonErrJsonErrs.push(m),
          },
        );
      expect(nonErrJsonExit).toBe(1);
      expect(nonErrJsonRes.status).toBe("error");
      expect(nonErrJsonRes.message).toBe("json-string-error");
      expect(nonErrJsonErrs).toEqual([]);
      expect(nonErrJsonLogs).toHaveLength(1);
      expect(nonErrJsonLogs[0]).toContain("json-string-error");

      // 4. 404 on /latest and SHA256SUMS.txt
      for (const tag of [null, "v0.9.9"]) {
        latestTag = tag;
        const { result: errRes, exitCode: errExit } = await runUpdateCommand(
          {},
          {
            ownership: { isStandalone: true, execPath },
            currentVersion: "0.1.0",
            platform: "linux",
            arch: "x64",
            releaseBaseUrl: `http://127.0.0.1:${server.port}/releases`,
            log: (m) => logs.push(m),
            error: (m) => errs.push(m),
          },
        );
        expect(errExit).toBe(1);
        expect(errRes.status).toBe("error");
        if (tag === null) {
          expect(errRes.message).toContain(
            "No published release may exist yet",
          );
        }
      }

      // 5. Human-mode updated output with daemonRunning warning
      const validTar = await createTarGzArchive(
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
        const { result: humanRes, exitCode: humanExit } =
          await runUpdateCommand(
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
            },
          );
        expect(humanExit).toBe(0);
        expect(humanRes.status).toBe("updated");
        expect(errs.some((e) => e.includes("Warning:"))).toBe(true);
        // 5b. Leftover lockfile from previously exited process does not block update, and cancellation during smokeTest aborts before swap
        const priorLock = new Database(lockPath, { create: true });
        priorLock.run("PRAGMA locking_mode = EXCLUSIVE;");
        priorLock.run("BEGIN EXCLUSIVE;");
        priorLock.close(true);

        const smokeAbortController = new AbortController();
        writeFileSync(execPath, "pre-smoke-abort-binary");
        const { result: smokeAbortRes, exitCode: smokeAbortExit } =
          await runUpdateCommand(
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
            },
          );
        expect(smokeAbortRes.status).toBe("error");
        expect(smokeAbortRes.message).toBe("Update cancelled.");
        expect(smokeAbortExit).toBe(130);
        expect(readFileSync(execPath, "utf8")).toBe("pre-smoke-abort-binary");

        const recoveredLogs: string[] = [];
        const recoveredErrs: string[] = [];
        const { result: recoveredRes, exitCode: recoveredExit } =
          await runUpdateCommand(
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
            },
          );
        expect(recoveredExit).toBe(0);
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
      const badTar = await createTarGzArchive(
        buildDir,
        "#!/bin/sh\nexit 2\n",
        "bad-smoke.tar.gz",
      );
      const noBinTarPath = join(tmpDir, "no-bin.tar.gz");
      await Bun.Archive.write(
        noBinTarPath,
        { "other.txt": "hi" },
        { compress: "gzip" },
      );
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
          const { result: r, exitCode: rExit } = await runUpdateCommand(
            {},
            {
              ownership: { isStandalone: true, execPath },
              currentVersion: "0.1.0",
              platform: "linux",
              arch: "x64",
              releaseBaseUrl: `http://127.0.0.1:${edgeServer.port}/releases`,
              log: () => {},
              error: () => {},
            },
          );
          expect(rExit).toBe(1);
          expect(r.status).toBe("error");
          if (ver === "0.4.0") {
            expect(r.message).toMatch(
              /^Failed to extract release archive .+: .+/,
            );
            expect(r.message).not.toContain("Error: ");
          }
        }

        // Mock fetch returning res.ok && res.url for /releases/latest
        const { result: urlFallbackRes, exitCode: urlFallbackExit } =
          await runUpdateCommand(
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
            },
          );
        expect(urlFallbackExit).toBe(0);
        expect(urlFallbackRes.status).toBe("update_available");
        expect(urlFallbackRes.targetVersion).toBe("0.8.0");

        // Non-contention lockfile error (non-SQLite garbage at lockPath throws inside lock setup)
        writeFileSync(lockPath, "not-a-sqlite-file");
        const { result: corruptLockRes, exitCode: corruptLockExit } =
          await runUpdateCommand(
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
            },
          );
        expect(corruptLockExit).toBe(1);
        expect(corruptLockRes.status).toBe("error");
        rmSync(lockPath, { force: true });

        // Non-EEXIST lockfile error (nonexistent parent directory)
        const { result: enoentLockRes, exitCode: enoentLockExit } =
          await runUpdateCommand(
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
            },
          );
        expect(enoentLockExit).toBe(1);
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
