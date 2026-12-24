"""Update native GitHub issue status and Project #8 Status for an issue and optional parent Spec."""

from __future__ import annotations

import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_WORKFLOW_DIR = Path(__file__).resolve().parent.parent
for _sub in ("workflow-runtime", "branch-cleanup"):
    _p = str(_WORKFLOW_DIR / _sub)
    if _p not in sys.path:
        sys.path.insert(0, _p)

import workflow_runtime as wr

PROJECT_NUMBER = 8
PROJECT_ID = "PVT_kwHOBtOqTs4BlBUk"
FIELD_ID = "PVTSSF_lAHOBtOqTs4BlBUkzhjvvg4"

STATUS_MAP: dict[str, tuple[str, str]] = {
    "Todo": ("2ed95dcd", "Todo"),
    "In Progress": ("47fc9ee4", "In progress"),
    "In Review": ("27903ead", "In review"),
    "Done": ("98236657", "Done"),
}

_SCOPE_TOKEN_RE = re.compile(r"Token scopes:.*\bproject\b")
_SCOPE_ERROR_RE = re.compile(
    r"INSUFFICIENT_SCOPES|read:project|\bproject\b.*scope", re.IGNORECASE
)


@dataclass(frozen=True)
class ProjectStatusIssueTarget:
    """Normalized issue node metadata for status updates."""

    id: str
    number: int
    state: str
    project_item_id: str | None


@dataclass(frozen=True)
class ProjectStatusSnapshot:
    """Prefetched issue, parent Spec, planning statuses, and Project #8 item IDs."""

    has_project_scope: bool
    planning_statuses: list[dict[str, str]]
    issue: ProjectStatusIssueTarget
    parent: ProjectStatusIssueTarget | None


def extract_github_nwo(url: str) -> str | None:
    """Extract normalized lowercase owner/repo slug from a GitHub remote URL."""
    trimmed = url.strip()
    patterns = (
        re.compile(r"^https?://[^/]+/([^/]+/[^/]+)$"),
        re.compile(r"^ssh://[^@]+@[^/]+/([^/]+/[^/]+)$"),
        re.compile(r"^[^@]+@[^:]+:([^/]+/[^/]+)$"),
    )
    for pattern in patterns:
        match = pattern.match(trimmed)
        if match:
            return re.sub(r"\.git$", "", match.group(1)).lower()
    return None


def check_project_scope(runtime: wr.ExecLike, cwd: str | None = None) -> bool:
    """Check whether the active gh CLI token includes the project scope."""
    res = runtime.exec("gh", ["auth", "status"], wr.WorkflowCommandOptions(cwd=cwd))
    combined = "\n".join(part for part in (res.stdout, res.stderr) if part)
    if res.exit_code != 0:
        raise RuntimeError(combined.strip() or f"gh auth status failed ({res.exit_code})")
    return bool(_SCOPE_TOKEN_RE.search(combined))


def is_graphql_scope_error(text: str) -> bool:
    """Return True when GraphQL error text indicates missing project scopes."""
    return bool(_SCOPE_ERROR_RE.search(text))


def format_dry_run_lines(
    issue_number: int, status: str, with_parent: bool
) -> list[str]:
    """Format dry-run preview lines for native issue status and Project #8 updates."""
    option_id, native_status = STATUS_MAP[status]
    first = (
        f'[dry-run] Would set native status of #{issue_number} to "{native_status}" only if already closed'
        if status == "Done"
        else f'[dry-run] Would set native status of #{issue_number} to "{native_status}"'
    )
    lines = [
        first,
        f'[dry-run] Would set #{issue_number} to "{status}" on Project #{PROJECT_NUMBER} ({option_id})',
    ]
    if with_parent:
        lines.append(
            f'[dry-run] Would also check parent Spec of #{issue_number} and set to "{status}" if present'
        )
    return lines


def extract_graphql_nodes(connection: Any) -> list[dict[str, Any]]:
    """Extract dict nodes from a GraphQL connection object."""
    if not wr.is_record(connection) or not isinstance(connection.get("nodes"), list):
        return []
    return [node for node in connection["nodes"] if wr.is_record(node)]


def extract_project_item_id(node: dict[str, Any]) -> str | None:
    """Extract Project #8 item ID from an issue or parent GraphQL node."""
    for item in extract_graphql_nodes(node.get("projectItems")):
        item_id = item.get("id")
        project = item.get("project")
        if (
            isinstance(item_id, str)
            and wr.is_record(project)
            and project.get("number") == PROJECT_NUMBER
        ):
            return item_id
    return None


def _parse_issue_target(node: Any, label: str) -> ProjectStatusIssueTarget:
    if (
        not wr.is_record(node)
        or not isinstance(node.get("id"), str)
        or not isinstance(node.get("number"), int)
        or isinstance(node.get("number"), bool)
        or not isinstance(node.get("state"), str)
    ):
        raise RuntimeError(f"Unexpected GraphQL issue payload for {label}.")
    return ProjectStatusIssueTarget(
        id=node["id"],
        number=node["number"],
        state=node["state"],
        project_item_id=extract_project_item_id(node),
    )


def parse_planning_statuses(repo: dict[str, Any]) -> list[dict[str, str]]:
    """Parse repository native planning statuses from a GraphQL repository node."""
    statuses: list[dict[str, str]] = []
    for node in extract_graphql_nodes(repo.get("planningStatuses")):
        if isinstance(node.get("id"), str) and isinstance(node.get("name"), str):
            statuses.append({"id": node["id"], "name": node["name"]})
    return statuses


def build_project_issue_query(
    *,
    include_project_items: bool,
    include_parent: bool,
    include_viewer: bool = False,
    extra_issue_fields: str = "",
) -> str:
    """Build consolidated GraphQL query for planning statuses and issue fields."""
    project_items_fragment = (
        "projectItems(first: 20) { nodes { id project { number } } }"
        if include_project_items
        else ""
    )
    parent_fragment = (
        f"parent {{ id number state {project_items_fragment} }}"
        if include_parent
        else ""
    )
    viewer_fragment = "viewer { login }" if include_viewer else ""
    return (
        f"query($owner: String!, $name: String!, $number: Int!) {{\n"
        f"  {viewer_fragment}\n"
        f"  repository(owner: $owner, name: $name) {{\n"
        f"    planningStatuses(first: 20) {{ nodes {{ id name }} }}\n"
        f"    issue(number: $number) {{\n"
        f"      id\n"
        f"      number\n"
        f"      state\n"
        f"      {extra_issue_fields}\n"
        f"      {project_items_fragment}\n"
        f"      {parent_fragment}\n"
        f"    }}\n"
        f"  }}\n"
        f"}}"
    )


def execute_scoped_issue_graphql(
    runtime: wr.ExecLike,
    *,
    owner: str,
    name: str,
    issue_number: int,
    include_project_items: bool,
    build_query: Any,
    label: str,
    cwd: str | None = None,
) -> tuple[str, bool]:
    """Run scoped GraphQL issue query, retrying once without projectItems on scope error."""
    has_project_items = include_project_items

    def run_query(with_items: bool) -> str:
        return wr.exec_or_throw(
            runtime,
            "gh",
            [
                "api",
                "graphql",
                "-f",
                f"owner={owner}",
                "-f",
                f"name={name}",
                "-F",
                f"number={issue_number}",
                "-f",
                f"query={build_query(with_items)}",
            ],
            label,
            wr.WorkflowCommandOptions(cwd=cwd),
        )

    try:
        return run_query(has_project_items), has_project_items
    except Exception as exc:
        if has_project_items and is_graphql_scope_error(wr.format_error_message(exc)):
            return run_query(False), False
        raise


def parse_graphql_data(raw: str) -> dict[str, Any]:
    """Parse raw gh api graphql output and return its data object."""
    parsed = json.loads(raw)
    if not wr.is_record(parsed) or not wr.is_record(parsed.get("data")):
        raise RuntimeError("Unexpected GraphQL response from GitHub.")
    return parsed["data"]


def _parse_snapshot_response(
    raw: str, issue_number: int, has_project_scope: bool
) -> ProjectStatusSnapshot:
    data = parse_graphql_data(raw)
    repo = data.get("repository")
    if not wr.is_record(repo):
        raise RuntimeError(f"Failed to resolve repository for #{issue_number}.")
    issue_node = repo.get("issue")
    if not wr.is_record(issue_node):
        raise RuntimeError(
            f"failed to resolve canonical URL and ID for #{issue_number}"
        )
    issue = _parse_issue_target(issue_node, f"#{issue_number}")
    parent = (
        _parse_issue_target(issue_node["parent"], f"parent of #{issue_number}")
        if wr.is_record(issue_node.get("parent"))
        else None
    )
    return ProjectStatusSnapshot(
        has_project_scope=has_project_scope,
        planning_statuses=parse_planning_statuses(repo),
        issue=issue,
        parent=parent,
    )


def fetch_project_status_snapshot(
    runtime: wr.ExecLike,
    *,
    issue_number: int,
    with_parent: bool,
    cwd: str | None = None,
) -> ProjectStatusSnapshot:
    """Fetch issue, parent Spec, planning statuses, and Project #8 item IDs."""
    with ThreadPoolExecutor(max_workers=2) as pool:
        origin_fut = pool.submit(
            wr.exec_or_throw,
            runtime,
            "git",
            ["remote", "get-url", "origin"],
            "git remote get-url origin",
            wr.WorkflowCommandOptions(cwd=cwd),
        )
        scope_fut = pool.submit(check_project_scope, runtime, cwd)
        origin_out = origin_fut.result()
        auth_has_scope = scope_fut.result()

    nwo = extract_github_nwo(origin_out.strip())
    if not nwo:
        raise RuntimeError(
            f"Unable to parse GitHub owner/repo from origin remote: {origin_out.strip()}"
        )
    owner, name = nwo.split("/", 1)
    raw, has_items = execute_scoped_issue_graphql(
        runtime,
        owner=owner,
        name=name,
        issue_number=issue_number,
        include_project_items=auth_has_scope,
        build_query=lambda with_items: build_project_issue_query(
            include_project_items=with_items,
            include_parent=with_parent,
        ),
        label=f"gh api graphql project status for #{issue_number}",
        cwd=cwd,
    )
    return _parse_snapshot_response(raw, issue_number, has_items)


def ensure_project_item_ids(
    runtime: wr.ExecLike,
    targets: list[ProjectStatusIssueTarget],
    cwd: str | None = None,
) -> dict[int, str]:
    """Ensure every target issue has a Project #8 item ID."""
    item_ids: dict[int, str] = {}
    missing: list[ProjectStatusIssueTarget] = []
    for target in targets:
        if target.project_item_id:
            item_ids[target.number] = target.project_item_id
        else:
            missing.append(target)
    if not missing:
        return item_ids

    var_decls = ["$projectId: ID!"]
    fields: list[str] = []
    gh_args = ["api", "graphql", "-f", f"projectId={PROJECT_ID}"]
    for i, target in enumerate(missing):
        var_decls.append(f"$contentId{i}: ID!")
        fields.append(
            f"add{i}: addProjectV2ItemById(input: {{ projectId: $projectId, contentId: $contentId{i} }}) {{ item {{ id }} }}"
        )
        gh_args.extend(["-f", f"contentId{i}={target.id}"])

    mutation = f"mutation({', '.join(var_decls)}) {{\n  {'\n  '.join(fields)}\n}}"
    gh_args.extend(["-f", f"query={mutation}"])
    raw = wr.exec_or_throw(
        runtime,
        "gh",
        gh_args,
        "gh api graphql addProjectV2ItemById",
        wr.WorkflowCommandOptions(cwd=cwd),
    )
    parsed = json.loads(raw)
    data = parsed.get("data") if wr.is_record(parsed) and wr.is_record(parsed.get("data")) else None
    for i, target in enumerate(missing):
        entry = data.get(f"add{i}") if data else None
        item = entry.get("item") if wr.is_record(entry) and wr.is_record(entry.get("item")) else None
        item_id = item.get("id") if item and isinstance(item.get("id"), str) else ""
        if not item_id:
            raise RuntimeError(
                f"failed to resolve Project #{PROJECT_NUMBER} item ID for #{target.number}"
            )
        item_ids[target.number] = item_id
    return item_ids


def _find_native_status_id(
    planning_statuses: list[dict[str, str]], native_status: str
) -> str | None:
    lower = native_status.lower()
    for status in planning_statuses:
        if status["name"].lower() == lower:
            return status["id"]
    return None


def update_project_status(
    runtime: wr.ExecLike,
    *,
    issue_number: int,
    status: str,
    with_parent: bool,
    dry_run: bool,
    cwd: str | None = None,
    prefetched: ProjectStatusSnapshot | None = None,
) -> list[str]:
    """Update native GitHub issue status and Project #8 Status for issue and optional parent."""
    if dry_run:
        return format_dry_run_lines(issue_number, status, with_parent)

    snapshot = (
        prefetched
        if prefetched is not None
        else fetch_project_status_snapshot(
            runtime, issue_number=issue_number, with_parent=with_parent, cwd=cwd
        )
    )
    targets = [snapshot.issue]
    if with_parent and snapshot.parent is not None:
        targets.append(snapshot.parent)

    lines: list[str] = []
    item_ids: dict[int, str] = {}
    if not snapshot.has_project_scope:
        lines.append(
            f"Skipping Project #{PROJECT_NUMBER} update: active gh token lacks 'project' scope."
        )
    else:
        item_ids = ensure_project_item_ids(runtime, targets, cwd)

    option_id, native_status = STATUS_MAP[status]
    native_status_id = _find_native_status_id(snapshot.planning_statuses, native_status)

    var_decls: list[str] = []
    fields: list[str] = []
    gh_args = ["api", "graphql"]
    added_native = False
    added_project = False

    for i, target in enumerate(targets):
        if status == "Done" and target.state != "CLOSED":
            lines.append(
                f'Skipping native issue status "{native_status}" for open #{target.number} '
                "(close via PR merge or gh issue close)"
            )
        elif not native_status_id:
            lines.append(
                f'Skipping native issue status for #{target.number}: status "{native_status}" not found on repository'
            )
        else:
            if not added_native:
                var_decls.append("$statusId: ID!")
                gh_args.extend(["-f", f"statusId={native_status_id}"])
                added_native = True
            var_decls.append(f"$issueId{i}: ID!")
            gh_args.extend(["-f", f"issueId{i}={target.id}"])
            fields.append(
                f"setNative{i}: setIssueStatus(input: {{ issueId: $issueId{i}, statusId: $statusId }}) "
                "{ issue { status { name } } }"
            )
            lines.append(f"Updated #{target.number} native status -> {native_status}")

        item_id = item_ids.get(target.number) if snapshot.has_project_scope else None
        if item_id:
            if not added_project:
                var_decls.extend(["$projectId: ID!", "$fieldId: ID!", "$optionId: String!"])
                gh_args.extend(
                    ["-f", f"projectId={PROJECT_ID}", "-f", f"fieldId={FIELD_ID}", "-f", f"optionId={option_id}"]
                )
                added_project = True
            var_decls.append(f"$itemId{i}: ID!")
            gh_args.extend(["-f", f"itemId{i}={item_id}"])
            fields.append(
                f"setProj{i}: updateProjectV2ItemFieldValue(input: {{ projectId: $projectId, itemId: $itemId{i}, "
                "fieldId: $fieldId, value: { singleSelectOptionId: $optionId } }) { projectV2Item { id } }"
            )
            lines.append(f"Updated #{target.number} -> {status} on Project #{PROJECT_NUMBER}")

    if fields:
        mutation = f"mutation({', '.join(var_decls)}) {{\n  {'\n  '.join(fields)}\n}}"
        gh_args.extend(["-f", f"query={mutation}"])
        wr.exec_or_throw(
            runtime,
            "gh",
            gh_args,
            f"gh api graphql update status for #{issue_number}",
            wr.WorkflowCommandOptions(cwd=cwd),
        )
    return lines


def format_usage() -> str:
    """Return short CLI usage summary."""
    return 'usage: bun run project:status <issue-number> "<Todo|In Progress|In Review|Done>" [--with-parent] [--dry-run]'


def parse_args(argv: list[str]) -> dict[str, Any]:
    """Parse CLI arguments for project_status."""
    if "-h" in argv or "--help" in argv:
        return {
            "issue_number": 0,
            "status": "Todo",
            "with_parent": False,
            "dry_run": False,
            "help": True,
        }
    positional: list[str] = []
    with_parent = False
    dry_run = False
    for arg in argv:
        if arg == "--with-parent":
            with_parent = True
        elif arg == "--dry-run":
            dry_run = True
        elif arg.startswith("-"):
            raise RuntimeError(format_usage())
        else:
            positional.append(arg)
    if len(positional) != 2 or not wr.is_positive_int_string(positional[0]) or not positional[1]:
        raise RuntimeError(format_usage())
    status_arg = positional[1]
    if status_arg not in STATUS_MAP:
        raise RuntimeError(
            f"invalid status: {status_arg} (expected Todo, In Progress, In Review, or Done)"
        )
    return {
        "issue_number": int(positional[0]),
        "status": status_arg,
        "with_parent": with_parent,
        "dry_run": dry_run,
        "help": False,
    }


def run_project_status_cli(argv: list[str], runtime: wr.WorkflowIoRuntime) -> int:
    """Run the project_status CLI workflow."""
    def _execute(options: dict[str, Any]) -> int:
        for line in update_project_status(
            runtime,
            issue_number=options["issue_number"],
            status=options["status"],
            with_parent=options["with_parent"],
            dry_run=options["dry_run"],
        ):
            runtime.write_stdout(line)
        return 0

    return wr.run_workflow_cli(
        argv,
        runtime.write_stdout,
        runtime.write_stderr,
        parse_args,
        format_usage,
        _execute,
        catch_execution_errors=True,
    )


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(
        wr.run_workflow_cli_main(
            True, run_project_status_cli, wr.create_base_workflow_runtime
        )
        or 0
    )
