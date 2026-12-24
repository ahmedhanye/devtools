import { describe, expect, test } from "bun:test";
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { runPrTitleCli, validatePrTitleHeader } from "./pr-title-validator.mjs";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const PULL_REQUEST_PY = resolve(
  REPO_ROOT,
  "scripts/workflow/pull-request/pull_request.py",
);

function validatePrTitlesViaPython(
  items: ReadonlyArray<{ title: string; prNumber?: number; author?: string }>,
): Array<{
  valid: boolean;
  length: number;
  maxLength: number;
  errors: string[];
}> {
  const py = [
    "import json, sys",
    `sys.path.insert(0, ${JSON.stringify(resolve(REPO_ROOT, "scripts/workflow/pull-request"))})`,
    "import pull_request as pr",
    "items = json.loads(sys.argv[1])",
    "print(json.dumps(pr.validate_pr_titles(items)))",
  ].join("; ");
  const result = Bun.spawnSync(["python3", "-c", py, JSON.stringify(items)], {
    cwd: REPO_ROOT,
  });
  if (result.exitCode !== 0) {
    throw new Error(
      `Python validate_pr_title failed (${PULL_REQUEST_PY}): ${result.stderr.toString()}`,
    );
  }
  return JSON.parse(result.stdout.toString()) as Array<{
    valid: boolean;
    length: number;
    maxLength: number;
    errors: string[];
  }>;
}
const WORKFLOW_PATH = resolve(REPO_ROOT, ".github/workflows/pr-title.yml");
const VALIDATOR_PATH = resolve(
  REPO_ROOT,
  "scripts/workflow/pr-title-validator/pr-title-validator.mjs",
);
const COMMITLINT_CONFIG = resolve(REPO_ROOT, "commitlint.config.mjs");

const workflowYaml = readFileSync(WORKFLOW_PATH, "utf8");

function runNodeCli(env: {
  title: string;
  prNumber?: number;
  author?: string;
}): { exitCode: number; stdout: string; stderr: string } {
  const result = Bun.spawnSync(["node", VALIDATOR_PATH], {
    env: {
      ...process.env,
      PR_TITLE: env.title,
      PR_NUMBER: env.prNumber !== undefined ? String(env.prNumber) : "",
      PR_AUTHOR: env.author ?? "",
    },
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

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
      plugins: config.plugins,
      ignores: config.ignores,
      defaultIgnores: config.defaultIgnores,
      parserOpts: config.parserPreset?.parserOpts,
    });
}

interface TitleFixture {
  name: string;
  title: string;
  prNumber?: number;
  author?: string;
  valid: boolean;
  commitlint?: boolean;
  errorIncludes?: string;
}

const FIXTURES: TitleFixture[] = [
  // Valid and invalid types
  {
    name: "valid feat with scope",
    title: "feat(cli): add lighthouse audit command",
    valid: true,
  },
  {
    name: "valid fix without scope",
    title: "fix: handle empty config gracefully",
    valid: true,
  },
  {
    name: "invalid unknown type",
    title: "feature(cli): add flag",
    valid: false,
  },
  {
    name: "invalid uppercase type",
    title: "Feat(cli): add flag",
    valid: false,
  },

  // Flat lowercase kebab-case scopes only (no aliases, no repo ban, no slash sub-scopes)
  {
    name: "rejects slash sub-scope",
    title: "refactor(lighthouse/runner): extract ports",
    valid: false,
  },
  {
    name: "rejects alias prefix slash sub-scope",
    title: "feat(ui/button): add icon",
    valid: false,
  },
  {
    name: "invalid empty scope",
    title: "chore(): remove dead code",
    valid: false,
    // conventional-commits-parser sets scope: null for empty "()"
    commitlint: true,
  },
  {
    name: "allows repo scope syntactically",
    title: "chore(repo): update root config",
    valid: true,
  },
  {
    name: "allows ui scope syntactically",
    title: "fix(ui): fix button alignment",
    valid: true,
  },
  {
    name: "allows web scope syntactically",
    title: "fix(web): fix header spacing",
    valid: true,
  },
  {
    name: "allows lh scope syntactically",
    title: "fix(lh): retry transient timeout",
    valid: true,
  },
  {
    name: "invalid comma-separated scope",
    title: "chore(api,cli): align schemas",
    valid: false,
  },
  {
    name: "invalid uppercase scope",
    title: "chore(CLI): tidy output",
    valid: false,
  },
  {
    name: "allows prototype property name as scope",
    title: "chore(constructor): test",
    valid: true,
  },

  // Empty, whitespace-only, and double-spaced subjects
  {
    name: "rejects empty subject after colon-space",
    title: "chore: ",
    valid: false,
    errorIncludes: "must not be empty",
  },
  {
    name: "rejects whitespace-only subject",
    title: "chore:    ",
    valid: false,
    errorIncludes: "must not be empty",
  },
  {
    name: "rejects double-spaced capitalized subject",
    title: "chore:  Test",
    valid: false,
    errorIncludes: "leading whitespace",
    // @commitlint/cli >=21.3.0 rejects leading whitespace before capitalized subject via subject-case
    commitlint: false,
  },
  {
    name: "rejects double-spaced lowercase subject",
    title: "chore:  test",
    valid: false,
    errorIncludes: "leading whitespace",
    // @commitlint/config-conventional does not reject leading whitespace in subject
    commitlint: true,
  },

  // Unicode uppercase and titlecase subjects
  {
    name: "rejects ASCII uppercase subject start",
    title: "chore: Update readme",
    valid: false,
  },
  {
    name: "rejects Unicode uppercase subject start",
    title: "chore: Über fast cache",
    valid: false,
  },
  {
    name: "rejects Unicode titlecase subject start",
    title: "chore: ǅump over check",
    valid: false,
    // @commitlint/config-conventional subject-case does not catch Unicode Lt
    commitlint: true,
  },

  // Trailing period vs ellipsis
  {
    name: "rejects trailing period",
    title: "fix: handle missing config.",
    valid: false,
  },
  {
    name: "allows trailing ellipsis",
    title: "feat: stream progress output...",
    valid: true,
  },

  // Issue references
  {
    name: "rejects issue ref after space",
    title: "fix: resolve timeout #123",
    valid: false,
  },
  {
    name: "rejects issue ref at start",
    title: "fix: #123 resolve timeout",
    valid: false,
  },
  {
    name: "rejects issue ref in parentheses",
    title: "fix: resolve timeout (#123)",
    valid: false,
  },

  // Breaking changes
  {
    name: "allows breaking change with bang",
    title: "feat(cli)!: remove legacy --output flag",
    valid: true,
  },

  // GitHub UI Revert vs Conventional Commit revert
  {
    name: "rejects GitHub UI quoted Revert format",
    title: 'Revert "feat(cli): add flag"',
    valid: false,
    // commitlint defaultIgnores skips GitHub's Revert "..." format on local commits
    commitlint: true,
  },
  {
    name: "allows Conventional Commit revert format",
    title: "revert: undo legacy --output flag removal",
    valid: true,
  },

  // Dependabot length exemption (format still enforced)
  {
    name: "exempts dependabot[bot] from max length",
    title: `chore(deps): bump the dependencies group across 1 directory with ${"a".repeat(20)}`,
    prNumber: 184,
    author: "dependabot[bot]",
    valid: true,
    commitlint: false,
  },
  {
    name: "still rejects invalid format for dependabot[bot]",
    title: "Bump dependencies across 1 directory",
    prNumber: 184,
    author: "dependabot[bot]",
    valid: false,
  },
  {
    name: "still rejects slash sub-scope for dependabot[bot]",
    title: "chore(deps/npm): bump react dependencies",
    prNumber: 184,
    author: "dependabot[bot]",
    valid: false,
  },
  {
    name: "does not exempt non-dependabot author from max length",
    title: `chore: ${"a".repeat(60)}`,
    prNumber: 184,
    author: "octocat",
    valid: false,
    commitlint: true,
  },

  // Dynamic length math across PR #999 (65), #1000 (64), #10000 (63)
  {
    name: "PR #999 allows 65 chars",
    title: `chore: ${"a".repeat(58)}`,
    prNumber: 999,
    valid: true,
  },
  {
    name: "PR #999 rejects 66 chars",
    title: `chore: ${"a".repeat(59)}`,
    prNumber: 999,
    valid: false,
    commitlint: true,
  },
  {
    name: "PR #1000 allows 64 chars",
    title: `chore: ${"a".repeat(57)}`,
    prNumber: 1000,
    valid: true,
  },
  {
    name: "PR #1000 rejects 65 chars",
    title: `chore: ${"a".repeat(58)}`,
    prNumber: 1000,
    valid: false,
    commitlint: true,
  },
  {
    name: "PR #10000 allows 63 chars",
    title: `chore: ${"a".repeat(56)}`,
    prNumber: 10000,
    valid: true,
  },
  {
    name: "PR #10000 rejects 64 chars",
    title: `chore: ${"a".repeat(57)}`,
    prNumber: 10000,
    valid: false,
    commitlint: true,
  },
];

describe("PR title validation contract (pr-title.yml, pr-title-validator.mjs, pull_request.py, commitlint.config.mjs)", () => {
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

  test("shared validator and validatePrTitle match on all fixtures", () => {
    const localResults = validatePrTitlesViaPython(
      FIXTURES.map((fixture) => ({
        title: fixture.title,
        prNumber: fixture.prNumber,
        author: fixture.author,
      })),
    );
    for (const [idx, fixture] of FIXTURES.entries()) {
      const headerResult = validatePrTitleHeader(fixture.title, {
        prNumber: fixture.prNumber,
        author: fixture.author,
      });
      const localResult = localResults[idx]!;

      expect(
        headerResult.valid,
        `[shared] ${fixture.name}: ${headerResult.errors.join("; ")}`,
      ).toBe(fixture.valid);
      expect(
        localResult.valid,
        `[local] ${fixture.name}: ${localResult.errors.join("; ")}`,
      ).toBe(fixture.valid);
      if (fixture.errorIncludes) {
        expect(headerResult.errors.join(" ")).toContain(fixture.errorIncludes);
        expect(localResult.errors.join(" ")).toContain(fixture.errorIncludes);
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
  });

  test("node CLI execution exits 0 on valid title and 1 on invalid title", () => {
    const ok = runNodeCli({
      title: "ci: validate via shared mjs module",
      prNumber: 183,
    });
    expect(ok.exitCode).toBe(0);
    expect(ok.stdout).toContain("PR title valid");

    const bad = runNodeCli({
      title: "chore:  Test",
      prNumber: 183,
    });
    expect(bad.exitCode).toBe(1);
    expect(bad.stderr).toContain("::error::");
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
