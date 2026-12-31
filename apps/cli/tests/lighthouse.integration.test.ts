import { describe, expect, test } from "bun:test";

import { createBufferOutput } from "@devtools/core/node";
import { createManagedDatabase } from "@devtools/db";
import { createLighthouseStore } from "@devtools/lighthouse/wiring";

import { runCli } from "../src";
import { runLighthouseOpenCommand } from "../src/commands/lighthouse/open";

describe("CLI Lighthouse Command Integration", () => {
  test("lighthouse --help outputs complete option and subcommand help", async () => {
    const output = createBufferOutput();
    const exitCode = await runCli(["bun", "devtools", "lighthouse", "--help"], {
      env: { NO_COLOR: "1" },
      output,
    });

    expect(exitCode).toBe(0);
    const stdout = output.stdout.join("\n");
    expect(stdout).toContain("USAGE");
    expect(stdout).toContain("devtools lighthouse");
    expect(stdout).toContain("--agent");
    expect(stdout).toContain("--fail-under");
    expect(stdout).toContain("--runs");
    expect(stdout).toContain("COMMANDS");
    expect(stdout).toContain("list");
    expect(stdout).toContain("diff");
    expect(stdout).toContain("open");
  });

  test("lighthouse list --help outputs list command options", async () => {
    const output = createBufferOutput();
    const exitCode = await runCli(
      ["bun", "devtools", "lighthouse", "list", "--help"],
      {
        env: { NO_COLOR: "1" },
        output,
      },
    );

    expect(exitCode).toBe(0);
    const stdout = output.stdout.join("\n");
    expect(stdout).toContain("devtools lighthouse list");
    expect(stdout).toContain("--url");
    expect(stdout).toContain("--form-factor");
    expect(stdout).toContain("--limit");
    expect(stdout).toContain("--json");
  });

  test("lighthouse diff --help outputs diff command options and arguments", async () => {
    const output = createBufferOutput();
    const exitCode = await runCli(
      ["bun", "devtools", "lighthouse", "diff", "--help"],
      {
        env: { NO_COLOR: "1" },
        output,
      },
    );

    expect(exitCode).toBe(0);
    const stdout = output.stdout.join("\n");
    expect(stdout).toContain("devtools lighthouse diff [flags] <id1> <id2>");
    expect(stdout).toContain("--json");
  });

  test("lighthouse open --help outputs open command options and arguments", async () => {
    const output = createBufferOutput();
    const exitCode = await runCli(
      ["bun", "devtools", "lighthouse", "open", "--help"],
      {
        env: { NO_COLOR: "1" },
        output,
      },
    );

    expect(exitCode).toBe(0);
    const stdout = output.stdout.join("\n");
    expect(stdout).toContain("devtools lighthouse open [flags] [<id>]");
  });

  test("invoking devtools lighthouse with no arguments displays help output", async () => {
    const output = createBufferOutput();
    const exitCode = await runCli(["bun", "devtools", "lighthouse"], {
      env: { NO_COLOR: "1" },
      output,
    });

    expect(exitCode).toBe(0);
    const stdout = output.stdout.join("\n");
    expect(stdout).toContain("devtools lighthouse");
    expect(stdout).toContain("COMMANDS");
  });

  test("dispatches lighthouse <url> with custom options and rule collector", async () => {
    let seenUrl: string | undefined;
    let seenRuns: number | undefined;
    const output = createBufferOutput();

    const exitCode = await runCli(
      [
        "bun",
        "devtools",
        "lighthouse",
        "https://example.com/",
        "--fail-under",
        "perf:90",
        "--fail-under",
        "lcp:2500",
        "-r",
        "3",
        "--json",
      ],
      {
        env: { NO_COLOR: "1" },
        output,
        preflightDb: false,
        openStore: () => ({
          dbPath: ":memory:",
          resolveArtifactsDir: async () => "/tmp",
          ensureReady: async () => {},
          insertRun: async () => {
            throw new Error("not used");
          },
          listRuns: async () => [],
          listRunsWithTotal: async () => ({ runs: [], total: 0 }),
          getRun: async () => {
            throw new Error("not used");
          },
          findPreviousRun: async () => null,
          diffRuns: async () => {
            throw new Error("not used");
          },
          resolveReportHtmlPath: async () => {
            throw new Error("not used");
          },
          persistBatch: async () => {
            throw new Error("not used");
          },
          runAudit: async (req) => {
            seenUrl = req.url;
            seenRuns = req.runs;
            throw new Error("STOP_AFTER_DISPATCH");
          },
        }),
      },
    );

    expect(exitCode).toBe(1);
    expect(seenUrl).toBe("https://example.com/");
    expect(seenRuns).toBe(3);
    expect(output.stderr.join("\n")).toContain("STOP_AFTER_DISPATCH");
  });

  test("lighthouse rejects non-integer runs option before executing preflight or audit", async () => {
    const output = createBufferOutput();
    let storeOpened = false;
    const exitCode = await runCli(
      [
        "bun",
        "devtools",
        "lighthouse",
        "https://example.com",
        "--runs",
        "4000abc",
      ],
      {
        env: { NO_COLOR: "1" },
        output,
        openStore: () => {
          storeOpened = true;
          throw new Error("should not open store");
        },
      },
    );

    expect(exitCode).toBe(1);
    expect(storeOpened).toBe(false);
    expect(output.stderr.join("\n")).toContain(
      'Invalid value for flag --runs: "4000abc". Expected: a positive integer',
    );
  });

  test("lighthouse rejects invalid --fail-under values upfront before preflight or audit", async () => {
    const invalidValues = [
      "",
      "   ",
      "perf:90,",
      ",perf:90",
      "perf:90,,lcp:2500",
      "perf:Infinity",
      "perf:-5",
      "lcp:-10",
      "perf:101",
      "101",
    ];
    for (const bad of invalidValues) {
      const output = createBufferOutput();
      let storeOpened = false;
      const exitCode = await runCli(
        [
          "bun",
          "devtools",
          "lighthouse",
          "https://example.com",
          "--fail-under",
          bad,
        ],
        {
          env: { NO_COLOR: "1" },
          output,
          openStore: () => {
            storeOpened = true;
            throw new Error("should not open store");
          },
        },
      );
      expect(exitCode).toBe(1);
      expect(storeOpened).toBe(false);
      expect(output.stdout).toEqual([]);
      const stderr = output.stderr.join("\n");
      expect(stderr).toContain("ERROR");
      const expectedMessage =
        bad === ""
          ? "Missing value for flag --fail-under"
          : "Invalid value for flag --fail-under";
      expect(stderr).toContain(expectedMessage);
      expect(stderr).not.toContain("[locating_browser]");
    }
  });

  test("lighthouse validates --categories upfront before preflight or audit", async () => {
    for (const bad of ["", "   ", "performance,", ",seo", "bogus"]) {
      const output = createBufferOutput();
      let storeOpened = false;
      const exitCode = await runCli(
        [
          "bun",
          "devtools",
          "lighthouse",
          "https://example.com",
          "--categories",
          bad,
        ],
        {
          env: { NO_COLOR: "1" },
          output,
          openStore: () => {
            storeOpened = true;
            throw new Error("should not open store");
          },
        },
      );
      expect(exitCode).toBe(1);
      expect(storeOpened).toBe(false);
      expect(output.stdout).toEqual([]);
      const stderr = output.stderr.join("\n");
      expect(stderr).toContain("ERROR");
      const expectedMessage =
        bad === ""
          ? "Missing value for flag --categories"
          : "Invalid value for flag --categories";
      expect(stderr).toContain(expectedMessage);
      expect(stderr).not.toContain("[locating_browser]");
    }

    let seenCategories: readonly string[] | undefined;
    const okOut = createBufferOutput();
    const okCode = await runCli(
      [
        "bun",
        "devtools",
        "lighthouse",
        "https://example.com",
        "--categories",
        "performance,seo",
      ],
      {
        env: { NO_COLOR: "1" },
        output: okOut,
        preflightDb: false,
        openStore: () => ({
          dbPath: ":memory:",
          resolveArtifactsDir: async () => "/tmp",
          ensureReady: async () => {},
          insertRun: async () => {
            throw new Error("not used");
          },
          listRuns: async () => [],
          listRunsWithTotal: async () => ({ runs: [], total: 0 }),
          getRun: async () => {
            throw new Error("not used");
          },
          findPreviousRun: async () => null,
          diffRuns: async () => {
            throw new Error("not used");
          },
          resolveReportHtmlPath: async () => {
            throw new Error("not used");
          },
          persistBatch: async () => {
            throw new Error("not used");
          },
          runAudit: async (req) => {
            seenCategories = req.categories;
            throw new Error("STOP_AFTER_CATEGORIES");
          },
        }),
      },
    );
    expect(okCode).toBe(1);
    expect(seenCategories).toEqual(["performance", "seo"]);
    expect(okOut.stderr.join("\n")).toContain("STOP_AFTER_CATEGORIES");
  });

  test("lighthouse rejects non-positive runs option", async () => {
    for (const bad of ["0", "-1"]) {
      const output = createBufferOutput();
      const exitCode = await runCli(
        ["bun", "devtools", "lighthouse", "https://example.com", "--runs", bad],
        {
          env: { NO_COLOR: "1" },
          output,
        },
      );

      expect(exitCode).toBe(1);
      expect(output.stderr.join("\n")).toContain(
        `Invalid value for flag --runs: "${bad}". Expected: a positive integer`,
      );
    }
  });

  test("dispatches lighthouse list subcommand through action handler", async () => {
    let capturedLimit: number | undefined;
    const output = createBufferOutput();
    const exitCode = await runCli(
      ["bun", "devtools", "lighthouse", "list", "-l", "5", "--json"],
      {
        env: { NO_COLOR: "1" },
        output,
        preflightDb: false,
        openStore: () => ({
          dbPath: ":memory:",
          resolveArtifactsDir: async () => "/tmp",
          ensureReady: async () => {},
          insertRun: async () => {
            throw new Error("not used");
          },
          listRuns: async (opts) => {
            capturedLimit = opts?.limit;
            return [];
          },
          listRunsWithTotal: async () => ({ runs: [], total: 0 }),
          getRun: async () => {
            throw new Error("not used");
          },
          findPreviousRun: async () => null,
          diffRuns: async () => {
            throw new Error("not used");
          },
          resolveReportHtmlPath: async () => {
            throw new Error("not used");
          },
          persistBatch: async () => {
            throw new Error("not used");
          },
          runAudit: async () => {
            throw new Error("not used");
          },
        }),
      },
    );

    expect(exitCode).toBe(0);
    expect(capturedLimit).toBe(5);
    expect(JSON.parse(output.stdout.join("\n"))).toEqual([]);
  });

  test("lighthouse list rejects negative or non-integer limit option", async () => {
    const output = createBufferOutput();
    const exitCode = await runCli(
      ["bun", "devtools", "lighthouse", "list", "-l", "-5"],
      {
        env: { NO_COLOR: "1" },
        output,
      },
    );

    expect(exitCode).toBe(1);
    expect(output.stderr.join("\n")).toContain(
      'Invalid value for flag --limit: "-5". Expected: a non-negative integer',
    );
  });

  test("lighthouse list rejects invalid form-factor option", async () => {
    const output = createBufferOutput();
    const exitCode = await runCli(
      ["bun", "devtools", "lighthouse", "list", "-m", "tablet"],
      {
        env: { NO_COLOR: "1" },
        output,
      },
    );

    expect(exitCode).toBe(1);
    expect(output.stderr.join("\n")).toContain(
      'Invalid value for flag --form-factor: "tablet"',
    );
  });

  test("dispatches lighthouse diff subcommand through action handler", async () => {
    let seenArgs: [string, string] | undefined;
    const output = createBufferOutput();
    const exitCode = await runCli(
      ["bun", "devtools", "lighthouse", "diff", "run-111", "run-222", "--json"],
      {
        env: { NO_COLOR: "1" },
        output,
        preflightDb: false,
        openStore: () => ({
          dbPath: ":memory:",
          resolveArtifactsDir: async () => "/tmp",
          ensureReady: async () => {},
          insertRun: async () => {
            throw new Error("not used");
          },
          listRuns: async () => [],
          listRunsWithTotal: async () => ({ runs: [], total: 0 }),
          getRun: async () => {
            throw new Error("not used");
          },
          findPreviousRun: async () => null,
          diffRuns: async (id1, id2) => {
            seenArgs = [id1, id2];
            throw new Error("DIFF_REACHED");
          },
          resolveReportHtmlPath: async () => {
            throw new Error("not used");
          },
          persistBatch: async () => {
            throw new Error("not used");
          },
          runAudit: async () => {
            throw new Error("not used");
          },
        }),
      },
    );

    expect(exitCode).toBe(1);
    expect(seenArgs).toEqual(["run-111", "run-222"]);
    expect(output.stderr.join("\n")).toContain("DIFF_REACHED");
  });

  test("dispatches lighthouse open subcommand through action handler", async () => {
    let seenId: string | undefined;
    const output = createBufferOutput();
    const exitCode = await runCli(
      ["bun", "devtools", "lighthouse", "open", "run-333"],
      {
        env: { NO_COLOR: "1" },
        output,
        preflightDb: false,
        openStore: () => ({
          dbPath: ":memory:",
          resolveArtifactsDir: async () => "/tmp",
          ensureReady: async () => {},
          insertRun: async () => {
            throw new Error("not used");
          },
          listRuns: async () => [],
          listRunsWithTotal: async () => ({ runs: [], total: 0 }),
          getRun: async (id) => {
            seenId = id;
            throw new Error("OPEN_REACHED");
          },
          findPreviousRun: async () => null,
          diffRuns: async () => {
            throw new Error("not used");
          },
          resolveReportHtmlPath: async () => {
            throw new Error("not used");
          },
          persistBatch: async () => {
            throw new Error("not used");
          },
          runAudit: async () => {
            throw new Error("not used");
          },
        }),
      },
    );

    expect(exitCode).toBe(1);
    expect(seenId).toBe("run-333");
  });

  test("rejects invalid flag ordering before preflight runs", async () => {
    const cases = [
      ["lighthouse", "--fail-under", "bad_rule", "https://example.com"],
      ["lighthouse", "--form-factor", "tablet", "https://example.com"],
      ["lighthouse", "--throttling-method", "bad", "https://example.com"],
      ["lighthouse", "--runs", "2", "list"],
      ["lighthouse", "--json", "list"],
    ];
    for (const args of cases) {
      const output = createBufferOutput();
      let opened = false;
      const exitCode = await runCli(["bun", "devtools", ...args], {
        env: { NO_COLOR: "1" },
        output,
        openStore: () => {
          opened = true;
          throw new Error("should not open store");
        },
      });
      expect(exitCode).toBe(1);
      expect(opened).toBe(false);
    }
  });

  test("runLighthouseOpenCommand checks real filesystem when fileExists is omitted", async () => {
    const managedDb = createManagedDatabase({ memory: true });
    const store = createLighthouseStore({ db: managedDb.db });
    try {
      await store.insertRun({
        id: "real-fs-missing-1",
        url: "https://example.com/",
        finalUrl: "https://example.com/",
        formFactor: "mobile",
        throttlingMethod: "simulate",
        performanceScore: 90,
        accessibilityScore: 95,
        bestPracticesScore: 90,
        seoScore: 90,
        lcpMs: 1500,
        cls: 0.01,
        tbtMs: 100,
        fcpMs: 800,
        siMs: 1200,
        ttfbMs: 150,
        summaryJson: {
          lcpElement: null,
          lcpPhases: null,
          clsCulprits: [],
          insights: [],
          failedAudits: [],
          runWarnings: [],
          runtimeError: null,
          medianMetadata: null,
        },
        jsonReportPath: "/tmp/artifacts/report.json",
        htmlReportPath: "/tmp/devtools-definitely-missing-report-xyz.html",
        durationMs: 3000,
        createdAt: new Date(),
      });
      const errors: string[] = [];
      const code = await runLighthouseOpenCommand(
        "real-fs-missing-1",
        {},
        {
          openStore: () => store,
          error: (msg) => errors.push(msg),
        },
      );
      expect(code).toBe(1);
      expect(errors.join("\n")).toContain("Report artifact file not found");
    } finally {
      await managedDb.dispose();
    }
  });
});
