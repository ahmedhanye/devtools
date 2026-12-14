import { extractGithubNwo } from "../branch-cleanup/branch-cleanup";
import {
  createBaseWorkflowRuntime,
  execOrThrow,
  formatErrorMessage,
  isRecord,
  runWorkflowCli,
  runWorkflowCliMain,
  type WorkflowIoRuntime,
} from "../workflow-runtime/workflow-runtime";

export const PROJECT_NUMBER = 8;
const PROJECT_ID = "PVT_kwHOBtOqTs4BlBUk";
const FIELD_ID = "PVTSSF_lAHOBtOqTs4BlBUkzhjvvg4";

export type ProjectStatus = "Todo" | "In Progress" | "In Review" | "Done";

export interface ProjectStatusIssueTarget {
  id: string;
  number: number;
  state: string;
  projectItemId: string | null;
}

export interface ProjectStatusSnapshot {
  hasProjectScope: boolean;
  planningStatuses: Array<{ id: string; name: string }>;
  issue: ProjectStatusIssueTarget;
  parent: ProjectStatusIssueTarget | null;
}

export interface UpdateProjectStatusOptions {
  issueNumber: number;
  status: ProjectStatus;
  withParent: boolean;
  dryRun: boolean;
  cwd?: string;
  prefetched?: ProjectStatusSnapshot;
}

export interface ProjectStatusResult {
  lines: string[];
}

export interface ProjectStatusCliOptions {
  issueNumber: number;
  status: ProjectStatus;
  withParent: boolean;
  dryRun: boolean;
  help: boolean;
}

interface StatusMapping {
  optionId: string;
  nativeStatus: string;
}

const STATUS_MAP: Record<ProjectStatus, StatusMapping> = {
  Todo: { optionId: "2ed95dcd", nativeStatus: "Todo" },
  "In Progress": { optionId: "47fc9ee4", nativeStatus: "In progress" },
  "In Review": { optionId: "27903ead", nativeStatus: "In review" },
  Done: { optionId: "98236657", nativeStatus: "Done" },
};

function isProjectStatus(value: string): value is ProjectStatus {
  return Object.hasOwn(STATUS_MAP, value);
}

/**
 * Checks whether the active `gh` CLI token includes the `project` scope.
 *
 * @param runtime - Workflow IO runtime.
 * @param cwd - Optional working directory for `gh auth status`.
 * @returns True when `gh auth status` reports `project` scope.
 * @throws When `gh auth status` exits with a non-zero status.
 */
export async function checkProjectScope(
  runtime: Pick<WorkflowIoRuntime, "exec">,
  cwd?: string,
): Promise<boolean> {
  const res = await runtime.exec("gh", ["auth", "status"], { cwd });
  const combined = [res.stdout, res.stderr].filter(Boolean).join("\n");
  if (res.exitCode !== 0) {
    throw new Error(
      combined.trim() || `gh auth status failed (${res.exitCode})`,
    );
  }
  return /Token scopes:.*\bproject\b/.test(combined);
}

/**
 * Detects whether a GraphQL error message indicates missing GitHub project scopes.
 *
 * @param text - Error or stderr text returned by `gh api graphql`.
 * @returns True when the message indicates insufficient project scope.
 */
export function isGraphqlScopeError(text: string): boolean {
  return /INSUFFICIENT_SCOPES|read:project|\bproject\b.*scope/i.test(text);
}

/**
 * Formats dry-run preview lines for native issue status and Project #8 updates.
 *
 * @param issueNumber - Target GitHub issue number.
 * @param status - Target Project #8 status.
 * @param withParent - Whether parent Spec updates are also planned.
 * @returns Array of `[dry-run]` output lines.
 */
export function formatDryRunLines(
  issueNumber: number,
  status: ProjectStatus,
  withParent: boolean,
): string[] {
  const { optionId, nativeStatus } = STATUS_MAP[status];
  const lines = [
    status === "Done"
      ? `[dry-run] Would set native status of #${issueNumber} to "${nativeStatus}" only if already closed`
      : `[dry-run] Would set native status of #${issueNumber} to "${nativeStatus}"`,
    `[dry-run] Would set #${issueNumber} to "${status}" on Project #${PROJECT_NUMBER} (${optionId})`,
  ];
  if (withParent) {
    lines.push(
      `[dry-run] Would also check parent Spec of #${issueNumber} and set to "${status}" if present`,
    );
  }
  return lines;
}

/**
 * Extracts validated record nodes from a GraphQL connection object.
 *
 * @param connection - Raw GraphQL connection value (`{ nodes: [...] }`).
 * @returns Array of plain record objects from `nodes`.
 */
export function extractGraphqlNodes(
  connection: unknown,
): Record<string, unknown>[] {
  if (!isRecord(connection) || !Array.isArray(connection.nodes)) {
    return [];
  }
  return connection.nodes.filter(isRecord);
}

/**
 * Extracts the Project #8 item ID from an issue or parent GraphQL node.
 *
 * @param node - GraphQL issue node containing optional `projectItems`.
 * @returns Project #8 item ID, or `null` when absent.
 */
export function extractProjectItemId(
  node: Record<string, unknown>,
): string | null {
  for (const item of extractGraphqlNodes(node.projectItems)) {
    if (typeof item.id !== "string") continue;
    if (isRecord(item.project) && item.project.number === PROJECT_NUMBER) {
      return item.id;
    }
  }
  return null;
}

function parseIssueTarget(
  node: unknown,
  label: string,
): ProjectStatusIssueTarget {
  if (
    !isRecord(node) ||
    typeof node.id !== "string" ||
    typeof node.number !== "number" ||
    typeof node.state !== "string"
  ) {
    throw new Error(`Unexpected GraphQL issue payload for ${label}.`);
  }
  return {
    id: node.id,
    number: node.number,
    state: node.state,
    projectItemId: extractProjectItemId(node),
  };
}

/**
 * Parses repository native planning statuses from a GraphQL repository node.
 *
 * @param repo - GraphQL repository node containing `planningStatuses`.
 * @returns Array of `{ id, name }` planning status objects.
 */
export function parsePlanningStatuses(
  repo: Record<string, unknown>,
): Array<{ id: string; name: string }> {
  const statuses: Array<{ id: string; name: string }> = [];
  for (const node of extractGraphqlNodes(repo.planningStatuses)) {
    if (typeof node.id === "string" && typeof node.name === "string") {
      statuses.push({ id: node.id, name: node.name });
    }
  }
  return statuses;
}

/**
 * Builds a consolidated GraphQL query for repository planning statuses and issue fields.
 *
 * @param options - Query field flags for project items, parent Spec, viewer, and extra issue fields.
 * @returns Parameterized GraphQL query string.
 */
export function buildProjectIssueQuery(options: {
  includeProjectItems: boolean;
  includeParent: boolean;
  includeViewer?: boolean;
  extraIssueFields?: string;
}): string {
  const projectItemsFragment = options.includeProjectItems
    ? "projectItems(first: 20) { nodes { id project { number } } }"
    : "";
  const parentFragment = options.includeParent
    ? `parent { id number state ${projectItemsFragment} }`
    : "";
  const viewerFragment = options.includeViewer ? "viewer { login }" : "";
  const extraFields = options.extraIssueFields ?? "";
  return `query($owner: String!, $name: String!, $number: Int!) {
  ${viewerFragment}
  repository(owner: $owner, name: $name) {
    planningStatuses(first: 20) { nodes { id name } }
    issue(number: $number) {
      id
      number
      state
      ${extraFields}
      ${projectItemsFragment}
      ${parentFragment}
    }
  }
}`;
}

/**
 * Runs a scoped GraphQL issue query and retries once without `projectItems` on scope error.
 *
 * @param runtime - Workflow IO runtime.
 * @param options - Repository coordinates, issue number, query builder, and working directory.
 * @returns Raw GraphQL JSON response and whether `projectItems` was included.
 */
export async function executeScopedIssueGraphql(
  runtime: Pick<WorkflowIoRuntime, "exec">,
  options: {
    owner: string;
    name: string;
    issueNumber: number;
    includeProjectItems: boolean;
    buildQuery: (withProjectItems: boolean) => string;
    label: string;
    cwd?: string;
  },
): Promise<{ raw: string; hasProjectItems: boolean }> {
  let hasProjectItems = options.includeProjectItems;
  const runQuery = (withProjectItems: boolean): Promise<string> =>
    execOrThrow(
      runtime,
      "gh",
      [
        "api",
        "graphql",
        "-f",
        `owner=${options.owner}`,
        "-f",
        `name=${options.name}`,
        "-F",
        `number=${options.issueNumber}`,
        "-f",
        `query=${options.buildQuery(withProjectItems)}`,
      ],
      options.label,
      { cwd: options.cwd },
    );

  try {
    const raw = await runQuery(hasProjectItems);
    return { raw, hasProjectItems };
  } catch (error) {
    const msg = formatErrorMessage(error);
    if (hasProjectItems && isGraphqlScopeError(msg)) {
      hasProjectItems = false;
      const raw = await runQuery(false);
      return { raw, hasProjectItems };
    }
    throw error;
  }
}

/**
 * Parses a raw `gh api graphql` JSON response and returns its `data` record.
 *
 * @param raw - Raw JSON stdout from `gh api graphql`.
 * @returns Validated `data` object.
 * @throws When the response is not a JSON object with a `data` record.
 */
export function parseGraphqlData(raw: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed) || !isRecord(parsed.data)) {
    throw new Error("Unexpected GraphQL response from GitHub.");
  }
  return parsed.data;
}

function parseSnapshotResponse(
  raw: string,
  issueNumber: number,
  hasProjectScope: boolean,
): ProjectStatusSnapshot {
  const data = parseGraphqlData(raw);
  const repo = data.repository;
  if (!isRecord(repo)) {
    throw new Error(`Failed to resolve repository for #${issueNumber}.`);
  }
  if (!isRecord(repo.issue)) {
    throw new Error(
      `failed to resolve canonical URL and ID for #${issueNumber}`,
    );
  }
  const issue = parseIssueTarget(repo.issue, `#${issueNumber}`);
  const parent = isRecord(repo.issue.parent)
    ? parseIssueTarget(repo.issue.parent, `parent of #${issueNumber}`)
    : null;
  return {
    hasProjectScope,
    planningStatuses: parsePlanningStatuses(repo),
    issue,
    parent,
  };
}

/**
 * Fetches issue, parent Spec, planning statuses, and Project #8 item IDs in one GraphQL query.
 *
 * @param runtime - Workflow IO runtime.
 * @param options - Target issue number, parent flag, and optional working directory.
 * @returns Prefetched {@link ProjectStatusSnapshot}.
 */
export async function fetchProjectStatusSnapshot(
  runtime: Pick<WorkflowIoRuntime, "exec">,
  options: { issueNumber: number; withParent: boolean; cwd?: string },
): Promise<ProjectStatusSnapshot> {
  const [originOut, authHasScope] = await Promise.all([
    execOrThrow(
      runtime,
      "git",
      ["remote", "get-url", "origin"],
      "git remote get-url origin",
      { cwd: options.cwd },
    ),
    checkProjectScope(runtime, options.cwd),
  ]);
  const nwo = extractGithubNwo(originOut.trim());
  if (!nwo) {
    throw new Error(
      `Unable to parse GitHub owner/repo from origin remote: ${originOut.trim()}`,
    );
  }
  const [owner = "", name = ""] = nwo.split("/");
  const { raw, hasProjectItems } = await executeScopedIssueGraphql(runtime, {
    owner,
    name,
    issueNumber: options.issueNumber,
    includeProjectItems: authHasScope,
    buildQuery: (withProjectItems) =>
      buildProjectIssueQuery({
        includeProjectItems: withProjectItems,
        includeParent: options.withParent,
      }),
    label: `gh api graphql project status for #${options.issueNumber}`,
    cwd: options.cwd,
  });

  return parseSnapshotResponse(raw, options.issueNumber, hasProjectItems);
}

/**
 * Ensures every target issue has a Project #8 item ID, adding missing issues in one batched mutation.
 *
 * @param runtime - Workflow IO runtime.
 * @param targets - Issue targets requiring Project #8 item IDs.
 * @param cwd - Optional working directory.
 * @returns Map from issue number to Project #8 item ID.
 */
export async function ensureProjectItemIds(
  runtime: Pick<WorkflowIoRuntime, "exec">,
  targets: readonly ProjectStatusIssueTarget[],
  cwd?: string,
): Promise<Map<number, string>> {
  const itemIds = new Map<number, string>();
  const missing: ProjectStatusIssueTarget[] = [];

  for (const target of targets) {
    if (target.projectItemId) {
      itemIds.set(target.number, target.projectItemId);
    } else {
      missing.push(target);
    }
  }

  if (missing.length === 0) return itemIds;

  const varDecls = ["$projectId: ID!"];
  const fields: string[] = [];
  const ghArgs = ["api", "graphql", "-f", `projectId=${PROJECT_ID}`];

  for (let i = 0; i < missing.length; i++) {
    const target = missing[i];
    if (!target) continue;
    varDecls.push(`$contentId${i}: ID!`);
    fields.push(
      `add${i}: addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId${i} }) { item { id } }`,
    );
    ghArgs.push("-f", `contentId${i}=${target.id}`);
  }

  const mutation = `mutation(${varDecls.join(", ")}) {\n  ${fields.join("\n  ")}\n}`;
  ghArgs.push("-f", `query=${mutation}`);

  const raw = await execOrThrow(
    runtime,
    "gh",
    ghArgs,
    "gh api graphql addProjectV2ItemById",
    { cwd },
  );

  const parsed: unknown = JSON.parse(raw);
  const data = isRecord(parsed) && isRecord(parsed.data) ? parsed.data : null;

  for (let i = 0; i < missing.length; i++) {
    const target = missing[i];
    if (!target) continue;
    const entry = data ? data[`add${i}`] : null;
    const item = isRecord(entry) && isRecord(entry.item) ? entry.item : null;
    const itemId = item && typeof item.id === "string" ? item.id : "";
    if (!itemId) {
      throw new Error(
        `failed to resolve Project #${PROJECT_NUMBER} item ID for #${target.number}`,
      );
    }
    itemIds.set(target.number, itemId);
  }

  return itemIds;
}

function findNativeStatusId(
  planningStatuses: ReadonlyArray<{ id: string; name: string }>,
  nativeStatus: string,
): string | null {
  const lower = nativeStatus.toLowerCase();
  for (const status of planningStatuses) {
    if (status.name.toLowerCase() === lower) {
      return status.id;
    }
  }
  return null;
}

interface MutationAccumulator {
  varDecls: string[];
  fields: string[];
  ghArgs: string[];
  lines: string[];
  addedNativeStatusVar: boolean;
  addedProjectVars: boolean;
}

function pushMutationVar(
  acc: MutationAccumulator,
  decl: string,
  arg: string,
): void {
  acc.varDecls.push(decl);
  acc.ghArgs.push("-f", arg);
}

function appendTargetMutation(
  acc: MutationAccumulator,
  varDecl: string,
  varArg: string,
  fieldExpr: string,
  line: string,
): void {
  pushMutationVar(acc, varDecl, varArg);
  acc.fields.push(fieldExpr);
  acc.lines.push(line);
}

function appendTargetMutations(
  target: ProjectStatusIssueTarget,
  index: number,
  options: {
    status: ProjectStatus;
    nativeStatus: string;
    nativeStatusId: string | null;
    optionId: string;
    itemId: string | null;
  },
  acc: MutationAccumulator,
): void {
  if (options.status === "Done" && target.state !== "CLOSED") {
    acc.lines.push(
      `Skipping native issue status "${options.nativeStatus}" for open #${target.number} (close via PR merge or gh issue close)`,
    );
  } else if (!options.nativeStatusId) {
    acc.lines.push(
      `Skipping native issue status for #${target.number}: status "${options.nativeStatus}" not found on repository`,
    );
  } else {
    if (!acc.addedNativeStatusVar) {
      pushMutationVar(
        acc,
        "$statusId: ID!",
        `statusId=${options.nativeStatusId}`,
      );
      acc.addedNativeStatusVar = true;
    }
    appendTargetMutation(
      acc,
      `$issueId${index}: ID!`,
      `issueId${index}=${target.id}`,
      `setNative${index}: setIssueStatus(input: { issueId: $issueId${index}, statusId: $statusId }) { issue { status { name } } }`,
      `Updated #${target.number} native status -> ${options.nativeStatus}`,
    );
  }

  if (options.itemId) {
    if (!acc.addedProjectVars) {
      pushMutationVar(acc, "$projectId: ID!", `projectId=${PROJECT_ID}`);
      pushMutationVar(acc, "$fieldId: ID!", `fieldId=${FIELD_ID}`);
      pushMutationVar(
        acc,
        "$optionId: String!",
        `optionId=${options.optionId}`,
      );
      acc.addedProjectVars = true;
    }
    appendTargetMutation(
      acc,
      `$itemId${index}: ID!`,
      `itemId${index}=${options.itemId}`,
      `setProj${index}: updateProjectV2ItemFieldValue(input: { projectId: $projectId, itemId: $itemId${index}, fieldId: $fieldId, value: { singleSelectOptionId: $optionId } }) { projectV2Item { id } }`,
      `Updated #${target.number} -> ${options.status} on Project #${PROJECT_NUMBER}`,
    );
  }
}

/**
 * Updates native GitHub issue status and Project #8 Status for an issue and optional parent Spec.
 *
 * @param runtime - Workflow IO runtime.
 * @param options - Issue number, target status, parent flag, dry-run flag, and optional prefetched snapshot.
 * @returns Human-readable status lines for native issue and Project #8 updates.
 */
export async function updateProjectStatus(
  runtime: Pick<WorkflowIoRuntime, "exec">,
  options: UpdateProjectStatusOptions,
): Promise<ProjectStatusResult> {
  if (options.dryRun) {
    return {
      lines: formatDryRunLines(
        options.issueNumber,
        options.status,
        options.withParent,
      ),
    };
  }

  const snapshot =
    options.prefetched ??
    (await fetchProjectStatusSnapshot(runtime, {
      issueNumber: options.issueNumber,
      withParent: options.withParent,
      cwd: options.cwd,
    }));

  const targets: ProjectStatusIssueTarget[] = [snapshot.issue];
  if (options.withParent && snapshot.parent) {
    targets.push(snapshot.parent);
  }

  const lines: string[] = [];
  let itemIds = new Map<number, string>();
  if (!snapshot.hasProjectScope) {
    lines.push(
      `Skipping Project #${PROJECT_NUMBER} update: active gh token lacks 'project' scope.`,
    );
  } else {
    itemIds = await ensureProjectItemIds(runtime, targets, options.cwd);
  }

  const { optionId, nativeStatus } = STATUS_MAP[options.status];
  const nativeStatusId = findNativeStatusId(
    snapshot.planningStatuses,
    nativeStatus,
  );

  const acc = {
    varDecls: [] as string[],
    fields: [] as string[],
    ghArgs: ["api", "graphql"],
    lines,
    addedNativeStatusVar: false,
    addedProjectVars: false,
  };

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    if (!target) continue;
    appendTargetMutations(
      target,
      i,
      {
        status: options.status,
        nativeStatus,
        nativeStatusId,
        optionId,
        itemId: snapshot.hasProjectScope
          ? (itemIds.get(target.number) ?? null)
          : null,
      },
      acc,
    );
  }

  if (acc.fields.length > 0) {
    const mutation = `mutation(${acc.varDecls.join(", ")}) {\n  ${acc.fields.join("\n  ")}\n}`;
    acc.ghArgs.push("-f", `query=${mutation}`);
    await execOrThrow(
      runtime,
      "gh",
      acc.ghArgs,
      `gh api graphql update status for #${options.issueNumber}`,
      { cwd: options.cwd },
    );
  }

  return { lines: acc.lines };
}

/**
 * Formats CLI usage instructions for `project-status.ts`.
 *
 * @returns Help text shown for `--help` and invalid-argument errors.
 */
export function formatProjectStatusUsage(): string {
  return 'usage: bun run project:status <issue-number> "<Todo|In Progress|In Review|Done>" [--with-parent] [--dry-run]';
}

/**
 * Parses CLI arguments for updating GitHub issue and Project #8 status.
 *
 * @param argv - Argument list excluding executable and script path.
 * @returns Normalized {@link ProjectStatusCliOptions}.
 * @throws When required positional arguments are missing or invalid.
 */
export function parseProjectStatusArgs(
  argv: readonly string[],
): ProjectStatusCliOptions {
  if (argv.includes("-h") || argv.includes("--help")) {
    return {
      issueNumber: 0,
      status: "Todo",
      withParent: false,
      dryRun: false,
      help: true,
    };
  }

  const positional: string[] = [];
  let withParent = false;
  let dryRun = false;

  for (const arg of argv) {
    if (arg === "--with-parent") {
      withParent = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("-")) {
      throw new Error(formatProjectStatusUsage());
    } else {
      positional.push(arg);
    }
  }

  const issueArg = positional[0] ?? "";
  const statusArg = positional[1] ?? "";
  if (positional.length !== 2 || !/^[0-9]+$/.test(issueArg) || !statusArg) {
    throw new Error(formatProjectStatusUsage());
  }

  if (!isProjectStatus(statusArg)) {
    throw new Error(
      `invalid status: ${statusArg} (expected Todo, In Progress, In Review, or Done)`,
    );
  }

  return {
    issueNumber: Number(issueArg),
    status: statusArg,
    withParent,
    dryRun,
    help: false,
  };
}

/**
 * Runs the `project-status` CLI workflow.
 *
 * @param argv - CLI arguments excluding executable and script path.
 * @param runtime - Injectable workflow IO runtime.
 * @returns Exit code (`0` success, `1` runtime failure, `2` usage error).
 */
export async function runProjectStatusCli(
  argv: readonly string[],
  runtime: WorkflowIoRuntime,
): Promise<number> {
  return runWorkflowCli(
    argv,
    runtime,
    parseProjectStatusArgs,
    formatProjectStatusUsage,
    async (options) => {
      try {
        const result = await updateProjectStatus(runtime, {
          issueNumber: options.issueNumber,
          status: options.status,
          withParent: options.withParent,
          dryRun: options.dryRun,
        });
        for (const line of result.lines) {
          runtime.writeStdout(line);
        }
        return 0;
      } catch (error) {
        runtime.writeStderr(formatErrorMessage(error));
        return 1;
      }
    },
  );
}

void runWorkflowCliMain(
  import.meta.main,
  runProjectStatusCli,
  createBaseWorkflowRuntime,
);
