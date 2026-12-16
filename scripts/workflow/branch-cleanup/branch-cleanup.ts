import { realpathSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import {
  createBaseWorkflowRuntime,
  runWorkflowCli,
  runWorkflowCliMain,
} from "../workflow-runtime/workflow-runtime";

export interface BranchCleanupCliOptions {
  yes: boolean;
  dryRun: boolean;
  noFetch: boolean;
  help: boolean;
}

/**
 * Formats CLI usage instructions for branch and worktree cleanup.
 *
 * @returns Help text shown for `--help` and invalid-argument errors.
 */
export function formatUsage(): string {
  return [
    "Usage: bun run branches:clean [options]",
    "",
    "Options:",
    "  -y, --yes       Delete all Safe to delete items without prompting",
    "  --dry-run       Print the grouped summary without deleting anything",
    "  --no-fetch      Skip git fetch --prune before auditing",
    "  -h, --help      Show this help message",
  ].join("\n");
}

/**
 * Parses CLI flags for the branch cleanup command.
 *
 * @param argv - Argument list excluding the executable and script path.
 * @returns Normalized cleanup CLI options.
 * @throws When an unrecognized flag or positional argument is passed.
 */
export function parseBranchCleanupArgs(
  argv: readonly string[],
): BranchCleanupCliOptions {
  const options: BranchCleanupCliOptions = {
    yes: false,
    dryRun: false,
    noFetch: false,
    help: false,
  };

  for (const arg of argv) {
    if (arg === "-y" || arg === "--yes") {
      options.yes = true;
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--no-fetch") {
      options.noFetch = true;
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}\n\n${formatUsage()}`);
    }
  }

  return options;
}

export interface WorktreeRecord {
  path: string;
  headSha: string;
  branch: string | null;
  detached: boolean;
  locked: boolean;
}

export interface LocalBranchRecord {
  name: string;
  sha: string;
  upstream: string | null;
  aheadOfUpstream: number;
}

export interface RemoteRefRecord {
  name: string;
  sha: string;
}

export interface PullRequestRecord {
  number: number;
  headRefName: string;
  baseRefName: string;
  headRefOid: string;
  state: string;
  mergedAt?: string | null;
  title: string;
}

export interface IssueRecord {
  number: number;
  state: string;
}

export interface ParsedGraphQlData {
  nameWithOwner: string;
  refsTruncated: boolean;
  openPrsTruncated: boolean;
  remoteRefs: RemoteRefRecord[];
  openPrs: PullRequestRecord[];
  recentPrs: PullRequestRecord[];
  recentIssues: IssueRecord[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Extracts a normalized lowercase `owner/repo` slug from a GitHub remote URL.
 *
 * @param url - Git remote URL (`https://`, `ssh://`, or SCP `git@host:owner/repo`).
 * @returns Normalized `owner/repo` string, or `null` if the URL is not a recognized remote.
 */
export function extractGithubNwo(url: string): string | null {
  const trimmed = url.trim();
  const patterns = [
    /^https?:\/\/[^/]+\/([^/]+\/[^/]+)$/,
    /^ssh:\/\/[^@]+@[^/]+\/([^/]+\/[^/]+)$/,
    /^[^@]+@[^:]+:([^/]+\/[^/]+)$/,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(trimmed);
    if (match?.[1]) {
      return match[1].replace(/\.git$/, "").toLowerCase();
    }
  }
  return null;
}

/**
 * Parses `git worktree list --porcelain` output into structured worktree records.
 *
 * @param output - Raw stdout from `git worktree list --porcelain`.
 * @returns Parsed list of registered worktrees.
 */
export function parseWorktreePorcelain(output: string): WorktreeRecord[] {
  const entries: WorktreeRecord[] = [];
  let path = "";
  let headSha = "";
  let branch: string | null = null;
  let detached = false;
  let locked = false;

  const flush = (): void => {
    if (!path) return;
    entries.push({ path, headSha, branch, detached, locked });
    path = "";
    headSha = "";
    branch = null;
    detached = false;
    locked = false;
  };

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (line === "") {
      flush();
    } else if (line.startsWith("worktree ")) {
      path = line.slice("worktree ".length);
    } else if (line.startsWith("HEAD ")) {
      headSha = line.slice("HEAD ".length);
    } else if (line.startsWith("branch refs/heads/")) {
      branch = line.slice("branch refs/heads/".length);
    } else if (line === "detached") {
      detached = true;
    } else if (line === "locked" || line.startsWith("locked ")) {
      locked = true;
    }
  }
  flush();
  return entries;
}

/**
 * Parses tab-delimited `git for-each-ref` output for local branches.
 *
 * @param output - Output formatted with `%(refname:short)%09%(objectname)%09%(upstream:short)%09%(upstream:track)`.
 * @returns Parsed local branch records with upstream ahead counts.
 */
export function parseLocalBranchesOutput(output: string): LocalBranchRecord[] {
  const branches: LocalBranchRecord[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    if (!rawLine) continue;
    const [name = "", sha = "", upstream = "", track = ""] =
      rawLine.split("\t");
    if (!name || !sha) continue;
    const aheadMatch = /ahead (\d+)/.exec(track);
    branches.push({
      name,
      sha,
      upstream: upstream || null,
      aheadOfUpstream: aheadMatch?.[1] ? Number(aheadMatch[1]) : 0,
    });
  }
  return branches;
}

function parsePullRequests(nodes: unknown): PullRequestRecord[] {
  if (!Array.isArray(nodes)) return [];
  const prs: PullRequestRecord[] = [];
  for (const node of nodes) {
    if (!isRecord(node)) continue;
    if (
      typeof node.number === "number" &&
      typeof node.headRefName === "string" &&
      typeof node.baseRefName === "string" &&
      typeof node.headRefOid === "string" &&
      typeof node.state === "string"
    ) {
      prs.push({
        number: node.number,
        headRefName: node.headRefName,
        baseRefName: node.baseRefName,
        headRefOid: node.headRefOid,
        state: node.state,
        mergedAt: typeof node.mergedAt === "string" ? node.mergedAt : null,
        title: typeof node.title === "string" ? node.title : "",
      });
    }
  }
  return prs;
}

function parseGraphQlNodes<T>(
  connection: unknown,
  mapNode: (node: Record<string, unknown>) => T | null,
): { items: T[]; hasNextPage: boolean } {
  const conn = isRecord(connection) ? connection : {};
  const pageInfo = isRecord(conn.pageInfo) ? conn.pageInfo : {};
  const items: T[] = [];
  if (Array.isArray(conn.nodes)) {
    for (const node of conn.nodes) {
      if (!isRecord(node)) continue;
      const mapped = mapNode(node);
      if (mapped !== null) items.push(mapped);
    }
  }
  return { items, hasNextPage: pageInfo.hasNextPage === true };
}

/**
 * Parses the batched GitHub GraphQL audit response into typed repository records.
 *
 * @param rawJson - Raw JSON stdout from `gh api graphql`.
 * @returns Parsed remote refs, pull requests, issues, and pagination flags.
 * @throws When the payload lacks `data.repository.nameWithOwner`.
 */
export function parseGraphQlResponse(rawJson: string): ParsedGraphQlData {
  const parsed: unknown = JSON.parse(rawJson);
  const data = isRecord(parsed) ? parsed.data : undefined;
  const repo = isRecord(data) ? data.repository : undefined;
  if (!isRecord(repo) || typeof repo.nameWithOwner !== "string") {
    throw new Error("Invalid GitHub GraphQL response: missing repository data");
  }

  const refs = parseGraphQlNodes(repo.refs, (node) =>
    typeof node.name === "string" &&
    isRecord(node.target) &&
    typeof node.target.oid === "string"
      ? { name: node.name, sha: node.target.oid }
      : null,
  );
  const recentIssues = parseGraphQlNodes(repo.recentIssues, (node) =>
    typeof node.number === "number" && typeof node.state === "string"
      ? { number: node.number, state: node.state }
      : null,
  );

  const openPrsObj = isRecord(repo.openPRs) ? repo.openPRs : {};
  const openPrsPage = isRecord(openPrsObj.pageInfo) ? openPrsObj.pageInfo : {};
  const recentPrsObj = isRecord(repo.recentPRs) ? repo.recentPRs : {};

  return {
    nameWithOwner: repo.nameWithOwner,
    refsTruncated: refs.hasNextPage,
    openPrsTruncated: openPrsPage.hasNextPage === true,
    remoteRefs: refs.items,
    openPrs: parsePullRequests(openPrsObj.nodes),
    recentPrs: parsePullRequests(recentPrsObj.nodes),
    recentIssues: recentIssues.items,
  };
}

export type CleanupBucket = "protected" | "needs-review" | "safe";
export type BranchLocation = "local" | "origin" | "local & origin";

export interface WorktreeAuditRecord extends WorktreeRecord {
  isPrimary: boolean;
  isActive: boolean;
  isDirty: boolean;
  statusError: boolean;
}

export interface AuditSnapshot {
  nameWithOwner: string;
  activeWorktreePath: string;
  primaryWorktreePath: string | null;
  localBranches: LocalBranchRecord[];
  remoteRefs: RemoteRefRecord[];
  worktrees: WorktreeAuditRecord[];
  openPrs: PullRequestRecord[];
  recentPrs: PullRequestRecord[];
  issueStates: Map<number, string>;
  localAheadOfRemote: Set<string>;
  localAheadOfMergedPr: Set<string>;
  remoteAheadOfMergedPr: Set<string>;
  refsTruncated: boolean;
  openPrsTruncated: boolean;
}

export interface ClassifiedBranch {
  name: string;
  location: BranchLocation;
  localSha?: string;
  remoteSha?: string;
  reason: string;
}

export interface ClassifiedWorktree {
  path: string;
  branch: string | null;
  reason: string;
}

export interface BucketSection {
  branches: ClassifiedBranch[];
  worktrees: ClassifiedWorktree[];
}

export interface CleanupPlan {
  protected: BucketSection;
  needsReview: BucketSection;
  safe: BucketSection;
}

interface SideClassification {
  bucket: CleanupBucket;
  reason: string;
}

function isProtectedPattern(branch: string): boolean {
  return branch === "main" || branch.startsWith("release-please--");
}

function extractTicketNumber(branch: string): number | null {
  const match = /^(\d+)-/.exec(branch);
  return match?.[1] ? Number(match[1]) : null;
}

function isPreSplitCandidate(branch: string): boolean {
  return extractTicketNumber(branch) !== null && !branch.includes("/");
}

function buildPrIndexes(snapshot: AuditSnapshot) {
  const openPrByHead = new Map<string, PullRequestRecord>();
  const openStackByTicket = new Map<number, number[]>();
  for (const pr of snapshot.openPrs) {
    openPrByHead.set(pr.headRefName, pr);
    const ticket = extractTicketNumber(pr.headRefName);
    if (ticket !== null) {
      const list = openStackByTicket.get(ticket) ?? [];
      list.push(pr.number);
      openStackByTicket.set(ticket, list);
    }
  }

  const latestPrByHead = indexLatestPrByHead(snapshot.recentPrs);
  const mergedPrsByTicket = new Map<number, number[]>();
  for (const pr of snapshot.recentPrs) {
    if (pr.state === "MERGED") {
      const ticket = extractTicketNumber(pr.headRefName);
      if (ticket !== null) {
        const list = mergedPrsByTicket.get(ticket) ?? [];
        if (!list.includes(pr.number)) list.push(pr.number);
        mergedPrsByTicket.set(ticket, list);
      }
    }
  }

  return { openPrByHead, openStackByTicket, latestPrByHead, mergedPrsByTicket };
}

function indexLatestPrByHead(
  recentPrs: readonly PullRequestRecord[],
): Map<string, PullRequestRecord> {
  const latestPrByHead = new Map<string, PullRequestRecord>();
  for (const pr of recentPrs) {
    if (!latestPrByHead.has(pr.headRefName)) {
      latestPrByHead.set(pr.headRefName, pr);
    }
  }
  return latestPrByHead;
}

function classifyBranchSide(
  side: "local" | "origin",
  branch: string,
  snapshot: AuditSnapshot,
  indexes: ReturnType<typeof buildPrIndexes>,
  localByName: Map<string, LocalBranchRecord>,
  worktreeByBranch: Map<string, WorktreeAuditRecord>,
  remoteNames: Set<string>,
): SideClassification {
  if (isProtectedPattern(branch)) {
    return { bucket: "protected", reason: "protected branch" };
  }

  const wt = worktreeByBranch.get(branch);
  if (wt?.isPrimary) {
    return { bucket: "protected", reason: "checked out in primary checkout" };
  }
  if (wt?.locked) {
    return { bucket: "protected", reason: "checked out in locked worktree" };
  }

  const activeWt = snapshot.worktrees.find((item) => item.isActive);
  if (activeWt && activeWt.branch === branch) {
    const underlying = classifyBranchCore(
      side,
      branch,
      snapshot,
      indexes,
      localByName,
      remoteNames,
    );
    if (underlying.bucket === "safe") {
      return {
        bucket: "protected",
        reason:
          "current worktree (merged, switch to primary checkout to clean)",
      };
    }
    return { bucket: "protected", reason: "current worktree" };
  }

  if (side === "local" && wt) {
    if (wt.statusError) {
      return { bucket: "needs-review", reason: "worktree status check failed" };
    }
    if (wt.isDirty) {
      return {
        bucket: "needs-review",
        reason: "worktree has uncommitted changes",
      };
    }
  }

  return classifyBranchCore(
    side,
    branch,
    snapshot,
    indexes,
    localByName,
    remoteNames,
  );
}

function classifyLocalPreSplitBranch(
  branch: string,
  snapshot: AuditSnapshot,
  localByName: Map<string, LocalBranchRecord>,
  remoteNames: Set<string>,
): SideClassification | null {
  if (!remoteNames.has(branch)) {
    return {
      bucket: "needs-review",
      reason:
        "local pre-split branch has no remote ref; verify commits are preserved",
    };
  }
  const local = localByName.get(branch);
  if (
    (local && local.aheadOfUpstream > 0) ||
    snapshot.localAheadOfRemote.has(branch)
  ) {
    return {
      bucket: "needs-review",
      reason: "local has unpushed commits ahead of origin",
    };
  }
  return null;
}

function classifyBranchCore(
  side: "local" | "origin",
  branch: string,
  snapshot: AuditSnapshot,
  indexes: ReturnType<typeof buildPrIndexes>,
  localByName: Map<string, LocalBranchRecord>,
  remoteNames: Set<string>,
): SideClassification {
  const openPr = indexes.openPrByHead.get(branch);
  if (openPr) {
    return { bucket: "protected", reason: `open PR #${openPr.number}` };
  }

  const ticket = extractTicketNumber(branch);
  const preSplit = isPreSplitCandidate(branch);
  if (preSplit && ticket !== null) {
    const openStack = indexes.openStackByTicket.get(ticket);
    if (openStack && openStack.length > 0) {
      return {
        bucket: "protected",
        reason: `open stack PR #${openStack.join(", #")}`,
      };
    }
    if (snapshot.issueStates.get(ticket) === "OPEN") {
      return { bucket: "protected", reason: `open ticket #${ticket}` };
    }
  }

  const latestPr = indexes.latestPrByHead.get(branch);
  if (latestPr?.state === "MERGED") {
    if (side === "local") {
      const local = localByName.get(branch);
      if (
        (local && local.aheadOfUpstream > 0) ||
        snapshot.localAheadOfMergedPr.has(branch)
      ) {
        return {
          bucket: "needs-review",
          reason: `PR #${latestPr.number} merged, local has unmerged commits`,
        };
      }
    } else if (snapshot.remoteAheadOfMergedPr.has(branch)) {
      return {
        bucket: "needs-review",
        reason: `PR #${latestPr.number} merged, origin has unmerged commits`,
      };
    }
    return { bucket: "safe", reason: `PR #${latestPr.number} merged` };
  }

  if (latestPr?.state === "CLOSED") {
    return {
      bucket: "needs-review",
      reason: `PR #${latestPr.number} closed without merge`,
    };
  }

  if (preSplit && ticket !== null) {
    const issueState = snapshot.issueStates.get(ticket);
    const mergedStack = indexes.mergedPrsByTicket.get(ticket) ?? [];
    if (issueState === "CLOSED" && mergedStack.length > 0) {
      if (side === "local") {
        const localResult = classifyLocalPreSplitBranch(
          branch,
          snapshot,
          localByName,
          remoteNames,
        );
        if (localResult) return localResult;
      }
      return {
        bucket: "safe",
        reason: `ticket #${ticket} closed (merged PRs #${mergedStack.join(", #")})`,
      };
    }
  }

  return { bucket: "needs-review", reason: "no associated PR" };
}

function classifyWorktree(
  wt: WorktreeAuditRecord,
  localClassificationByBranch: Map<string, SideClassification>,
): { bucket: CleanupBucket; item: ClassifiedWorktree } {
  const result = (
    bucket: CleanupBucket,
    reason: string,
  ): { bucket: CleanupBucket; item: ClassifiedWorktree } => ({
    bucket,
    item: { path: wt.path, branch: wt.branch, reason },
  });

  if (wt.isPrimary) return result("protected", "primary checkout");
  if (wt.locked) return result("protected", "locked worktree");
  if (wt.isActive) {
    const underlying = wt.branch
      ? localClassificationByBranch.get(wt.branch)
      : undefined;
    const isMerged = underlying?.reason.includes("merged") ?? false;
    const activeReason = isMerged
      ? "current worktree (merged, switch to primary checkout to clean)"
      : "current worktree";
    return result("protected", activeReason);
  }
  if (wt.statusError) {
    return result("needs-review", "worktree status check failed");
  }
  if (wt.isDirty) return result("needs-review", "uncommitted changes");
  if (wt.detached || !wt.branch) {
    return result("needs-review", "detached HEAD");
  }

  const branchClass = localClassificationByBranch.get(wt.branch) ?? {
    bucket: "needs-review" as const,
    reason: "no associated PR",
  };
  return result(branchClass.bucket, branchClass.reason);
}

/**
 * Classifies all local branches, remote branches, and worktrees into
 * `protected`, `needsReview`, and `safe` sections with branch deduplication.
 *
 * @param snapshot - Collected Git and GitHub audit snapshot.
 * @returns Deterministic, sorted cleanup plan.
 */
export function classifyCleanupPlan(snapshot: AuditSnapshot): CleanupPlan {
  const plan: CleanupPlan = {
    protected: { branches: [], worktrees: [] },
    needsReview: { branches: [], worktrees: [] },
    safe: { branches: [], worktrees: [] },
  };

  const bucketTarget = (bucket: CleanupBucket): BucketSection => {
    if (bucket === "protected") return plan.protected;
    if (bucket === "safe") return plan.safe;
    return plan.needsReview;
  };

  const indexes = buildPrIndexes(snapshot);
  const localByName = new Map(snapshot.localBranches.map((b) => [b.name, b]));
  const remoteByName = new Map(snapshot.remoteRefs.map((r) => [r.name, r]));
  const remoteNames = new Set(remoteByName.keys());
  const worktreeByBranch = new Map<string, WorktreeAuditRecord>();
  for (const wt of snapshot.worktrees) {
    if (wt.branch) worktreeByBranch.set(wt.branch, wt);
  }

  const allBranchNames = Array.from(
    new Set([...localByName.keys(), ...remoteByName.keys()]),
  ).toSorted((a, b) => a.localeCompare(b));

  const localClassificationByBranch = new Map<string, SideClassification>();

  for (const name of allBranchNames) {
    const local = localByName.get(name);
    const remote = remoteByName.get(name);
    const localClass = local
      ? classifyBranchSide(
          "local",
          name,
          snapshot,
          indexes,
          localByName,
          worktreeByBranch,
          remoteNames,
        )
      : null;
    if (localClass) localClassificationByBranch.set(name, localClass);

    const remoteClass = remote
      ? classifyBranchSide(
          "origin",
          name,
          snapshot,
          indexes,
          localByName,
          worktreeByBranch,
          remoteNames,
        )
      : null;

    if (local && localClass && remote && remoteClass) {
      if (localClass.bucket === remoteClass.bucket) {
        bucketTarget(localClass.bucket).branches.push({
          name,
          location: "local & origin",
          localSha: local.sha,
          remoteSha: remote.sha,
          reason: localClass.reason,
        });
      } else {
        bucketTarget(localClass.bucket).branches.push({
          name,
          location: "local",
          localSha: local.sha,
          reason: localClass.reason,
        });
        bucketTarget(remoteClass.bucket).branches.push({
          name,
          location: "origin",
          remoteSha: remote.sha,
          reason: remoteClass.reason,
        });
      }
    } else if (local && localClass) {
      bucketTarget(localClass.bucket).branches.push({
        name,
        location: "local",
        localSha: local.sha,
        reason: localClass.reason,
      });
    } else if (remote && remoteClass) {
      bucketTarget(remoteClass.bucket).branches.push({
        name,
        location: "origin",
        remoteSha: remote.sha,
        reason: remoteClass.reason,
      });
    }
  }

  const sortedWorktrees = snapshot.worktrees.toSorted((a, b) =>
    a.path.localeCompare(b.path),
  );
  for (const wt of sortedWorktrees) {
    const classified = classifyWorktree(wt, localClassificationByBranch);
    bucketTarget(classified.bucket).worktrees.push(classified.item);
  }

  return plan;
}

export interface FormatSummaryOptions {
  color: boolean;
  homeDir?: string;
}

function paint(text: string, code: string, enabled: boolean): string {
  return enabled ? `\u001b[${code}m${text}\u001b[0m` : text;
}

function shortenHome(filePath: string, homeDir?: string): string {
  if (!homeDir) return filePath;
  if (filePath === homeDir) return "~";
  if (filePath.startsWith(`${homeDir}/`)) {
    return `~${filePath.slice(homeDir.length)}`;
  }
  return filePath;
}

function formatSection(
  title: string,
  accentCode: string,
  section: BucketSection,
  options: FormatSummaryOptions,
): string[] {
  const { color, homeDir } = options;
  const lines: string[] = [
    paint(`## ${title}`, `1;${accentCode}`, color),
    paint(`  ### Branches (${section.branches.length})`, "1", color),
  ];

  if (section.branches.length === 0) {
    lines.push(paint("    (none)", "2", color));
  } else {
    const maxName = Math.max(...section.branches.map((b) => b.name.length));
    const maxLoc = Math.max(
      ...section.branches.map((b) => b.location.length + 2),
    );
    for (const branch of section.branches) {
      const namePad = branch.name.padEnd(maxName);
      const badge = `[${branch.location}]`.padEnd(maxLoc);
      const locCode =
        branch.location === "local & origin"
          ? "36"
          : branch.location === "local"
            ? "33"
            : "35";
      lines.push(
        `    ${namePad}  ${paint(badge, locCode, color)}  ${paint(branch.reason, "2", color)}`,
      );
    }
  }

  lines.push(
    paint(`  ### Worktrees (${section.worktrees.length})`, "1", color),
  );
  if (section.worktrees.length === 0) {
    lines.push(paint("    (none)", "2", color));
  } else {
    const displayPaths = section.worktrees.map((wt) =>
      shortenHome(wt.path, homeDir),
    );
    const maxPath = Math.max(...displayPaths.map((p) => p.length));
    for (let i = 0; i < section.worktrees.length; i++) {
      const wt = section.worktrees[i];
      const displayPath = displayPaths[i];
      if (!wt || !displayPath) continue;
      const branchLabel = wt.branch ? `(${wt.branch})` : "(detached)";
      lines.push(
        `    ${displayPath.padEnd(maxPath)}  ${paint(branchLabel, "36", color)}  ${paint(wt.reason, "2", color)}`,
      );
    }
  }

  return lines;
}

/**
 * Formats the three-section terminal summary for branches and worktrees.
 *
 * @param plan - Classified cleanup plan.
 * @param options - Formatting options (`color` and optional `homeDir`).
 * @returns Multi-line terminal report string.
 */
export function formatCleanupSummary(
  plan: CleanupPlan,
  options: FormatSummaryOptions,
): string {
  return [
    ...formatSection("Protected", "34", plan.protected, options),
    "",
    ...formatSection("Needs review", "33", plan.needsReview, options),
    "",
    ...formatSection("Safe to delete", "32", plan.safe, options),
  ].join("\n");
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface ExecOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
}

export interface BranchCleanupRuntime {
  exec: (
    cmd: string,
    args: readonly string[],
    opts?: ExecOptions,
  ) => Promise<ExecResult>;
  writeStdout: (message: string) => void;
  writeStderr: (message: string) => void;
  promptConfirm: (question: string) => Promise<boolean>;
  isStdoutTty: boolean;
  isStdinTty: boolean;
  env: Record<string, string | undefined>;
  homeDir: string;
}

const AUDIT_GRAPHQL_QUERY = `
  query($owner: String!, $repo: String!) {
    repository(owner: $owner, name: $repo) {
      nameWithOwner
      refs(refPrefix: "refs/heads/", first: 100) {
        pageInfo { hasNextPage }
        nodes { name target { oid } }
      }
      openPRs: pullRequests(states: [OPEN], first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) {
        pageInfo { hasNextPage }
        nodes { number headRefName baseRefName headRefOid state title }
      }
      recentPRs: pullRequests(first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) {
        nodes { number headRefName baseRefName headRefOid state mergedAt title }
      }
      recentIssues: issues(first: 100, orderBy: {field: UPDATED_AT, direction: DESC}) {
        nodes { number state }
      }
    }
  }
`;

function canonicalPath(dirPath: string): string {
  try {
    return realpathSync(dirPath);
  } catch {
    return dirPath;
  }
}

async function runOrThrow(
  runtime: BranchCleanupRuntime,
  cmd: string,
  args: readonly string[],
  label: string,
): Promise<string> {
  const res = await runtime.exec(cmd, args);
  if (res.exitCode !== 0) {
    throw new Error(
      `${label} failed: ${res.stderr.trim() || res.stdout.trim()}`,
    );
  }
  return res.stdout;
}

/**
 * Collects local Git branches, worktrees, and batched GitHub PR/issue state.
 *
 * @param options - Audit options (`noFetch`).
 * @param runtime - Injectable process/IO runtime seam.
 * @returns Snapshot ready for {@link classifyCleanupPlan}.
 */
export async function collectAuditSnapshot(
  options: { noFetch: boolean },
  runtime: BranchCleanupRuntime,
): Promise<AuditSnapshot> {
  const fetchPromise = options.noFetch
    ? Promise.resolve()
    : runOrThrow(
        runtime,
        "git",
        ["fetch", "--prune"],
        "git fetch --prune",
      ).then(() => undefined);

  const gqlPromise = runOrThrow(
    runtime,
    "gh",
    [
      "api",
      "graphql",
      "-F",
      "owner={owner}",
      "-F",
      "repo={repo}",
      "-f",
      `query=${AUDIT_GRAPHQL_QUERY}`,
    ],
    "gh api graphql",
  );

  const [, gqlStdout] = await Promise.all([fetchPromise, gqlPromise]);
  const gql = parseGraphQlResponse(gqlStdout);

  if (gql.refsTruncated) {
    runtime.writeStderr(
      "Warning: remote branches exceeded 100 entries; results may be truncated.",
    );
  }
  if (gql.openPrsTruncated) {
    runtime.writeStderr(
      "Warning: open PRs exceeded 100 entries; results may be truncated.",
    );
  }

  const [toplevelOut, branchesOut, worktreeOut] = await Promise.all([
    runOrThrow(
      runtime,
      "git",
      ["rev-parse", "--show-toplevel"],
      "git rev-parse --show-toplevel",
    ),
    runOrThrow(
      runtime,
      "git",
      [
        "for-each-ref",
        "--format=%(refname:short)%09%(objectname)%09%(upstream:short)%09%(upstream:track)",
        "refs/heads",
      ],
      "git for-each-ref",
    ),
    runOrThrow(
      runtime,
      "git",
      ["worktree", "list", "--porcelain"],
      "git worktree list",
    ),
  ]);

  const activeWorktreePath = canonicalPath(toplevelOut.trim());
  const localBranches = parseLocalBranchesOutput(branchesOut);
  const rawWorktrees = parseWorktreePorcelain(worktreeOut);
  const primaryWorktreePath = rawWorktrees[0]
    ? canonicalPath(rawWorktrees[0].path)
    : null;

  const worktrees: WorktreeAuditRecord[] = await Promise.all(
    rawWorktrees.map(async (wt, index) => {
      const resolvedPath = canonicalPath(wt.path);
      const statusRes = await runtime.exec("git", [
        "-C",
        wt.path,
        "status",
        "--short",
      ]);
      return {
        path: resolvedPath,
        headSha: wt.headSha,
        branch: wt.branch,
        detached: wt.detached,
        locked: wt.locked,
        isPrimary: index === 0,
        isActive: resolvedPath === activeWorktreePath,
        isDirty: statusRes.exitCode === 0 && statusRes.stdout.trim().length > 0,
        statusError: statusRes.exitCode !== 0,
      };
    }),
  );

  const issueStates = new Map<number, string>();
  for (const issue of gql.recentIssues) {
    issueStates.set(issue.number, issue.state);
  }

  const allBranchNames = new Set([
    ...localBranches.map((b) => b.name),
    ...gql.remoteRefs.map((r) => r.name),
  ]);
  const missingTickets = new Set<number>();
  for (const name of allBranchNames) {
    if (!isPreSplitCandidate(name)) continue;
    const ticket = extractTicketNumber(name);
    if (ticket !== null && !issueStates.has(ticket)) {
      missingTickets.add(ticket);
    }
  }

  await Promise.all(
    Array.from(missingTickets).map(async (ticket) => {
      const res = await runtime.exec("gh", [
        "issue",
        "view",
        String(ticket),
        "--json",
        "state",
      ]);
      if (res.exitCode === 0) {
        const parsed: unknown = JSON.parse(res.stdout);
        if (isRecord(parsed) && typeof parsed.state === "string") {
          issueStates.set(ticket, parsed.state);
        }
      }
    }),
  );

  const latestPrByHead = indexLatestPrByHead(gql.recentPrs);

  const isAncestorOf = async (
    tipSha: string,
    baseSha: string,
  ): Promise<boolean> => {
    const res = await runtime.exec("git", [
      "merge-base",
      "--is-ancestor",
      tipSha,
      baseSha,
    ]);
    return res.exitCode === 0;
  };

  const checkMergedPrTip = async (
    name: string,
    sha: string,
    targetSet: Set<string>,
  ): Promise<void> => {
    const latestPr = latestPrByHead.get(name);
    if (latestPr?.state === "MERGED" && sha !== latestPr.headRefOid) {
      if (!(await isAncestorOf(sha, latestPr.headRefOid))) {
        targetSet.add(name);
      }
    }
  };

  const remoteByName = new Map(gql.remoteRefs.map((r) => [r.name, r.sha]));
  const localAheadOfRemote = new Set<string>();
  const localAheadOfMergedPr = new Set<string>();
  const remoteAheadOfMergedPr = new Set<string>();
  await Promise.all([
    ...localBranches.map(async (local) => {
      await checkMergedPrTip(local.name, local.sha, localAheadOfMergedPr);
      if (!isPreSplitCandidate(local.name)) return;
      const remoteSha = remoteByName.get(local.name);
      if (!remoteSha || remoteSha === local.sha) return;
      const revRes = await runtime.exec("git", [
        "rev-list",
        "--count",
        `${remoteSha}..${local.sha}`,
      ]);
      if (revRes.exitCode !== 0 || Number(revRes.stdout.trim()) > 0) {
        localAheadOfRemote.add(local.name);
      }
    }),
    ...gql.remoteRefs.map((remote) =>
      checkMergedPrTip(remote.name, remote.sha, remoteAheadOfMergedPr),
    ),
  ]);

  return {
    nameWithOwner: gql.nameWithOwner,
    activeWorktreePath,
    primaryWorktreePath,
    localBranches,
    remoteRefs: gql.remoteRefs,
    worktrees,
    openPrs: gql.openPrs,
    recentPrs: gql.recentPrs,
    issueStates,
    localAheadOfRemote,
    localAheadOfMergedPr,
    remoteAheadOfMergedPr,
    refsTruncated: gql.refsTruncated,
    openPrsTruncated: gql.openPrsTruncated,
  };
}

async function verifyOriginMatchesRepo(
  expectedNwo: string,
  runtime: BranchCleanupRuntime,
): Promise<boolean> {
  let remoteRes = await runtime.exec("git", [
    "remote",
    "get-url",
    "--push",
    "origin",
  ]);
  if (remoteRes.exitCode !== 0) {
    remoteRes = await runtime.exec("git", ["remote", "get-url", "origin"]);
  }
  const url = remoteRes.stdout.trim();
  const actualNwo = extractGithubNwo(url);
  if (!actualNwo || actualNwo !== expectedNwo.toLowerCase()) {
    runtime.writeStderr(
      `Refusing remote deletion: origin (${actualNwo ?? url}) does not match audited GitHub repo (${expectedNwo}).`,
    );
    return false;
  }
  return true;
}

async function runDeletionBatch<T>(
  items: readonly T[],
  runItem: (item: T) => Promise<ExecResult>,
  formatOk: (item: T) => string,
  formatErr: (item: T, err: string) => string,
  runtime: BranchCleanupRuntime,
): Promise<number> {
  const results = await Promise.all(
    items.map(async (item) => ({ item, res: await runItem(item) })),
  );
  let failures = 0;
  for (const { item, res } of results) {
    if (res.exitCode === 0) {
      runtime.writeStdout(`✓ ${formatOk(item)}`);
    } else {
      failures += 1;
      runtime.writeStderr(
        `✗ ${formatErr(item, res.stderr.trim() || res.stdout.trim())}`,
      );
    }
  }
  return failures;
}

function formatTruncationError(truncation?: {
  refsTruncated?: boolean;
  openPrsTruncated?: boolean;
}): string | null {
  const truncated: string[] = [];
  if (truncation?.refsTruncated) truncated.push("remote refs");
  if (truncation?.openPrsTruncated) truncated.push("open PRs");
  if (truncated.length === 0) return null;
  return `Refusing deletion: GitHub audit query was truncated (${truncated.join(" and ")}). Re-run with --dry-run to inspect safely.`;
}

async function collectLiveCheckedOutBranches(
  runtime: BranchCleanupRuntime,
): Promise<Set<string> | null> {
  const wtRes = await runtime.exec("git", ["worktree", "list", "--porcelain"]);
  if (wtRes.exitCode !== 0) {
    runtime.writeStderr(
      `✗ Skipping local branch deletions: failed to re-check live worktrees (${wtRes.stderr.trim() || wtRes.stdout.trim()})`,
    );
    return null;
  }
  const branches = new Set<string>();
  for (const wt of parseWorktreePorcelain(wtRes.stdout)) {
    if (wt.branch) branches.add(wt.branch);
  }
  return branches;
}

/**
 * Prompts for confirmation or executes safe-to-delete worktree and branch removals.
 *
 * @param plan - Classified cleanup plan.
 * @param options - Parsed CLI options (`yes`, `dryRun`).
 * @param expectedNwo - Audited GitHub `owner/repo` slug for remote lease verification.
 * @param runtime - Injectable process/IO runtime seam.
 * @param truncation - Optional GitHub pagination truncation flags from the audit snapshot.
 * @returns Process exit code (`0` on success or abort, `1` on refusal or failure).
 */
export async function executeCleanupPlan(
  plan: CleanupPlan,
  options: BranchCleanupCliOptions,
  expectedNwo: string,
  runtime: BranchCleanupRuntime,
  truncation?: { refsTruncated?: boolean; openPrsTruncated?: boolean },
): Promise<number> {
  const branchCount = plan.safe.branches.length;
  const worktreeCount = plan.safe.worktrees.length;

  const truncationError = options.dryRun
    ? null
    : formatTruncationError(truncation);
  if (truncationError) {
    runtime.writeStderr(truncationError);
    return 1;
  }

  if (branchCount === 0 && worktreeCount === 0) {
    runtime.writeStdout("Nothing safe to delete.");
    return 0;
  }

  if (options.dryRun) {
    runtime.writeStdout(
      `[dry-run] Would delete ${branchCount} branch(es) and ${worktreeCount} worktree(s).`,
    );
    return 0;
  }

  if (!options.yes && !runtime.isStdinTty) {
    runtime.writeStderr(
      "Non-interactive stdin detected. Pass --yes (-y) to confirm deletion or --dry-run to preview.",
    );
    return 1;
  }

  if (
    !options.yes &&
    !(await runtime.promptConfirm(
      `Clean safe to delete (${branchCount} branch(es), ${worktreeCount} worktree(s))? [y/N] `,
    ))
  ) {
    runtime.writeStdout("Aborted. Nothing was deleted.");
    return 0;
  }

  const hasRemoteDeletions = plan.safe.branches.some(
    (b) => b.remoteSha !== undefined,
  );
  if (
    hasRemoteDeletions &&
    !(await verifyOriginMatchesRepo(expectedNwo, runtime))
  ) {
    return 1;
  }

  let failures = 0;
  const failedWorktreeBranches = new Set<string>();

  const wtResults = await Promise.all(
    plan.safe.worktrees.map(async (wt) => ({
      wt,
      res: await runtime.exec("git", ["worktree", "remove", "--", wt.path]),
    })),
  );
  let removedWorktrees = 0;
  for (const { wt, res } of wtResults) {
    if (res.exitCode === 0) {
      removedWorktrees += 1;
      runtime.writeStdout(`✓ Removed worktree ${wt.path}`);
    } else {
      failures += 1;
      if (wt.branch) failedWorktreeBranches.add(wt.branch);
      runtime.writeStderr(
        `✗ Failed to remove worktree ${wt.path}: ${res.stderr.trim() || res.stdout.trim()}`,
      );
    }
  }

  if (removedWorktrees > 0) {
    await runtime.exec("git", ["worktree", "prune"]);
  }

  const localCandidates: Array<{ name: string; sha: string }> = [];
  for (const branch of plan.safe.branches) {
    if (!branch.localSha) continue;
    if (failedWorktreeBranches.has(branch.name)) {
      failures += 1;
      runtime.writeStderr(
        `✗ Skipped local branch ${branch.name}: worktree removal failed`,
      );
    } else {
      localCandidates.push({ name: branch.name, sha: branch.localSha });
    }
  }

  const localTargets: Array<{ name: string; sha: string }> = [];
  if (localCandidates.length > 0) {
    const liveCheckedOut = await collectLiveCheckedOutBranches(runtime);
    if (liveCheckedOut === null) {
      failures += 1;
    } else {
      for (const candidate of localCandidates) {
        if (liveCheckedOut.has(candidate.name)) {
          failures += 1;
          runtime.writeStderr(
            `✗ Skipped local branch ${candidate.name}: branch is currently checked out in a worktree`,
          );
        } else {
          localTargets.push(candidate);
        }
      }
    }
  }

  failures += await runDeletionBatch(
    localTargets,
    (t) =>
      runtime.exec("git", ["update-ref", "-d", `refs/heads/${t.name}`, t.sha]),
    (t) => `Deleted local branch ${t.name}`,
    (t, err) => `Failed to delete local branch ${t.name}: ${err}`,
    runtime,
  );

  const remoteTargets = plan.safe.branches.filter(
    (b): b is ClassifiedBranch & { remoteSha: string } =>
      b.remoteSha !== undefined,
  );
  failures += await runDeletionBatch(
    remoteTargets,
    (b) =>
      runtime.exec(
        "git",
        [
          "push",
          `--force-with-lease=refs/heads/${b.name}:${b.remoteSha}`,
          "origin",
          `:refs/heads/${b.name}`,
        ],
        { env: { LEFTHOOK: "0" } },
      ),
    (b) => `Deleted origin branch ${b.name}`,
    (b, err) => `Failed to delete origin branch ${b.name}: ${err}`,
    runtime,
  );

  return failures === 0 ? 0 : 1;
}

/**
 * Runs the complete branch cleanup CLI workflow.
 *
 * @param argv - CLI arguments excluding executable and script path.
 * @param runtime - Injectable process/IO runtime seam.
 * @returns Exit code (`0` success, `1` runtime failure, `2` usage error).
 */
export async function runBranchCleanup(
  argv: readonly string[],
  runtime: BranchCleanupRuntime,
): Promise<number> {
  return runWorkflowCli(
    argv,
    runtime,
    parseBranchCleanupArgs,
    formatUsage,
    async (options) => {
      const snapshot = await collectAuditSnapshot(
        { noFetch: options.noFetch },
        runtime,
      );
      const plan = classifyCleanupPlan(snapshot);
      const color = runtime.isStdoutTty && !runtime.env.NO_COLOR;
      runtime.writeStdout(
        formatCleanupSummary(plan, { color, homeDir: runtime.homeDir }),
      );
      runtime.writeStdout("");

      return executeCleanupPlan(
        plan,
        options,
        snapshot.nameWithOwner,
        runtime,
        {
          refsTruncated: snapshot.refsTruncated,
          openPrsTruncated: snapshot.openPrsTruncated,
        },
      );
    },
  );
}

/**
 * Prompts the user with a yes/no question over Node readline streams.
 *
 * @param question - Prompt text displayed before reading input.
 * @param streams - Optional input/output streams for testing.
 * @returns True when the user enters `y` or `yes` (case-insensitive).
 */
export async function readConfirmPrompt(
  question: string,
  streams: {
    input: NodeJS.ReadableStream;
    output: NodeJS.WritableStream;
  } = { input: process.stdin, output: process.stdout },
): Promise<boolean> {
  const rl = createInterface({ input: streams.input, output: streams.output });
  try {
    const answer = await rl.question(question);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/**
 * Builds the default Bun/Node production runtime for branch cleanup.
 *
 * @returns Production {@link BranchCleanupRuntime}.
 */
export function createDefaultRuntime(): BranchCleanupRuntime {
  return {
    ...createBaseWorkflowRuntime(),
    promptConfirm: (question) => readConfirmPrompt(question),
    isStdoutTty: process.stdout.isTTY,
    isStdinTty: process.stdin.isTTY,
    env: process.env,
  };
}

/**
 * Main entrypoint gated on `import.meta.main`.
 *
 * @param isMain - Whether the module is executed directly.
 * @param argv - CLI argument vector.
 * @param runtime - Optional runtime override for testing.
 * @returns Exit code when `isMain` is true, otherwise `undefined`.
 */
export async function runBranchCleanupMain(
  isMain: boolean,
  argv: readonly string[] = process.argv.slice(2),
  runtime: BranchCleanupRuntime = createDefaultRuntime(),
): Promise<number | undefined> {
  return runWorkflowCliMain(isMain, runBranchCleanup, () => runtime, argv);
}

void runBranchCleanupMain(import.meta.main);
