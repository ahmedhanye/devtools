import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPT_PATH = resolve("scripts/workflow/pr-comments.sh");

function withFakeBin(
  ghScript: string,
  fn: (env: Record<string, string | undefined>) => Promise<void>,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "pr-comments-test-"));
  const ghPath = join(dir, "gh");
  const gitPath = join(dir, "git");
  writeFileSync(ghPath, `#!/usr/bin/env bash\n${ghScript}\n`, "utf8");
  writeFileSync(
    gitPath,
    '#!/usr/bin/env bash\nif [[ "$1" == "branch" ]]; then printf "feat/test\\n"; fi\n',
    "utf8",
  );
  chmodSync(ghPath, 0o755);
  chmodSync(gitPath, 0o755);

  return fn({
    ...process.env,
    PATH: `${dir}:${process.env.PATH ?? ""}`,
  }).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

async function runList(
  env: Record<string, string | undefined>,
  args: string[] = ["list", "183"],
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn([SCRIPT_PATH, ...args], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout, stderr };
}

describe("pr-comments.sh list", () => {
  test("classifies needs-reply vs awaiting-reviewer and tags outdated open threads", async () => {
    const pageJson = JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            author: { login: "octocat" },
            reviewThreads: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  id: "t1",
                  isResolved: false,
                  isOutdated: true,
                  path: "scripts/a.ts",
                  line: null,
                  originalLine: 12,
                  comments: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        databaseId: 101,
                        author: { login: "reviewer" },
                        body: "Please fix this",
                        createdAt: "2026-12-12T00:00:00Z",
                      },
                    ],
                  },
                },
                {
                  id: "t2",
                  isResolved: false,
                  isOutdated: false,
                  path: "scripts/b.ts",
                  line: 25,
                  originalLine: 25,
                  comments: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        databaseId: 201,
                        author: { login: "reviewer" },
                        body: "Check edge case",
                        createdAt: "2026-12-12T00:00:00Z",
                      },
                      {
                        databaseId: 202,
                        author: { login: "OctoCat" },
                        body: "Addressed in abc1234",
                        createdAt: "2026-12-12T00:05:00Z",
                      },
                    ],
                  },
                },
                {
                  id: "t3",
                  isResolved: true,
                  isOutdated: false,
                  path: "scripts/c.ts",
                  line: 3,
                  originalLine: 3,
                  comments: {
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [
                      {
                        databaseId: 301,
                        author: { login: "reviewer" },
                        body: "Already resolved",
                        createdAt: "2026-12-12T00:00:00Z",
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    });

    await withFakeBin(
      `
if [[ "$1" == "api" && "$2" == "graphql" ]]; then
  cat <<'JSON'
${pageJson}
JSON
  exit 0
fi
if [[ "$1" == "pr" && "$2" == "view" ]]; then
  printf '{"reviews":[]}\\n'
  exit 0
fi
exit 1
`,
      async (env) => {
        const res = await runList(env);
        expect(res.exitCode).toBe(0);
        expect(res.stdout).toContain(
          "=== PR #183 Unresolved Threads (2 total: 1 needs-reply, 1 awaiting-reviewer) ===",
        );
        expect(res.stdout).toContain(
          "Thread [needs-reply] [outdated] scripts/a.ts:12",
        );
        expect(res.stdout).toContain(
          "Thread [awaiting-reviewer] scripts/b.ts:25",
        );
        expect(res.stdout).not.toContain("Already resolved");
      },
    );
  });

  test("paginates all comments in a thread without a 50-comment truncation warning", async () => {
    const firstPage = JSON.stringify({
      data: {
        repository: {
          pullRequest: {
            author: { login: "octocat" },
            reviewThreads: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  id: "thread-long",
                  isResolved: false,
                  isOutdated: false,
                  path: "scripts/long.ts",
                  line: 7,
                  originalLine: 7,
                  comments: {
                    pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
                    nodes: [
                      {
                        databaseId: 1,
                        author: { login: "reviewer" },
                        body: "Initial comment",
                        createdAt: "2026-12-12T00:00:00Z",
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    });
    const secondPage = JSON.stringify({
      data: {
        node: {
          comments: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                databaseId: 2,
                author: { login: "octocat" },
                body: "Final paginated reply",
                createdAt: "2026-12-12T00:10:00Z",
              },
            ],
          },
        },
      },
    });

    await withFakeBin(
      `
if [[ "$1" == "api" && "$2" == "graphql" ]]; then
  if [[ "$*" == *"thread-long"* ]]; then
    cat <<'JSON'
${secondPage}
JSON
  else
    cat <<'JSON'
${firstPage}
JSON
  fi
  exit 0
fi
if [[ "$1" == "pr" && "$2" == "view" ]]; then
  printf '{"reviews":[]}\\n'
  exit 0
fi
exit 1
`,
      async (env) => {
        const res = await runList(env);
        expect(res.exitCode).toBe(0);
        expect(res.stdout).toContain("Initial comment");
        expect(res.stdout).toContain("Final paginated reply");
        expect(res.stdout).toContain(
          "=== PR #183 Unresolved Threads (1 total: 0 needs-reply, 1 awaiting-reviewer) ===",
        );
        expect(res.stdout).toContain(
          "Thread [awaiting-reviewer] scripts/long.ts:7",
        );
        expect(res.stdout).not.toContain("truncated");
      },
    );
  });

  test("prints usage to stdout and exits 0 for -h/--help on top-level, list, and reply", async () => {
    await withFakeBin("exit 1", async (env) => {
      for (const args of [
        ["--help"],
        ["-h"],
        ["list", "-h"],
        ["list", "--help"],
        ["reply", "--help"],
        ["reply", "-h"],
      ]) {
        const res = await runList(env, args);
        expect(res.exitCode).toBe(0);
        expect(res.stdout).toContain("usage:");
        expect(res.stderr).toBe("");
      }
    });
  });

  test("rejects non-positive PR numbers with exit 2", async () => {
    await withFakeBin("exit 1", async (env) => {
      const listZero = await runList(env, ["list", "0"]);
      expect(listZero.exitCode).toBe(2);
      expect(listZero.stderr).toContain("usage:");

      const replyZero = await runList(env, [
        "reply",
        "0",
        "123",
        "--body",
        "hello",
      ]);
      expect(replyZero.exitCode).toBe(2);
      expect(replyZero.stderr).toContain("usage:");
    });
  });

  test("rejects mutually exclusive --body and --body-file with exit 2", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pr-comments-body-"));
    const bodyFile = join(dir, "reply.md");
    writeFileSync(bodyFile, "from file\n", "utf8");
    try {
      await withFakeBin("exit 1", async (env) => {
        const res = await runList(env, [
          "reply",
          "183",
          "123",
          "--body",
          "inline",
          "--body-file",
          bodyFile,
        ]);
        expect(res.exitCode).toBe(2);
        expect(res.stderr).toContain("--body");
        expect(res.stderr).toContain("--body-file");
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
