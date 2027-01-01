"""Poll GitHub PR check runs, commit statuses, and review threads until settled."""

from __future__ import annotations

import json
import signal
import sys
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

_RUNTIME_DIR = str(Path(__file__).resolve().parent.parent / "workflow-runtime")
if _RUNTIME_DIR not in sys.path:  # pragma: no cover
    sys.path.insert(0, _RUNTIME_DIR)

import workflow_runtime as wr

PR_VIEW_FIELDS = "number,headRefOid,reviewDecision,mergeStateStatus,mergeable"
POST_CHECK_WAIT_MS = 10_000
DEFAULT_COMMENT_WAIT_SEC = 120
MAX_ANNOTATIONS_PER_CHECK = 5
POSITIVE_REACTION_CONTENTS = frozenset({"THUMBS_UP", "ROCKET", "HOORAY", "HEART"})
HUMAN_GATE_CONTEXTS = ("ui review", "ui tests")
HUMAN_GATE_ACTIVE_TERMS = (
    "building",
    "in progress",
    "queued",
    "uploading",
    "capturing",
    "running",
)
HUMAN_GATE_ACTION_TERMS = (
    "review",
    "unreviewed",
    "changes",
    "accept",
    "approve",
    "awaiting",
)

REVIEW_THREADS_QUERY = (
    "query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) "
    "{ repository(owner: $owner, name: $repo) { pullRequest(number: $pr) { author { login } "
    "reviewThreads(first: 100, after: $endCursor) { pageInfo { hasNextPage endCursor } "
    "nodes { isResolved isOutdated path line originalLine comments(last: 1) "
    "{ nodes { databaseId author { login } body reactions(first: 20) "
    "{ nodes { content user { login } } } } } } } } } }"
)


@dataclass
class PrWaitRuntime:
    """IO runtime with optional clock and sleep seams for pr_wait."""

    base: wr.WorkflowIoRuntime
    now_fn: Callable[[], float] | None = None
    sleep_fn: Callable[[float], object] | None = None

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

    def now_ms(self) -> float:
        return (time.time() * 1000.0) if self.now_fn is None else self.now_fn()

    def sleep_ms(self, ms: float) -> None:
        if self.sleep_fn is None:
            time.sleep(max(0.0, ms / 1000.0))
        else:
            self.sleep_fn(ms)


def _as_str(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _as_num(value: Any) -> float:
    return float(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else 0.0


def _positive_id(value: Any) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool) and value > 0:
        return value
    return None


def _parse_ts_ms(raw: str) -> float | None:
    if not raw:
        return None
    normalized = f"{raw[:-1]}+00:00" if raw.endswith(("Z", "z")) else raw
    try:
        return datetime.fromisoformat(normalized).timestamp() * 1000.0
    except ValueError:
        return None


def parse_check_runs(raw_out: str) -> list[dict[str, Any]]:
    """Parse paginated GitHub check-runs JSONL output into normalized entries."""
    out: list[dict[str, Any]] = []
    for run in wr.parse_check_run_records(raw_out):
        entry: dict[str, Any] = {
            "id": int(_as_num(run.get("id"))),
            "name": _as_str(run.get("name")),
            "status": _as_str(run.get("status")),
            "conclusion": run.get("conclusion") if isinstance(run.get("conclusion"), str) else None,
            "startedAt": _as_str(run.get("started_at")),
            "completedAt": _as_str(run.get("completed_at")),
            "htmlUrl": _as_str(run.get("html_url")),
        }
        suite = run.get("check_suite")
        if wr.is_record(suite) and (sid := _positive_id(suite.get("id"))) is not None:
            entry["checkSuiteId"] = sid
        app = run.get("app")
        if wr.is_record(app) and isinstance(app.get("slug"), str) and app["slug"]:
            entry["appSlug"] = app["slug"]
        out.append(entry)
    return out


def _is_newer_check_run(
    candidate: dict[str, Any], current: dict[str, Any], cand_idx: int, curr_idx: int
) -> bool:
    if candidate["id"] != current["id"] and candidate["id"] > 0 and current["id"] > 0:
        return candidate["id"] > current["id"]
    cand_time = _parse_ts_ms(candidate["startedAt"]) or _parse_ts_ms(candidate["completedAt"])
    curr_time = _parse_ts_ms(current["startedAt"]) or _parse_ts_ms(current["completedAt"])
    if cand_time is not None and curr_time is not None and cand_time != curr_time:
        return cand_time > curr_time
    return cand_idx > curr_idx


def _check_dedup_key(entry: dict[str, Any], index: int) -> str:
    if not entry["name"]:
        return f"__unnamed_{index}"
    if "checkSuiteId" in entry:
        return f"{entry['checkSuiteId']}\0{entry['name']}"
    if "appSlug" in entry:
        return f"{entry['appSlug']}\0{entry['name']}"
    return entry["name"]


def deduplicate_check_runs(runs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Deduplicate check runs keeping the newest entry per suite/app/name key."""
    by_key: dict[str, tuple[dict[str, Any], int]] = {}
    for i, entry in enumerate(runs):
        key = _check_dedup_key(entry, i)
        existing = by_key.get(key)
        if existing is None or _is_newer_check_run(entry, existing[0], i, existing[1]):
            by_key[key] = (entry, i)
    return [item[0] for item in by_key.values()]


def parse_commit_statuses(raw_out: str) -> list[dict[str, str]]:
    """Parse paginated GitHub combined commit status JSONL pages."""
    entries: list[dict[str, str]] = []
    for page in wr.parse_jsonl_pages(raw_out):
        statuses = page.get("statuses")
        if not isinstance(statuses, list):
            continue
        for item in statuses:
            if wr.is_record(item):
                entries.append(
                    {
                        "context": _as_str(item.get("context")),
                        "state": _as_str(item.get("state")),
                        "targetUrl": _as_str(item.get("target_url")),
                        "description": _as_str(item.get("description")),
                    }
                )
    return entries


def _is_human_gate_status(status: dict[str, str]) -> bool:
    """Return True for pending Chromatic UI Review/UI Tests awaiting human action."""
    if status.get("state") != "pending":
        return False
    context = status.get("context", "").strip().lower()
    if not any(term in context for term in HUMAN_GATE_CONTEXTS):
        return False
    target_url = status.get("targetUrl", "")
    parsed = urlparse(target_url)
    if parsed.scheme.lower() != "https":
        return False
    hostname = (parsed.hostname or "").lower()
    if hostname != "chromatic.com" and not hostname.endswith(".chromatic.com"):
        return False
    description = status.get("description", "").strip().lower()
    if not description:
        return False
    if any(term in description for term in HUMAN_GATE_ACTIVE_TERMS):
        return False
    return any(term in description for term in HUMAN_GATE_ACTION_TERMS)


def _human_gate_key(gates: list[dict[str, str]]) -> tuple[tuple[str, str, str], ...]:
    return tuple(sorted((g["context"], g["url"], g["description"]) for g in gates))


def parse_pr_metadata(raw_out: str) -> dict[str, Any]:
    """Parse gh pr view --json output into normalized metadata."""
    parsed = json.loads(raw_out)
    if not wr.is_record(parsed):
        raise RuntimeError("Invalid PR metadata response from gh pr view.")
    return {
        "number": int(_as_num(parsed.get("number"))),
        "headRefOid": _as_str(parsed.get("headRefOid")),
        "reviewDecision": _as_str(parsed.get("reviewDecision")),
        "mergeStateStatus": _as_str(parsed.get("mergeStateStatus")),
        "mergeable": _as_str(parsed.get("mergeable")),
    }


def _format_thread_location(node: dict[str, Any]) -> str:
    path = _as_str(node.get("path"))
    line = _positive_id(node.get("line")) or _positive_id(node.get("originalLine"))
    if not path:
        return "file"
    return f"{path}:{line if line is not None else 'file'}"


def _has_positive_reviewer_reaction(
    last_comment: dict[str, Any] | None, pr_author: str
) -> bool:
    if not last_comment or not wr.is_record(last_comment.get("reactions")):
        return False
    nodes = last_comment["reactions"].get("nodes")
    if not isinstance(nodes, list):
        return False
    for reaction in nodes:
        if not wr.is_record(reaction):
            continue
        if _as_str(reaction.get("content")) not in POSITIVE_REACTION_CONTENTS:
            continue
        user = reaction.get("user")
        reactor = _as_str(user.get("login")).lower() if wr.is_record(user) else ""
        if reactor and reactor != pr_author:
            return True
    return False


def classify_review_threads(raw_out: str) -> dict[str, Any]:
    """Classify unresolved review threads into needs-reply and awaiting-reviewer buckets."""
    awaiting = 0
    acknowledged = 0
    needs_reply_details: list[dict[str, Any]] = []
    unconfirmed_details: list[dict[str, Any]] = []
    for page in wr.parse_review_thread_pages(raw_out):
        pr_author = page["prAuthor"]
        for node in page["nodes"]:
            if node.get("isResolved") is not False:
                continue
            comments_obj = node.get("comments")
            comment_nodes = (
                comments_obj["nodes"]
                if wr.is_record(comments_obj) and isinstance(comments_obj.get("nodes"), list)
                else []
            )
            last_comment = (
                comment_nodes[-1]
                if comment_nodes and wr.is_record(comment_nodes[-1])
                else None
            )
            raw_author = (
                _as_str(last_comment["author"].get("login"))
                if last_comment and wr.is_record(last_comment.get("author"))
                else ""
            )
            db_id = _positive_id(last_comment.get("databaseId")) if last_comment else None
            location = _format_thread_location(node)
            is_outdated = node.get("isOutdated") is True
            if pr_author and raw_author.lower() == pr_author:
                awaiting += 1
                if _has_positive_reviewer_reaction(last_comment, pr_author):
                    acknowledged += 1
                else:
                    unconfirmed_details.append(
                        {
                            "dbId": db_id,
                            "location": location,
                            "isOutdated": is_outdated,
                            "acknowledged": False,
                        }
                    )
                continue
            needs_reply_details.append(
                {
                    "dbId": db_id,
                    "location": location,
                    "isOutdated": is_outdated,
                    "author": raw_author or "unknown",
                    "body": _as_str(last_comment.get("body")).strip() if last_comment else "",
                }
            )
    return {
        "unresolvedThreads": len(needs_reply_details) + awaiting,
        "needsReplyThreads": len(needs_reply_details),
        "awaitingReviewerThreads": awaiting,
        "acknowledgedAwaitingThreads": acknowledged,
        "unconfirmedAwaitingThreads": len(unconfirmed_details),
        "needsReplyDetails": needs_reply_details,
        "unconfirmedAwaitingDetails": unconfirmed_details,
    }


def evaluate_wait_state(
    check_runs: list[dict[str, Any]], commit_statuses: list[dict[str, str]]
) -> dict[str, Any]:
    """Evaluate check runs and commit statuses for one poll."""
    deduped = deduplicate_check_runs(check_runs)
    pending_checks: list[str] = []
    failed_checks: list[dict[str, Any]] = []
    failed_statuses: list[dict[str, str]] = []
    human_gate_statuses: list[dict[str, str]] = []
    passed = 0
    skipped = 0
    for run in deduped:
        if run["status"] != "completed":
            pending_checks.append(run["name"])
            continue
        if run["conclusion"] == "success":
            passed += 1
        elif run["conclusion"] in ("neutral", "skipped"):
            skipped += 1
        else:
            failed_checks.append(
                {
                    "id": run["id"],
                    "name": run["name"],
                    "conclusion": run["conclusion"] or "unknown",
                    "url": run["htmlUrl"],
                }
            )
    for st in commit_statuses:
        if st["state"] == "pending":
            if _is_human_gate_status(st):
                human_gate_statuses.append(
                    {
                        "context": st["context"] or "commit-status",
                        "state": st["state"],
                        "url": st["targetUrl"],
                        "description": st.get("description", ""),
                    }
                )
            else:
                pending_checks.append(st["context"] or "commit-status")
        elif st["state"] in ("failure", "error"):
            failed_statuses.append(
                {
                    "context": st["context"] or "commit-status",
                    "state": st["state"],
                    "url": st["targetUrl"],
                    "description": st.get("description", ""),
                }
            )
    pending_reasons = (
        [f"{len(pending_checks)} check(s) still running: {', '.join(pending_checks)}"]
        if pending_checks
        else []
    )
    return {
        "stillRunning": bool(pending_reasons),
        "pendingReasons": pending_reasons,
        "pendingChecks": pending_checks,
        "failedChecks": failed_checks,
        "failedStatuses": failed_statuses,
        "humanGateStatuses": human_gate_statuses,
        "passedCount": passed,
        "skippedCount": skipped,
        "totalCheckCount": len(deduped),
    }


def _fetch_failed_check_detail(
    runtime: PrWaitRuntime,
    check_id: int,
    deadline_ms: float,
    cancel_event: threading.Event | None = None,
) -> dict[str, Any] | None:
    if check_id <= 0 or (cancel_event is not None and cancel_event.is_set()):
        return None
    try:
        run_remaining_ms = deadline_ms - runtime.now_ms()
        if run_remaining_ms <= 0:
            return None
        run_raw = wr.exec_or_throw(
            runtime,
            "gh",
            ["api", f"repos/{{owner}}/{{repo}}/check-runs/{check_id}"],
            f"Fetch check run {check_id}",
            wr.WorkflowCommandOptions(
                timeout_ms=run_remaining_ms,
                cancel_event=cancel_event,
            ),
        )
        run_obj = json.loads(run_raw)
        output = run_obj.get("output") if wr.is_record(run_obj) and wr.is_record(run_obj.get("output")) else {}
        title = _as_str(output.get("title")).strip()
        summary = _as_str(output.get("summary")).strip()
        annotations: list[dict[str, Any]] = []
        if cancel_event is not None and cancel_event.is_set():
            return None
        ann_remaining_ms = deadline_ms - runtime.now_ms()
        if ann_remaining_ms > 0:
            ann_raw = wr.exec_or_throw(
                runtime,
                "gh",
                ["api", f"repos/{{owner}}/{{repo}}/check-runs/{check_id}/annotations?per_page=10"],
                f"Fetch annotations for check run {check_id}",
                wr.WorkflowCommandOptions(
                    timeout_ms=ann_remaining_ms,
                    cancel_event=cancel_event,
                ),
            )
            ann_obj = json.loads(ann_raw)
            if isinstance(ann_obj, list):
                for item in ann_obj:
                    if not wr.is_record(item):
                        continue
                    annotations.append(
                        {
                            "path": _as_str(item.get("path")),
                            "line": int(_as_num(item.get("start_line"))),
                            "level": _as_str(item.get("annotation_level")) or "notice",
                            "message": _as_str(item.get("message")).strip(),
                        }
                    )
                    if len(annotations) >= MAX_ANNOTATIONS_PER_CHECK:
                        break
        if not title and not summary and not annotations:
            return None
        return {"title": title, "summary": summary, "annotations": annotations}
    except (RuntimeError, ValueError, OSError):
        return None


def _resolve_pr_number(runtime: PrWaitRuntime, explicit_pr: int | None) -> int:
    if explicit_pr is not None:
        return explicit_pr
    branch = wr.exec_or_throw(
        runtime, "git", ["branch", "--show-current"], "Read current branch"
    ).strip()
    if not branch:
        raise RuntimeError(
            "Cannot auto-detect PR number on detached HEAD; pass <pr-number> explicitly."
        )
    pr_out = wr.exec_or_throw(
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
        f"Find open PR for branch {branch}",
    ).strip()
    if not wr.is_positive_int_string(pr_out):
        raise RuntimeError(f'No open pull request found for branch "{branch}".')
    return int(pr_out)


def _build_final_report(
    *,
    pr_number: int,
    metadata: dict[str, Any],
    elapsed_sec: int,
    thread_counts: dict[str, Any],
    evaluation: dict[str, Any],
    failed_checks: list[dict[str, Any]] | None = None,
    timed_out: bool,
    interrupted: bool = False,
    comment_wait_timed_out: bool = False,
    comment_wait_sec: float = DEFAULT_COMMENT_WAIT_SEC,
) -> dict[str, Any]:
    resolved_failed = evaluation["failedChecks"] if failed_checks is None else failed_checks
    has_failures = bool(resolved_failed or evaluation["failedStatuses"])
    has_human_gates = bool(evaluation.get("humanGateStatuses"))
    if interrupted:
        status, exit_code = "interrupted", 143
    elif timed_out:
        status, exit_code = "timed-out", 3
    elif has_failures:
        status, exit_code = "failed", 1
    elif has_human_gates:
        status, exit_code = "awaiting-human", 0
    else:
        status, exit_code = "green", 0
    warnings: list[str] = []
    unconfirmed = thread_counts["unconfirmedAwaitingDetails"]
    if status in ("green", "awaiting-human") and comment_wait_timed_out and unconfirmed:
        locs = [f"{'[outdated] ' if t['isOutdated'] else ''}{t['location']}" for t in unconfirmed]
        warnings.append(
            f"{len(unconfirmed)} awaiting-reviewer thread(s) still unconfirmed after "
            f"{int(comment_wait_sec) if comment_wait_sec == int(comment_wait_sec) else comment_wait_sec}s "
            f"comment wait: {', '.join(locs)}"
        )
    return {
        "prNumber": pr_number,
        "metadata": metadata,
        "threadCounts": thread_counts,
        "evaluation": evaluation,
        "failedChecks": resolved_failed,
        "warnings": warnings,
        "status": status,
        "exitCode": exit_code,
        "elapsedSec": elapsed_sec,
    }


def _format_human_report(report: dict[str, Any]) -> str:
    meta = report["metadata"]
    ev = report["evaluation"]
    tc = report["threadCounts"]
    fc = report["failedChecks"]
    lines = [
        (
            f"PR #{report['prNumber']} ({meta['headRefOid'][:7]}) wait result: {report['status']} "
            f"(exit {report['exitCode']}, {report['elapsedSec']}s)"
        ),
        (
            f"Review: {meta['reviewDecision'] or 'NONE'} | Merge state: {meta['mergeStateStatus'] or 'UNKNOWN'} "
            f"| Mergeable: {meta['mergeable'] or 'UNKNOWN'}"
        ),
        (
            f"Checks: {ev['passedCount']} passed, {len(fc) + len(ev['failedStatuses'])} failed, "
            f"{ev['skippedCount']} skipped/neutral, {len(ev['pendingChecks'])} pending (total {ev['totalCheckCount']})"
        ),
        (
            f"Unresolved review threads: {tc['unresolvedThreads']} ({tc['needsReplyThreads']} needs-reply, "
            f"{tc['awaitingReviewerThreads']} awaiting-reviewer)"
        ),
    ]
    if fc:
        lines.append("Failed checks:")
        for check in fc:
            suffix = f": {check['url']}" if check["url"] else ""
            lines.append(f"  - {check['name']} ({check['conclusion']}){suffix}")
            detail = check.get("detail")
            if not detail:
                continue
            if detail["title"]:
                lines.append(f"    Title: {detail['title']}")
            if detail["summary"]:
                lines.append(f"    Summary: {detail['summary']}")
            for ann in detail["annotations"]:
                lines.append(f"    - {ann['path']}:{ann['line']} [{ann['level']}] {ann['message']}")
    if ev["failedStatuses"]:
        lines.append("Failed commit statuses:")
        for st in ev["failedStatuses"]:
            desc = f" - {st['description']}" if st.get("description") else ""
            suffix = f": {st['url']}" if st["url"] else ""
            lines.append(f"  - {st['context']} ({st['state']}){desc}{suffix}")
    if ev.get("humanGateStatuses"):
        lines.append("Awaiting human action:")
        for st in ev["humanGateStatuses"]:
            desc = f" - {st['description']}" if st.get("description") else ""
            suffix = f": {st['url']}" if st["url"] else ""
            lines.append(f"  - {st['context']} ({st['state']}){desc}{suffix}")
    if ev["pendingReasons"]:
        lines.append("Still pending:")
        for reason in ev["pendingReasons"]:
            lines.append(f"  - {reason}")
    if report["warnings"]:
        lines.append("Warnings:")
        for warning in report["warnings"]:
            lines.append(f"  - {warning}")
    if tc["needsReplyDetails"]:
        lines.append("Needs-reply threads:")
        for thread in tc["needsReplyDetails"]:
            db_tag = f"[dbId={thread['dbId']}] " if thread["dbId"] is not None else ""
            outdated_tag = "[outdated] " if thread["isOutdated"] else ""
            lines.append(f"  - {db_tag}{outdated_tag}{thread['location']} @{thread['author']}:")
            if thread["body"]:
                for bl in thread["body"].split("\n"):
                    lines.append(f"    {bl}")
    if report["status"] == "awaiting-human":
        lines.append(
            "Next action: Stop polling the awaiting-human check(s) above; triage any reported "
            "review decision, conflicts, or needs-reply threads, and proceed to the final report "
            "with those URLs if no fixable blockers remain."
        )
    return "\n".join(lines)


def _evaluate_poll_outcome(
    *,
    evaluation: dict[str, Any],
    thread_counts: dict[str, Any],
    stable_polls: int,
    comment_window_start_ms: float | None,
    comment_wait_ms: float,
    now_ms: float,
    deadline_ms: float,
    interval_ms: float,
    prev_human_gate_key: tuple[tuple[str, str, str], ...] = (),
) -> dict[str, Any]:
    remaining = deadline_ms - now_ms
    if evaluation["stillRunning"]:
        if remaining <= 0:
            return {"kind": "timed-out"}
        return {
            "kind": "sleep",
            "waitMs": min(interval_ms, remaining),
            "nextStablePolls": 0,
            "nextCommentWindowStartMs": None,
            "nextHumanGateKey": (),
        }
    if evaluation["failedChecks"] or evaluation["failedStatuses"]:
        return {"kind": "failed"}
    gate_key = _human_gate_key(evaluation.get("humanGateStatuses", []))
    if gate_key and gate_key != prev_human_gate_key:
        next_stable = 1
    else:
        next_stable = stable_polls + 1
    if next_stable < 2:
        if remaining <= 0:
            if gate_key:
                return {"kind": "timed-out"}
            return {
                "kind": "done",
                "commentWaitTimedOut": thread_counts["unconfirmedAwaitingThreads"] > 0,
            }
        return {
            "kind": "sleep",
            "waitMs": min(POST_CHECK_WAIT_MS, remaining),
            "nextStablePolls": next_stable,
            "nextCommentWindowStartMs": None,
            "nextHumanGateKey": gate_key,
        }
    if thread_counts["needsReplyThreads"] > 0:
        return {"kind": "done", "commentWaitTimedOut": False}
    if comment_wait_ms <= 0 or thread_counts["unconfirmedAwaitingThreads"] == 0:
        return {"kind": "done", "commentWaitTimedOut": False}
    win_start = now_ms if comment_window_start_ms is None else comment_window_start_ms
    sleep_budget = min(win_start + comment_wait_ms - now_ms, remaining)
    if sleep_budget <= 0:
        return {"kind": "done", "commentWaitTimedOut": True}
    return {
        "kind": "sleep",
        "waitMs": min(interval_ms, sleep_budget),
        "nextStablePolls": next_stable,
        "nextCommentWindowStartMs": win_start,
        "nextHumanGateKey": gate_key,
    }


def run_pr_wait(
    runtime: PrWaitRuntime,
    *,
    pr_number: int | None = None,
    timeout_sec: float = 900,
    interval_sec: float = 15,
    settle_sec: float = 0,
    comment_wait_sec: float = DEFAULT_COMMENT_WAIT_SEC,
) -> int:
    """Wait for PR checks, statuses, and review threads to settle."""
    resolved_pr = _resolve_pr_number(runtime, pr_number)
    start_ms = runtime.now_ms()
    deadline_ms = start_ms + timeout_sec * 1000.0
    comment_wait_ms = max(0.0, comment_wait_sec * 1000.0)
    stop_event = threading.Event()
    interrupted = False

    def sleep_interruptible(ms: float) -> None:
        if runtime.sleep_fn is None:
            stop_event.wait(max(0.0, ms / 1000.0))
        else:
            runtime.sleep_ms(ms)

    prev_sigterm: Any = None
    installed_sigterm = False
    if threading.current_thread() is threading.main_thread():
        def _handle_sigterm(_signum: int, _frame: Any) -> None:
            nonlocal interrupted
            interrupted = True
            stop_event.set()

        prev_sigterm = signal.signal(signal.SIGTERM, _handle_sigterm)
        installed_sigterm = True

    last_meta: dict[str, Any] = {
        "number": resolved_pr,
        "headRefOid": "",
        "reviewDecision": "",
        "mergeStateStatus": "",
        "mergeable": "",
    }
    last_eval: dict[str, Any] = {
        "stillRunning": True,
        "pendingReasons": ["Timed out before completing a poll"],
        "pendingChecks": [],
        "failedChecks": [],
        "failedStatuses": [],
        "humanGateStatuses": [],
        "passedCount": 0,
        "skippedCount": 0,
        "totalCheckCount": 0,
    }
    last_threads: dict[str, Any] = {
        "unresolvedThreads": 0,
        "needsReplyThreads": 0,
        "awaitingReviewerThreads": 0,
        "acknowledgedAwaitingThreads": 0,
        "unconfirmedAwaitingThreads": 0,
        "needsReplyDetails": [],
        "unconfirmedAwaitingDetails": [],
    }
    stable_polls = 0
    prev_gate_key: tuple[tuple[str, str, str], ...] = ()
    comment_win_start: float | None = None
    final_report: dict[str, Any] | None = None

    def make_interrupted_report() -> dict[str, Any]:
        return _build_final_report(
            pr_number=resolved_pr,
            metadata=last_meta,
            elapsed_sec=max(0, round((runtime.now_ms() - start_ms) / 1000.0)),
            thread_counts=last_threads,
            evaluation=last_eval,
            timed_out=False,
            interrupted=True,
        )

    def make_timeout_report() -> dict[str, Any]:
        gate_key = _human_gate_key(last_eval.get("humanGateStatuses", []))
        has_unconfirmed_gate = bool(gate_key) and (
            stable_polls < 2 or gate_key != prev_gate_key
        )
        checks_green = (
            stable_polls >= 1
            and not last_eval["stillRunning"]
            and not last_eval["failedChecks"]
            and not last_eval["failedStatuses"]
            and not has_unconfirmed_gate
        )
        return _build_final_report(
            pr_number=resolved_pr,
            metadata=last_meta,
            elapsed_sec=max(0, round((runtime.now_ms() - start_ms) / 1000.0)),
            thread_counts=last_threads,
            evaluation=last_eval,
            timed_out=not checks_green,
            comment_wait_timed_out=checks_green,
            comment_wait_sec=comment_wait_sec,
        )

    try:
        if settle_sec > 0 and runtime.now_ms() < deadline_ms and not interrupted:
            sleep_interruptible(min(settle_sec * 1000.0, deadline_ms - runtime.now_ms()))

        while final_report is None:
            if interrupted:
                final_report = make_interrupted_report()
                break
            if deadline_ms - runtime.now_ms() <= 0:
                final_report = make_timeout_report()
                break
            try:
                meta_raw = wr.exec_or_throw_with_retry(
                    runtime,
                    "gh",
                    ["pr", "view", str(resolved_pr), "--json", PR_VIEW_FIELDS],
                    f"Inspect PR #{resolved_pr}",
                    wr.WorkflowCommandOptions(
                        timeout_ms=max(1.0, deadline_ms - runtime.now_ms()),
                        cancel_event=stop_event,
                    ),
                    sleep_fn=sleep_interruptible,
                    now_fn=runtime.now_ms,
                    deadline_ms=deadline_ms,
                    abort_check=stop_event.is_set,
                    cancel_event=stop_event,
                )
                meta = parse_pr_metadata(meta_raw)
                if last_meta["headRefOid"] and meta["headRefOid"] != last_meta["headRefOid"]:
                    stable_polls = 0
                    prev_gate_key = ()
                    comment_win_start = None
                last_meta = meta
                api_rem = deadline_ms - runtime.now_ms()
                if api_rem <= 0:
                    final_report = make_timeout_report()
                    break
                opts = wr.WorkflowCommandOptions(timeout_ms=api_rem, cancel_event=stop_event)
                with ThreadPoolExecutor(max_workers=3) as pool:
                    f_checks = pool.submit(
                        wr.exec_or_throw_with_retry,
                        runtime,
                        "gh",
                        ["api", "--paginate", f"repos/{{owner}}/{{repo}}/commits/{meta['headRefOid']}/check-runs?per_page=100"],
                        f"Query check-runs for PR #{resolved_pr}",
                        opts,
                        sleep_fn=sleep_interruptible,
                        now_fn=runtime.now_ms,
                        deadline_ms=deadline_ms,
                        abort_check=stop_event.is_set,
                        cancel_event=stop_event,
                    )
                    f_status = pool.submit(
                        wr.exec_or_throw_with_retry,
                        runtime,
                        "gh",
                        ["api", "--paginate", f"repos/{{owner}}/{{repo}}/commits/{meta['headRefOid']}/status?per_page=100"],
                        f"Query commit status for PR #{resolved_pr}",
                        opts,
                        sleep_fn=sleep_interruptible,
                        now_fn=runtime.now_ms,
                        deadline_ms=deadline_ms,
                        abort_check=stop_event.is_set,
                        cancel_event=stop_event,
                    )
                    f_threads = pool.submit(
                        wr.exec_or_throw_with_retry,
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
                            f"pr={resolved_pr}",
                            "-f",
                            f"query={REVIEW_THREADS_QUERY}",
                        ],
                        f"Query review threads for PR #{resolved_pr}",
                        opts,
                        sleep_fn=sleep_interruptible,
                        now_fn=runtime.now_ms,
                        deadline_ms=deadline_ms,
                        abort_check=stop_event.is_set,
                        cancel_event=stop_event,
                    )
                    checks_raw = f_checks.result()
                    status_raw = f_status.result()
                    threads_raw = f_threads.result()
            except wr.WorkflowCommandTimeoutError:
                final_report = make_interrupted_report() if interrupted else make_timeout_report()
                break

            evaluation = evaluate_wait_state(
                parse_check_runs(checks_raw), parse_commit_statuses(status_raw)
            )
            thread_counts = classify_review_threads(threads_raw)
            last_eval = evaluation
            last_threads = thread_counts

            if interrupted:
                final_report = make_interrupted_report()
                break

            outcome = _evaluate_poll_outcome(
                evaluation=evaluation,
                thread_counts=thread_counts,
                stable_polls=stable_polls,
                comment_window_start_ms=comment_win_start,
                comment_wait_ms=comment_wait_ms,
                now_ms=runtime.now_ms(),
                deadline_ms=deadline_ms,
                interval_ms=interval_sec * 1000.0,
                prev_human_gate_key=prev_gate_key,
            )
            if outcome["kind"] == "timed-out":
                final_report = make_timeout_report()
                break
            if outcome["kind"] == "failed":
                enriched = []
                for check in evaluation["failedChecks"]:
                    if stop_event.is_set():
                        break
                    detail = (
                        _fetch_failed_check_detail(
                            runtime, check["id"], deadline_ms, cancel_event=stop_event
                        )
                        if deadline_ms - runtime.now_ms() > 0
                        else None
                    )
                    enriched.append({**check, "detail": detail} if detail else check)
                if stop_event.is_set():
                    final_report = make_interrupted_report()
                    break
                final_report = _build_final_report(
                    pr_number=resolved_pr,
                    metadata=meta,
                    elapsed_sec=max(0, round((runtime.now_ms() - start_ms) / 1000.0)),
                    thread_counts=thread_counts,
                    evaluation=evaluation,
                    failed_checks=enriched,
                    timed_out=False,
                )
                break
            if outcome["kind"] == "done":
                final_report = _build_final_report(
                    pr_number=resolved_pr,
                    metadata=meta,
                    elapsed_sec=max(0, round((runtime.now_ms() - start_ms) / 1000.0)),
                    thread_counts=thread_counts,
                    evaluation=evaluation,
                    timed_out=False,
                    comment_wait_timed_out=outcome["commentWaitTimedOut"],
                    comment_wait_sec=comment_wait_sec,
                )
                break
            stable_polls = outcome["nextStablePolls"]
            prev_gate_key = outcome["nextHumanGateKey"]
            comment_win_start = outcome["nextCommentWindowStartMs"]
            sleep_interruptible(outcome["waitMs"])
    finally:
        if installed_sigterm:
            signal.signal(signal.SIGTERM, prev_sigterm)

    if final_report is None:  # pragma: no cover
        final_report = make_interrupted_report()
    runtime.write_stdout(_format_human_report(final_report))
    return final_report["exitCode"]
