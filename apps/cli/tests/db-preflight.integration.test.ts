import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createBufferOutput } from "@devtools/core/node";
import {
  BunDbPlatformLayer,
  initializeBaselineSchema,
  inspectDatabase,
  resolveDaemonPidPath,
  resolveEmbeddedMigrations,
  writeDaemonInfo,
} from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import { BunServices } from "@effect/platform-bun";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stdio from "effect/Stdio";
import * as TestConsole from "effect/testing/TestConsole";

import { runCli, runCliEffect } from "../src";

async function seedOutdatedDb(dbPath: string): Promise<void> {
  const raw = new Database(dbPath, { create: true });
  const firstOnly = await resolveEmbeddedMigrations(
    [{ tag: "0000_init", when: 1000 }],
    {
      "0000_init": readFileSync(
        join(import.meta.dir, "../../../packages/db/drizzle/0000_init.sql"),
        "utf8",
      ),
    },
  );
  await Effect.runPromise(
    initializeBaselineSchema(raw, firstOnly).pipe(
      Effect.provide(BunDbPlatformLayer),
    ),
  );
  raw.close(true);
}

describe("CLI outer-layer DB preflight (apps/cli)", () => {
  it("keeps DB-free commands unaffected by corrupt DB files", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-preflight-none-"));
    try {
      const dbPath = join(tmpDir, "corrupt.db");
      writeFileSync(dbPath, "corrupted bytes");

      const helpOut = createBufferOutput();
      expect(
        await runCli(["node", "devtools", "--help"], {
          env: { DEVTOOLS_DB_PATH: dbPath, NO_COLOR: "1" },
          output: helpOut,
        }),
      ).toBe(0);

      const lhHelpOut = createBufferOutput();
      expect(
        await runCli(["node", "devtools", "lighthouse"], {
          env: { DEVTOOLS_DB_PATH: dbPath, NO_COLOR: "1" },
          output: lhHelpOut,
        }),
      ).toBe(0);

      const browserOut = createBufferOutput();
      expect(
        await runCli(
          [
            "node",
            "devtools",
            "browser",
            "status",
            "--json",
            "--chrome-path",
            "/nonexistent-devtools-chrome",
          ],
          {
            env: { DEVTOOLS_DB_PATH: dbPath, NO_COLOR: "1" },
            output: browserOut,
          },
        ),
      ).toBe(1);
      expect(
        (JSON.parse(browserOut.stdout.join("\n")) as { found?: boolean }).found,
      ).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("fails fast on corrupt DB in preflight before running lighthouse audit or launching Chromium", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-preflight-"));
    try {
      const dbPath = join(tmpDir, "corrupt.db");
      writeFileSync(dbPath, "corrupted bytes");

      const output = createBufferOutput();
      let storeOpened = false;

      const exitCode = await runCli(
        ["node", "devtools", "lighthouse", "https://example.com"],
        {
          env: { DEVTOOLS_DB_PATH: dbPath, NO_COLOR: "1" },
          preflightDb: true,
          output,
          openStore: () => {
            storeOpened = true;
            throw new Error("should not open store");
          },
        },
      );

      expect(storeOpened).toBe(false);
      expect(exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain("corrupted");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks outdated read-write migration while live daemon.json PID is active", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-daemon-guard-"));
    try {
      const dbPath = join(tmpDir, "devtools.db");
      await seedOutdatedDb(dbPath);

      const pidPath = await Effect.runPromise(
        resolveDaemonPidPath({ dbPath }).pipe(
          Effect.provide(BunDbPlatformLayer),
        ),
      );
      const peerDaemon = Bun.spawn(["sleep", "30"], {
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        await Effect.runPromise(
          writeDaemonInfo(pidPath, {
            pid: peerDaemon.pid,
            port: 4000,
            hostname: "127.0.0.1",
            startedAt: new Date().toISOString(),
          }).pipe(Effect.provide(BunDbPlatformLayer)),
        );

        const output = createBufferOutput();
        const exitCode = await runCli(["node", "devtools", "web"], {
          env: { DEVTOOLS_DB_PATH: dbPath, NO_COLOR: "1" },
          output,
        });

        expect(exitCode).toBe(1);
        expect(output.stderr.join("\n")).toContain("devtools web");
      } finally {
        peerDaemon.kill();
        await peerDaemon.exited;
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects outdated DB on read-only lighthouse list, diff, and open in preflight with upgrade guidance and zero backups", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-outdated-read-"));
    try {
      const dbPath = join(tmpDir, "outdated.db");
      await seedOutdatedDb(dbPath);

      for (const args of [
        ["lighthouse", "list"],
        ["lighthouse", "diff", "a", "b"],
        ["lighthouse", "open", "a"],
      ]) {
        const output = createBufferOutput();
        const exitCode = await runCli(["node", "devtools", ...args], {
          env: { DEVTOOLS_DB_PATH: dbPath, NO_COLOR: "1" },
          output,
        });

        expect(exitCode).toBe(1);
        expect(output.stderr.join("\n")).toContain("outdated");
        expect(output.stderr.join("\n")).toContain("devtools web");
      }
      expect(existsSync(join(tmpDir, "backups"))).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("leaves zero files on disk when running read-only lighthouse list against missing DB", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-zerofile-"));
    try {
      const dbPath = join(tmpDir, "never-created", "devtools.db");
      const output = createBufferOutput();
      const exitCode = await runCli(
        ["node", "devtools", "lighthouse", "list", "--json"],
        {
          env: { DEVTOOLS_DB_PATH: dbPath, NO_COLOR: "1" },
          output,
        },
      );
      expect(exitCode).toBe(0);
      expect(JSON.parse(output.stdout.join("\n"))).toEqual([]);
      expect(existsSync(dbPath)).toBe(false);
      expect(existsSync(join(tmpDir, "never-created"))).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("auto-upgrades outdated DB in preflight when no daemon is active, and runs update --check via runCli", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-autoupgrade-"));
    try {
      const dbPath = join(tmpDir, "devtools.db");
      await seedOutdatedDb(dbPath);

      let auditRan = false;
      const upgradeOut = createBufferOutput();
      const notUsed = (): Promise<never> =>
        Promise.reject(new Error("Not used in test"));
      const upgradeStore: LighthouseStore = {
        dbPath,
        resolveArtifactsDir: async () => tmpDir,
        ensureReady: async () => {},
        insertRun: notUsed,
        listRuns: async () => [],
        listRunsWithTotal: async () => ({ runs: [], total: 0 }),
        getRun: notUsed,
        findPreviousRun: async () => null,
        diffRuns: notUsed,
        resolveReportHtmlPath: notUsed,
        persistBatch: notUsed,
        runAudit: async () => {
          auditRan = true;
          throw new Error("STOP_AFTER_PREFLIGHT");
        },
      };
      const upgradeExit = await runCli(
        ["node", "devtools", "lighthouse", "https://example.com"],
        {
          env: { DEVTOOLS_DB_PATH: dbPath, NO_COLOR: "1" },
          preflightDb: true,
          openStore: () => upgradeStore,
          output: upgradeOut,
        },
      );
      expect(upgradeExit).toBe(1);
      expect(auditRan).toBe(true);

      // Exercise openDbService rejection during outdated DB upgrade preflight
      const failDbPath = join(tmpDir, "fail-upgrade.db");
      await seedOutdatedDb(failDbPath);
      const failUpgradeOut = createBufferOutput();
      const failUpgradeExit = await runCli(
        ["node", "devtools", "lighthouse", "https://example.com"],
        {
          env: { DEVTOOLS_DB_PATH: failDbPath, NO_COLOR: "1" },
          preflightDb: true,
          openStore: () => upgradeStore,
          openDbService: async () => {
            throw new Error("upgrade open failed");
          },
          output: failUpgradeOut,
        },
      );
      expect(failUpgradeExit).toBe(1);
      expect(failUpgradeOut.stderr.join("\n")).toContain("upgrade open failed");

      // Exercise resolveDatabaseTargetPath rejection (throws on read inside preflight)
      const badEnv: Record<string, string | undefined> = { NO_COLOR: "1" };
      let envReads = 0;
      Object.defineProperty(badEnv, "DEVTOOLS_DB_PATH", {
        enumerable: true,
        get() {
          envReads += 1;
          if (envReads === 2) {
            throw new Error("env read failed");
          }
          return undefined;
        },
      });
      const badEnvOut = createBufferOutput();
      const badEnvExit = await runCli(
        ["node", "devtools", "lighthouse", "list"],
        {
          env: badEnv,
          preflightDb: true,
          openStore: () => upgradeStore,
          output: badEnvOut,
        },
      );
      expect(badEnvExit).toBe(1);
      expect(badEnvOut.stderr.join("\n")).toContain("env read failed");
      expect(
        (
          await Effect.runPromise(
            inspectDatabase({ path: dbPath, mode: "read-write" }).pipe(
              Effect.provide(BunDbPlatformLayer),
            ),
          )
        ).status,
      ).toBe("current");

      // Exercise update registration & checkLiveDaemon callback via runCli
      const updateOut = createBufferOutput();
      const updateExit = await runCli(
        ["node", "devtools", "update", "--check", "--json"],
        {
          env: {
            DEVTOOLS_DB_PATH: dbPath,
            DEVTOOLS_RELEASE_BASE_URL: "http://127.0.0.1:1/releases",
          },
          output: updateOut,
        },
      );
      expect(updateExit).toBe(1);
      expect(updateOut.stdout.length).toBeGreaterThan(0);
      expect(
        (JSON.parse(updateOut.stdout[0]!) as { daemonRunning?: boolean })
          .daemonRunning,
      ).toBe(false);

      // Exercise checkLiveDaemon returning true when a live daemon.json PID is present
      const pidPath = await Effect.runPromise(
        resolveDaemonPidPath({ dbPath }).pipe(
          Effect.provide(BunDbPlatformLayer),
        ),
      );
      await Effect.runPromise(
        writeDaemonInfo(pidPath, {
          pid: process.pid,
          port: 4000,
          hostname: "127.0.0.1",
          startedAt: new Date().toISOString(),
        }).pipe(Effect.provide(BunDbPlatformLayer)),
      );
      const liveOut = createBufferOutput();
      const liveExit = await runCli(
        ["node", "devtools", "update", "--check", "--json"],
        {
          env: {
            DEVTOOLS_DB_PATH: dbPath,
            DEVTOOLS_RELEASE_BASE_URL: "http://127.0.0.1:1/releases",
          },
          output: liveOut,
        },
      );
      expect(liveExit).toBe(1);
      expect(liveOut.stdout.length).toBeGreaterThan(0);
      expect(
        (JSON.parse(liveOut.stdout[0]!) as { daemonRunning?: boolean })
          .daemonRunning,
      ).toBe(true);

      // Exercise preflight error without deps.output via TestConsole (no global console mutation)
      const corruptPath = join(tmpDir, "corrupt.db");
      writeFileSync(corruptPath, "corrupt");
      const testLayer = Layer.mergeAll(
        BunServices.layer,
        TestConsole.layer,
        Stdio.layerTest({}),
      );
      const [fallbackExit, errorLines] = await Effect.runPromise(
        Effect.gen(function* () {
          const code = yield* runCliEffect(["web"], {
            env: { DEVTOOLS_DB_PATH: corruptPath, NO_COLOR: "1" },
          });
          const errs = yield* TestConsole.errorLines;
          return [code, errs] as const;
        }).pipe(Effect.provide(testLayer)),
      );
      expect(fallbackExit).toBe(1);
      expect(errorLines.join("\n")).toContain("corrupt");

      // Exercise commandOutput.writeStderr fallback via Console.error after preflight
      const [cmdErrExit, cmdErrLines] = await Effect.runPromise(
        Effect.gen(function* () {
          const code = yield* runCliEffect(
            ["lighthouse", "open", "missing-id"],
            {
              openStore: () => upgradeStore,
              env: { NO_COLOR: "1" },
            },
          );
          const errs = yield* TestConsole.errorLines;
          return [code, errs] as const;
        }).pipe(Effect.provide(testLayer)),
      );
      expect(cmdErrExit).toBe(1);
      expect(cmdErrLines.join("\n")).toContain("Not used in test");

      // Custom openStore skips ambient preflight unless preflightDb: true is set
      const customOut = createBufferOutput();
      const mockStore: LighthouseStore = {
        dbPath: ":memory:",
        resolveArtifactsDir: async () => tmpDir,
        ensureReady: async () => {},
        insertRun: notUsed,
        listRuns: async () => [],
        listRunsWithTotal: async () => ({ runs: [], total: 0 }),
        getRun: notUsed,
        findPreviousRun: async () => null,
        diffRuns: notUsed,
        resolveReportHtmlPath: notUsed,
        persistBatch: notUsed,
        runAudit: notUsed,
      };
      const customExit = await runCli(
        ["node", "devtools", "lighthouse", "list", "--json"],
        {
          openStore: () => mockStore,
          env: { DEVTOOLS_DB_PATH: corruptPath, NO_COLOR: "1" },
          output: customOut,
        },
      );
      expect(customExit).toBe(0);
      expect(JSON.parse(customOut.stdout[0]!)).toEqual([]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
