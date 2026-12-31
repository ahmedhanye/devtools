"""Update native GitHub issue status and GitHub Project Status for an issue and optional parent Spec."""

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

_SCOPE_TOKEN_RE = re.compile(r"Token scopes:.*\bproject\b")
_SCOPE_ERROR_RE = re.compile(
    r"INSUFFICIENT_SCOPES|read:project|\bproject\b.*scope|FORBIDDEN|Could not resolve to a ProjectV2",
    re.IGNORECASE,
)
_UNSET: Any = object()
_PROJECTS_V2_PAGE_SIZE = 20


def _get_project_config(
    project_config: Any = _UNSET,
) -> wr.WorkflowProjectConfig:
    if project_config is not _UNSET and project_config is not None:
        return project_config
    if project_config is None:
        return wr.WorkflowProjectConfig(enabled=False)
    return wr.load_workflow_config().project


@dataclass(frozen=True)
class ResolvedProjectMetadata:
    """Dynamically resolved GitHub Project v2 IDs and status options."""

    number: int
    title: str
    id: str
    field_id: str
    option_ids: dict[str, str]


@dataclass(frozen=True)
class ProjectStatusIssueTarget:
    """Normalized issue node metadata for status updates."""

    id: str
    number: int
    state: str
    project_item_id: str | None


@dataclass(frozen=True)
class ProjectStatusSnapshot:
    """Prefetched issue, parent Spec, planning statuses, and Project item IDs."""

    has_project_scope: bool
    planning_statuses: list[dict[str, str]]
    issue: ProjectStatusIssueTarget
    parent: ProjectStatusIssueTarget | None
    project_meta: ResolvedProjectMetadata | None = None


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
    issue_number: int,
    status: str,
    with_parent: bool,
    *,
    project_config: Any = _UNSET,
) -> list[str]:
    """Format dry-run preview lines for native issue status and Project updates."""
    resolved = _get_project_config(project_config)
    native_status = wr.DEFAULT_NATIVE_STATUSES[status]
    first = (
        f'[dry-run] Would set native status of #{issue_number} to "{native_status}" only if already closed'
        if status == "Done"
        else f'[dry-run] Would set native status of #{issue_number} to "{native_status}"'
    )
    if not resolved.enabled:
        second = "[dry-run] Project: skipped (disabled in workflow.config.json)"
    elif resolved.title:
        second = f'[dry-run] Would set #{issue_number} to "{status}" on linked Project "{resolved.title}"'
    else:
        second = f'[dry-run] Would set #{issue_number} to "{status}" on linked GitHub Project'
    lines = [first, second]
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


def extract_project_item_id(
    node: dict[str, Any],
    *,
    project_id: str | None = None,
) -> str | None:
    """Extract configured Project item ID from an issue or parent GraphQL node."""
    if not project_id:
        return None
    for item in extract_graphql_nodes(node.get("projectItems")):
        item_id = item.get("id")
        project = item.get("project")
        if (
            isinstance(item_id, str)
            and wr.is_record(project)
            and project.get("id") == project_id
        ):
            return item_id
    return None


def _parse_issue_target(
    node: Any,
    label: str,
    *,
    project_id: str | None = None,
) -> ProjectStatusIssueTarget:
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
        project_item_id=extract_project_item_id(node, project_id=project_id),
    )


def parse_planning_statuses(repo: dict[str, Any]) -> list[dict[str, str]]:
    """Parse repository native planning statuses from a GraphQL repository node."""
    statuses: list[dict[str, str]] = []
    for node in extract_graphql_nodes(repo.get("planningStatuses")):
        if isinstance(node.get("id"), str) and isinstance(node.get("name"), str):
            statuses.append({"id": node["id"], "name": node["name"]})
    return statuses


def parse_project_metadata(
    repo: dict[str, Any],
    *,
    preferred_title: str | None = None,
) -> ResolvedProjectMetadata | None:
    """Auto-discover an open linked Project v2 (or match preferred_title) from repository.projectsV2."""
    candidates: list[ResolvedProjectMetadata] = []
    for project in extract_graphql_nodes(repo.get("projectsV2")):
        if project.get("closed") is True:
            continue
        project_id = project.get("id")
        number = project.get("number")
        title = project.get("title")
        field = project.get("field")
        if (
            not isinstance(project_id, str)
            or not isinstance(number, int)
            or isinstance(number, bool)
            or not isinstance(title, str)
            or not wr.is_record(field)
            or not isinstance(field.get("id"), str)
        ):
            continue
        raw_options = field.get("options")
        if not isinstance(raw_options, list):
            continue
        option_ids: dict[str, str] = {}
        for opt in raw_options:
            if (
                wr.is_record(opt)
                and isinstance(opt.get("id"), str)
                and isinstance(opt.get("name"), str)
            ):
                option_ids[opt["name"].lower()] = opt["id"]
        if not option_ids:
            continue
        candidates.append(
            ResolvedProjectMetadata(
                number=number,
                title=title,
                id=project_id,
                field_id=field["id"],
                option_ids=option_ids,
            )
        )
    if preferred_title is not None:
        target = preferred_title.strip().lower()
        return next((c for c in candidates if c.title.lower() == target), None)
    if len(candidates) == 1:
        return candidates[0]
    return None


def _build_projects_v2_selection(status_field: str) -> str:
    return (
        "pageInfo { hasNextPage endCursor } "
        f"nodes {{ id number title closed field(name: {json.dumps(status_field)}) "
        "{ ... on ProjectV2SingleSelectField { id options { id name } } } }"
    )


def build_project_issue_query(
    *,
    include_project_items: bool,
    include_parent: bool,
    include_viewer: bool = False,
    extra_issue_fields: str = "",
    status_field: str = "Status",
) -> str:
    """Build consolidated GraphQL query for planning statuses, linked projects, and issue fields."""
    project_items_fragment = (
        "projectItems(first: 20) { nodes { id project { id } } }"
        if include_project_items
        else ""
    )
    project_meta_fragment = (
        f"projectsV2(first: {_PROJECTS_V2_PAGE_SIZE}) {{ {_build_projects_v2_selection(status_field)} }}"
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
        f"    {project_meta_fragment}\n"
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


def paginate_projects_v2(
    runtime: wr.ExecLike,
    repo: dict[str, Any],
    *,
    owner: str,
    name: str,
    status_field: str = "Status",
    cwd: str | None = None,
) -> dict[str, Any]:
    """Fetch remaining repository.projectsV2 pages and return repo with merged nodes."""
    conn = repo.get("projectsV2")
    if not wr.is_record(conn):
        return repo
    all_nodes = list(extract_graphql_nodes(conn))
    seen_cursors: set[str] = set()
    while wr.is_record(conn) and wr.is_record(conn.get("pageInfo")):
        page_info = conn["pageInfo"]
        cursor = page_info.get("endCursor")
        if (
            page_info.get("hasNextPage") is not True
            or not isinstance(cursor, str)
            or not cursor
            or cursor in seen_cursors
        ):
            break
        seen_cursors.add(cursor)
        query = (
            "query($owner: String!, $name: String!, $after: String!) {\n"
            "  repository(owner: $owner, name: $name) {\n"
            f"    projectsV2(first: {_PROJECTS_V2_PAGE_SIZE}, after: $after) {{ {_build_projects_v2_selection(status_field)} }}\n"
            "  }\n"
            "}"
        )
        raw = wr.exec_or_throw(
            runtime,
            "gh",
            [
                "api",
                "graphql",
                "-f",
                f"query={query}",
                "-f",
                f"owner={owner}",
                "-f",
                f"name={name}",
                "-f",
                f"after={cursor}",
            ],
            "gh api graphql projectsV2 page",
            wr.WorkflowCommandOptions(cwd=cwd),
        )
        data = parse_graphql_data(raw)
        next_repo = data.get("repository")
        next_conn = next_repo.get("projectsV2") if wr.is_record(next_repo) else None
        if not wr.is_record(next_conn):
            break
        all_nodes.extend(extract_graphql_nodes(next_conn))
        conn = next_conn
    return {
        **repo,
        "projectsV2": {
            **repo["projectsV2"],
            "pageInfo": {"hasNextPage": False, "endCursor": None},
            "nodes": all_nodes,
        },
    }


def _build_snapshot_from_repo(
    repo: dict[str, Any],
    issue_number: int,
    has_project_scope: bool,
    *,
    preferred_title: str | None = None,
) -> ProjectStatusSnapshot:
    issue_node = repo.get("issue")
    if not wr.is_record(issue_node):
        raise RuntimeError(
            f"failed to resolve canonical URL and ID for #{issue_number}"
        )
    project_meta = (
        parse_project_metadata(repo, preferred_title=preferred_title)
        if has_project_scope
        else None
    )
    resolved_project_id = project_meta.id if project_meta is not None else None
    issue = _parse_issue_target(
        issue_node, f"#{issue_number}", project_id=resolved_project_id
    )
    parent = (
        _parse_issue_target(
            issue_node["parent"],
            f"parent of #{issue_number}",
            project_id=resolved_project_id,
        )
        if wr.is_record(issue_node.get("parent"))
        else None
    )
    return ProjectStatusSnapshot(
        has_project_scope=has_project_scope,
        planning_statuses=parse_planning_statuses(repo),
        issue=issue,
        parent=parent,
        project_meta=project_meta,
    )


def fetch_project_status_snapshot(
    runtime: wr.ExecLike,
    *,
    issue_number: int,
    with_parent: bool,
    cwd: str | None = None,
    project_config: Any = _UNSET,
) -> ProjectStatusSnapshot:
    """Fetch issue, parent Spec, planning statuses, and linked Project metadata."""
    resolved = _get_project_config(project_config)
    with ThreadPoolExecutor(max_workers=2) as pool:
        origin_fut = pool.submit(
            wr.exec_or_throw,
            runtime,
            "git",
            ["remote", "get-url", "origin"],
            "git remote get-url origin",
            wr.WorkflowCommandOptions(cwd=cwd),
        )
        scope_fut = (
            pool.submit(check_project_scope, runtime, cwd)
            if resolved.enabled
            else None
        )
        origin_out = origin_fut.result()
        auth_has_scope = scope_fut.result() if scope_fut is not None else False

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
            status_field=resolved.status_field,
        ),
        label=f"gh api graphql project status for #{issue_number}",
        cwd=cwd,
    )
    data = parse_graphql_data(raw)
    repo = data.get("repository")
    if not wr.is_record(repo):
        raise RuntimeError(f"Failed to resolve repository for #{issue_number}.")
    if has_items:
        repo = paginate_projects_v2(
            runtime,
            repo,
            owner=owner,
            name=name,
            status_field=resolved.status_field,
            cwd=cwd,
        )
    return _build_snapshot_from_repo(
        repo,
        issue_number,
        has_items,
        preferred_title=resolved.title,
    )


def ensure_project_item_ids(
    runtime: wr.ExecLike,
    targets: list[ProjectStatusIssueTarget],
    cwd: str | None = None,
    *,
    project_meta: ResolvedProjectMetadata,
) -> dict[int, str]:
    """Ensure every target issue has a configured Project item ID."""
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
    gh_args = ["api", "graphql", "-f", f"projectId={project_meta.id}"]
    for i, target in enumerate(missing):
        var_decls.append(f"$contentId{i}: ID!")
        fields.append(
            f"add{i}: addProjectV2ItemById(input: {{ projectId: $projectId, contentId: $contentId{i} }}) {{ item {{ id }} }}"
        )
        gh_args.extend(["-f", f"contentId{i}={target.id}"])

    joined_fields = "\n  ".join(fields)
    mutation = f"mutation({', '.join(var_decls)}) {{\n  {joined_fields}\n}}"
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
                f"failed to resolve Project #{project_meta.number} item ID for #{target.number}"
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
    project_config: Any = _UNSET,
) -> list[str]:
    """Update native GitHub issue status and configured Project Status for issue and optional parent."""
    resolved = _get_project_config(project_config)
    if dry_run:
        return format_dry_run_lines(
            issue_number, status, with_parent, project_config=resolved
        )

    snapshot = (
        prefetched
        if prefetched is not None
        else fetch_project_status_snapshot(
            runtime,
            issue_number=issue_number,
            with_parent=with_parent,
            cwd=cwd,
            project_config=resolved,
        )
    )
    targets = [snapshot.issue]
    if with_parent and snapshot.parent is not None:
        targets.append(snapshot.parent)

    lines: list[str] = []
    item_ids: dict[int, str] = {}
    project_meta = snapshot.project_meta
    option_id: str | None = None
    if not resolved.enabled:
        lines.append(
            "Skipping Project update: disabled in workflow.config.json."
        )
    elif not snapshot.has_project_scope:
        lines.append(
            "Skipping Project update: active gh token lacks 'project' scope or access."
        )
    elif project_meta is None:
        lines.append(
            "Skipping Project update: no unique linked open Project found or accessible."
        )
    else:
        option_id = project_meta.option_ids.get(status.lower())
        if not option_id:
            lines.append(
                f'Skipping Project "{project_meta.title}" update: status "{status}" not found on project.'
            )
        else:
            try:
                item_ids = ensure_project_item_ids(
                    runtime, targets, cwd, project_meta=project_meta
                )
            except RuntimeError as exc:
                if is_graphql_scope_error(wr.format_error_message(exc)):
                    lines.append(
                        f'Skipping Project "{project_meta.title}" update: insufficient access to modify project board.'
                    )
                    option_id = None
                else:
                    raise

    native_status = wr.DEFAULT_NATIVE_STATUSES[status]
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

        item_id = (
            item_ids.get(target.number)
            if project_meta is not None and option_id is not None
            else None
        )
        if item_id and project_meta is not None and option_id is not None:
            if not added_project:
                var_decls.extend(["$projectId: ID!", "$fieldId: ID!", "$optionId: String!"])
                gh_args.extend(
                    ["-f", f"projectId={project_meta.id}", "-f", f"fieldId={project_meta.field_id}", "-f", f"optionId={option_id}"]
                )
                added_project = True
            var_decls.append(f"$itemId{i}: ID!")
            gh_args.extend(["-f", f"itemId{i}={item_id}"])
            fields.append(
                f"setProj{i}: updateProjectV2ItemFieldValue(input: {{ projectId: $projectId, itemId: $itemId{i}, "
                "fieldId: $fieldId, value: { singleSelectOptionId: $optionId } }) { projectV2Item { id } }"
            )
            lines.append(
                f"Updated #{target.number} -> {status} on Project #{project_meta.number} ({project_meta.title})"
            )

    if fields:
        joined_fields = "\n  ".join(fields)
        mutation = f"mutation({', '.join(var_decls)}) {{\n  {joined_fields}\n}}"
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
    status_names = "|".join(wr.DEFAULT_NATIVE_STATUSES.keys())
    return (
        f'usage: just project-status <issue-number> "<{status_names}>" [--with-parent] [--dry-run]\n'
        "\n"
        "Behavior:\n"
        "  Auto-discovers the open linked Project via repository.projectsV2; disambiguate multiple\n"
        "  projects with project.title in workflow.config.json (also supports project.enabled and statusField).\n"
        "  Gracefully skips Project updates when the active gh token lacks the project scope while still\n"
        "  updating native issue status.\n"
        '  Skips native "Done" status updates on open issues (close via PR merge or issue close).'
    )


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
    valid_statuses = wr.DEFAULT_NATIVE_STATUSES
    if status_arg not in valid_statuses:
        expected = ", ".join(valid_statuses.keys())
        raise RuntimeError(
            f"invalid status: {status_arg} (expected {expected})"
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
