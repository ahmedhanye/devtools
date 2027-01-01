"""Validate a GitHub issue, prepare its branch/worktree, run setup, and update project status."""

from __future__ import annotations

import os
import re
import sys
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_WORKFLOW_DIR = Path(__file__).resolve().parent.parent
for _sub in ("workflow-runtime", "branch-cleanup", "project-status"):
    _p = str(_WORKFLOW_DIR / _sub)
    if _p not in sys.path:  # pragma: no cover
        sys.path.insert(0, _p)

import branch_cleanup as bc
import project_status as ps
import workflow_runtime as wr

_NUMERIC_REF_RE = re.compile(r"^#?([0-9]+)$")
_URL_REF_RE = re.compile(
    r"^https://github\.com/([^/]+/[^/]+)/issues/([0-9]+)/?(?:\?[^#]*)?(?:#.*)?$"
)
_DEVELOPED_URL_RE = re.compile(r"https://github\.com/[^/]+/[^/]+/tree/(\S+)")


def _project_label(config: wr.WorkflowConfig) -> str:
    return f'Project "{config.project.title}"' if config.project.title else "Project"


@dataclass
class TicketStartRuntime:
    """IO and filesystem runtime for ticket_start."""

    base: wr.WorkflowIoRuntime
    path_exists: Callable[[str], bool]
    mkdir: Callable[[str], None]
    canonical_path: Callable[[str], str]

    @property
    def home_dir(self) -> str:
        return self.base.home_dir

    @property
    def is_stderr_tty(self) -> bool:
        return self.base.is_stderr_tty

    def exec(
        self,
        command: str,
        args: list[str],
        options: wr.WorkflowCommandOptions | None = None,
    ) -> wr.WorkflowCommandResult:
        return self.base.exec(command, args, options)

    def write_stdout(self, message: str) -> object:
        return self.base.write_stdout(message)

    def write_stderr(self, message: str) -> object:
        return self.base.write_stderr(message)


def format_usage() -> str:
    """Return short CLI usage summary."""
    return (
        "Usage: just ticket-start <issue-number-or-url> [options]\n"
        "\n"
        "Arguments:\n"
        '  <issue-number-or-url>  Issue number (183, "#183") or GitHub issue URL\n'
        '                         Quote "#183" or pass 183 directly; shells strip unquoted # as a comment.\n'
        "\n"
        "Options:\n"
        "  --dry-run              Preview preflight checks and planned actions without mutating anything\n"
        "  --no-project           Skip updating project board status to In Progress\n"
        "  -h, --help             Show this help message\n"
        "\n"
        "Behavior:\n"
        "  Requires a clean primary clone on main (refuses linked worktrees, dirty state, or non-main HEAD).\n"
        "  Creates/reuses ~/worktrees/<repo_name>/<branch_name> and runs workflow.config.json postCreateCmd\n"
        "  (skipped on reuse when postCreateCheckPath already exists).\n"
        "  Updates issue and parent Spec status to In Progress unless --no-project is set."
    )


def parse_issue_reference(raw_input: str) -> tuple[int, str | None]:
    """Parse an issue number, #number, or GitHub issue URL."""
    trimmed = raw_input.strip()
    num_match = _NUMERIC_REF_RE.match(trimmed)
    if num_match:
        num = int(num_match.group(1))
        if num > 0:
            return num, None
        raise RuntimeError(f"Invalid issue reference: {raw_input}")
    url_match = _URL_REF_RE.match(trimmed)
    if url_match:
        num = int(url_match.group(2))
        if num > 0:
            return num, url_match.group(1).lower()
    raise RuntimeError(
        f'Invalid issue reference: {raw_input}. Expected an issue number (183, "#183") or GitHub issue URL.'
    )


def parse_args(argv: list[str]) -> dict[str, Any]:
    """Parse CLI flags and positional issue argument."""
    issue_input = ""
    dry_run = False
    no_project = False
    for arg in argv:
        if arg in ("-h", "--help"):
            return {"issue_input": "", "dry_run": False, "no_project": False, "help": True}
        if arg == "--dry-run":
            dry_run = True
        elif arg == "--no-project":
            no_project = True
        elif arg.startswith("-"):
            raise RuntimeError(f"Unknown argument: {arg}\n\n{format_usage()}")
        elif issue_input:
            raise RuntimeError(f"Unexpected extra argument: {arg}\n\n{format_usage()}")
        else:
            issue_input = arg
    if not issue_input:
        raise RuntimeError(
            'Missing issue number or URL. If you typed #183 unquoted, your shell treated it as a comment; '
            f'pass 183 or "#183".\n\n{format_usage()}'
        )
    return {"issue_input": issue_input, "dry_run": dry_run, "no_project": no_project, "help": False}


def parse_linked_branch(output: str) -> str | None:
    """Extract the first linked branch name from gh issue develop --list output."""
    for raw_line in re.split(r"\r?\n", output):
        line = raw_line.strip()
        if line:
            return line.split("\t")[0].strip() or None
    return None


def _report_progress(runtime: TicketStartRuntime, message: str) -> None:
    if runtime.is_stderr_tty:
        runtime.write_stderr(message)


def _extract_node_names(value: Any, key: str) -> list[str]:
    return [n[key] for n in ps.extract_graphql_nodes(value) if isinstance(n.get(key), str)]


def _parse_project_target(
    node: dict[str, Any], *, project_id: str | None = None
) -> ps.ProjectStatusIssueTarget | None:
    if (
        not isinstance(node.get("id"), str)
        or not isinstance(node.get("number"), int)
        or isinstance(node.get("number"), bool)
        or not isinstance(node.get("state"), str)
    ):
        return None
    return ps.ProjectStatusIssueTarget(
        id=node["id"],
        number=node["number"],
        state=node["state"],
        project_item_id=ps.extract_project_item_id(node, project_id=project_id),
    )


def _parse_linked_branch_name(issue_node: dict[str, Any]) -> str | None:
    for node in ps.extract_graphql_nodes(issue_node.get("linkedBranches")):
        ref = node.get("ref")
        if wr.is_record(ref) and isinstance(ref.get("name"), str) and ref["name"].strip():
            return ref["name"].strip()
    return None


def _count_open_sub_issues(issue_node: dict[str, Any]) -> int:
    return sum(
        1
        for node in ps.extract_graphql_nodes(issue_node.get("subIssues"))
        if isinstance(node.get("state"), str) and node["state"].lower() == "open"
    )


def _build_preflight_query(
    include_project_fields: bool,
    status_field: str = "Status",
) -> str:
    return ps.build_project_issue_query(
        include_project_items=include_project_fields,
        include_parent=True,
        include_viewer=True,
        status_field=status_field,
        extra_issue_fields=(
            "title\n"
            "      url\n"
            "      labels(first: 20) { nodes { name } }\n"
            "      assignees(first: 20) { nodes { login } }\n"
            "      linkedBranches(first: 10) { nodes { ref { name } } }\n"
            "      blockedBy(first: 20) { pageInfo { hasNextPage endCursor } nodes { number title state } }\n"
            "      subIssues(first: 50) { pageInfo { hasNextPage endCursor } nodes { number state } }"
        ),
    )


def _paginate_issue_connection(
    runtime: TicketStartRuntime,
    *,
    owner: str,
    name: str,
    issue_number: int,
    field: str,
    page_size: int,
    selection: str,
    initial_connection: Any,
    cwd: str,
    on_page: Callable[[dict[str, Any]], None],
) -> None:
    conn = initial_connection
    while wr.is_record(conn) and wr.is_record(conn.get("pageInfo")):
        page_info = conn["pageInfo"]
        if page_info.get("hasNextPage") is not True or not isinstance(page_info.get("endCursor"), str):
            return
        query = (
            "query($owner: String!, $name: String!, $number: Int!, $after: String!) {\n"
            "  repository(owner: $owner, name: $name) {\n"
            f"    issue(number: $number) {{\n"
            f"      {field}(first: {page_size}, after: $after) {{\n"
            "        pageInfo { hasNextPage endCursor }\n"
            f"        nodes {{ {selection} }}\n"
            "      }\n"
            "    }\n"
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
                "-F",
                f"number={issue_number}",
                "-f",
                f"after={page_info['endCursor']}",
            ],
            f"gh api graphql {field} page for #{issue_number}",
            wr.WorkflowCommandOptions(cwd=cwd),
        )
        data = ps.parse_graphql_data(raw)
        repo = data.get("repository")
        issue_node = repo.get("issue") if wr.is_record(repo) and wr.is_record(repo.get("issue")) else None
        if issue_node is None:
            return
        on_page(issue_node)
        conn = issue_node.get(field)


def _fetch_preflight(
    runtime: TicketStartRuntime,
    origin_nwo: str,
    issue_number: int,
    include_project_fields: bool,
    cwd: str,
    project_config: wr.WorkflowProjectConfig | None = None,
) -> dict[str, Any]:
    owner, name = origin_nwo.split("/", 1)
    resolved_proj = project_config if project_config is not None else wr.WorkflowProjectConfig()
    raw, has_items = ps.execute_scoped_issue_graphql(
        runtime,
        owner=owner,
        name=name,
        issue_number=issue_number,
        include_project_items=include_project_fields,
        build_query=lambda with_items: _build_preflight_query(
            with_items, status_field=resolved_proj.status_field
        ),
        label=f"gh api graphql preflight for #{issue_number}",
        cwd=cwd,
    )
    data = ps.parse_graphql_data(raw)
    viewer = data.get("viewer")
    viewer_login = viewer["login"] if wr.is_record(viewer) and isinstance(viewer.get("login"), str) else ""
    repo = data.get("repository")
    if not wr.is_record(repo) or not wr.is_record(repo.get("issue")):
        raise RuntimeError(f"Issue #{issue_number} was not found in repository.")
    node = repo["issue"]
    if (
        not isinstance(node.get("id"), str)
        or not isinstance(node.get("number"), int)
        or isinstance(node.get("number"), bool)
        or not isinstance(node.get("title"), str)
        or not isinstance(node.get("state"), str)
        or not isinstance(node.get("url"), str)
    ):
        raise TypeError("Unexpected GraphQL issue shape from GitHub.")
    labels = _extract_node_names(node.get("labels"), "name")
    if has_items and resolved_proj.enabled:
        repo = ps.paginate_projects_v2(
            runtime,
            repo,
            owner=owner,
            name=name,
            status_field=resolved_proj.status_field,
            cwd=cwd,
        )
    project_meta = (
        ps.parse_project_metadata(repo, preferred_title=resolved_proj.title)
        if has_items and resolved_proj.enabled
        else None
    )
    resolved_project_id = project_meta.id if project_meta is not None else None
    issue_target = ps.ProjectStatusIssueTarget(
        id=node["id"],
        number=node["number"],
        state=node["state"],
        project_item_id=ps.extract_project_item_id(node, project_id=resolved_project_id),
    )
    parent_target = (
        _parse_project_target(node["parent"], project_id=resolved_project_id)
        if wr.is_record(node.get("parent"))
        else None
    )
    issue_data: dict[str, Any] = {
        "id": node["id"],
        "number": node["number"],
        "title": node["title"],
        "state": node["state"],
        "url": node["url"],
        "labels": labels,
        "assignees": _extract_node_names(node.get("assignees"), "login"),
        "linkedBranch": _parse_linked_branch_name(node),
        "openBlockers": wr.extract_open_blocker_summaries(ps.extract_graphql_nodes(node.get("blockedBy"))),
        "openSubIssueCount": _count_open_sub_issues(node) if "type:spec" in labels else None,
    }
    _paginate_issue_connection(
        runtime,
        owner=owner,
        name=name,
        issue_number=issue_number,
        field="blockedBy",
        page_size=20,
        selection="number title state",
        initial_connection=node.get("blockedBy"),
        cwd=cwd,
        on_page=lambda pn: issue_data["openBlockers"].extend(
            wr.extract_open_blocker_summaries(ps.extract_graphql_nodes(pn.get("blockedBy")))
        ),
    )
    if issue_data["openSubIssueCount"] is not None:
        def add_subs(pn: dict[str, Any]) -> None:
            issue_data["openSubIssueCount"] += _count_open_sub_issues(pn)

        _paginate_issue_connection(
            runtime,
            owner=owner,
            name=name,
            issue_number=issue_number,
            field="subIssues",
            page_size=50,
            selection="number state",
            initial_connection=node.get("subIssues"),
            cwd=cwd,
            on_page=add_subs,
        )
    return {
        "viewerLogin": viewer_login,
        "issue": issue_data,
        "planningStatuses": ps.parse_planning_statuses(repo),
        "issueTarget": issue_target,
        "parentTarget": parent_target,
        "queryHasProjectItems": has_items,
        "projectMeta": project_meta,
    }


def _verify_primary_clone(runtime: TicketStartRuntime, expected_nwo: str | None) -> dict[str, Any]:
    show_toplevel = wr.exec_or_throw(
        runtime, "git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], "git rev-parse --show-toplevel"
    ).strip()
    common_dir = wr.exec_or_throw(
        runtime, "git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], "git rev-parse --git-common-dir"
    ).strip()
    primary_clone = os.path.dirname(common_dir)
    if runtime.canonical_path(show_toplevel) != runtime.canonical_path(primary_clone):
        raise RuntimeError(
            f"Refusing: run just ticket-start from the primary clone ({primary_clone}), "
            f"not from a linked worktree ({show_toplevel})."
        )
    opts = wr.WorkflowCommandOptions(cwd=primary_clone)
    status_out = wr.exec_or_throw(runtime, "git", ["status", "--short"], "git status --short", opts)
    head_res = runtime.exec("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], opts)
    origin_url = wr.exec_or_throw(runtime, "git", ["remote", "get-url", "origin"], "git remote get-url origin", opts).strip()
    worktrees_raw = wr.exec_or_throw(runtime, "git", ["worktree", "list", "--porcelain"], "git worktree list --porcelain", opts)
    if status_out.strip():
        raise RuntimeError(f"Refusing: primary clone has uncommitted changes: {primary_clone}")
    current_branch = head_res.stdout.strip() if head_res.exit_code == 0 else ""
    if current_branch != "main":
        raise RuntimeError(
            f"Refusing: primary clone is on {current_branch or 'detached HEAD'}, not main: {primary_clone}"
        )
    origin_nwo = bc.extract_github_nwo(origin_url)
    if not origin_nwo:
        raise RuntimeError(f"Refusing: unable to parse GitHub repository from origin remote ({origin_url}).")
    if expected_nwo and origin_nwo != expected_nwo:
        raise RuntimeError(
            f"Refusing: issue URL repository ({expected_nwo}) does not match origin repository ({origin_nwo})."
        )
    return {
        "primaryClone": primary_clone,
        "originNwo": origin_nwo,
        "worktrees": bc.parse_worktree_porcelain(worktrees_raw),
    }


def _format_issue_header(issue: dict[str, Any], prefix: str = "") -> list[str]:
    labels_text = ", ".join(issue["labels"]) if issue["labels"] else "none"
    lines = [
        f"{prefix}Issue: #{issue['number']} {issue['title']} ({issue['url']})",
        f"{prefix}Labels: {labels_text}",
    ]
    if issue["openSubIssueCount"] is not None:
        lines.append(f"{prefix}Open sub-issues: {issue['openSubIssueCount']}")
    return lines


def _build_dry_run_output(
    preflight: dict[str, Any],
    context: dict[str, Any],
    no_project: bool,
    runtime: TicketStartRuntime,
    config: wr.WorkflowConfig,
) -> str:
    issue = preflight["issue"]
    lines = _format_issue_header(issue, "[dry-run] ")
    lines.append(
        f"[dry-run] Sync: git fetch origin main && git pull --ff-only origin main ({context['primaryClone']})"
    )
    lines.append(f"[dry-run] Assign: gh issue edit {issue['number']} --add-assignee @me")
    if issue["linkedBranch"]:
        lines.append(f"[dry-run] Branch: reuse linked branch {issue['linkedBranch']}")
    else:
        lines.append(f"[dry-run] Branch: gh issue develop {issue['number']} --base main")
    existing = (
        next((wt for wt in context["worktrees"] if wt["branch"] == issue["linkedBranch"]), None)
        if issue["linkedBranch"]
        else None
    )
    post_cmd = config.ticket_start.post_create_cmd
    check_path = config.ticket_start.post_create_check_path
    cmd_label = " ".join(post_cmd)
    if existing:
        if not post_cmd:
            action = "no setup command"
        elif check_path and runtime.path_exists(os.path.join(existing["path"], check_path)):
            action = f"skip {cmd_label}"
        elif check_path:
            action = f"run {cmd_label} ({check_path} missing)"
        else:
            action = f"run {cmd_label}"
        lines.append(f"[dry-run] Worktree: reuse worktree {existing['path']} ({action})")
    else:
        repo_name = os.path.basename(context["primaryClone"])
        target = os.path.join(
            runtime.home_dir, "worktrees", repo_name, issue["linkedBranch"] or "<linked-branch>"
        )
        setup_suffix = f" && {cmd_label}" if post_cmd else ""
        lines.append(f"[dry-run] Worktree: git worktree add {target}{setup_suffix}")
    if no_project:
        lines.append("[dry-run] Project: skipped (--no-project)")
    else:
        lines.extend(
            ps.format_dry_run_lines(
                issue["number"],
                "In Progress",
                True,
                project_config=config.project,
            )
        )
    return "\n".join(lines)


def _resolve_branch_name(
    runtime: TicketStartRuntime, issue_number: int, existing_branch: str | None, primary_clone: str
) -> str:
    if existing_branch:
        return existing_branch
    opts = wr.WorkflowCommandOptions(cwd=primary_clone)
    dev_out = wr.exec_or_throw(
        runtime, "gh", ["issue", "develop", str(issue_number), "--base", "main"], f"gh issue develop {issue_number} --base main", opts
    )
    for raw_line in re.split(r"\r?\n", dev_out):
        m = _DEVELOPED_URL_RE.search(raw_line.strip())
        if m:
            return m.group(1)
    list_out = wr.exec_or_throw(
        runtime, "gh", ["issue", "develop", str(issue_number), "--list"], f"gh issue develop {issue_number} --list", opts
    )
    from_list = parse_linked_branch(list_out)
    if not from_list:
        raise RuntimeError(f"Failed to resolve linked branch for issue #{issue_number}.")
    return from_list


def _prepare_branch_and_worktree(
    runtime: TicketStartRuntime,
    issue_number: int,
    existing_branch: str | None,
    context: dict[str, Any],
    config: wr.WorkflowConfig,
) -> dict[str, str]:
    branch = _resolve_branch_name(runtime, issue_number, existing_branch, context["primaryClone"])
    post_cmd = config.ticket_start.post_create_cmd
    check_path = config.ticket_start.post_create_check_path
    cmd_label = " ".join(post_cmd)
    matched = next((wt for wt in context["worktrees"] if wt["branch"] == branch), None)
    if matched:
        wt_path = matched["path"]
        if not post_cmd:
            return {"branch": branch, "worktreePath": wt_path, "worktreeAction": "reused", "depsAction": "no setup command"}
        if check_path and runtime.path_exists(os.path.join(wt_path, check_path)):
            return {"branch": branch, "worktreePath": wt_path, "worktreeAction": "reused", "depsAction": "setup already present"}
        wr.exec_or_throw(
            runtime, post_cmd[0], list(post_cmd[1:]), cmd_label, wr.WorkflowCommandOptions(cwd=wt_path)
        )
        return {"branch": branch, "worktreePath": wt_path, "worktreeAction": "reused", "depsAction": "setup completed"}
    repo_name = os.path.basename(context["primaryClone"])
    wt_path = os.path.join(runtime.home_dir, "worktrees", repo_name, branch)
    if runtime.path_exists(wt_path):
        raise RuntimeError(f"Target path already exists outside registered worktrees: {wt_path}")
    clone_opts = wr.WorkflowCommandOptions(cwd=context["primaryClone"])
    wr.exec_or_throw(runtime, "git", ["fetch", "origin", branch], f"git fetch origin {branch}", clone_opts)
    runtime.mkdir(os.path.dirname(wt_path))
    wr.exec_or_throw(runtime, "git", ["worktree", "add", wt_path, branch], f"git worktree add {wt_path}", clone_opts)
    if post_cmd:
        wr.exec_or_throw(
            runtime, post_cmd[0], list(post_cmd[1:]), cmd_label, wr.WorkflowCommandOptions(cwd=wt_path)
        )
        deps_action = "setup completed"
    else:
        deps_action = "no setup command"
    return {"branch": branch, "worktreePath": wt_path, "worktreeAction": "created", "depsAction": deps_action}


def _ensure_self_assigned(
    runtime: TicketStartRuntime, issue: dict[str, Any], viewer_login: str, primary_clone: str
) -> None:
    vl = viewer_login.lower()
    if vl and any(login.lower() == vl for login in issue["assignees"]):
        return
    wr.exec_or_throw(
        runtime,
        "gh",
        ["issue", "edit", str(issue["number"]), "--add-assignee", "@me"],
        f"gh issue edit #{issue['number']} --add-assignee @me",
        wr.WorkflowCommandOptions(cwd=primary_clone),
    )


def _execute_ticket_start(
    issue_num: int,
    expected_nwo: str | None,
    options: dict[str, Any],
    runtime: TicketStartRuntime,
    *,
    config: wr.WorkflowConfig | None = None,
) -> int:
    try:
        resolved_config = wr.load_workflow_config() if config is None else config
        proj_label = _project_label(resolved_config)
        _report_progress(runtime, f"Checking repository and issue #{issue_num}...")
        context = _verify_primary_clone(runtime, expected_nwo)
        include_project = (
            not options["dry_run"]
            and not options["no_project"]
            and resolved_config.project.enabled
        )
        if options["dry_run"]:
            preflight = _fetch_preflight(
                runtime,
                context["originNwo"],
                issue_num,
                include_project,
                context["primaryClone"],
                resolved_config.project,
            )
            auth_has_scope = False
        else:
            with ThreadPoolExecutor(max_workers=3) as pool:
                f_pre = pool.submit(
                    _fetch_preflight,
                    runtime,
                    context["originNwo"],
                    issue_num,
                    include_project,
                    context["primaryClone"],
                    resolved_config.project,
                )
                f_fetch = pool.submit(
                    wr.exec_or_throw,
                    runtime,
                    "git",
                    ["fetch", "origin", "main"],
                    "git fetch origin main",
                    wr.WorkflowCommandOptions(cwd=context["primaryClone"]),
                )
                f_scope = (
                    None
                    if options["no_project"] or not resolved_config.project.enabled
                    else pool.submit(ps.check_project_scope, runtime, context["primaryClone"])
                )
                preflight = f_pre.result()
                f_fetch.result()
                auth_has_scope = False if f_scope is None else f_scope.result()

        issue = preflight["issue"]
        if issue["state"] != "OPEN":
            raise RuntimeError(f"Refusing: issue #{issue['number']} is {issue['state']} ({issue['title']}).")
        if issue["openBlockers"]:
            blocker_list = "\n".join(f"#{b['number']} {b['title']}" for b in issue["openBlockers"])
            raise RuntimeError(f"Refusing: issue #{issue['number']} has open blockers:\n{blocker_list}")
        if options["dry_run"]:
            runtime.write_stdout(
                _build_dry_run_output(preflight, context, options["no_project"], runtime, resolved_config)
            )
            return 0

        _report_progress(runtime, "Syncing main and resolving branch...")
        wr.exec_or_throw(
            runtime,
            "git",
            ["pull", "--ff-only", "origin", "main"],
            "git pull --ff-only origin main",
            wr.WorkflowCommandOptions(cwd=context["primaryClone"]),
        )
        _report_progress(runtime, f"Preparing worktree, setup, and {proj_label}...")
        worktree = _prepare_branch_and_worktree(
            runtime, issue["number"], issue["linkedBranch"], context, resolved_config
        )
        _ensure_self_assigned(runtime, issue, preflight["viewerLogin"], context["primaryClone"])

        summary_lines = [
            *_format_issue_header(issue),
            f"Branch: {worktree['branch']}",
            f"Worktree: {worktree['worktreePath']} ({worktree['worktreeAction']}, {worktree['depsAction']})",
        ]
        if options["no_project"]:
            summary_lines.append("Project: skipped (--no-project)")
            summary_lines.append(f"Next: cd {worktree['worktreePath']}")
            runtime.write_stdout("\n".join(summary_lines))
            return 0

        try:
            proj_lines = ps.update_project_status(
                runtime,
                issue_number=issue["number"],
                status="In Progress",
                with_parent=True,
                dry_run=False,
                cwd=context["primaryClone"],
                prefetched=ps.ProjectStatusSnapshot(
                    has_project_scope=auth_has_scope and preflight["queryHasProjectItems"],
                    planning_statuses=preflight["planningStatuses"],
                    issue=preflight["issueTarget"],
                    parent=preflight["parentTarget"],
                    project_meta=preflight["projectMeta"],
                ),
                project_config=resolved_config.project,
            )
            proj_msg = "; ".join(ln for ln in proj_lines if ln) or "Updated"
            summary_lines.append(f"Project: {proj_msg}")
            summary_lines.append(f"Next: cd {worktree['worktreePath']}")
            runtime.write_stdout("\n".join(summary_lines))
            return 0
        except (RuntimeError, TypeError, ValueError, OSError) as proj_exc:
            summary_lines.append("Project: update failed (see stderr)")
            summary_lines.append(f"Next: cd {worktree['worktreePath']}")
            runtime.write_stdout("\n".join(summary_lines))
            runtime.write_stderr(
                f"{proj_label} status update failed: {proj_exc}. Your worktree is ready; "
                f"re-run just ticket-start {issue['number']} after fixing the issue."
            )
            return 1
    except (RuntimeError, TypeError, ValueError, OSError) as exc:
        runtime.write_stderr(wr.format_error_message(exc))
        return 1


def run_ticket_start(argv: list[str], runtime: TicketStartRuntime) -> int:
    """Run the complete ticket_start CLI workflow."""
    def _dispatch(options: dict[str, Any]) -> int:
        try:
            issue_num, expected_nwo = parse_issue_reference(options["issue_input"])
        except RuntimeError as exc:
            runtime.write_stderr(wr.format_error_message(exc))
            return 2
        return _execute_ticket_start(issue_num, expected_nwo, options, runtime)

    return wr.run_workflow_cli(
        argv,
        runtime.write_stdout,
        runtime.write_stderr,
        parse_args,
        format_usage,
        _dispatch,
    )


def create_default_runtime(
    env: dict[str, str | None] | None = None,
    *,
    is_stderr_tty: bool | None = None,
) -> TicketStartRuntime:
    """Build the default runtime for ticket_start."""
    def _canonical(dir_path: str) -> str:
        try:
            return os.path.realpath(dir_path)
        except OSError:
            return dir_path

    return TicketStartRuntime(
        base=wr.create_base_workflow_runtime(env, is_stderr_tty=is_stderr_tty),
        path_exists=os.path.exists,
        mkdir=lambda d: os.makedirs(d, exist_ok=True),
        canonical_path=_canonical,
    )


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(
        wr.run_workflow_cli_main(True, run_ticket_start, create_default_runtime) or 0
    )
