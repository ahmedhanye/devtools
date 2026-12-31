"""List and reply to unresolved GitHub pull request review threads."""

from __future__ import annotations

import json
import os
import sys
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_WORKFLOW_RUNTIME_DIR = str(Path(__file__).resolve().parent.parent / "workflow-runtime")
if _WORKFLOW_RUNTIME_DIR not in sys.path:  # pragma: no cover
    sys.path.insert(0, _WORKFLOW_RUNTIME_DIR)

import workflow_runtime as wr

LIST_THREADS_QUERY = """
query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $pr) {
      author { login }
      reviewThreads(first: 100, after: $endCursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved isOutdated path line originalLine
          comments(first: 100) {
            pageInfo { hasNextPage endCursor }
            nodes { databaseId author { login } body createdAt }
          }
        }
      }
    }
  }
}"""

THREAD_COMMENTS_PAGE_QUERY = """
query($threadId: ID!, $cursor: String) {
  node(id: $threadId) {
    ... on PullRequestReviewThread {
      comments(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { databaseId author { login } body createdAt }
      }
    }
  }
}"""


@dataclass
class PrCommentsRuntime:
    """IO runtime for pr_comments CLI."""

    base: wr.WorkflowIoRuntime
    read_text_file: Callable[[str], str | None]
    read_stdin: Callable[[], str]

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
        "usage:\n"
        "  just pr-comments list [pr-number]\n"
        "  just pr-comments reply <pr-number> <comment-db-id> (--body <text> | --body-file <file>) [--allow-unpushed] [--dry-run]\n"
        "  just pr-comments reply <pr-number> --batch <file.json|-> [--allow-unpushed] [--dry-run]\n"
        "\n"
        "--batch JSON schema:\n"
        '  Non-empty JSON array of { "commentId": <positive int>, "body": "<non-empty string>" }\n'
        "\n"
        "Behavior:\n"
        "  list paginates unresolved inline review threads and prints top-level review summaries\n"
        "  (omits top-level PR conversation comments), marks outdated threads with [outdated],\n"
        "  and classifies threads whose last comment is by the PR author as awaiting-reviewer\n"
        "  (otherwise needs-reply)."
    )


def _extract_reply_flags(rest: list[str]) -> dict[str, Any]:
    flags: dict[str, Any] = {
        "batch_file": "",
        "body": "",
        "body_file": "",
        "has_batch": False,
        "has_body": False,
        "has_body_file": False,
        "allow_unpushed": False,
        "dry_run": False,
    }
    i = 0
    while i < len(rest):
        arg = rest[i]
        if arg == "--allow-unpushed":
            flags["allow_unpushed"] = True
        elif arg == "--dry-run":
            flags["dry_run"] = True
        elif arg in ("--batch", "--body", "--body-file") and i + 1 < len(rest):
            i += 1
            value = rest[i]
            if arg == "--batch":
                if not value or (value != "-" and value.startswith("-")):
                    raise RuntimeError(format_usage())
                flags["batch_file"] = value
                flags["has_batch"] = True
            elif arg == "--body":
                flags["body"] = value
                flags["has_body"] = True
            else:
                flags["body_file"] = value
                flags["has_body_file"] = True
        else:
            raise RuntimeError(format_usage())
        i += 1
    return flags


def _parse_reply_args(argv: list[str]) -> dict[str, Any]:
    pr_raw = argv[0] if argv else ""
    if not wr.is_positive_int_string(pr_raw):
        raise RuntimeError(format_usage())
    pr_number = int(pr_raw)
    tail = argv[1:]
    first = tail[0] if tail else ""
    if first.startswith("-"):
        flags = _extract_reply_flags(tail)
        if not flags["has_batch"] or flags["has_body"] or flags["has_body_file"]:
            raise RuntimeError(format_usage())
        return {
            "command": "reply-batch",
            "pr_number": pr_number,
            "batch_file": flags["batch_file"],
            "allow_unpushed": flags["allow_unpushed"],
            "dry_run": flags["dry_run"],
            "help": False,
        }
    if not wr.is_positive_int_string(first):
        raise RuntimeError(format_usage())
    flags = _extract_reply_flags(tail[1:])
    if flags["has_batch"]:
        raise RuntimeError(format_usage())
    wr.assert_body_or_body_file(
        flags["has_body"], flags["has_body_file"], flags["body"], format_usage
    )
    return {
        "command": "reply",
        "pr_number": pr_number,
        "comment_id": int(first),
        "body": flags["body"],
        "body_file": flags["body_file"],
        "allow_unpushed": flags["allow_unpushed"],
        "dry_run": flags["dry_run"],
        "help": False,
    }


def parse_args(argv: list[str]) -> dict[str, Any]:
    """Parse CLI arguments for pr_comments."""
    cmd, rest, help_flag = wr.parse_subcommand_head(argv, format_usage)
    if help_flag:
        return {"command": "list", "pr_number": None, "help": True}
    if cmd == "list":
        if not rest:
            return {"command": "list", "pr_number": None, "help": False}
        pr_raw = rest[0]
        if len(rest) > 1 or not wr.is_positive_int_string(pr_raw):
            raise RuntimeError(format_usage())
        return {"command": "list", "pr_number": int(pr_raw), "help": False}
    if cmd == "reply":
        return _parse_reply_args(rest)
    raise RuntimeError(format_usage())


def _author_login(comment: dict[str, Any]) -> str:
    author = comment.get("author")
    return (
        author["login"]
        if wr.is_record(author) and isinstance(author.get("login"), str)
        else "unknown"
    )


def _format_comment_entry(comment: dict[str, Any]) -> str:
    raw_db_id = comment.get("databaseId")
    db_id = raw_db_id if isinstance(raw_db_id, (int, float)) and not isinstance(raw_db_id, bool) else 0
    login = _author_login(comment)
    created_at = comment.get("createdAt") if isinstance(comment.get("createdAt"), str) else ""
    body_raw = comment.get("body")
    body = body_raw.replace("\n", "\n    ") if isinstance(body_raw, str) else ""
    return f"  [dbId={db_id}] @{login} ({created_at}):\n    {body}"


def _fetch_remaining_comments(
    runtime: PrCommentsRuntime, thread_id: str, has_next: bool, cursor: str
) -> list[dict[str, Any]]:
    if not has_next or not thread_id or not cursor:
        return []
    raw = wr.exec_or_throw(
        runtime,
        "gh",
        [
            "api",
            "graphql",
            "-F",
            f"threadId={thread_id}",
            "-F",
            f"cursor={cursor}",
            "-f",
            f"query={THREAD_COMMENTS_PAGE_QUERY}",
        ],
        f"paginate review thread {thread_id}",
    )
    parsed = json.loads(raw)
    data = parsed.get("data") if wr.is_record(parsed) else None
    node = data.get("node") if wr.is_record(data) else None
    comments = node.get("comments") if wr.is_record(node) else None
    if not wr.is_record(comments):
        return []
    nodes = [n for n in comments.get("nodes", []) if wr.is_record(n)] if isinstance(comments.get("nodes"), list) else []
    page_info = comments.get("pageInfo") if wr.is_record(comments.get("pageInfo")) else {}
    next_has_next = page_info.get("hasNextPage") is True
    next_cursor = page_info.get("endCursor") if isinstance(page_info.get("endCursor"), str) else ""
    return nodes + _fetch_remaining_comments(runtime, thread_id, next_has_next, next_cursor)


def _format_review_summaries(raw_json: str) -> list[str]:
    parsed = json.loads(raw_json)
    if not wr.is_record(parsed) or not isinstance(parsed.get("reviews"), list):
        return []
    out: list[str] = []
    for review in parsed["reviews"]:
        if not wr.is_record(review) or not isinstance(review.get("body"), str):
            continue
        if not review["body"].strip():
            continue
        state = review.get("state") if isinstance(review.get("state"), str) else ""
        login = _author_login(review)
        submitted_at = review.get("submittedAt") if isinstance(review.get("submittedAt"), str) else ""
        body = review["body"].replace("\n", "\n  ")
        out.append(f"[{state}] @{login} ({submitted_at}):\n  {body}")
    return out


def _resolve_pr_number(runtime: PrCommentsRuntime, pr_number: int | None) -> int:
    if pr_number is not None:
        return pr_number
    branch = wr.exec_or_throw(
        runtime, "git", ["branch", "--show-current"], "git branch --show-current"
    ).strip()
    list_raw = wr.exec_or_throw(
        runtime,
        "gh",
        [
            "pr",
            "list",
            "--head",
            branch,
            "--state",
            "open",
            "--json",
            "number",
            "--jq",
            ".[0].number // empty",
        ],
        f"gh pr list for branch {branch}",
    ).strip()
    if not wr.is_positive_int_string(list_raw):
        raise RuntimeError(f"no open pull request found for branch: {branch}")
    return int(list_raw)


def _format_unresolved_thread(
    runtime: PrCommentsRuntime, thread: dict[str, Any], pr_author: str
) -> tuple[bool, str]:
    thread_id = thread.get("id") if isinstance(thread.get("id"), str) else ""
    comments_obj = thread.get("comments") if wr.is_record(thread.get("comments")) else None
    initial_nodes = (
        [n for n in comments_obj["nodes"] if wr.is_record(n)]
        if comments_obj and isinstance(comments_obj.get("nodes"), list)
        else []
    )
    page_info = comments_obj.get("pageInfo") if comments_obj and wr.is_record(comments_obj.get("pageInfo")) else {}
    extra_nodes = _fetch_remaining_comments(
        runtime,
        thread_id,
        page_info.get("hasNextPage") is True,
        page_info.get("endCursor") if isinstance(page_info.get("endCursor"), str) else "",
    )
    all_comments = initial_nodes + extra_nodes
    last_author = _author_login(all_comments[-1]).lower() if all_comments else ""
    is_awaiting = bool(pr_author) and last_author == pr_author
    status = "awaiting-reviewer" if is_awaiting else "needs-reply"
    outdated_tag = " [outdated]" if thread.get("isOutdated") is True else ""
    path = thread.get("path") if isinstance(thread.get("path"), str) else ""
    line = thread.get("line")
    orig_line = thread.get("originalLine")
    if isinstance(line, (int, float)) and not isinstance(line, bool):
        line_label: str | int | float = line
    elif isinstance(orig_line, (int, float)) and not isinstance(orig_line, bool):
        line_label = orig_line
    else:
        line_label = "file"
    formatted = "\n".join(_format_comment_entry(c) for c in all_comments)
    return is_awaiting, f"Thread [{status}]{outdated_tag} {path}:{line_label}\n{formatted}"


def _run_list(runtime: PrCommentsRuntime, requested_pr: int | None) -> int:
    pr = _resolve_pr_number(runtime, requested_pr)
    with ThreadPoolExecutor(max_workers=2) as pool:
        threads_fut = pool.submit(
            wr.exec_or_throw,
            runtime,
            "gh",
            [
                "api",
                "graphql",
                "--paginate",
                "-F",
                "owner={owner}",
                "-F",
                "repo={repo}",
                "-F",
                f"pr={pr}",
                "-f",
                f"query={LIST_THREADS_QUERY}",
            ],
            f"gh api graphql reviewThreads for PR #{pr}",
        )
        reviews_fut = pool.submit(
            wr.exec_or_throw,
            runtime,
            "gh",
            ["pr", "view", str(pr), "--json", "reviews"],
            f"gh pr view #{pr} --json reviews",
        )
        threads_raw = threads_fut.result()
        reviews_raw = reviews_fut.result()

    pages = wr.parse_review_thread_pages(threads_raw)
    pr_author = pages[0]["prAuthor"] if pages else ""
    unresolved = [
        node for page in pages for node in page["nodes"] if node.get("isResolved") is False
    ]
    formatted_threads = [
        _format_unresolved_thread(runtime, thread, pr_author) for thread in unresolved
    ]
    awaiting_count = sum(1 for is_awaiting, _ in formatted_threads if is_awaiting)
    needs_reply_count = len(formatted_threads) - awaiting_count

    runtime.write_stdout(
        f"=== PR #{pr} Unresolved Threads ({len(unresolved)} total: "
        f"{needs_reply_count} needs-reply, {awaiting_count} awaiting-reviewer) ==="
    )
    runtime.write_stdout(
        "\n".join(block for _, block in formatted_threads)
        if formatted_threads
        else "(none)"
    )
    reviews_out = _format_review_summaries(reviews_raw)
    if reviews_out:
        runtime.write_stdout(
            "\n=== Top-Level Review Summaries ===\n" + "\n".join(reviews_out)
        )
    return 0


def _verify_remote_head_matches(runtime: PrCommentsRuntime, pr_number: int) -> str:
    parsed = wr.exec_gh_view_json(runtime, "pr", pr_number, "headRefName,headRefOid")
    head_ref_name = parsed.get("headRefName")
    head_ref_oid = parsed.get("headRefOid")
    if not isinstance(head_ref_name, str) or not isinstance(head_ref_oid, str):
        raise TypeError("Unexpected JSON shape from gh pr view.")

    branch_res = runtime.exec("git", ["branch", "--show-current"])
    current_branch = branch_res.stdout.strip() if branch_res.exit_code == 0 else ""
    if current_branch == head_ref_name:
        local_head = wr.exec_or_throw(
            runtime, "git", ["rev-parse", "HEAD"], "git rev-parse"
        ).strip()
        if local_head != head_ref_oid:
            raise RuntimeError(
                f"refusing: local HEAD ({local_head[:7]}) does not match PR #{pr_number} "
                f"remote head ({head_ref_oid[:7]}) on {head_ref_name}; push first or pass --allow-unpushed"
            )
        return f"passed (local HEAD {local_head[:7]} matches PR #{pr_number} remote head)"

    ref_name = f"refs/heads/{head_ref_name}"
    has_ref = runtime.exec("git", ["show-ref", "--verify", "--quiet", ref_name])
    if has_ref.exit_code == 0:
        branch_head = wr.exec_or_throw(
            runtime, "git", ["rev-parse", ref_name], f"git rev-parse {ref_name}"
        ).strip()
        if branch_head != head_ref_oid:
            raise RuntimeError(
                f"refusing: local branch {head_ref_name} ({branch_head[:7]}) does not match "
                f"PR #{pr_number} remote head ({head_ref_oid[:7]}); push first or pass --allow-unpushed"
            )
        return f"passed (local branch {head_ref_name} {branch_head[:7]} matches PR #{pr_number} remote head)"
    return f"skipped (branch {head_ref_name} not present locally)"


def _run_unpushed_head_guard(
    runtime: PrCommentsRuntime, pr_number: int, allow_unpushed: bool, dry_run: bool
) -> None:
    if allow_unpushed:
        if dry_run:
            runtime.write_stdout("[dry-run] unpushed-head guard: bypassed (--allow-unpushed)")
        return
    status = _verify_remote_head_matches(runtime, pr_number)
    if dry_run:
        runtime.write_stdout(f"[dry-run] unpushed-head guard: {status}")


def _post_single_reply(
    runtime: PrCommentsRuntime, pr_number: int, comment_id: int, body: str, dry_run: bool
) -> None:
    if dry_run:
        runtime.write_stdout(
            f"[dry-run] POST repos/{{owner}}/{{repo}}/pulls/{pr_number}/comments/{comment_id}/replies"
        )
        runtime.write_stdout(f"[dry-run] body: {body}")
        return
    wr.exec_or_throw(
        runtime,
        "gh",
        [
            "api",
            f"repos/{{owner}}/{{repo}}/pulls/{pr_number}/comments/{comment_id}/replies",
            "-f",
            f"body={body}",
        ],
        f"reply to comment {comment_id} on PR #{pr_number}",
    )
    runtime.write_stdout(
        f"Replied to comment {comment_id} on PR #{pr_number} (thread left open)"
    )


def _parse_batch_replies(raw_json: str, source: str = "-") -> list[tuple[int, str]]:
    try:
        parsed = json.loads(raw_json)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"invalid JSON in batch file {source}: {exc}") from exc
    if not isinstance(parsed, list) or not parsed:
        raise RuntimeError(
            "invalid batch: expected non-empty JSON array of { commentId, body }"
        )
    entries: list[tuple[int, str]] = []
    for idx, entry in enumerate(parsed):
        cid = entry.get("commentId") if wr.is_record(entry) else None
        body = entry.get("body") if wr.is_record(entry) else None
        if (
            not isinstance(cid, int)
            or isinstance(cid, bool)
            or cid < 1
            or not isinstance(body, str)
            or not body.strip()
        ):
            raise RuntimeError(
                f"invalid batch entry at index {idx}: expected positive integer commentId and non-empty body"
            )
        entries.append((cid, body))
    return entries


def _run_reply(runtime: PrCommentsRuntime, options: dict[str, Any]) -> int:
    body: str = options["body"]
    if options["body_file"]:
        content = runtime.read_text_file(options["body_file"])
        if content is None:
            runtime.write_stderr(f"unreadable body file: {options['body_file']}")
            return 1
        body = content
    if not body.strip():
        runtime.write_stderr("invalid --body: must be non-empty")
        return 2
    _run_unpushed_head_guard(
        runtime, options["pr_number"], options["allow_unpushed"], options["dry_run"]
    )
    _post_single_reply(
        runtime, options["pr_number"], options["comment_id"], body, options["dry_run"]
    )
    return 0


def _run_reply_batch(runtime: PrCommentsRuntime, options: dict[str, Any]) -> int:
    raw = (
        runtime.read_stdin()
        if options["batch_file"] == "-"
        else runtime.read_text_file(options["batch_file"])
    )
    if raw is None:
        runtime.write_stderr(f"unreadable batch file: {options['batch_file']}")
        return 1
    entries = _parse_batch_replies(raw, options["batch_file"])
    _run_unpushed_head_guard(
        runtime, options["pr_number"], options["allow_unpushed"], options["dry_run"]
    )
    for comment_id, body in entries:
        _post_single_reply(
            runtime, options["pr_number"], comment_id, body, options["dry_run"]
        )
    return 0


def run_pr_comments_cli(argv: list[str], runtime: PrCommentsRuntime) -> int:
    """Run the pr_comments CLI workflow."""
    def _dispatch(options: dict[str, Any]) -> int:
        if options["command"] == "list":
            return _run_list(runtime, options["pr_number"])
        if options["command"] == "reply-batch":
            return _run_reply_batch(runtime, options)
        return _run_reply(runtime, options)

    return wr.run_workflow_cli(
        argv,
        runtime.write_stdout,
        runtime.write_stderr,
        parse_args,
        format_usage,
        _dispatch,
        catch_execution_errors=True,
    )


def create_default_runtime(
    env: dict[str, str | None] | None = None,
    *,
    stdin_fd: int = 0,
) -> PrCommentsRuntime:
    """Build the default runtime for pr_comments."""
    return PrCommentsRuntime(
        base=wr.create_base_workflow_runtime(env),
        read_text_file=wr.read_optional_text_file,
        read_stdin=lambda: os.fdopen(stdin_fd, "r", encoding="utf-8", closefd=False).read(),
    )


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(
        wr.run_workflow_cli_main(True, run_pr_comments_cli, create_default_runtime) or 0
    )
