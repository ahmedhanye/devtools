import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, test } from "bun:test";
import {
  type AuditSnapshot,
  type BranchCleanupRuntime,
  classifyCleanupPlan,
  collectAuditSnapshot,
  createDefaultRuntime,
  executeCleanupPlan,
  extractGithubNwo,
  formatCleanupSummary,
  formatUsage,
  parseBranchCleanupArgs,
  parseGraphQlResponse,
  parseLocalBranchesOutput,
  parseWorktreePorcelain,
  readConfirmPrompt,
  runBranchCleanup,
  runBranchCleanupMain,
} from "./branch-cleanup";

describe("parseBranchCleanupArgs", () => {
  test("returns default options when no flags are provided", () => {
    expect(parseBranchCleanupArgs([])).toEqual({
      yes: false,
      dryRun: false,
      noFetch: false,
      help: false,
    });
  });

  test("parses --yes, -y, --dry-run, --no-fetch, --help, and -h", () => {
    expect(parseBranchCleanupArgs(["-y", "--dry-run", "--no-fetch"])).toEqual({
      yes: true,
      dryRun: true,
      noFetch: true,
      help: false,
    });
    expect(parseBranchCleanupArgs(["--yes", "-h"])).toEqual({
      yes: true,
      dryRun: false,
      noFetch: false,
      help: true,
    });
    expect(parseBranchCleanupArgs(["--help"])).toEqual({
      yes: false,
      dryRun: false,
      noFetch: false,
      help: true,
    });
  });

  test("throws an actionable error with usage on unknown flags or arguments", () => {
    expect(() => parseBranchCleanupArgs(["--unknown"])).toThrow(
      /Unknown argument: --unknown/,
    );
    expect(() => parseBranchCleanupArgs(["extra"])).toThrow(
      /Unknown argument: extra/,
    );
    expect(formatUsage()).toContain("bun run branches:clean");
  });
});

describe("extractGithubNwo", () => {
  test("parses HTTPS, SSH, and SCP-style GitHub remote URLs", () => {
    expect(extractGithubNwo("https://github.com/AhmedHanye/devtools.git")).toBe(
      "ahmedhanye/devtools",
    );
    expect(extractGithubNwo("https://github.com/AhmedHanye/devtools")).toBe(
      "ahmedhanye/devtools",
    );
    expect(
      extractGithubNwo("ssh://git@github.com/AhmedHanye/devtools.git"),
    ).toBe("ahmedhanye/devtools");
    expect(extractGithubNwo("git@github.com:AhmedHanye/devtools.git")).toBe(
      "ahmedhanye/devtools",
    );
    expect(extractGithubNwo("file:///tmp/local-repo")).toBeNull();
  });
});

describe("parseWorktreePorcelain", () => {
  test("parses primary, linked, detached, and locked worktree entries", () => {
    const output = [
      "worktree /home/agent/workspace/devtools",
      "HEAD 1111111111111111111111111111111111111111",
      "branch refs/heads/main",
      "",
      "worktree /home/agent/worktrees/devtools/183-task",
      "HEAD 2222222222222222222222222222222222222222",
      "branch refs/heads/183-task",
      "locked reason here",
      "",
      "worktree /home/agent/worktrees/devtools/detached",
      "HEAD 3333333333333333333333333333333333333333",
      "detached",
      "locked",
      "",
    ].join("\n");

    expect(parseWorktreePorcelain(output)).toEqual([
      {
        path: "/home/agent/workspace/devtools",
        headSha: "1111111111111111111111111111111111111111",
        branch: "main",
        detached: false,
        locked: false,
      },
      {
        path: "/home/agent/worktrees/devtools/183-task",
        headSha: "2222222222222222222222222222222222222222",
        branch: "183-task",
        detached: false,
        locked: true,
      },
      {
        path: "/home/agent/worktrees/devtools/detached",
        headSha: "3333333333333333333333333333333333333333",
        branch: null,
        detached: true,
        locked: true,
      },
    ]);
    expect(parseWorktreePorcelain("")).toEqual([]);
  });
});

describe("parseLocalBranchesOutput", () => {
  test("parses tab-delimited for-each-ref lines including upstream ahead counts", () => {
    const output = [
      "main\t1111\torigin/main\t[behind 1]",
      "183-feat\t2222\torigin/183-feat\t[ahead 2, behind 1]",
      "138-old\t3333\t\t",
    ].join("\n");

    expect(parseLocalBranchesOutput(output)).toEqual([
      {
        name: "main",
        sha: "1111",
        upstream: "origin/main",
        aheadOfUpstream: 0,
      },
      {
        name: "183-feat",
        sha: "2222",
        upstream: "origin/183-feat",
        aheadOfUpstream: 2,
      },
      {
        name: "138-old",
        sha: "3333",
        upstream: null,
        aheadOfUpstream: 0,
      },
    ]);
    expect(parseLocalBranchesOutput("")).toEqual([]);
  });
});

describe("parseGraphQlResponse", () => {
  test("parses repository refs, PRs, issues, and truncation flags", () => {
    const raw = JSON.stringify({
      data: {
        repository: {
          nameWithOwner: "AhmedHanye/devtools",
          refs: {
            pageInfo: { hasNextPage: false },
            nodes: [{ name: "main", target: { oid: "aaa" } }, { name: 123 }],
          },
          openPRs: {
            pageInfo: { hasNextPage: true },
            nodes: [
              {
                number: 185,
                headRefName: "183-feat",
                baseRefName: "main",
                headRefOid: "bbb",
                state: "OPEN",
                title: "Feat",
              },
            ],
          },
          recentPRs: {
            nodes: [
              {
                number: 179,
                headRefName: "138-stack/1-db",
                baseRefName: "main",
                headRefOid: "ccc",
                state: "MERGED",
                mergedAt: "2026-12-08T00:00:00Z",
                title: "DB",
              },
            ],
          },
          recentIssues: {
            nodes: [{ number: 138, state: "CLOSED" }, { number: "bad" }],
          },
        },
      },
    });

    const parsed = parseGraphQlResponse(raw);
    expect(parsed.nameWithOwner).toBe("AhmedHanye/devtools");
    expect(parsed.refsTruncated).toBe(false);
    expect(parsed.openPrsTruncated).toBe(true);
    expect(parsed.remoteRefs).toEqual([{ name: "main", sha: "aaa" }]);
    expect(parsed.openPrs).toHaveLength(1);
    expect(parsed.recentPrs).toHaveLength(1);
    expect(parsed.recentIssues).toEqual([{ number: 138, state: "CLOSED" }]);
  });

  test("throws on invalid or missing repository payload", () => {
    expect(() => parseGraphQlResponse("{}")).toThrow(
      /Invalid GitHub GraphQL response/,
    );
  });
});

function makeSnapshot(overrides: Partial<AuditSnapshot> = {}): AuditSnapshot {
  return {
    nameWithOwner: "AhmedHanye/devtools",
    activeWorktreePath: "/home/agent/workspace/devtools",
    primaryWorktreePath: "/home/agent/workspace/devtools",
    localBranches: [],
    remoteRefs: [],
    worktrees: [],
    openPrs: [],
    recentPrs: [],
    issueStates: new Map(),
    localAheadOfRemote: new Set(),
    localAheadOfMergedPr: new Set(),
    remoteAheadOfMergedPr: new Set(),
    refsTruncated: false,
    openPrsTruncated: false,
    ...overrides,
  };
}

describe("classifyCleanupPlan", () => {
  test("protects main, release-please--*, open PRs, primary/active/locked worktrees", () => {
    const plan = classifyCleanupPlan(
      makeSnapshot({
        activeWorktreePath: "/home/agent/worktrees/devtools/183-active",
        localBranches: [
          {
            name: "main",
            sha: "m1",
            upstream: "origin/main",
            aheadOfUpstream: 0,
          },
          {
            name: "custom-primary",
            sha: "cp1",
            upstream: null,
            aheadOfUpstream: 0,
          },
          { name: "183-active", sha: "a1", upstream: null, aheadOfUpstream: 0 },
          { name: "184-open", sha: "o1", upstream: null, aheadOfUpstream: 0 },
          { name: "185-locked", sha: "l1", upstream: null, aheadOfUpstream: 0 },
          { name: "141-pre", sha: "p141", upstream: null, aheadOfUpstream: 0 },
        ],
        remoteRefs: [
          { name: "main", sha: "m1" },
          { name: "release-please--branches--main", sha: "rp1" },
          { name: "183-active", sha: "a1" },
          { name: "184-open", sha: "o1" },
        ],
        worktrees: [
          {
            path: "/home/agent/workspace/devtools",
            headSha: "m1",
            branch: "custom-primary",
            detached: false,
            locked: false,
            isPrimary: true,
            isActive: false,
            isDirty: false,
            statusError: false,
          },
          {
            path: "/home/agent/worktrees/devtools/183-active",
            headSha: "a1",
            branch: "183-active",
            detached: false,
            locked: false,
            isPrimary: false,
            isActive: true,
            isDirty: false,
            statusError: false,
          },
          {
            path: "/home/agent/worktrees/devtools/185-locked",
            headSha: "l1",
            branch: "185-locked",
            detached: false,
            locked: true,
            isPrimary: false,
            isActive: false,
            isDirty: false,
            statusError: false,
          },
        ],
        openPrs: [
          {
            number: 184,
            headRefName: "184-open",
            baseRefName: "main",
            headRefOid: "o1",
            state: "OPEN",
            title: "Open PR",
          },
          {
            number: 142,
            headRefName: "141-stack/1-part",
            baseRefName: "main",
            headRefOid: "s142",
            state: "OPEN",
            title: "Stack part",
          },
        ],
      }),
    );

    expect(plan.safe.branches).toEqual([]);
    expect(plan.safe.worktrees).toEqual([]);
    expect(plan.needsReview.branches).toEqual([]);
    expect(plan.needsReview.worktrees).toEqual([]);
    expect(plan.protected.branches.map((b) => [b.name, b.location])).toEqual([
      ["141-pre", "local"],
      ["183-active", "local & origin"],
      ["184-open", "local & origin"],
      ["185-locked", "local"],
      ["custom-primary", "local"],
      ["main", "local & origin"],
      ["release-please--branches--main", "origin"],
    ]);
    expect(plan.protected.worktrees.map((w) => w.branch)).toEqual([
      "custom-primary",
      "183-active",
      "185-locked",
    ]);
  });

  test("marks merged PR origin branches with post-merge commits as needs-review", () => {
    const plan = classifyCleanupPlan(
      makeSnapshot({
        remoteRefs: [{ name: "192-remote-ahead", sha: "r2" }],
        recentPrs: [
          {
            number: 192,
            headRefName: "192-remote-ahead",
            baseRefName: "main",
            headRefOid: "r1",
            state: "MERGED",
            title: "Remote ahead",
          },
        ],
        remoteAheadOfMergedPr: new Set(["192-remote-ahead"]),
      }),
    );

    expect(plan.safe.branches).toEqual([]);
    expect(plan.needsReview.branches).toEqual([
      {
        name: "192-remote-ahead",
        location: "origin",
        remoteSha: "r2",
        reason: "PR #192 merged, origin has unmerged commits",
      },
    ]);
  });

  test("marks merged PRs and clean worktrees as safe, deduplicating local & origin", () => {
    const plan = classifyCleanupPlan(
      makeSnapshot({
        localBranches: [
          {
            name: "138-stack/1-db",
            sha: "s1",
            upstream: null,
            aheadOfUpstream: 0,
          },
          {
            name: "138-stack/2-cli",
            sha: "s2",
            upstream: null,
            aheadOfUpstream: 0,
          },
        ],
        remoteRefs: [{ name: "138-stack/1-db", sha: "s1" }],
        worktrees: [
          {
            path: "/home/agent/workspace/devtools",
            headSha: "m1",
            branch: "main",
            detached: false,
            locked: false,
            isPrimary: true,
            isActive: true,
            isDirty: false,
            statusError: false,
          },
          {
            path: "/home/agent/worktrees/devtools/138-cli",
            headSha: "s2",
            branch: "138-stack/2-cli",
            detached: false,
            locked: false,
            isPrimary: false,
            isActive: false,
            isDirty: false,
            statusError: false,
          },
        ],
        recentPrs: [
          {
            number: 179,
            headRefName: "138-stack/1-db",
            baseRefName: "main",
            headRefOid: "s1",
            state: "MERGED",
            title: "DB",
          },
          {
            number: 180,
            headRefName: "138-stack/2-cli",
            baseRefName: "138-stack/1-db",
            headRefOid: "s2",
            state: "MERGED",
            title: "CLI",
          },
        ],
      }),
    );

    expect(plan.safe.branches).toEqual([
      {
        name: "138-stack/1-db",
        location: "local & origin",
        localSha: "s1",
        remoteSha: "s1",
        reason: "PR #179 merged",
      },
      {
        name: "138-stack/2-cli",
        location: "local",
        localSha: "s2",
        reason: "PR #180 merged",
      },
    ]);
    expect(plan.safe.worktrees).toEqual([
      {
        path: "/home/agent/worktrees/devtools/138-cli",
        branch: "138-stack/2-cli",
        reason: "PR #180 merged",
      },
    ]);
  });

  test("marks pre-split closed ticket branches as safe without requiring git ancestry", () => {
    const plan = classifyCleanupPlan(
      makeSnapshot({
        localBranches: [
          {
            name: "138-pre-split",
            sha: "p1",
            upstream: null,
            aheadOfUpstream: 0,
          },
          {
            name: "139-unpushed",
            sha: "p2",
            upstream: null,
            aheadOfUpstream: 1,
          },
          {
            name: "140-open-ticket",
            sha: "p3",
            upstream: null,
            aheadOfUpstream: 0,
          },
        ],
        remoteRefs: [
          { name: "138-pre-split", sha: "p1" },
          { name: "139-unpushed", sha: "p2-remote" },
        ],
        recentPrs: [
          {
            number: 179,
            headRefName: "138-stack/1-db",
            baseRefName: "main",
            headRefOid: "s1",
            state: "MERGED",
            title: "DB",
          },
          {
            number: 181,
            headRefName: "139-stack/1-fix",
            baseRefName: "main",
            headRefOid: "s3",
            state: "MERGED",
            title: "Fix",
          },
        ],
        issueStates: new Map([
          [138, "CLOSED"],
          [139, "CLOSED"],
          [140, "OPEN"],
        ]),
      }),
    );

    expect(plan.safe.branches).toEqual([
      {
        name: "138-pre-split",
        location: "local & origin",
        localSha: "p1",
        remoteSha: "p1",
        reason: "ticket #138 closed (merged PRs #179)",
      },
      {
        name: "139-unpushed",
        location: "origin",
        remoteSha: "p2-remote",
        reason: "ticket #139 closed (merged PRs #181)",
      },
    ]);
    expect(plan.needsReview.branches).toEqual([
      {
        name: "139-unpushed",
        location: "local",
        localSha: "p2",
        reason: "local has unpushed commits ahead of origin",
      },
    ]);
    expect(plan.protected.branches).toEqual([
      {
        name: "140-open-ticket",
        location: "local",
        localSha: "p3",
        reason: "open ticket #140",
      },
    ]);
  });

  test("splits diverged, dirty, detached, closed-without-merge, and active-merged cases accurately", () => {
    const plan = classifyCleanupPlan(
      makeSnapshot({
        activeWorktreePath: "/home/agent/worktrees/devtools/186-active-merged",
        localBranches: [
          {
            name: "186-active-merged",
            sha: "m1",
            upstream: null,
            aheadOfUpstream: 0,
          },
          { name: "187-dirty", sha: "d1", upstream: null, aheadOfUpstream: 0 },
          {
            name: "188-diverged",
            sha: "x1",
            upstream: null,
            aheadOfUpstream: 0,
          },
          { name: "189-no-pr", sha: "n1", upstream: null, aheadOfUpstream: 0 },
          {
            name: "190-status-err",
            sha: "e1",
            upstream: null,
            aheadOfUpstream: 0,
          },
        ],
        remoteRefs: [
          { name: "186-active-merged", sha: "m1" },
          { name: "187-dirty", sha: "d1" },
          { name: "188-diverged", sha: "m2" },
          { name: "dependabot/bun", sha: "dep1" },
        ],
        worktrees: [
          {
            path: "/home/agent/worktrees/devtools/186-active-merged",
            headSha: "m1",
            branch: "186-active-merged",
            detached: false,
            locked: false,
            isPrimary: false,
            isActive: true,
            isDirty: false,
            statusError: false,
          },
          {
            path: "/home/agent/worktrees/devtools/187-dirty",
            headSha: "d1",
            branch: "187-dirty",
            detached: false,
            locked: false,
            isPrimary: false,
            isActive: false,
            isDirty: true,
            statusError: false,
          },
          {
            path: "/home/agent/worktrees/devtools/detached",
            headSha: "det1",
            branch: null,
            detached: true,
            locked: false,
            isPrimary: false,
            isActive: false,
            isDirty: false,
            statusError: false,
          },
          {
            path: "/home/agent/worktrees/devtools/190-status-err",
            headSha: "e1",
            branch: "190-status-err",
            detached: false,
            locked: false,
            isPrimary: false,
            isActive: false,
            isDirty: false,
            statusError: true,
          },
        ],
        recentPrs: [
          {
            number: 186,
            headRefName: "186-active-merged",
            baseRefName: "main",
            headRefOid: "m1",
            state: "MERGED",
            title: "Active merged",
          },
          {
            number: 187,
            headRefName: "187-dirty",
            baseRefName: "main",
            headRefOid: "d1",
            state: "MERGED",
            title: "Dirty merged",
          },
          {
            number: 188,
            headRefName: "188-diverged",
            baseRefName: "main",
            headRefOid: "m2",
            state: "MERGED",
            title: "Diverged",
          },
          {
            number: 178,
            headRefName: "dependabot/bun",
            baseRefName: "main",
            headRefOid: "dep1",
            state: "CLOSED",
            title: "Deps",
          },
        ],
        localAheadOfMergedPr: new Set(["188-diverged"]),
      }),
    );

    expect(plan.protected.branches).toEqual([
      {
        name: "186-active-merged",
        location: "local & origin",
        localSha: "m1",
        remoteSha: "m1",
        reason:
          "current worktree (merged, switch to primary checkout to clean)",
      },
    ]);
    expect(plan.protected.worktrees).toEqual([
      {
        path: "/home/agent/worktrees/devtools/186-active-merged",
        branch: "186-active-merged",
        reason:
          "current worktree (merged, switch to primary checkout to clean)",
      },
    ]);
    expect(plan.safe.branches).toEqual([
      {
        name: "187-dirty",
        location: "origin",
        remoteSha: "d1",
        reason: "PR #187 merged",
      },
      {
        name: "188-diverged",
        location: "origin",
        remoteSha: "m2",
        reason: "PR #188 merged",
      },
    ]);
    expect(plan.needsReview.branches).toEqual([
      {
        name: "187-dirty",
        location: "local",
        localSha: "d1",
        reason: "worktree has uncommitted changes",
      },
      {
        name: "188-diverged",
        location: "local",
        localSha: "x1",
        reason: "PR #188 merged, local has unmerged commits",
      },
      {
        name: "189-no-pr",
        location: "local",
        localSha: "n1",
        reason: "no associated PR",
      },
      {
        name: "190-status-err",
        location: "local",
        localSha: "e1",
        reason: "worktree status check failed",
      },
      {
        name: "dependabot/bun",
        location: "origin",
        remoteSha: "dep1",
        reason: "PR #178 closed without merge",
      },
    ]);
    expect(plan.needsReview.worktrees).toEqual([
      {
        path: "/home/agent/worktrees/devtools/187-dirty",
        branch: "187-dirty",
        reason: "uncommitted changes",
      },
      {
        path: "/home/agent/worktrees/devtools/190-status-err",
        branch: "190-status-err",
        reason: "worktree status check failed",
      },
      {
        path: "/home/agent/worktrees/devtools/detached",
        branch: null,
        reason: "detached HEAD",
      },
    ]);

    const aheadUpstreamMerged = classifyCleanupPlan(
      makeSnapshot({
        localBranches: [
          {
            name: "191-ahead-upstream",
            sha: "u1",
            upstream: "origin/191-ahead-upstream",
            aheadOfUpstream: 2,
          },
        ],
        recentPrs: [
          {
            number: 191,
            headRefName: "191-ahead-upstream",
            baseRefName: "main",
            headRefOid: "u1",
            state: "MERGED",
            title: "Ahead of upstream",
          },
        ],
      }),
    );
    expect(aheadUpstreamMerged.needsReview.branches).toEqual([
      {
        name: "191-ahead-upstream",
        location: "local",
        localSha: "u1",
        reason: "PR #191 merged, local has unmerged commits",
      },
    ]);

    const detachedActive = classifyCleanupPlan(
      makeSnapshot({
        worktrees: [
          {
            path: "/home/agent/worktrees/devtools/active-detached",
            headSha: "d1",
            branch: null,
            detached: true,
            locked: false,
            isPrimary: false,
            isActive: true,
            isDirty: false,
            statusError: false,
          },
        ],
      }),
    );
    expect(detachedActive.protected.worktrees[0]?.reason).toBe(
      "current worktree",
    );
  });
});

describe("formatCleanupSummary", () => {
  test("renders Protected, Needs review, and Safe to delete sections with deduplicated labels and shortened home paths", () => {
    const plan = classifyCleanupPlan(
      makeSnapshot({
        localBranches: [
          { name: "main", sha: "m1", upstream: null, aheadOfUpstream: 0 },
          {
            name: "138-stack/1-db",
            sha: "s1",
            upstream: null,
            aheadOfUpstream: 0,
          },
        ],
        remoteRefs: [
          { name: "main", sha: "m1" },
          { name: "138-stack/1-db", sha: "s1" },
          { name: "dependabot/bun", sha: "d1" },
        ],
        worktrees: [
          {
            path: "/home/agent/workspace/devtools",
            headSha: "m1",
            branch: "main",
            detached: false,
            locked: false,
            isPrimary: true,
            isActive: true,
            isDirty: false,
            statusError: false,
          },
          {
            path: "/home/agent/worktrees/devtools/138-db",
            headSha: "s1",
            branch: "138-stack/1-db",
            detached: false,
            locked: false,
            isPrimary: false,
            isActive: false,
            isDirty: false,
            statusError: false,
          },
        ],
        recentPrs: [
          {
            number: 179,
            headRefName: "138-stack/1-db",
            baseRefName: "main",
            headRefOid: "s1",
            state: "MERGED",
            title: "DB",
          },
          {
            number: 178,
            headRefName: "dependabot/bun",
            baseRefName: "main",
            headRefOid: "d1",
            state: "CLOSED",
            title: "Deps",
          },
        ],
      }),
    );

    const plain = formatCleanupSummary(plan, {
      color: false,
      homeDir: "/home/agent",
    });
    expect(plain).toContain("## Protected");
    expect(plain).toContain("## Needs review");
    expect(plain).toContain("## Safe to delete");
    expect(plain).toContain("### Branches (1)");
    expect(plain).toContain("### Worktrees (1)");
    expect(plain).toContain("[local & origin]");
    expect(plain).toContain("[origin]");
    expect(plain).toContain("~/workspace/devtools");
    expect(plain).toContain("~/worktrees/devtools/138-db");
    expect(plain).toContain("(none)");
    expect(plain).not.toContain("\u001b[");

    const colored = formatCleanupSummary(plan, {
      color: true,
      homeDir: "/home/agent",
    });
    expect(colored).toContain("\u001b[");
  });
});

interface MockCall {
  cmd: string;
  args: readonly string[];
  env?: Record<string, string | undefined>;
}

function createMockRuntime(
  handler: (
    cmd: string,
    args: readonly string[],
    env?: Record<string, string | undefined>,
  ) => { exitCode: number; stdout: string; stderr: string },
  overrides: Partial<BranchCleanupRuntime> = {},
): {
  runtime: BranchCleanupRuntime;
  calls: MockCall[];
  stdout: string[];
  stderr: string[];
} {
  const calls: MockCall[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const runtime: BranchCleanupRuntime = {
    exec: async (cmd, args, opts) => {
      calls.push({ cmd, args, env: opts?.env });
      return handler(cmd, args, opts?.env);
    },
    writeStdout: (msg) => stdout.push(msg),
    writeStderr: (msg) => stderr.push(msg),
    promptConfirm: async () => true,
    isStdoutTty: false,
    isStdinTty: true,
    env: {},
    homeDir: "/home/agent",
    ...overrides,
  };
  return { runtime, calls, stdout, stderr };
}

describe("collectAuditSnapshot", () => {
  test("runs fetch + GraphQL + fallback issue view + rev-list ahead check and warns on truncation", async () => {
    const gqlPayload = JSON.stringify({
      data: {
        repository: {
          nameWithOwner: "AhmedHanye/devtools",
          refs: {
            pageInfo: { hasNextPage: true },
            nodes: [{ name: "99-pre", target: { oid: "rem99" } }],
          },
          openPRs: { pageInfo: { hasNextPage: true }, nodes: [] },
          recentPRs: {
            nodes: [
              {
                number: 100,
                headRefName: "99-stack/1-part",
                baseRefName: "main",
                headRefOid: "s100",
                state: "MERGED",
                title: "Part",
              },
            ],
          },
          recentIssues: { nodes: [{ number: 88, state: "OPEN" }] },
        },
      },
    });

    const { runtime, calls, stderr } = createMockRuntime((cmd, args) => {
      if (cmd === "git" && args[0] === "fetch") {
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (cmd === "gh" && args[0] === "api") {
        return { exitCode: 0, stdout: gqlPayload, stderr: "" };
      }
      if (cmd === "git" && args[0] === "rev-parse") {
        return {
          exitCode: 0,
          stdout: "/home/agent/workspace/devtools\n",
          stderr: "",
        };
      }
      if (cmd === "git" && args[0] === "for-each-ref") {
        return { exitCode: 0, stdout: "99-pre\tloc99\t\t\n", stderr: "" };
      }
      if (cmd === "git" && args[0] === "worktree") {
        return {
          exitCode: 0,
          stdout: [
            "worktree /home/agent/workspace/devtools",
            "HEAD m1",
            "branch refs/heads/main",
            "",
          ].join("\n"),
          stderr: "",
        };
      }
      if (cmd === "git" && args[0] === "-C") {
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (cmd === "gh" && args[0] === "issue") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ state: "CLOSED" }),
          stderr: "",
        };
      }
      if (cmd === "git" && args[0] === "rev-list") {
        return { exitCode: 0, stdout: "2\n", stderr: "" };
      }
      return {
        exitCode: 1,
        stdout: "",
        stderr: `unexpected ${cmd} ${args.join(" ")}`,
      };
    });

    const snapshot = await collectAuditSnapshot({ noFetch: false }, runtime);
    expect(calls.some((c) => c.cmd === "git" && c.args[0] === "fetch")).toBe(
      true,
    );
    expect(snapshot.issueStates.get(99)).toBe("CLOSED");
    expect(snapshot.localAheadOfRemote.has("99-pre")).toBe(true);
    expect(stderr.join("\n")).toContain("Warning:");
  });

  test("marks local pre-split branch without remote ref as needs-review and fails closed on rev-list error", async () => {
    const plan = classifyCleanupPlan(
      makeSnapshot({
        localBranches: [
          {
            name: "140-local-only",
            sha: "l1",
            upstream: null,
            aheadOfUpstream: 0,
          },
        ],
        remoteRefs: [],
        worktrees: [
          {
            path: "/tmp/wt-local-only",
            headSha: "l1",
            branch: "140-local-only",
            detached: false,
            locked: false,
            isPrimary: false,
            isActive: false,
            isDirty: false,
            statusError: false,
          },
        ],
        recentPrs: [
          {
            number: 201,
            headRefName: "140-stack/01-part",
            baseRefName: "main",
            headRefOid: "p1",
            state: "MERGED",
            title: "Part",
          },
        ],
        issueStates: new Map([[140, "CLOSED"]]),
      }),
    );
    expect(plan.safe.branches).toHaveLength(0);
    expect(plan.safe.worktrees).toHaveLength(0);
    expect(plan.needsReview.branches[0]?.reason).toContain("no remote ref");
    expect(plan.needsReview.worktrees[0]?.reason).toContain("no remote ref");

    const gqlPayload = JSON.stringify({
      data: {
        repository: {
          nameWithOwner: "AhmedHanye/devtools",
          refs: {
            pageInfo: { hasNextPage: false },
            nodes: [{ name: "99-pre", target: { oid: "rem99" } }],
          },
          openPRs: { pageInfo: { hasNextPage: false }, nodes: [] },
          recentPRs: { nodes: [] },
          recentIssues: { nodes: [{ number: 99, state: "CLOSED" }] },
        },
      },
    });
    const { runtime } = createMockRuntime((cmd, args) => {
      if (cmd === "gh" && args[0] === "api") {
        return { exitCode: 0, stdout: gqlPayload, stderr: "" };
      }
      if (cmd === "git" && args[0] === "rev-parse") {
        return { exitCode: 0, stdout: "/repo\n", stderr: "" };
      }
      if (cmd === "git" && args[0] === "for-each-ref") {
        return { exitCode: 0, stdout: "99-pre\tloc99\t\t\n", stderr: "" };
      }
      if (cmd === "git" && args[0] === "worktree") {
        return {
          exitCode: 0,
          stdout: "worktree /repo\nHEAD m1\nbranch refs/heads/main\n",
          stderr: "",
        };
      }
      if (cmd === "git" && args[0] === "rev-list") {
        return { exitCode: 128, stdout: "", stderr: "bad revision" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });
    const snapshot = await collectAuditSnapshot({ noFetch: true }, runtime);
    expect(snapshot.localAheadOfRemote.has("99-pre")).toBe(true);
  });

  test("checks merge-base ancestry for merged PR branches whose tip differs from headRefOid", async () => {
    const gqlPayload = JSON.stringify({
      data: {
        repository: {
          nameWithOwner: "AhmedHanye/devtools",
          refs: {
            pageInfo: { hasNextPage: false },
            nodes: [
              { name: "101-behind", target: { oid: "rem101" } },
              { name: "102-post-merge", target: { oid: "rem102" } },
            ],
          },
          openPRs: { pageInfo: { hasNextPage: false }, nodes: [] },
          recentPRs: {
            nodes: [
              {
                number: 101,
                headRefName: "101-behind",
                baseRefName: "main",
                headRefOid: "head101",
                state: "MERGED",
                title: "Behind",
              },
              {
                number: 102,
                headRefName: "102-post-merge",
                baseRefName: "main",
                headRefOid: "head102",
                state: "MERGED",
                title: "Post-merge",
              },
              {
                number: 92,
                headRefName: "102-post-merge",
                baseRefName: "main",
                headRefOid: "old92",
                state: "CLOSED",
                title: "Older closed PR for same branch",
              },
            ],
          },
          recentIssues: {
            nodes: [
              { number: 101, state: "CLOSED" },
              { number: 102, state: "CLOSED" },
            ],
          },
        },
      },
    });

    const { runtime } = createMockRuntime((cmd, args) => {
      if (cmd === "gh" && args[0] === "api") {
        return { exitCode: 0, stdout: gqlPayload, stderr: "" };
      }
      if (cmd === "git" && args[0] === "rev-parse") {
        return {
          exitCode: 0,
          stdout: "/home/agent/workspace/devtools\n",
          stderr: "",
        };
      }
      if (cmd === "git" && args[0] === "for-each-ref") {
        return {
          exitCode: 0,
          stdout: ["101-behind\tloc101\t\t", "102-post-merge\tloc102\t\t"].join(
            "\n",
          ),
          stderr: "",
        };
      }
      if (cmd === "git" && args[0] === "worktree") {
        return {
          exitCode: 0,
          stdout: [
            "worktree /home/agent/workspace/devtools",
            "HEAD m1",
            "branch refs/heads/main",
            "",
          ].join("\n"),
          stderr: "",
        };
      }
      if (cmd === "git" && args[0] === "merge-base") {
        expect(args[1]).toBe("--is-ancestor");
        const [, , tip] = args;
        if (tip === "loc101" || tip === "rem101") {
          return { exitCode: 0, stdout: "", stderr: "" };
        }
        return { exitCode: 1, stdout: "", stderr: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const snapshot = await collectAuditSnapshot({ noFetch: true }, runtime);
    expect(snapshot.localAheadOfMergedPr.has("101-behind")).toBe(false);
    expect(snapshot.remoteAheadOfMergedPr.has("101-behind")).toBe(false);
    expect(snapshot.localAheadOfMergedPr.has("102-post-merge")).toBe(true);
    expect(snapshot.remoteAheadOfMergedPr.has("102-post-merge")).toBe(true);
  });

  test("skips fetch when noFetch is true and throws if git fetch or gh graphql fails", async () => {
    const { runtime: failFetch } = createMockRuntime((cmd, args) => {
      if (cmd === "git" && args[0] === "fetch") {
        return { exitCode: 1, stdout: "", stderr: "network error" };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({
          data: {
            repository: {
              nameWithOwner: "a/b",
              refs: { pageInfo: { hasNextPage: false }, nodes: [] },
              openPRs: { pageInfo: { hasNextPage: false }, nodes: [] },
              recentPRs: { nodes: [] },
              recentIssues: { nodes: [{ number: 88, state: "OPEN" }] },
            },
          },
        }),
        stderr: "",
      };
    });
    await expect(
      collectAuditSnapshot({ noFetch: false }, failFetch),
    ).rejects.toThrow(/git fetch --prune failed/);

    const { runtime: failGql, calls } = createMockRuntime(() => ({
      exitCode: 1,
      stdout: "",
      stderr: "auth required",
    }));
    await expect(
      collectAuditSnapshot({ noFetch: true }, failGql),
    ).rejects.toThrow(/gh api graphql failed/);
    expect(calls.some((c) => c.args[0] === "fetch")).toBe(false);
  });
});

describe("executeCleanupPlan", () => {
  test("handles empty safe list, dry-run, abort, and non-TTY error", async () => {
    const emptyPlan = classifyCleanupPlan(makeSnapshot());
    const { runtime: rEmpty, stdout: outEmpty } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(
      await executeCleanupPlan(
        emptyPlan,
        { yes: false, dryRun: false, noFetch: true, help: false },
        "AhmedHanye/devtools",
        rEmpty,
      ),
    ).toBe(0);
    expect(outEmpty.join("\n")).toContain("Nothing safe to delete");

    const safePlan = classifyCleanupPlan(
      makeSnapshot({
        localBranches: [
          { name: "138-a", sha: "s1", upstream: null, aheadOfUpstream: 0 },
        ],
        recentPrs: [
          {
            number: 179,
            headRefName: "138-a",
            baseRefName: "main",
            headRefOid: "s1",
            state: "MERGED",
            title: "A",
          },
        ],
      }),
    );

    const { runtime: rDry, stdout: outDry } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(
      await executeCleanupPlan(
        safePlan,
        { yes: false, dryRun: true, noFetch: true, help: false },
        "AhmedHanye/devtools",
        rDry,
      ),
    ).toBe(0);
    expect(outDry.join("\n")).toContain(
      "[dry-run] Would delete 1 branch(es) and 0 worktree(s).",
    );

    const { runtime: rNonTty, stderr: errNonTty } = createMockRuntime(
      () => ({ exitCode: 0, stdout: "", stderr: "" }),
      { isStdinTty: false },
    );
    expect(
      await executeCleanupPlan(
        safePlan,
        { yes: false, dryRun: false, noFetch: true, help: false },
        "AhmedHanye/devtools",
        rNonTty,
      ),
    ).toBe(1);
    expect(errNonTty.join("\n")).toContain("--yes");

    const { runtime: rAbort, stdout: outAbort } = createMockRuntime(
      () => ({ exitCode: 0, stdout: "", stderr: "" }),
      { promptConfirm: async () => false },
    );
    expect(
      await executeCleanupPlan(
        safePlan,
        { yes: false, dryRun: false, noFetch: true, help: false },
        "AhmedHanye/devtools",
        rAbort,
      ),
    ).toBe(0);
    expect(outAbort.join("\n")).toContain("Aborted.");
  });

  test("executes deletions in safe order, passes LEFTHOOK=0, skips branch if worktree removal fails, and guards origin mismatch", async () => {
    const plan = classifyCleanupPlan(
      makeSnapshot({
        localBranches: [
          { name: "138-wt-ok", sha: "s1", upstream: null, aheadOfUpstream: 0 },
          {
            name: "138-wt-fail",
            sha: "s2",
            upstream: null,
            aheadOfUpstream: 0,
          },
        ],
        remoteRefs: [{ name: "138-wt-ok", sha: "s1" }],
        worktrees: [
          {
            path: "/tmp/wt-ok",
            headSha: "s1",
            branch: "138-wt-ok",
            detached: false,
            locked: false,
            isPrimary: false,
            isActive: false,
            isDirty: false,
            statusError: false,
          },
          {
            path: "/tmp/wt-fail",
            headSha: "s2",
            branch: "138-wt-fail",
            detached: false,
            locked: false,
            isPrimary: false,
            isActive: false,
            isDirty: false,
            statusError: false,
          },
        ],
        recentPrs: [
          {
            number: 179,
            headRefName: "138-wt-ok",
            baseRefName: "main",
            headRefOid: "s1",
            state: "MERGED",
            title: "OK",
          },
          {
            number: 180,
            headRefName: "138-wt-fail",
            baseRefName: "main",
            headRefOid: "s2",
            state: "MERGED",
            title: "Fail",
          },
        ],
      }),
    );

    const { runtime, calls, stderr } = createMockRuntime((cmd, args) => {
      if (cmd === "git" && args[0] === "remote") {
        return {
          exitCode: 0,
          stdout: "https://github.com/AhmedHanye/devtools.git\n",
          stderr: "",
        };
      }
      if (cmd === "git" && args[0] === "worktree" && args[1] === "remove") {
        if (args[3] === "/tmp/wt-fail") {
          return { exitCode: 1, stdout: "", stderr: "locked by process" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const code = await executeCleanupPlan(
      plan,
      { yes: true, dryRun: false, noFetch: true, help: false },
      "AhmedHanye/devtools",
      runtime,
    );
    expect(code).toBe(1);
    expect(stderr.join("\n")).toContain("locked by process");
    // Ensure wt-fail branch was NOT deleted via update-ref
    const updateRefCalls = calls.filter((c) => c.args[0] === "update-ref");
    expect(updateRefCalls.map((c) => c.args[2])).toEqual([
      "refs/heads/138-wt-ok",
    ]);
    // Ensure remote delete passed LEFTHOOK=0 and force-with-lease
    const pushCall = calls.find((c) => c.args[0] === "push");
    expect(pushCall?.env?.LEFTHOOK).toBe("0");
    expect(pushCall?.args).toContain(
      "--force-with-lease=refs/heads/138-wt-ok:s1",
    );

    // Origin mismatch refusal
    const { runtime: mismatchRt, stderr: mismatchErr } = createMockRuntime(
      (_cmd, args) => {
        if (args.includes("--push")) {
          return { exitCode: 1, stdout: "", stderr: "no push url" };
        }
        return {
          exitCode: 0,
          stdout: "https://github.com/other/repo.git\n",
          stderr: "",
        };
      },
    );
    expect(
      await executeCleanupPlan(
        plan,
        { yes: true, dryRun: false, noFetch: true, help: false },
        "AhmedHanye/devtools",
        mismatchRt,
      ),
    ).toBe(1);
    expect(mismatchErr.join("\n")).toContain(
      "does not match audited GitHub repo",
    );

    // Local update-ref and remote push failure reporting
    const { runtime: failExecRt, stderr: failExecErr } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "git" && args[0] === "remote") {
          return {
            exitCode: 0,
            stdout: "https://github.com/AhmedHanye/devtools.git\n",
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "update-ref") {
          return { exitCode: 1, stdout: "", stderr: "cas mismatch" };
        }
        if (cmd === "git" && args[0] === "push") {
          return { exitCode: 1, stdout: "", stderr: "stale lease" };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    );
    expect(
      await executeCleanupPlan(
        plan,
        { yes: true, dryRun: false, noFetch: true, help: false },
        "AhmedHanye/devtools",
        failExecRt,
      ),
    ).toBe(1);
    expect(failExecErr.join("\n")).toContain("cas mismatch");
    expect(failExecErr.join("\n")).toContain("stale lease");
  });

  test("skips local branches newly checked out during confirmation and fails closed if worktree re-check fails", async () => {
    const plan = classifyCleanupPlan(
      makeSnapshot({
        localBranches: [
          { name: "150-racy", sha: "s1", upstream: null, aheadOfUpstream: 0 },
        ],
        recentPrs: [
          {
            number: 250,
            headRefName: "150-racy",
            baseRefName: "main",
            headRefOid: "s1",
            state: "MERGED",
            title: "Racy",
          },
        ],
      }),
    );

    const {
      runtime: checkedOutRt,
      calls: checkedOutCalls,
      stderr: checkedOutErr,
    } = createMockRuntime((cmd, args) => {
      if (cmd === "git" && args[0] === "worktree" && args[1] === "list") {
        return {
          exitCode: 0,
          stdout: [
            "worktree /repo/new-wt",
            "HEAD s1",
            "branch refs/heads/150-racy",
            "",
          ].join("\n"),
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });
    const checkedOutCode = await executeCleanupPlan(
      plan,
      { yes: true, dryRun: false, noFetch: true, help: false },
      "AhmedHanye/devtools",
      checkedOutRt,
    );
    expect(checkedOutCode).toBe(1);
    expect(checkedOutErr.join("\n")).toContain(
      "branch is currently checked out in a worktree",
    );
    expect(checkedOutCalls.some((c) => c.args[0] === "update-ref")).toBe(false);

    const {
      runtime: failListRt,
      calls: failListCalls,
      stderr: failListErr,
    } = createMockRuntime((cmd, args) => {
      if (cmd === "git" && args[0] === "worktree" && args[1] === "list") {
        return { exitCode: 128, stdout: "", stderr: "worktree lock error" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });
    const failListCode = await executeCleanupPlan(
      plan,
      { yes: true, dryRun: false, noFetch: true, help: false },
      "AhmedHanye/devtools",
      failListRt,
    );
    expect(failListCode).toBe(1);
    expect(failListErr.join("\n")).toContain(
      "failed to re-check live worktrees",
    );
    expect(failListCalls.some((c) => c.args[0] === "update-ref")).toBe(false);
  });

  test("refuses live deletion when GitHub audit queries are truncated while keeping --dry-run exit 0", async () => {
    const truncatedGql = JSON.stringify({
      data: {
        repository: {
          nameWithOwner: "AhmedHanye/devtools",
          refs: {
            pageInfo: { hasNextPage: true },
            nodes: [{ name: "160-merged", target: { oid: "m160" } }],
          },
          openPRs: { pageInfo: { hasNextPage: true }, nodes: [] },
          recentPRs: {
            nodes: [
              {
                number: 260,
                headRefName: "160-merged",
                baseRefName: "main",
                headRefOid: "m160",
                state: "MERGED",
                title: "Merged",
              },
            ],
          },
          recentIssues: { nodes: [{ number: 160, state: "CLOSED" }] },
        },
      },
    });
    const makeTruncatedHandler = (cmd: string, args: readonly string[]) => {
      if (cmd === "gh" && args[0] === "api") {
        return { exitCode: 0, stdout: truncatedGql, stderr: "" };
      }
      if (cmd === "git" && args[0] === "rev-parse") {
        return { exitCode: 0, stdout: "/repo\n", stderr: "" };
      }
      if (cmd === "git" && args[0] === "for-each-ref") {
        return { exitCode: 0, stdout: "main\tm1\t\t\n", stderr: "" };
      }
      if (cmd === "git" && args[0] === "worktree") {
        return {
          exitCode: 0,
          stdout: "worktree /repo\nHEAD m1\nbranch refs/heads/main\n",
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    };

    const { runtime: dryRt, stderr: dryErr } =
      createMockRuntime(makeTruncatedHandler);
    expect(await runBranchCleanup(["--no-fetch", "--dry-run"], dryRt)).toBe(0);
    expect(dryErr.join("\n")).toContain("Warning:");

    const {
      runtime: liveRt,
      calls: liveCalls,
      stderr: liveErr,
    } = createMockRuntime(makeTruncatedHandler);
    expect(await runBranchCleanup(["--no-fetch", "--yes"], liveRt)).toBe(1);
    expect(liveErr.join("\n")).toContain("Refusing deletion");
    expect(liveErr.join("\n")).toContain("remote refs and open PRs");
    expect(
      liveCalls.some(
        (c) =>
          c.cmd === "git" &&
          (c.args[0] === "update-ref" ||
            c.args[0] === "push" ||
            (c.args[0] === "worktree" && c.args[1] === "remove")),
      ),
    ).toBe(false);
  });
});

describe("runBranchCleanup & createDefaultRuntime", () => {
  test("handles --help, invalid arguments, and full dry-run flow", async () => {
    const { runtime: rHelp, stdout: outHelp } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(await runBranchCleanup(["--help"], rHelp)).toBe(0);
    expect(outHelp.join("\n")).toContain("Usage: bun run branches:clean");

    const { runtime: rBad, stderr: errBad } = createMockRuntime(() => ({
      exitCode: 0,
      stdout: "",
      stderr: "",
    }));
    expect(await runBranchCleanup(["--nope"], rBad)).toBe(2);
    expect(errBad.join("\n")).toContain("Unknown argument");

    const { runtime: rFlow, stdout: outFlow } = createMockRuntime(
      (cmd, args) => {
        if (cmd === "gh" && args[0] === "api") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              data: {
                repository: {
                  nameWithOwner: "AhmedHanye/devtools",
                  refs: { pageInfo: { hasNextPage: false }, nodes: [] },
                  openPRs: { pageInfo: { hasNextPage: false }, nodes: [] },
                  recentPRs: { nodes: [] },
                  recentIssues: { nodes: [{ number: 88, state: "OPEN" }] },
                },
              },
            }),
            stderr: "",
          };
        }
        if (cmd === "git" && args[0] === "rev-parse") {
          return { exitCode: 0, stdout: "/repo\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "for-each-ref") {
          return { exitCode: 0, stdout: "main\tm1\t\t\n", stderr: "" };
        }
        if (cmd === "git" && args[0] === "worktree") {
          return {
            exitCode: 0,
            stdout: "worktree /repo\nHEAD m1\nbranch refs/heads/main\n",
            stderr: "",
          };
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    );
    expect(await runBranchCleanup(["--no-fetch", "--dry-run"], rFlow)).toBe(0);
    expect(outFlow.join("\n")).toContain("## Protected");
  });

  test("createDefaultRuntime executes real commands in an isolated temp directory and runBranchCleanupMain gates on isMain", async () => {
    const tempDir = realpathSync(
      mkdtempSync(join(tmpdir(), "branch-cleanup-test-")),
    );
    try {
      const runtime = createDefaultRuntime();
      const res = await runtime.exec("git", ["--version"], { cwd: tempDir });
      expect(res.exitCode).toBe(0);
      expect(res.stdout).toContain("git version");

      const badRes = await runtime.exec("git", ["rev-parse", "--git-dir"], {
        cwd: tempDir,
      });
      expect(badRes.exitCode).not.toBe(0);

      expect(
        await runBranchCleanupMain(false, ["--help"], runtime),
      ).toBeUndefined();
      expect(
        await runBranchCleanupMain(true, ["--help"], {
          ...runtime,
          writeStdout: () => {},
        }),
      ).toBe(0);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("readConfirmPrompt", () => {
  test("accepts y/yes and rejects n/empty", async () => {
    const inputYes = new PassThrough();
    const outputYes = new PassThrough();
    const pYes = readConfirmPrompt("Confirm? ", {
      input: inputYes,
      output: outputYes,
    });
    inputYes.end("y\n");
    expect(await pYes).toBe(true);

    const inputNo = new PassThrough();
    const outputNo = new PassThrough();
    const pNo = readConfirmPrompt("Confirm? ", {
      input: inputNo,
      output: outputNo,
    });
    inputNo.end("n\n");
    expect(await pNo).toBe(false);
  });
});
