import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";

import { FIXTURES } from "./pr-title-validation.fixtures";
import { validatePrTitleHeader } from "./pr-title-validator.mjs";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const PULL_REQUEST_PY = resolve(
  REPO_ROOT,
  "scripts/workflow/pull-request/pull_request.py",
);
const VALIDATOR_PATH = resolve(
  REPO_ROOT,
  "scripts/workflow/pr-title-validator/pr-title-validator.mjs",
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

describe("PR title validation cross-process contract (Integration)", () => {
  test("shared validator and validatePrTitle match on all fixtures", () => {
    const localResults = validatePrTitlesViaPython(
      FIXTURES.map((fixture) => ({
        title: fixture.title,
        ...(fixture.prNumber !== undefined
          ? { prNumber: fixture.prNumber }
          : {}),
        ...(fixture.author !== undefined ? { author: fixture.author } : {}),
      })),
    );
    for (const [idx, fixture] of FIXTURES.entries()) {
      const headerResult = validatePrTitleHeader(fixture.title, {
        ...(fixture.prNumber !== undefined
          ? { prNumber: fixture.prNumber }
          : {}),
        ...(fixture.author !== undefined ? { author: fixture.author } : {}),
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
      if (
        fixture.errorIncludes !== undefined &&
        fixture.errorIncludes.length > 0
      ) {
        expect(headerResult.errors.join(" ")).toContain(fixture.errorIncludes);
        expect(localResult.errors.join(" ")).toContain(fixture.errorIncludes);
      }
    }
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
});
