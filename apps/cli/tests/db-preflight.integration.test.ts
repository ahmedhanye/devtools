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
import {
  BunDbPlatformLayer,
  initializeBaselineSchema,
  inspectDatabase,
  resolveDaemonPidPath,
  resolveEmbeddedMigrations,
  writeDaemonInfo,
} from "@devtools/db";
import type { LighthouseStore } from "@devtools/lighthouse/application";
import * as Effect from "effect/Effect";
import { createProgram, runCli } from "../src";
import { resolveCommandDbAccessMode } from "../src/app/program";

describe("CLI outer-layer preAction DB preflight (apps/cli)", () => {
  it("classifies declarative DB access modes for all CLI commands", () => {
    const program = createProgram();
    const webCmd = program.commands.find((c) => c.name() === "web")!;
    const browserCmd = program.commands.find((c) => c.name() === "browser")!;
    const browserStatus = browserCmd.commands.find(
      (c) => c.name() === "status",
    )!;
    const lhCmd = program.commands.find((c) => c.name() === "lighthouse")!;
    const lhList = lhCmd.commands.find((c) => c.name() === "list")!;
    const lhDiff = lhCmd.commands.find((c) => c.name() === "diff")!;
    const lhOpen = lhCmd.commands.find((c) => c.name() === "open")!;

    expect(resolveCommandDbAccessMode(program)).toBe("none");
    expect(resolveCommandDbAccessMode(browserStatus)).toBe("none");
    expect(resolveCommandDbAccessMode(lhList)).toBe("read");
    expect(resolveCommandDbAccessMode(lhDiff)).toBe("read");
    expect(resolveCommandDbAccessMode(lhOpen)).toBe("read");
    expect(resolveCommandDbAccessMode(webCmd)).toBe("read-write");

    // lighthouse without URL -> none; with URL -> read-write
    expect(resolveCommandDbAccessMode(lhCmd)).toBe("none");
    lhCmd.args = ["https://example.com"];
    expect(resolveCommandDbAccessMode(lhCmd)).toBe("read-write");
  });

  it("fails fast on corrupt DB in preAction before running lighthouse audit or launching Chromium", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-preflight-"));
    try {
      const dbPath = join(tmpDir, "corrupt.db");
      writeFileSync(dbPath, "corrupted bytes");

      const stderr: string[] = [];
      const exitCodes: number[] = [];
      let auditCalled = false;

      const program = createProgram({
        env: { DEVTOOLS_DB_PATH: dbPath },
        output: {
          writeStdout: () => {},
          writeStderr: (msg) => stderr.push(msg),
        },
        exit: (code = 1) => exitCodes.push(code),
      });
      program.exitOverride();

      const lhCmd = program.commands.find((c) => c.name() === "lighthouse")!;
      lhCmd.action(() => {
        auditCalled = true;
      });

      await expect(
        program.parseAsync([
          "node",
          "devtools",
          "lighthouse",
          "https://example.com",
        ]),
      ).rejects.toThrow();

      expect(auditCalled).toBe(false);
      expect(exitCodes).toEqual([1]);
      expect(stderr.join("\n")).toContain("corrupted");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("blocks outdated read-write migration while live daemon.json PID is active", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-daemon-guard-"));
    try {
      const dbPath = join(tmpDir, "devtools.db");
      const raw = new Database(dbPath, { create: true });
      const firstOnly = resolveEmbeddedMigrations(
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

        const stderr: string[] = [];
        const exitCodes: number[] = [];

        const program = createProgram({
          env: { DEVTOOLS_DB_PATH: dbPath },
          output: {
            writeStdout: () => {},
            writeStderr: (msg) => stderr.push(msg),
          },
          exit: (code = 1) => exitCodes.push(code),
        });
        program.exitOverride();

        await expect(
          program.parseAsync(["node", "devtools", "web"]),
        ).rejects.toThrow();

        expect(exitCodes).toEqual([1]);
        expect(stderr.join("\n")).toContain("devtools web");
      } finally {
        peerDaemon.kill();
        await peerDaemon.exited;
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("rejects outdated DB on read-only lighthouse list in preAction with upgrade guidance and zero backups", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-outdated-read-"));
    try {
      const dbPath = join(tmpDir, "outdated.db");
      const raw = new Database(dbPath, { create: true });
      const firstOnly = resolveEmbeddedMigrations(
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

      const stderr: string[] = [];
      const exitCodes: number[] = [];

      const program = createProgram({
        env: { DEVTOOLS_DB_PATH: dbPath },
        output: {
          writeStdout: () => {},
          writeStderr: (msg) => stderr.push(msg),
        },
        exit: (code = 1) => exitCodes.push(code),
      });
      program.exitOverride();

      await expect(
        program.parseAsync(["node", "devtools", "lighthouse", "list"]),
      ).rejects.toThrow();

      expect(exitCodes).toEqual([1]);
      expect(stderr.join("\n")).toContain("outdated");
      expect(stderr.join("\n")).toContain("devtools web");
      expect(existsSync(join(tmpDir, "backups"))).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("leaves zero files on disk when running read-only lighthouse list against missing DB", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-zerofile-"));
    try {
      const dbPath = join(tmpDir, "never-created", "devtools.db");
      const stdout: string[] = [];
      await runCli(["node", "devtools", "lighthouse", "list", "--json"], {
        env: { DEVTOOLS_DB_PATH: dbPath },
        output: {
          writeStdout: (msg) => stdout.push(msg),
          writeStderr: () => {},
        },
      });
      expect(JSON.parse(stdout.join("\n"))).toEqual([]);
      expect(existsSync(dbPath)).toBe(false);
      expect(existsSync(join(tmpDir, "never-created"))).toBe(false);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("auto-upgrades outdated DB in preAction when no daemon is active, and runs update --check via program", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "devtools-cli-autoupgrade-"));
    try {
      const dbPath = join(tmpDir, "devtools.db");
      const raw = new Database(dbPath, { create: true });
      const firstOnly = resolveEmbeddedMigrations(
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

      let auditRan = false;
      const program = createProgram({
        env: { DEVTOOLS_DB_PATH: dbPath },
      });
      const lhCmd = program.commands.find((c) => c.name() === "lighthouse")!;
      lhCmd.action(() => {
        auditRan = true;
      });
      await program.parseAsync([
        "node",
        "devtools",
        "lighthouse",
        "https://example.com",
      ]);
      expect(auditRan).toBe(true);
      expect(
        (
          await Effect.runPromise(
            inspectDatabase({ path: dbPath, mode: "read-write" }).pipe(
              Effect.provide(BunDbPlatformLayer),
            ),
          )
        ).status,
      ).toBe("current");

      // Exercise update registration & checkLiveDaemon callback via program
      const updateExits: number[] = [];
      const updateOut: string[] = [];
      const updateErr: string[] = [];
      const updateProgram = createProgram({
        env: { DEVTOOLS_DB_PATH: dbPath },
        output: {
          writeStdout: (msg) => updateOut.push(msg),
          writeStderr: (msg) => updateErr.push(msg),
        },
        exit: (c = 1) => updateExits.push(c),
      });
      await updateProgram.parseAsync([
        "node",
        "devtools",
        "update",
        "--check",
        "--json",
      ]);
      expect(updateExits).toEqual([1]);
      expect(updateOut.length).toBeGreaterThan(0);
      expect(JSON.parse(updateOut[0]!).daemonRunning).toBe(false);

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
      const liveExits: number[] = [];
      const liveOut: string[] = [];
      const liveProgram = createProgram({
        env: { DEVTOOLS_DB_PATH: dbPath },
        output: {
          writeStdout: (msg) => liveOut.push(msg),
          writeStderr: () => {},
        },
        exit: (c = 1) => liveExits.push(c),
      });
      await liveProgram.parseAsync([
        "node",
        "devtools",
        "update",
        "--check",
        "--json",
      ]);
      expect(liveExits).toEqual([1]);
      expect(liveOut.length).toBeGreaterThan(0);
      expect(JSON.parse(liveOut[0]!).daemonRunning).toBe(true);

      // Exercise preAction error without deps.output (falls back to console.error)
      const corruptPath = join(tmpDir, "corrupt.db");
      writeFileSync(corruptPath, "corrupt");
      const fallbackExits: number[] = [];
      const fallbackProgram = createProgram({
        env: { DEVTOOLS_DB_PATH: corruptPath },
        exit: (c = 1) => fallbackExits.push(c),
      });
      fallbackProgram.exitOverride();
      await expect(
        fallbackProgram.parseAsync(["node", "devtools", "web"]),
      ).rejects.toThrow();
      expect(fallbackExits).toEqual([1]);

      // Custom openStore skips ambient preflight unless preflightDb: true is set
      const customExits: number[] = [];
      const customOut: string[] = [];
      const notUsed = (): Promise<never> =>
        Promise.reject(new Error("Not used in test"));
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
      const customProgram = createProgram({
        openStore: () => mockStore,
        env: { DEVTOOLS_DB_PATH: corruptPath },
        output: {
          writeStdout: (msg) => customOut.push(msg),
          writeStderr: () => {},
        },
        exit: (c = 1) => customExits.push(c),
      });
      await customProgram.parseAsync([
        "node",
        "devtools",
        "lighthouse",
        "list",
        "--json",
      ]);
      expect(customExits).toEqual([]);
      expect(JSON.parse(customOut[0]!)).toEqual([]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
