"""Audit and safely clean local/remote Git branches and linked worktrees."""

from __future__ import annotations

import json
import os
import re
import sys
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TextIO

_RUNTIME_DIR = str(Path(__file__).resolve().parent.parent / "workflow-runtime")
if _RUNTIME_DIR not in sys.path:  # pragma: no cover
    sys.path.insert(0, _RUNTIME_DIR)

import workflow_runtime as wr

_TICKET_RE = re.compile(r"^(\d+)-")
_AHEAD_RE = re.compile(r"ahead (\d+)")
_YES_RE = re.compile(r"^y(es)?$", re.IGNORECASE)

AUDIT_GRAPHQL_QUERY = """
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
"""


@dataclass
class BranchCleanupRuntime:
    """IO and confirmation runtime for branch_cleanup."""

    base: wr.WorkflowIoRuntime
    prompt_confirm: Callable[[str], bool]
    is_stdout_tty: bool
    is_stdin_tty: bool
    env: dict[str, str | None]

    @property
    def home_dir(self) -> str:
        return self.base.home_dir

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
        "Usage: just branches-clean [options]\n"
        "\n"
        "Options:\n"
        "  -y, --yes       Delete all Safe to delete items without prompting\n"
        "  --dry-run       Print the grouped summary without deleting anything\n"
        "  --no-fetch      Skip git fetch --prune before auditing\n"
        "  -h, --help      Show this help message\n"
        "\n"
        "Behavior:\n"
        "  Protects main, release-please--*, open PR/ticket branches, primary checkout, locked worktrees,\n"
        "  and the active worktree (switch to primary checkout to clean a merged active worktree).\n"
        "  Uses squash-merge PR-state checks (MERGED PR + merge-base against headRefOid) so unmerged\n"
        "  local or origin commits stay in Needs review.\n"
        "  Deletes remote refs with --force-with-lease and LEFTHOOK=0."
    )


def parse_args(argv: list[str]) -> dict[str, bool]:
    """Parse CLI flags for branch cleanup."""
    opts = {"yes": False, "dry_run": False, "no_fetch": False, "help": False}
    for arg in argv:
        if arg in ("-y", "--yes"):
            opts["yes"] = True
        elif arg == "--dry-run":
            opts["dry_run"] = True
        elif arg == "--no-fetch":
            opts["no_fetch"] = True
        elif arg in ("-h", "--help"):
            opts["help"] = True
        else:
            raise RuntimeError(f"Unknown argument: {arg}\n\n{format_usage()}")
    return opts


def extract_github_nwo(url: str) -> str | None:
    """Extract normalized lowercase owner/repo slug from a GitHub remote URL."""
    trimmed = url.strip()
    for pattern in (
        r"^https?://[^/]+/([^/]+/[^/]+)$",
        r"^ssh://[^@]+@[^/]+/([^/]+/[^/]+)$",
        r"^[^@]+@[^:]+:([^/]+/[^/]+)$",
    ):
        match = re.match(pattern, trimmed)
        if match:
            return re.sub(r"\.git$", "", match.group(1)).lower()
    return None


def parse_worktree_porcelain(output: str) -> list[dict[str, Any]]:
    """Parse git worktree list --porcelain output into records."""
    entries: list[dict[str, Any]] = []
    path = ""
    head_sha = ""
    branch: str | None = None
    detached = False
    locked = False

    def flush() -> None:
        nonlocal path, head_sha, branch, detached, locked
        if not path:
            return
        entries.append(
            {
                "path": path,
                "headSha": head_sha,
                "branch": branch,
                "detached": detached,
                "locked": locked,
            }
        )
        path = ""
        head_sha = ""
        branch = None
        detached = False
        locked = False

    for raw_line in re.split(r"\r?\n", output):
        line = raw_line.rstrip()
        if line == "":
            flush()
        elif line.startswith("worktree "):
            path = line[len("worktree ") :]
        elif line.startswith("HEAD "):
            head_sha = line[len("HEAD ") :]
        elif line.startswith("branch refs/heads/"):
            branch = line[len("branch refs/heads/") :]
        elif line == "detached":
            detached = True
        elif line == "locked" or line.startswith("locked "):
            locked = True
    flush()
    return entries


def parse_local_branches_output(output: str) -> list[dict[str, Any]]:
    """Parse tab-delimited git for-each-ref output for local branches."""
    branches: list[dict[str, Any]] = []
    for raw_line in re.split(r"\r?\n", output):
        if not raw_line:
            continue
        parts = raw_line.split("\t")
        name = parts[0] if len(parts) > 0 else ""
        sha = parts[1] if len(parts) > 1 else ""
        upstream = parts[2] if len(parts) > 2 else ""
        track = parts[3] if len(parts) > 3 else ""
        if not name or not sha:
            continue
        ahead_match = _AHEAD_RE.search(track)
        branches.append(
            {
                "name": name,
                "sha": sha,
                "upstream": upstream or None,
                "aheadOfUpstream": int(ahead_match.group(1)) if ahead_match else 0,
            }
        )
    return branches


def _parse_pull_requests(nodes: Any) -> list[dict[str, Any]]:
    if not isinstance(nodes, list):
        return []
    prs: list[dict[str, Any]] = []
    for node in nodes:
        if not wr.is_record(node):
            continue
        num = node.get("number")
        if (
            isinstance(num, int)
            and not isinstance(num, bool)
            and isinstance(node.get("headRefName"), str)
            and isinstance(node.get("baseRefName"), str)
            and isinstance(node.get("headRefOid"), str)
            and isinstance(node.get("state"), str)
        ):
            prs.append(
                {
                    "number": num,
                    "headRefName": node["headRefName"],
                    "baseRefName": node["baseRefName"],
                    "headRefOid": node["headRefOid"],
                    "state": node["state"],
                    "mergedAt": node["mergedAt"] if isinstance(node.get("mergedAt"), str) else None,
                    "title": node["title"] if isinstance(node.get("title"), str) else "",
                }
            )
    return prs


def _parse_graphql_nodes(
    connection: Any, map_node: Callable[[dict[str, Any]], dict[str, Any] | None]
) -> tuple[list[dict[str, Any]], bool]:
    conn = connection if wr.is_record(connection) else {}
    page_info = conn["pageInfo"] if wr.is_record(conn.get("pageInfo")) else {}
    items: list[dict[str, Any]] = []
    if isinstance(conn.get("nodes"), list):
        for node in conn["nodes"]:
            if not wr.is_record(node):
                continue
            mapped = map_node(node)
            if mapped is not None:
                items.append(mapped)
    return items, page_info.get("hasNextPage") is True


def parse_graphql_response(raw_json: str) -> dict[str, Any]:
    """Parse batched GitHub GraphQL audit response into repository records."""
    parsed = json.loads(raw_json)
    data = parsed.get("data") if wr.is_record(parsed) else None
    repo = data.get("repository") if wr.is_record(data) else None
    if not wr.is_record(repo) or not isinstance(repo.get("nameWithOwner"), str):
        raise RuntimeError("Invalid GitHub GraphQL response: missing repository data")
    refs, refs_truncated = _parse_graphql_nodes(
        repo.get("refs"),
        lambda n: {"name": n["name"], "sha": n["target"]["oid"]}
        if isinstance(n.get("name"), str)
        and wr.is_record(n.get("target"))
        and isinstance(n["target"].get("oid"), str)
        else None,
    )
    issues, _ = _parse_graphql_nodes(
        repo.get("recentIssues"),
        lambda n: {"number": n["number"], "state": n["state"]}
        if isinstance(n.get("number"), int)
        and not isinstance(n.get("number"), bool)
        and isinstance(n.get("state"), str)
        else None,
    )
    open_prs_obj = repo["openPRs"] if wr.is_record(repo.get("openPRs")) else {}
    open_prs_page = open_prs_obj["pageInfo"] if wr.is_record(open_prs_obj.get("pageInfo")) else {}
    recent_prs_obj = repo["recentPRs"] if wr.is_record(repo.get("recentPRs")) else {}
    return {
        "nameWithOwner": repo["nameWithOwner"],
        "refsTruncated": refs_truncated,
        "openPrsTruncated": open_prs_page.get("hasNextPage") is True,
        "remoteRefs": refs,
        "openPrs": _parse_pull_requests(open_prs_obj.get("nodes")),
        "recentPrs": _parse_pull_requests(recent_prs_obj.get("nodes")),
        "recentIssues": issues,
    }


def _is_protected_pattern(branch: str) -> bool:
    return branch == "main" or branch.startswith("release-please--")


def _extract_ticket_number(branch: str) -> int | None:
    match = _TICKET_RE.match(branch)
    return int(match.group(1)) if match else None


def _is_pre_split_candidate(branch: str) -> bool:
    return _extract_ticket_number(branch) is not None and "/" not in branch


def _index_latest_pr_by_head(recent_prs: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    latest: dict[str, dict[str, Any]] = {}
    for pr in recent_prs:
        latest.setdefault(pr["headRefName"], pr)
    return latest


def _build_pr_indexes(snapshot: dict[str, Any]) -> dict[str, Any]:
    open_pr_by_head: dict[str, dict[str, Any]] = {}
    open_stack_by_ticket: dict[int, list[int]] = {}
    for pr in snapshot["openPrs"]:
        open_pr_by_head[pr["headRefName"]] = pr
        ticket = _extract_ticket_number(pr["headRefName"])
        if ticket is not None:
            open_stack_by_ticket.setdefault(ticket, []).append(pr["number"])
    merged_prs_by_ticket: dict[int, list[int]] = {}
    for pr in snapshot["recentPrs"]:
        if pr["state"] == "MERGED":
            ticket = _extract_ticket_number(pr["headRefName"])
            if ticket is not None:
                lst = merged_prs_by_ticket.setdefault(ticket, [])
                if pr["number"] not in lst:
                    lst.append(pr["number"])
    return {
        "openPrByHead": open_pr_by_head,
        "openStackByTicket": open_stack_by_ticket,
        "latestPrByHead": _index_latest_pr_by_head(snapshot["recentPrs"]),
        "mergedPrsByTicket": merged_prs_by_ticket,
    }


def _classify_local_pre_split(
    branch: str,
    snapshot: dict[str, Any],
    local_by_name: dict[str, dict[str, Any]],
    remote_names: set[str],
) -> tuple[str, str] | None:
    if branch not in remote_names:
        return (
            "needs-review",
            "local pre-split branch has no remote ref; verify commits are preserved",
        )
    local = local_by_name.get(branch)
    if (local and local["aheadOfUpstream"] > 0) or branch in snapshot["localAheadOfRemote"]:
        return ("needs-review", "local has unpushed commits ahead of origin")
    return None


def _classify_branch_core(
    side: str,
    branch: str,
    snapshot: dict[str, Any],
    indexes: dict[str, Any],
    local_by_name: dict[str, dict[str, Any]],
    remote_names: set[str],
) -> tuple[str, str]:
    open_pr = indexes["openPrByHead"].get(branch)
    if open_pr:
        return ("protected", f"open PR #{open_pr['number']}")
    ticket = _extract_ticket_number(branch)
    pre_split = _is_pre_split_candidate(branch)
    if pre_split and ticket is not None:
        open_stack = indexes["openStackByTicket"].get(ticket)
        if open_stack:
            return ("protected", f"open stack PR #{', #'.join(str(n) for n in open_stack)}")
        if snapshot["issueStates"].get(ticket) == "OPEN":
            return ("protected", f"open ticket #{ticket}")
    latest_pr = indexes["latestPrByHead"].get(branch)
    if latest_pr and latest_pr["state"] == "MERGED":
        if side == "local":
            local = local_by_name.get(branch)
            if (local and local["aheadOfUpstream"] > 0) or branch in snapshot["localAheadOfMergedPr"]:
                return ("needs-review", f"PR #{latest_pr['number']} merged, local has unmerged commits")
        elif branch in snapshot["remoteAheadOfMergedPr"]:
            return ("needs-review", f"PR #{latest_pr['number']} merged, origin has unmerged commits")
        return ("safe", f"PR #{latest_pr['number']} merged")
    if latest_pr and latest_pr["state"] == "CLOSED":
        return ("needs-review", f"PR #{latest_pr['number']} closed without merge")
    if pre_split and ticket is not None:
        merged_stack = indexes["mergedPrsByTicket"].get(ticket, [])
        if snapshot["issueStates"].get(ticket) == "CLOSED" and merged_stack:
            if side == "local":
                res = _classify_local_pre_split(branch, snapshot, local_by_name, remote_names)
                if res is not None:
                    return res
            return ("safe", f"ticket #{ticket} closed (merged PRs #{', #'.join(str(n) for n in merged_stack)})")
    return ("needs-review", "no associated PR")


def _classify_branch_side(
    side: str,
    branch: str,
    snapshot: dict[str, Any],
    indexes: dict[str, Any],
    local_by_name: dict[str, dict[str, Any]],
    worktree_by_branch: dict[str, dict[str, Any]],
    remote_names: set[str],
) -> tuple[str, str]:
    if _is_protected_pattern(branch):
        return ("protected", "protected branch")
    wt = worktree_by_branch.get(branch)
    if wt and wt["isPrimary"]:
        return ("protected", "checked out in primary checkout")
    if wt and wt["locked"]:
        return ("protected", "checked out in locked worktree")
    active_wt = next((item for item in snapshot["worktrees"] if item["isActive"]), None)
    if active_wt and active_wt["branch"] == branch:
        bucket, _ = _classify_branch_core(side, branch, snapshot, indexes, local_by_name, remote_names)
        if bucket == "safe":
            return ("protected", "current worktree (merged, switch to primary checkout to clean)")
        return ("protected", "current worktree")
    if side == "local" and wt:
        if wt["statusError"]:
            return ("needs-review", "worktree status check failed")
        if wt["isDirty"]:
            return ("needs-review", "worktree has uncommitted changes")
    return _classify_branch_core(side, branch, snapshot, indexes, local_by_name, remote_names)


def _classify_worktree(
    wt: dict[str, Any], local_class_by_branch: dict[str, tuple[str, str]]
) -> tuple[str, dict[str, Any]]:
    def make(bucket: str, reason: str) -> tuple[str, dict[str, Any]]:
        return (bucket, {"path": wt["path"], "branch": wt["branch"], "reason": reason})

    if wt["isPrimary"]:
        return make("protected", "primary checkout")
    if wt["locked"]:
        return make("protected", "locked worktree")
    if wt["isActive"]:
        underlying = local_class_by_branch.get(wt["branch"]) if wt["branch"] else None
        is_merged = bool(underlying and "merged" in underlying[1])
        reason = (
            "current worktree (merged, switch to primary checkout to clean)"
            if is_merged
            else "current worktree"
        )
        return make("protected", reason)
    if wt["statusError"]:
        return make("needs-review", "worktree status check failed")
    if wt["isDirty"]:
        return make("needs-review", "uncommitted changes")
    if wt["detached"] or not wt["branch"]:
        return make("needs-review", "detached HEAD")
    bucket, reason = local_class_by_branch.get(wt["branch"], ("needs-review", "no associated PR"))
    return make(bucket, reason)


def classify_cleanup_plan(snapshot: dict[str, Any]) -> dict[str, dict[str, list[dict[str, Any]]]]:
    """Classify local branches, remote branches, and worktrees into cleanup buckets."""
    plan: dict[str, dict[str, list[dict[str, Any]]]] = {
        "protected": {"branches": [], "worktrees": []},
        "needsReview": {"branches": [], "worktrees": []},
        "safe": {"branches": [], "worktrees": []},
    }

    def bucket_target(bucket: str) -> dict[str, list[dict[str, Any]]]:
        if bucket == "protected":
            return plan["protected"]
        if bucket == "safe":
            return plan["safe"]
        return plan["needsReview"]

    indexes = _build_pr_indexes(snapshot)
    local_by_name = {b["name"]: b for b in snapshot["localBranches"]}
    remote_by_name = {r["name"]: r for r in snapshot["remoteRefs"]}
    remote_names = set(remote_by_name.keys())
    wt_by_branch = {wt["branch"]: wt for wt in snapshot["worktrees"] if wt["branch"]}
    local_class_by_branch: dict[str, tuple[str, str]] = {}

    for name in sorted(set(local_by_name.keys()) | remote_names):
        local = local_by_name.get(name)
        remote = remote_by_name.get(name)
        local_class = (
            _classify_branch_side("local", name, snapshot, indexes, local_by_name, wt_by_branch, remote_names)
            if local
            else None
        )
        if local_class is not None:
            local_class_by_branch[name] = local_class
        remote_class = (
            _classify_branch_side("origin", name, snapshot, indexes, local_by_name, wt_by_branch, remote_names)
            if remote
            else None
        )
        if local and local_class and remote and remote_class:
            if local_class[0] == remote_class[0]:
                bucket_target(local_class[0])["branches"].append(
                    {"name": name, "location": "local & origin", "localSha": local["sha"], "remoteSha": remote["sha"], "reason": local_class[1]}
                )
            else:
                bucket_target(local_class[0])["branches"].append(
                    {"name": name, "location": "local", "localSha": local["sha"], "reason": local_class[1]}
                )
                bucket_target(remote_class[0])["branches"].append(
                    {"name": name, "location": "origin", "remoteSha": remote["sha"], "reason": remote_class[1]}
                )
        elif local and local_class:
            bucket_target(local_class[0])["branches"].append(
                {"name": name, "location": "local", "localSha": local["sha"], "reason": local_class[1]}
            )
        elif remote and remote_class:
            bucket_target(remote_class[0])["branches"].append(
                {"name": name, "location": "origin", "remoteSha": remote["sha"], "reason": remote_class[1]}
            )

    for wt in sorted(snapshot["worktrees"], key=lambda w: w["path"]):
        bucket, item = _classify_worktree(wt, local_class_by_branch)
        bucket_target(bucket)["worktrees"].append(item)
    return plan


def _paint(text: str, code: str, enabled: bool) -> str:
    return f"\x1b[{code}m{text}\x1b[0m" if enabled else text


def _shorten_home(file_path: str, home_dir: str) -> str:
    if not home_dir:
        return file_path
    if file_path == home_dir:
        return "~"
    if file_path.startswith(f"{home_dir}/"):
        return f"~{file_path[len(home_dir):]}"
    return file_path


def _format_section(
    title: str, accent: str, section: dict[str, list[dict[str, Any]]], color: bool, home_dir: str
) -> list[str]:
    lines = [
        _paint(f"## {title}", f"1;{accent}", color),
        _paint(f"  ### Branches ({len(section['branches'])})", "1", color),
    ]
    if not section["branches"]:
        lines.append(_paint("    (none)", "2", color))
    else:
        max_name = max(len(b["name"]) for b in section["branches"])
        max_loc = max(len(b["location"]) + 2 for b in section["branches"])
        for b in section["branches"]:
            badge = f"[{b['location']}]".ljust(max_loc)
            loc_code = "36" if b["location"] == "local & origin" else ("33" if b["location"] == "local" else "35")
            lines.append(f"    {b['name'].ljust(max_name)}  {_paint(badge, loc_code, color)}  {_paint(b['reason'], '2', color)}")
    lines.append(_paint(f"  ### Worktrees ({len(section['worktrees'])})", "1", color))
    if not section["worktrees"]:
        lines.append(_paint("    (none)", "2", color))
    else:
        display_paths = [_shorten_home(wt["path"], home_dir) for wt in section["worktrees"]]
        max_path = max(len(p) for p in display_paths)
        for wt, disp in zip(section["worktrees"], display_paths):
            label = f"({wt['branch']})" if wt["branch"] else "(detached)"
            lines.append(f"    {disp.ljust(max_path)}  {_paint(label, '36', color)}  {_paint(wt['reason'], '2', color)}")
    return lines


def format_cleanup_summary(
    plan: dict[str, dict[str, list[dict[str, Any]]]], *, color: bool, home_dir: str = ""
) -> str:
    """Format the three-section terminal summary."""
    return "\n".join(
        [
            *_format_section("Protected", "34", plan["protected"], color, home_dir),
            "",
            *_format_section("Needs review", "33", plan["needsReview"], color, home_dir),
            "",
            *_format_section("Safe to delete", "32", plan["safe"], color, home_dir),
        ]
    )


def _canonical_path(dir_path: str) -> str:
    try:
        return os.path.realpath(dir_path)
    except OSError:
        return dir_path


def collect_audit_snapshot(no_fetch: bool, runtime: BranchCleanupRuntime) -> dict[str, Any]:
    """Collect local Git branches, worktrees, and batched GitHub PR/issue state."""
    with ThreadPoolExecutor(max_workers=2) as pool:
        fetch_fut = (
            None
            if no_fetch
            else pool.submit(wr.exec_or_throw, runtime, "git", ["fetch", "--prune"], "git fetch --prune")
        )
        gql_fut = pool.submit(
            wr.exec_or_throw,
            runtime,
            "gh",
            ["api", "graphql", "-F", "owner={owner}", "-F", "repo={repo}", "-f", f"query={AUDIT_GRAPHQL_QUERY}"],
            "gh api graphql",
        )
        if fetch_fut is not None:
            fetch_fut.result()
        gql = parse_graphql_response(gql_fut.result())

    if gql["refsTruncated"]:
        runtime.write_stderr("Warning: remote branches exceeded 100 entries; results may be truncated.")
    if gql["openPrsTruncated"]:
        runtime.write_stderr("Warning: open PRs exceeded 100 entries; results may be truncated.")

    toplevel_out = wr.exec_or_throw(runtime, "git", ["rev-parse", "--show-toplevel"], "git rev-parse --show-toplevel")
    branches_out = wr.exec_or_throw(
        runtime,
        "git",
        ["for-each-ref", "--format=%(refname:short)%09%(objectname)%09%(upstream:short)%09%(upstream:track)", "refs/heads"],
        "git for-each-ref",
    )
    worktree_out = wr.exec_or_throw(runtime, "git", ["worktree", "list", "--porcelain"], "git worktree list")

    active_wt_path = _canonical_path(toplevel_out.strip())
    local_branches = parse_local_branches_output(branches_out)
    raw_wts = parse_worktree_porcelain(worktree_out)
    primary_wt_path = _canonical_path(raw_wts[0]["path"]) if raw_wts else None

    worktrees: list[dict[str, Any]] = []
    for idx, wt in enumerate(raw_wts):
        resolved = _canonical_path(wt["path"])
        status_res = runtime.exec("git", ["-C", wt["path"], "status", "--short"])
        worktrees.append(
            {
                **wt,
                "path": resolved,
                "isPrimary": idx == 0,
                "isActive": resolved == active_wt_path,
                "isDirty": status_res.exit_code == 0 and bool(status_res.stdout.strip()),
                "statusError": status_res.exit_code != 0,
            }
        )

    issue_states = {item["number"]: item["state"] for item in gql["recentIssues"]}
    all_names = {b["name"] for b in local_branches} | {r["name"] for r in gql["remoteRefs"]}
    missing_tickets = {
        t
        for name in all_names
        if _is_pre_split_candidate(name)
        and (t := _extract_ticket_number(name)) is not None
        and t not in issue_states
    }
    for ticket in sorted(missing_tickets):
        res = runtime.exec("gh", ["issue", "view", str(ticket), "--json", "state"])
        if res.exit_code == 0:
            parsed = json.loads(res.stdout)
            if wr.is_record(parsed) and isinstance(parsed.get("state"), str):
                issue_states[ticket] = parsed["state"]

    latest_pr_by_head = _index_latest_pr_by_head(gql["recentPrs"])
    remote_by_name = {r["name"]: r["sha"] for r in gql["remoteRefs"]}
    local_ahead_remote: set[str] = set()
    local_ahead_merged: set[str] = set()
    remote_ahead_merged: set[str] = set()

    def check_merged_tip(name: str, sha: str, target: set[str]) -> None:
        latest = latest_pr_by_head.get(name)
        if latest and latest["state"] == "MERGED" and sha != latest["headRefOid"]:
            res = runtime.exec("git", ["merge-base", "--is-ancestor", sha, latest["headRefOid"]])
            if res.exit_code != 0:
                target.add(name)

    for local in local_branches:
        check_merged_tip(local["name"], local["sha"], local_ahead_merged)
        if not _is_pre_split_candidate(local["name"]):
            continue
        remote_sha = remote_by_name.get(local["name"])
        if not remote_sha or remote_sha == local["sha"]:
            continue
        rev_res = runtime.exec("git", ["rev-list", "--count", f"{remote_sha}..{local['sha']}"])
        if rev_res.exit_code != 0 or int(rev_res.stdout.strip() or "0") > 0:
            local_ahead_remote.add(local["name"])

    for remote in gql["remoteRefs"]:
        check_merged_tip(remote["name"], remote["sha"], remote_ahead_merged)

    return {
        "nameWithOwner": gql["nameWithOwner"],
        "activeWorktreePath": active_wt_path,
        "primaryWorktreePath": primary_wt_path,
        "localBranches": local_branches,
        "remoteRefs": gql["remoteRefs"],
        "worktrees": worktrees,
        "openPrs": gql["openPrs"],
        "recentPrs": gql["recentPrs"],
        "issueStates": issue_states,
        "localAheadOfRemote": local_ahead_remote,
        "localAheadOfMergedPr": local_ahead_merged,
        "remoteAheadOfMergedPr": remote_ahead_merged,
        "refsTruncated": gql["refsTruncated"],
        "openPrsTruncated": gql["openPrsTruncated"],
    }


def _verify_origin_matches_repo(expected_nwo: str, runtime: BranchCleanupRuntime) -> bool:
    res = runtime.exec("git", ["remote", "get-url", "--push", "origin"])
    if res.exit_code != 0:
        res = runtime.exec("git", ["remote", "get-url", "origin"])
    url = res.stdout.strip()
    actual = extract_github_nwo(url)
    if not actual or actual != expected_nwo.lower():
        runtime.write_stderr(
            f"Refusing remote deletion: origin ({actual or url}) does not match audited GitHub repo ({expected_nwo})."
        )
        return False
    return True


def _format_truncation_error(refs_truncated: bool, open_prs_truncated: bool) -> str | None:
    parts: list[str] = []
    if refs_truncated:
        parts.append("remote refs")
    if open_prs_truncated:
        parts.append("open PRs")
    if not parts:
        return None
    return (
        f"Refusing deletion: GitHub audit query was truncated ({' and '.join(parts)}). "
        "Re-run with --dry-run to inspect safely."
    )


def execute_cleanup_plan(
    plan: dict[str, dict[str, list[dict[str, Any]]]],
    options: dict[str, bool],
    expected_nwo: str,
    runtime: BranchCleanupRuntime,
    *,
    refs_truncated: bool = False,
    open_prs_truncated: bool = False,
) -> int:
    """Prompt or execute safe-to-delete worktree and branch removals."""
    branch_count = len(plan["safe"]["branches"])
    worktree_count = len(plan["safe"]["worktrees"])
    if not options["dry_run"]:
        trunc_err = _format_truncation_error(refs_truncated, open_prs_truncated)
        if trunc_err:
            runtime.write_stderr(trunc_err)
            return 1
    if branch_count == 0 and worktree_count == 0:
        runtime.write_stdout("Nothing safe to delete.")
        return 0
    if options["dry_run"]:
        runtime.write_stdout(
            f"[dry-run] Would delete {branch_count} branch(es) and {worktree_count} worktree(s)."
        )
        return 0
    if not options["yes"] and not runtime.is_stdin_tty:
        runtime.write_stderr(
            "Non-interactive stdin detected. Pass --yes (-y) to confirm deletion or --dry-run to preview."
        )
        return 1
    if not options["yes"] and not runtime.prompt_confirm(
        f"Clean safe to delete ({branch_count} branch(es), {worktree_count} worktree(s))? [y/N] "
    ):
        runtime.write_stdout("Aborted. Nothing was deleted.")
        return 0
    if any("remoteSha" in b for b in plan["safe"]["branches"]) and not _verify_origin_matches_repo(expected_nwo, runtime):
        return 1

    failures = 0
    failed_wt_branches: set[str] = set()
    removed_wts = 0
    for wt in plan["safe"]["worktrees"]:
        res = runtime.exec("git", ["worktree", "remove", "--", wt["path"]])
        if res.exit_code == 0:
            removed_wts += 1
            runtime.write_stdout(f"✓ Removed worktree {wt['path']}")
        else:
            failures += 1
            if wt["branch"]:
                failed_wt_branches.add(wt["branch"])
            runtime.write_stderr(f"✗ Failed to remove worktree {wt['path']}: {res.stderr.strip() or res.stdout.strip()}")
    if removed_wts > 0:
        runtime.exec("git", ["worktree", "prune"])

    local_candidates: list[tuple[str, str]] = []
    for b in plan["safe"]["branches"]:
        if "localSha" not in b:
            continue
        if b["name"] in failed_wt_branches:
            failures += 1
            runtime.write_stderr(f"✗ Skipped local branch {b['name']}: worktree removal failed")
        else:
            local_candidates.append((b["name"], b["localSha"]))

    local_targets: list[tuple[str, str]] = []
    if local_candidates:
        wt_res = runtime.exec("git", ["worktree", "list", "--porcelain"])
        if wt_res.exit_code != 0:
            failures += 1
            runtime.write_stderr(
                f"✗ Skipping local branch deletions: failed to re-check live worktrees ({wt_res.stderr.strip() or wt_res.stdout.strip()})"
            )
        else:
            checked_out = {w["branch"] for w in parse_worktree_porcelain(wt_res.stdout) if w["branch"]}
            for name, sha in local_candidates:
                if name in checked_out:
                    failures += 1
                    runtime.write_stderr(
                        f"✗ Skipped local branch {name}: branch is currently checked out in a worktree"
                    )
                else:
                    local_targets.append((name, sha))

    for name, sha in local_targets:
        res = runtime.exec("git", ["update-ref", "-d", f"refs/heads/{name}", sha])
        if res.exit_code == 0:
            runtime.write_stdout(f"✓ Deleted local branch {name}")
        else:
            failures += 1
            runtime.write_stderr(f"✗ Failed to delete local branch {name}: {res.stderr.strip() or res.stdout.strip()}")

    for b in plan["safe"]["branches"]:
        if "remoteSha" not in b:
            continue
        res = runtime.exec(
            "git",
            ["push", f"--force-with-lease=refs/heads/{b['name']}:{b['remoteSha']}", "origin", f":refs/heads/{b['name']}"],
            wr.WorkflowCommandOptions(env={"LEFTHOOK": "0"}),
        )
        if res.exit_code == 0:
            runtime.write_stdout(f"✓ Deleted origin branch {b['name']}")
        else:
            failures += 1
            runtime.write_stderr(f"✗ Failed to delete origin branch {b['name']}: {res.stderr.strip() or res.stdout.strip()}")

    return 0 if failures == 0 else 1


def run_branch_cleanup(argv: list[str], runtime: BranchCleanupRuntime) -> int:
    """Run the complete branch cleanup CLI workflow."""
    def _execute(options: dict[str, bool]) -> int:
        snapshot = collect_audit_snapshot(options["no_fetch"], runtime)
        plan = classify_cleanup_plan(snapshot)
        color = runtime.is_stdout_tty and not runtime.env.get("NO_COLOR")
        runtime.write_stdout(format_cleanup_summary(plan, color=color, home_dir=runtime.home_dir))
        runtime.write_stdout("")
        return execute_cleanup_plan(
            plan,
            options,
            snapshot["nameWithOwner"],
            runtime,
            refs_truncated=snapshot["refsTruncated"],
            open_prs_truncated=snapshot["openPrsTruncated"],
        )

    return wr.run_workflow_cli(
        argv,
        runtime.write_stdout,
        runtime.write_stderr,
        parse_args,
        format_usage,
        _execute,
    )


def read_confirm_prompt(
    question: str,
    *,
    input_stream: TextIO | None = None,
    output_stream: TextIO | None = None,
) -> bool:
    """Prompt the user with a yes/no question and return True for y/yes."""
    inp = sys.stdin if input_stream is None else input_stream
    out = sys.stdout if output_stream is None else output_stream
    out.write(question)
    out.flush()
    answer = inp.readline()
    return bool(_YES_RE.match(answer.strip()))


def create_default_runtime(
    env: dict[str, str | None] | None = None,
) -> BranchCleanupRuntime:
    """Build the default production runtime for branch_cleanup."""
    resolved_env: dict[str, str | None] = dict(os.environ) if env is None else env
    return BranchCleanupRuntime(
        base=wr.create_base_workflow_runtime(resolved_env),
        prompt_confirm=read_confirm_prompt,
        is_stdout_tty=sys.stdout.isatty(),
        is_stdin_tty=sys.stdin.isatty(),
        env=resolved_env,
    )


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(
        wr.run_workflow_cli_main(True, run_branch_cleanup, create_default_runtime) or 0
    )
