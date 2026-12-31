import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import { FIXTURES } from "./pr-title-validation.fixtures";
import { runPrTitleCli, validatePrTitleHeader } from "./pr-title-validator.mjs";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const WORKFLOW_PATH = resolve(REPO_ROOT, ".github/workflows/pr-title.yml");
const COMMITLINT_CONFIG = resolve(REPO_ROOT, "commitlint.config.mjs");

const workflowYaml = readFileSync(WORKFLOW_PATH, "utf8");

interface CommitlintOutcome {
  valid: boolean;
  errors: Array<{ message: string }>;
}

async function createCommitlintRunner(): Promise<
  (title: string) => Promise<CommitlintOutcome>
> {
  const cliDir = realpathSync(
    resolve(REPO_ROOT, "node_modules/@commitlint/cli"),
  );
  const req = createRequire(resolve(cliDir, "package.json"));
  const loadMod = (await import(req.resolve("@commitlint/load"))) as {
    default: (
      seed: Record<string, unknown>,
      opts: { file: string },
    ) => Promise<{
      rules: Record<string, unknown>;
      plugins?: Record<string, unknown>;
      ignores?: unknown;
      defaultIgnores?: boolean;
      parserPreset?: { parserOpts?: Record<string, unknown> };
    }>;
  };
  const lintMod = (await import(req.resolve("@commitlint/lint"))) as {
    default: (
      message: string,
      rules: Record<string, unknown>,
      opts: {
        plugins?: Record<string, unknown>;
        ignores?: unknown;
        defaultIgnores?: boolean;
        parserOpts?: Record<string, unknown>;
      },
    ) => Promise<CommitlintOutcome>;
  };

  const config = await loadMod.default({}, { file: COMMITLINT_CONFIG });
  return (title: string) =>
    lintMod.default(title, config.rules, {
      ...(config.plugins !== undefined ? { plugins: config.plugins } : {}),
      ignores: config.ignores,
      ...(config.defaultIgnores !== undefined
        ? { defaultIgnores: config.defaultIgnores }
        : {}),
      ...(config.parserPreset?.parserOpts !== undefined
        ? { parserOpts: config.parserPreset.parserOpts }
        : {}),
    });
}

describe("PR title validation contract (Unit)", () => {
  test("workflow uses sparse checkout, contents: read, and invokes shared validator", () => {
    expect(workflowYaml).toContain("contents: read");
    expect(workflowYaml).toContain("actions/checkout@v7.0.1");
    expect(workflowYaml).toContain("persist-credentials: false");
    expect(workflowYaml).toContain(
      "sparse-checkout: scripts/workflow/pr-title-validator/pr-title-validator.mjs",
    );
    expect(workflowYaml).toContain("sparse-checkout-cone-mode: false");
    expect(workflowYaml).toContain(
      "PR_TITLE: ${{ github.event.pull_request.title }}",
    );
    expect(workflowYaml).toContain(
      "PR_NUMBER: ${{ github.event.pull_request.number }}",
    );
    expect(workflowYaml).toContain(
      "PR_AUTHOR: ${{ github.event.pull_request.user.login }}",
    );
    expect(workflowYaml).toContain(
      "run: node scripts/workflow/pr-title-validator/pr-title-validator.mjs",
    );
  });

  test("shared validator accepts and rejects all fixtures consistently", () => {
    for (const fixture of FIXTURES) {
      const headerResult = validatePrTitleHeader(fixture.title, {
        ...(fixture.prNumber !== undefined
          ? { prNumber: fixture.prNumber }
          : {}),
        ...(fixture.author !== undefined ? { author: fixture.author } : {}),
      });
      expect(
        headerResult.valid,
        `[shared] ${fixture.name}: ${headerResult.errors.join("; ")}`,
      ).toBe(fixture.valid);
      if (
        fixture.errorIncludes !== undefined &&
        fixture.errorIncludes.length > 0
      ) {
        expect(headerResult.errors.join(" ")).toContain(fixture.errorIncludes);
      }
    }
  });

  test("runPrTitleCli handles non-main, valid, dependabot exemption, and invalid paths", () => {
    expect(runPrTitleCli(false)).toBe(0);

    const logs: string[] = [];
    const errors: string[] = [];
    const exits: number[] = [];
    const io = {
      log: (msg: string) => logs.push(msg),
      error: (msg: string) => errors.push(msg),
      exit: (code: number) => exits.push(code),
    };

    expect(
      runPrTitleCli(
        true,
        { PR_TITLE: "ci: use shared validator", PR_NUMBER: "183" },
        io,
      ),
    ).toBe(0);
    expect(logs.at(-1)).toContain("PR title valid (24/65 chars):");

    expect(
      runPrTitleCli(
        true,
        {
          PR_TITLE: `chore(deps): ${"a".repeat(70)}`,
          PR_NUMBER: "184",
          PR_AUTHOR: "dependabot[bot]",
        },
        io,
      ),
    ).toBe(0);
    expect(logs.at(-1)).toContain("length cap exempted for dependabot[bot]");

    expect(
      runPrTitleCli(true, { PR_TITLE: "chore:  bad double space" }, io),
    ).toBe(1);
    expect(exits).toEqual([1]);
    expect(errors.at(-1)).toContain("::error::");

    // Exercise default console.log/console.error IO callbacks
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    const errSpy = spyOn(console, "error").mockImplementation(() => {});
    const exitSpy = spyOn(process, "exit").mockImplementation(
      (code) => code as never,
    );
    try {
      expect(runPrTitleCli(true, { PR_TITLE: "ci: valid default io" })).toBe(0);
      expect(runPrTitleCli(true, { PR_TITLE: "bad title" })).toBe(1);
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
      exitSpy.mockRestore();
    }
  });

  test("commitlint.config.mjs matches expected contract on all fixtures", async () => {
    const lint = await createCommitlintRunner();
    const mismatches: string[] = [];
    for (const fixture of FIXTURES) {
      const result = await lint(fixture.title);
      const expected = fixture.commitlint ?? fixture.valid;
      if (result.valid !== expected) {
        mismatches.push(
          `${fixture.name}: expected ${String(expected)}, got ${String(result.valid)} (${result.errors.map((e) => e.message).join("; ")})`,
        );
      }
    }
    expect(mismatches).toEqual([]);
  });
});
