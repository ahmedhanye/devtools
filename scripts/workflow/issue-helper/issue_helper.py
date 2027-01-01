"""Read, create, edit, comment, close, batch-apply, and link GitHub issues."""

from __future__ import annotations

import json
import os
import re
import sys
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import quote

_RUNTIME_DIR = str(Path(__file__).resolve().parent.parent / "workflow-runtime")
if _RUNTIME_DIR not in sys.path:  # pragma: no cover
    sys.path.insert(0, _RUNTIME_DIR)

import workflow_runtime as wr

VALID_ISSUE_TYPES = frozenset({"Feature", "Task", "Bug"})
VALID_CLOSE_REASONS = frozenset({"completed", "not_planned"})
MANIFEST_TOP_LEVEL_KEYS = frozenset({"issues"})
MANIFEST_ENTRY_KEYS = frozenset(
    {"key", "title", "type", "labels", "milestone", "body", "bodyFile", "parent", "blockedBy"}
)
_DISALLOWED_TITLE_PREFIX = re.compile(
    r"^(\[Spec\]|\[Ticket\]|\[Slice\]|\[Bug\]|feat:|fix:|chore:|feat\(|fix\(|chore\()"
)


@dataclass
class IssueHelperRuntime:
    """IO and filesystem runtime for issue_helper."""

    base: wr.WorkflowIoRuntime
    is_readable_file: Callable[[str], bool]
    read_text_file: Callable[[str], str | None]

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


def _usage_err(message: str) -> RuntimeError:
    return RuntimeError(f"{message} (run --help for usage)")


def format_usage() -> str:
    """Return short CLI usage summary."""
    return (
        "usage:\n"
        "  just issue inspect <number>\n"
        "  just issue meta [--json]\n"
        "  just issue create --title <t> --type <Feature|Task|Bug> --label <l> [--label <l> ...] [--milestone <m>] --body-file <f> [--dry-run]\n"
        "  just issue edit <number> [--title <t>] [--body-file <f>] [--add-label <l> ...] [--remove-label <l> ...] [--milestone <m|none>] [--dry-run]\n"
        "  just issue comment <number> (--body <text> | --body-file <f>) [--dry-run]\n"
        "  just issue close <number> [--reason completed|not_planned] [--comment <text> | --comment-file <f>] [--dry-run]\n"
        "  just issue apply <manifest.json> [--dry-run]\n"
        "  just issue link-sub <parent> <child> [--dry-run]\n"
        "  just issue link-blocker <issue> <blocker> [--dry-run]\n"
        "\n"
        "apply manifest JSON schema:\n"
        '  { "issues": [ { key?, type, title, labels, body | bodyFile, parent?, blockedBy?, milestone? } ] }\n'
        "  required per entry: type (Feature|Task|Bug), title, labels (non-empty string[]), exactly one of body or bodyFile\n"
        '  optional per entry: key (string), parent (number|key), blockedBy ((number|key)[]), milestone (string, or "none")\n'
        "\n"
        "Behavior:\n"
        "  apply rejects unrecognized keys and creates Feature entries before children; milestone \"none\"\n"
        '  leaves new issues unmilestoned (edit --milestone none clears an existing milestone).\n'
        "  create runs gh issue create then patches native type (Feature|Task|Bug) via REST; edit, comment,\n"
        "  close, and link-* use gh api REST endpoints for gh 2.46.0 compatibility."
    )


def _assert_valid_title(title: str) -> None:
    if _DISALLOWED_TITLE_PREFIX.match(title):
        raise RuntimeError(
            f"invalid title prefix (omit bracketed and Conventional Commit prefixes): {title}"
        )


def _parse_issue_number(raw: str) -> int:
    if not wr.is_positive_int_string(raw):
        raise _usage_err(f"invalid issue number: {raw or '(missing)'}")
    return int(raw)


def _read_next(argv: list[str], index: int) -> str:
    if index + 1 >= len(argv):
        raise _usage_err(f"missing value for {argv[index]}")
    return argv[index + 1]


def _parse_text_or_file(
    argv: list[str], text_flag: str, file_flag: str
) -> dict[str, Any]:
    text = ""
    file_path = ""
    has_text = False
    has_file = False
    dry_run = False
    rest: list[str] = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg == text_flag:
            text = _read_next(argv, i)
            i += 1
            has_text = True
        elif arg == file_flag:
            file_path = _read_next(argv, i)
            i += 1
            has_file = True
        elif arg == "--dry-run":
            dry_run = True
        else:
            rest.append(arg)
        i += 1
    if has_text and has_file:
        raise RuntimeError(f"cannot pass both {text_flag} and {file_flag}")
    return {
        "text": text,
        "file": file_path,
        "has_text": has_text,
        "has_file": has_file,
        "dry_run": dry_run,
        "rest": rest,
    }


def _parse_trailing_dry_run(rest: list[str], command: str) -> bool:
    if not rest:
        return False
    if rest == ["--dry-run"]:
        return True
    raise _usage_err(f"unknown argument for {command}: {' '.join(rest)}")


def _parse_create_args(argv: list[str]) -> dict[str, Any]:
    title = ""
    issue_type = ""
    milestone = ""
    body_file = ""
    dry_run = False
    labels: list[str] = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg == "--title":
            title = argv[i + 1] if i + 1 < len(argv) else ""
            i += 1
        elif arg == "--type":
            issue_type = argv[i + 1] if i + 1 < len(argv) else ""
            i += 1
        elif arg == "--label":
            labels.append(argv[i + 1] if i + 1 < len(argv) else "")
            i += 1
        elif arg == "--milestone":
            milestone = argv[i + 1] if i + 1 < len(argv) else ""
            i += 1
        elif arg == "--body-file":
            body_file = argv[i + 1] if i + 1 < len(argv) else ""
            i += 1
        elif arg == "--dry-run":
            dry_run = True
        else:
            raise RuntimeError(format_usage())
        i += 1
    if not title or not issue_type or not body_file or not labels or any(not l for l in labels):
        raise RuntimeError(format_usage())
    if issue_type not in VALID_ISSUE_TYPES:
        raise RuntimeError(f"invalid --type: {issue_type} (expected Feature, Task, or Bug)")
    _assert_valid_title(title)
    return {
        "command": "create",
        "title": title,
        "issue_type": issue_type,
        "labels": labels,
        "milestone": milestone,
        "body_file": body_file,
        "dry_run": dry_run,
        "help": False,
    }


def _parse_edit_args(argv: list[str]) -> dict[str, Any]:
    issue_number = _parse_issue_number(argv[0] if argv else "")
    title: str | None = None
    body_file: str | None = None
    milestone: str | None = None
    dry_run = False
    add_labels: list[str] = []
    remove_labels: list[str] = []
    i = 1
    while i < len(argv):
        arg = argv[i]
        if arg == "--title":
            title = _read_next(argv, i)
            i += 1
        elif arg == "--body-file":
            body_file = _read_next(argv, i)
            i += 1
        elif arg == "--add-label":
            add_labels.append(_read_next(argv, i))
            i += 1
        elif arg == "--remove-label":
            remove_labels.append(_read_next(argv, i))
            i += 1
        elif arg == "--milestone":
            milestone = _read_next(argv, i)
            i += 1
        elif arg == "--dry-run":
            dry_run = True
        else:
            raise _usage_err(f"unknown flag for edit: {arg}")
        i += 1
    if title is None and body_file is None and milestone is None and not add_labels and not remove_labels:
        raise _usage_err(
            "edit requires at least one mutation flag (--title, --body-file, --add-label, --remove-label, or --milestone)"
        )
    if title is not None:
        if not title.strip():
            raise _usage_err("invalid --title: must be non-empty")
        _assert_valid_title(title)
    return {
        "command": "edit",
        "issue_number": issue_number,
        "title": title,
        "body_file": body_file,
        "add_labels": add_labels,
        "remove_labels": remove_labels,
        "milestone": milestone,
        "dry_run": dry_run,
        "help": False,
    }


def _parse_comment_args(argv: list[str]) -> dict[str, Any]:
    issue_number = _parse_issue_number(argv[0] if argv else "")
    parsed = _parse_text_or_file(argv[1:], "--body", "--body-file")
    if parsed["rest"]:
        raise _usage_err(f"unknown argument for comment: {' '.join(parsed['rest'])}")
    wr.assert_body_or_body_file(
        parsed["has_text"],
        parsed["has_file"],
        parsed["text"],
        lambda: "comment requires --body or --body-file (run --help for usage)",
    )
    return {
        "command": "comment",
        "issue_number": issue_number,
        "body": parsed["text"],
        "body_file": parsed["file"],
        "dry_run": parsed["dry_run"],
        "help": False,
    }


def _parse_close_args(argv: list[str]) -> dict[str, Any]:
    issue_number = _parse_issue_number(argv[0] if argv else "")
    parsed = _parse_text_or_file(argv[1:], "--comment", "--comment-file")
    if parsed["has_text"] and not parsed["text"].strip():
        raise _usage_err("invalid --comment: must be non-empty")
    reason = "completed"
    rest = parsed["rest"]
    i = 0
    while i < len(rest):
        arg = rest[i]
        if arg == "--reason":
            value = _read_next(rest, i)
            i += 1
            if value not in VALID_CLOSE_REASONS:
                raise RuntimeError(
                    f"invalid --reason: {value} (expected completed or not_planned)"
                )
            reason = value
        else:
            raise _usage_err(f"unknown flag for close: {arg}")
        i += 1
    return {
        "command": "close",
        "issue_number": issue_number,
        "reason": reason,
        "comment": parsed["text"],
        "comment_file": parsed["file"],
        "dry_run": parsed["dry_run"],
        "help": False,
    }


def _parse_link_pair(argv: list[str]) -> tuple[int, int, bool]:
    first = argv[0] if len(argv) > 0 else ""
    second = argv[1] if len(argv) > 1 else ""
    if not wr.is_positive_int_string(first) or not wr.is_positive_int_string(second):
        raise RuntimeError(format_usage())
    return int(first), int(second), _parse_trailing_dry_run(argv[2:], "link")


def parse_args(argv: list[str]) -> dict[str, Any]:
    """Parse CLI arguments for issue_helper."""
    cmd, rest, help_flag = wr.parse_subcommand_head(argv, format_usage)
    if help_flag:
        return {"command": "inspect", "issue_number": 0, "help": True}
    if cmd == "inspect":
        if not rest:
            raise _usage_err("missing issue number for inspect")
        if not wr.is_positive_int_string(rest[0]):
            raise _usage_err(f"invalid issue number: {rest[0]}")
        if len(rest) != 1:
            raise _usage_err(f"unexpected arguments for inspect: {' '.join(rest[1:])}")
        return {"command": "inspect", "issue_number": int(rest[0]), "help": False}
    if cmd == "meta":
        json_flag = False
        for arg in rest:
            if arg == "--json":
                json_flag = True
            else:
                raise _usage_err(f"unknown argument for meta: {arg}")
        return {"command": "meta", "json": json_flag, "help": False}
    if cmd == "create":
        return _parse_create_args(rest)
    if cmd == "edit":
        return _parse_edit_args(rest)
    if cmd == "comment":
        return _parse_comment_args(rest)
    if cmd == "close":
        return _parse_close_args(rest)
    if cmd == "apply":
        manifest = rest[0] if rest else ""
        if not manifest or manifest.startswith("-"):
            raise _usage_err(f"missing or invalid manifest path: {manifest or '(missing)'}")
        return {
            "command": "apply",
            "manifest_file": manifest,
            "dry_run": _parse_trailing_dry_run(rest[1:], "apply"),
            "help": False,
        }
    if cmd == "link-sub":
        parent, child, dry_run = _parse_link_pair(rest)
        return {"command": "link-sub", "parent": parent, "child": child, "dry_run": dry_run, "help": False}
    if cmd == "link-blocker":
        issue, blocker, dry_run = _parse_link_pair(rest)
        return {"command": "link-blocker", "issue": issue, "blocker": blocker, "dry_run": dry_run, "help": False}
    raise RuntimeError(format_usage())


def _parse_paginated_array(raw: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for line in re.split(r"\r?\n", raw):
        trimmed = line.strip()
        if not trimmed:
            continue
        parsed = json.loads(trimmed)
        if isinstance(parsed, list):
            items.extend(entry for entry in parsed if wr.is_record(entry))
        elif wr.is_record(parsed):
            items.append(parsed)
    return items


def _extract_comments(raw: Any) -> list[dict[str, str]]:
    if not isinstance(raw, list):
        return []
    out: list[dict[str, str]] = []
    for entry in raw:
        if not wr.is_record(entry) or not isinstance(entry.get("body"), str):
            continue
        author = entry.get("author")
        login = author["login"] if wr.is_record(author) and isinstance(author.get("login"), str) else "unknown"
        created = entry["createdAt"] if isinstance(entry.get("createdAt"), str) else ""
        out.append({"author": login, "createdAt": created, "body": entry["body"]})
    return out


def _parse_list_field(raw: Any, field: str) -> list[str]:
    if not isinstance(raw, list):
        return []
    return [entry[field] for entry in raw if wr.is_record(entry) and isinstance(entry.get(field), str)]


def fetch_issue_snapshot(
    runtime: wr.ExecLike, write_stderr: Callable[[str], object], issue_number: int
) -> tuple[dict[str, Any], bool]:
    """Fetch issue snapshot including comments, parent, sub-issues, and open blockers."""
    issue = wr.exec_gh_view_json(
        runtime, "issue", issue_number, "number,title,state,labels,assignees,url,body,comments"
    )
    if (
        not isinstance(issue.get("number"), int)
        or isinstance(issue.get("number"), bool)
        or not isinstance(issue.get("state"), str)
        or not isinstance(issue.get("title"), str)
        or not isinstance(issue.get("url"), str)
    ):
        raise TypeError("Unexpected JSON shape from gh issue view.")

    with ThreadPoolExecutor(max_workers=3) as pool:
        f_parent = pool.submit(runtime.exec, "gh", ["api", f"repos/{{owner}}/{{repo}}/issues/{issue_number}/parent"])
        f_subs = pool.submit(runtime.exec, "gh", ["api", "--paginate", f"repos/{{owner}}/{{repo}}/issues/{issue_number}/sub_issues"])
        f_block = pool.submit(runtime.exec, "gh", ["api", "--paginate", f"repos/{{owner}}/{{repo}}/issues/{issue_number}/dependencies/blocked_by"])
        parent_res = f_parent.result()
        subs_res = f_subs.result()
        blockers_res = f_block.result()

    failed = False
    parent: dict[str, Any] | None = None
    parent_available = True
    if parent_res.exit_code == 0:
        parsed_parent = json.loads(parent_res.stdout)
        if (
            wr.is_record(parsed_parent)
            and isinstance(parsed_parent.get("number"), int)
            and not isinstance(parsed_parent.get("number"), bool)
            and isinstance(parsed_parent.get("title"), str)
        ):
            parent = {"number": parsed_parent["number"], "title": parsed_parent["title"]}
    elif "HTTP 404" not in parent_res.stderr:
        if parent_res.stderr.strip():
            write_stderr(parent_res.stderr.strip())
        parent_available = False
        failed = True

    if subs_res.exit_code == 0:
        sub_issues: list[dict[str, Any]] | None = [
            {"number": s["number"], "state": s["state"], "title": s["title"]}
            for s in _parse_paginated_array(subs_res.stdout)
            if isinstance(s.get("number"), int)
            and not isinstance(s.get("number"), bool)
            and isinstance(s.get("state"), str)
            and isinstance(s.get("title"), str)
        ]
    else:
        sub_issues = None
        failed = True

    if blockers_res.exit_code == 0:
        open_blockers: list[dict[str, Any]] | None = wr.extract_open_blocker_summaries(
            _parse_paginated_array(blockers_res.stdout)
        )
    else:
        open_blockers = None
        failed = True

    return (
        {
            "number": issue["number"],
            "title": issue["title"],
            "state": issue["state"],
            "url": issue["url"],
            "labels": _parse_list_field(issue.get("labels"), "name"),
            "assignees": _parse_list_field(issue.get("assignees"), "login"),
            "body": issue["body"] if isinstance(issue.get("body"), str) else "",
            "comments": _extract_comments(issue.get("comments")),
            "parent": parent,
            "parentAvailable": parent_available,
            "subIssues": sub_issues,
            "openBlockers": open_blockers,
        },
        failed,
    )


def format_issue_snapshot_lines(snapshot: dict[str, Any]) -> list[str]:
    """Format an issue snapshot into readable lines."""
    if not snapshot["parentAvailable"]:
        parent_line = "Parent: (unavailable)"
    elif snapshot["parent"] is not None:
        parent_line = f"Parent: #{snapshot['parent']['number']} {snapshot['parent']['title']}"
    else:
        parent_line = "Parent: none"
    if snapshot["subIssues"] is None:
        sub_section = "Sub-issues:\n  (unavailable)"
    else:
        sub_body = "\n".join(
            f"  - #{s['number']} [{s['state']}] {s['title']}" for s in snapshot["subIssues"]
        )
        sub_section = f"Sub-issues:\n{sub_body or '  (none)'}"
    if snapshot["openBlockers"] is None:
        blocker_section = "Open blockers:\n  (unavailable)"
    else:
        b_body = "\n".join(
            f"  - #{b['number']} {b['title']}" for b in snapshot["openBlockers"]
        )
        blocker_section = f"Open blockers:\n{b_body or '  (none)'}"
    if not snapshot["comments"]:
        comment_lines = "  (none)"
    else:
        comment_lines = "\n".join(
            f"  - @{c['author']} ({c['createdAt']}):\n    {c['body'].replace(chr(10), chr(10) + '    ')}"
            for c in snapshot["comments"]
        )
    return [
        f"Issue #{snapshot['number']} [{snapshot['state']}] {snapshot['title']}",
        f"URL: {snapshot['url']}",
        f"Labels: {', '.join(snapshot['labels'])}",
        f"Assignees: {', '.join(snapshot['assignees'])}",
        parent_line,
        sub_section,
        blocker_section,
        f"Body:\n{snapshot['body'] or '(empty)'}",
        f"Comments ({len(snapshot['comments'])}):\n{comment_lines}",
    ]


def _resolve_milestone_number(runtime: IssueHelperRuntime, milestone: str) -> int | None:
    if not milestone or milestone.lower() == "none":
        return None
    if wr.is_positive_int_string(milestone):
        return int(milestone)
    raw = wr.exec_or_throw(
        runtime,
        "gh",
        ["api", "--paginate", "repos/{owner}/{repo}/milestones?state=open&per_page=100"],
        "list open milestones",
    )
    target = milestone.lower()
    for m in _parse_paginated_array(raw):
        if (
            isinstance(m.get("number"), int)
            and not isinstance(m.get("number"), bool)
            and isinstance(m.get("title"), str)
            and m["title"].lower() == target
        ):
            return m["number"]
    raise RuntimeError(f"milestone not found: {milestone}")


def _post_issue_comment(
    runtime: IssueHelperRuntime, issue_number: int, body: str, body_file: str, dry_run: bool
) -> int:
    if body_file:
        content = runtime.read_text_file(body_file)
        if content is None:
            runtime.write_stderr(f"unreadable body file: {body_file}")
            return 1
        if not content.strip():
            runtime.write_stderr(f"invalid body file: {body_file} is empty (run --help for usage)")
            return 2
    args = [
        "api",
        "--method",
        "POST",
        f"repos/{{owner}}/{{repo}}/issues/{issue_number}/comments",
        *(["-F", f"body=@{body_file}"] if body_file else ["-f", f"body={body}"]),
    ]
    if dry_run:
        runtime.write_stdout(f"[dry-run] gh {' '.join(args)}")
        return 0
    raw = wr.exec_or_throw(runtime, "gh", args, f"comment on #{issue_number}")
    parsed = wr.parse_json_record(raw) if raw.strip() else None
    url = parsed.get("html_url") if parsed and isinstance(parsed.get("html_url"), str) else ""
    runtime.write_stdout(f"Commented on #{issue_number}: {url}" if url else f"Commented on #{issue_number}")
    return 0


def _assert_allowed_keys(record: dict[str, Any], allowed: frozenset[str], context: str) -> None:
    unknown = [k for k in record if k not in allowed]
    if unknown:
        raise RuntimeError(
            f"{context}: unrecognized field(s) {', '.join(unknown)} (expected: {', '.join(sorted(allowed))})"
        )


def _parse_issue_ref(value: Any, field: str) -> int | str:
    if isinstance(value, int) and not isinstance(value, bool) and value >= 1:
        return value
    if isinstance(value, str) and value.strip():
        return value.strip()
    raise RuntimeError(f"invalid manifest {field}: expected positive integer or non-empty key")


def _parse_manifest(runtime: IssueHelperRuntime, manifest_file: str) -> list[dict[str, Any]]:
    raw_text = runtime.read_text_file(manifest_file)
    if raw_text is None:
        raise RuntimeError(f"unreadable manifest: {manifest_file}")
    try:
        parsed = wr.parse_json_record(raw_text)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"invalid JSON in manifest {manifest_file}: {exc}") from exc
    if not parsed:
        raise RuntimeError("manifest must contain a non-empty issues array")
    _assert_allowed_keys(parsed, MANIFEST_TOP_LEVEL_KEYS, "invalid manifest")
    issues_raw = parsed.get("issues")
    if not isinstance(issues_raw, list) or not issues_raw:
        raise RuntimeError("manifest must contain a non-empty issues array")
    entries: list[dict[str, Any]] = []
    keys: set[str] = set()
    for idx, raw in enumerate(issues_raw):
        if not wr.is_record(raw):
            raise RuntimeError(f"invalid manifest entry at index {idx}")
        _assert_allowed_keys(raw, MANIFEST_ENTRY_KEYS, f"invalid manifest entry at index {idx}")
        title = raw["title"].strip() if isinstance(raw.get("title"), str) else ""
        issue_type = raw["type"] if isinstance(raw.get("type"), str) else ""
        if not title or issue_type not in VALID_ISSUE_TYPES:
            raise RuntimeError(f"invalid manifest entry {idx}: title and valid type are required")
        _assert_valid_title(title)
        raw_labels = raw.get("labels")
        if not isinstance(raw_labels, list) or not raw_labels or any(not isinstance(l, str) or not l.strip() for l in raw_labels):
            raise RuntimeError(
                f'invalid manifest entry "{title}": labels must be a non-empty array of non-empty strings'
            )
        if "body" in raw and not isinstance(raw["body"], str):
            raise RuntimeError(f'invalid manifest entry "{title}": body must be a string')
        if "bodyFile" in raw and not isinstance(raw["bodyFile"], str):
            raise RuntimeError(f'invalid manifest entry "{title}": bodyFile must be a string')
        body = raw.get("body")
        body_file = raw.get("bodyFile")
        if (body is None) == (body_file is None):
            raise RuntimeError(f'invalid manifest entry "{title}": specify exactly one of body or bodyFile')
        if body_file and not runtime.is_readable_file(body_file):
            raise RuntimeError(f"unreadable body file: {body_file}")
        key: str | None = None
        if "key" in raw:
            raw_key = raw["key"]
            if not isinstance(raw_key, str) or not raw_key.strip():
                raise RuntimeError(f'invalid manifest entry "{title}": key must be a non-empty string')
            key = raw_key.strip()
        if key:
            if key in keys:
                raise RuntimeError(f"duplicate key in manifest: {key}")
            keys.add(key)
        milestone = raw["milestone"].strip() if isinstance(raw.get("milestone"), str) and raw["milestone"].strip() else None
        parent = _parse_issue_ref(raw["parent"], "parent") if "parent" in raw else None
        if "blockedBy" in raw and not isinstance(raw["blockedBy"], list):
            raise RuntimeError(f'invalid manifest entry "{title}": blockedBy must be an array of issue numbers or keys')
        blocked_by = [_parse_issue_ref(b, "blockedBy") for b in raw.get("blockedBy", [])]
        entries.append(
            {
                "key": key,
                "title": title,
                "issue_type": issue_type,
                "labels": [l.strip() for l in raw_labels],
                "milestone": milestone,
                "body": body,
                "body_file": body_file,
                "parent": parent,
                "blocked_by": blocked_by,
            }
        )
    for entry in entries:
        if isinstance(entry["parent"], str) and entry["parent"] not in keys:
            raise RuntimeError(f"unknown parent key in manifest: {entry['parent']}")
        for blocker in entry["blocked_by"]:
            if isinstance(blocker, str) and blocker not in keys:
                raise RuntimeError(f"unknown blockedBy key in manifest: {blocker}")
    return [e for e in entries if e["issue_type"] == "Feature"] + [e for e in entries if e["issue_type"] != "Feature"]


def _resolve_manifest_target(
    runtime: IssueHelperRuntime, ref: int | str, created_by_key: dict[str, tuple[int, str]]
) -> tuple[int, str]:
    if isinstance(ref, str):
        found = created_by_key.get(ref)
        if not found:
            raise RuntimeError(f"missing created issue for key: {ref}")
        return found
    db_id = wr.exec_or_throw(
        runtime, "gh", ["api", f"repos/{{owner}}/{{repo}}/issues/{ref}", "--jq", ".id"], f"resolve db id for #{ref}"
    ).strip()
    return ref, db_id


def _run_inspect(runtime: IssueHelperRuntime, issue_number: int) -> int:
    pr_res = runtime.exec("gh", ["pr", "view", str(issue_number), "--json", "number,title,state,url"])
    if pr_res.exit_code == 0:
        pr = wr.parse_json_record(pr_res.stdout)
        if (
            pr
            and isinstance(pr.get("number"), int)
            and isinstance(pr.get("state"), str)
            and isinstance(pr.get("title"), str)
            and isinstance(pr.get("url"), str)
        ):
            runtime.write_stdout(f"PR #{pr['number']} [{pr['state']}] {pr['title']}")
            runtime.write_stdout(f"URL: {pr['url']}")
            return 0
    snapshot, failed = fetch_issue_snapshot(runtime, runtime.write_stderr, issue_number)
    for line in format_issue_snapshot_lines(snapshot):
        runtime.write_stdout(line)
    return 1 if failed else 0


def _run_meta(runtime: IssueHelperRuntime, json_output: bool) -> int:
    labels_raw = wr.exec_or_throw(runtime, "gh", ["api", "--paginate", "repos/{owner}/{repo}/labels?per_page=100"], "list labels")
    milestones_raw = wr.exec_or_throw(
        runtime, "gh", ["api", "--paginate", "repos/{owner}/{repo}/milestones?state=open&per_page=100"], "list open milestones"
    )
    labels = [
        {
            "name": l["name"],
            "color": l["color"] if isinstance(l.get("color"), str) else "",
            "description": l["description"] if isinstance(l.get("description"), str) else "",
        }
        for l in _parse_paginated_array(labels_raw)
        if isinstance(l.get("name"), str)
    ]
    milestones = [
        {
            "number": m["number"],
            "title": m["title"],
            "state": m["state"] if isinstance(m.get("state"), str) else "open",
            "dueOn": m["due_on"] if isinstance(m.get("due_on"), str) else None,
            "description": m["description"] if isinstance(m.get("description"), str) else "",
        }
        for m in _parse_paginated_array(milestones_raw)
        if isinstance(m.get("number"), int) and not isinstance(m.get("number"), bool) and isinstance(m.get("title"), str)
    ]
    if json_output:
        runtime.write_stdout(json.dumps({"labels": labels, "milestones": milestones}, indent=2))
        return 0
    label_lines = "\n".join(
        f"  - {l['name']}{': ' + l['description'] if l['description'] else ''}" for l in labels
    ) or "  (none)"
    ms_lines = "\n".join(
        f"  - #{m['number']} {m['title']}{' (due ' + m['dueOn'] + ')' if m['dueOn'] else ''}" for m in milestones
    ) or "  (none)"
    runtime.write_stdout(f"Labels ({len(labels)}):\n{label_lines}")
    runtime.write_stdout(f"Open milestones ({len(milestones)}):\n{ms_lines}")
    return 0


def _run_create(runtime: IssueHelperRuntime, opts: dict[str, Any]) -> int:
    if not runtime.is_readable_file(opts["body_file"]):
        runtime.write_stderr(f"unreadable body file: {opts['body_file']}")
        return 1
    args = ["issue", "create", "--title", opts["title"], "--body-file", opts["body_file"]]
    for lbl in opts["labels"]:
        args.extend(["--label", lbl])
    resolved_ms: int | None = None
    if opts["milestone"]:
        resolved_ms = _resolve_milestone_number(runtime, opts["milestone"])
        if resolved_ms is not None:
            args.extend(["--milestone", opts["milestone"]])
    if opts["dry_run"]:
        if opts["milestone"]:
            runtime.write_stdout(
                f"[dry-run] milestone: {'none (cleared)' if resolved_ms is None else '#' + str(resolved_ms)}"
            )
        runtime.write_stdout(f"[dry-run] gh {' '.join(args)}")
        runtime.write_stdout(
            f"[dry-run] gh api --method PATCH repos/{{owner}}/{{repo}}/issues/<new-number> -f type={opts['issue_type']}"
        )
        return 0
    url = wr.exec_or_throw(runtime, "gh", args, "gh issue create").strip()
    new_num = url.rsplit("/", 1)[-1]
    runtime.write_stdout(f"Created #{new_num}: {url}")
    patch_res = runtime.exec(
        "gh", ["api", "--method", "PATCH", f"repos/{{owner}}/{{repo}}/issues/{new_num}", "-f", f"type={opts['issue_type']}"]
    )
    if patch_res.exit_code != 0:
        runtime.write_stderr(
            f"failed to set native type={opts['issue_type']} on #{new_num}; do not re-run create; "
            f"run: gh api --method PATCH repos/{{owner}}/{{repo}}/issues/{new_num} -f type={opts['issue_type']}"
        )
        return 1
    runtime.write_stdout(f"Set type={opts['issue_type']} on #{new_num}")
    return 0


def _run_edit(runtime: IssueHelperRuntime, opts: dict[str, Any]) -> int:
    if opts["body_file"] and not runtime.is_readable_file(opts["body_file"]):
        runtime.write_stderr(f"unreadable body file: {opts['body_file']}")
        return 1
    issue_num = opts["issue_number"]
    if opts["title"] is not None or opts["body_file"] is not None or opts["milestone"] is not None:
        patch_args = ["api", "--method", "PATCH", f"repos/{{owner}}/{{repo}}/issues/{issue_num}"]
        if opts["title"] is not None:
            patch_args.extend(["-f", f"title={opts['title']}"])
        if opts["body_file"] is not None:
            patch_args.extend(["-F", f"body=@{opts['body_file']}"])
        if opts["milestone"] is not None:
            ms_val = _resolve_milestone_number(runtime, opts["milestone"])
            patch_args.extend(["-F", f"milestone={'null' if ms_val is None else ms_val}"])
        if opts["dry_run"]:
            runtime.write_stdout(f"[dry-run] gh {' '.join(patch_args)}")
        else:
            wr.exec_or_throw(runtime, "gh", patch_args, f"edit issue #{issue_num}")
    if opts["add_labels"]:
        add_args = ["api", "--method", "POST", f"repos/{{owner}}/{{repo}}/issues/{issue_num}/labels"]
        for lbl in opts["add_labels"]:
            add_args.extend(["-f", f"labels[]={lbl}"])
        if opts["dry_run"]:
            runtime.write_stdout(f"[dry-run] gh {' '.join(add_args)}")
        else:
            wr.exec_or_throw(runtime, "gh", add_args, f"add labels on #{issue_num}")
    for lbl in opts["remove_labels"]:
        del_args = ["api", "--method", "DELETE", f"repos/{{owner}}/{{repo}}/issues/{issue_num}/labels/{quote(lbl, safe='')}"]
        if opts["dry_run"]:
            runtime.write_stdout(f"[dry-run] gh {' '.join(del_args)}")
        else:
            wr.exec_or_throw(runtime, "gh", del_args, f"remove label {lbl} from #{issue_num}")
    if not opts["dry_run"]:
        runtime.write_stdout(f"Updated #{issue_num}")
    return 0


def _run_close(runtime: IssueHelperRuntime, opts: dict[str, Any]) -> int:
    if opts["comment"] or opts["comment_file"]:
        code = _post_issue_comment(runtime, opts["issue_number"], opts["comment"], opts["comment_file"], opts["dry_run"])
        if code != 0:
            return code
    args = [
        "api",
        "--method",
        "PATCH",
        f"repos/{{owner}}/{{repo}}/issues/{opts['issue_number']}",
        "-f",
        "state=closed",
        "-f",
        f"state_reason={opts['reason']}",
    ]
    if opts["dry_run"]:
        runtime.write_stdout(f"[dry-run] gh {' '.join(args)}")
        return 0
    wr.exec_or_throw(runtime, "gh", args, f"close issue #{opts['issue_number']}")
    runtime.write_stdout(f"Closed #{opts['issue_number']} (reason={opts['reason']})")
    return 0


def _run_apply(runtime: IssueHelperRuntime, opts: dict[str, Any]) -> int:
    ordered = _parse_manifest(runtime, opts["manifest_file"])
    if opts["dry_run"]:
        for entry in ordered:
            ms_tag = f" milestone={entry['milestone']}" if entry["milestone"] else ""
            runtime.write_stdout(
                f'[dry-run] create {entry["issue_type"]} "{entry["title"]}" labels={",".join(entry["labels"])}{ms_tag}'
            )
        for entry in ordered:
            if entry["parent"] is not None:
                runtime.write_stdout(
                    f"[dry-run] link sub_issues parent={entry['parent']} child={entry['key'] or entry['title']}"
                )
            for blocker in entry["blocked_by"]:
                runtime.write_stdout(
                    f"[dry-run] link blocked_by issue={entry['key'] or entry['title']} blocker={blocker}"
                )
        return 0

    ms_cache: dict[str, int | None] = {}
    for entry in ordered:
        ms = entry["milestone"]
        if ms and ms not in ms_cache:
            ms_cache[ms] = _resolve_milestone_number(runtime, ms)

    created_records: list[tuple[dict[str, Any], int, str]] = []
    created_by_key: dict[str, tuple[int, str]] = {}
    for entry in ordered:
        args = [
            "api",
            "--method",
            "POST",
            "repos/{owner}/{repo}/issues",
            "-f",
            f"title={entry['title']}",
            *(["-F", f"body=@{entry['body_file']}"] if entry["body_file"] else ["-f", f"body={entry['body']}"]),
        ]
        for lbl in entry["labels"]:
            args.extend(["-f", f"labels[]={lbl}"])
        ms_num = ms_cache.get(entry["milestone"]) if entry["milestone"] else None
        if ms_num is not None:
            args.extend(["-F", f"milestone={ms_num}"])
        raw = wr.exec_or_throw(runtime, "gh", args, f'create "{entry["title"]}"')
        created = wr.parse_json_record(raw)
        if not created or not isinstance(created.get("number"), int) or not isinstance(created.get("id"), int):
            raise RuntimeError(f'unexpected JSON from issue create for "{entry["title"]}"')
        wr.exec_or_throw(
            runtime,
            "gh",
            ["api", "--method", "PATCH", f"repos/{{owner}}/{{repo}}/issues/{created['number']}", "-f", f"type={entry['issue_type']}"],
            f"set type={entry['issue_type']} on #{created['number']}",
        )
        url = created["html_url"] if isinstance(created.get("html_url"), str) else ""
        runtime.write_stdout(f"Created #{created['number']} [{entry['issue_type']}]: {url}")
        rec = (entry, created["number"], str(created["id"]))
        created_records.append(rec)
        if entry["key"]:
            created_by_key[entry["key"]] = (created["number"], str(created["id"]))

    for entry, num, db_id in created_records:
        if entry["parent"] is not None:
            parent_num, _ = _resolve_manifest_target(runtime, entry["parent"], created_by_key)
            wr.exec_or_throw(
                runtime,
                "gh",
                ["api", "--method", "POST", f"repos/{{owner}}/{{repo}}/issues/{parent_num}/sub_issues", "-F", f"sub_issue_id={db_id}"],
                f"link #{num} as sub-issue of #{parent_num}",
            )
            runtime.write_stdout(f"Linked #{num} as sub-issue of #{parent_num}")
        for blocker_ref in entry["blocked_by"]:
            blocker_num, blocker_id = _resolve_manifest_target(runtime, blocker_ref, created_by_key)
            wr.exec_or_throw(
                runtime,
                "gh",
                ["api", "--method", "POST", f"repos/{{owner}}/{{repo}}/issues/{num}/dependencies/blocked_by", "-F", f"issue_id={blocker_id}"],
                f"link #{num} as blocked by #{blocker_num}",
            )
            runtime.write_stdout(f"Linked #{num} as blocked by #{blocker_num}")
    return 0


def _link_relation(
    runtime: IssueHelperRuntime,
    *,
    target_issue: int,
    linked_issue: int,
    suffix: str,
    payload_field: str,
    success_message: str,
    dry_run: bool,
) -> int:
    if dry_run:
        runtime.write_stdout(
            f"[dry-run] resolve db id for #{linked_issue} and POST repos/{{owner}}/{{repo}}/issues/{target_issue}/{suffix}"
        )
        return 0
    db_id = wr.exec_or_throw(
        runtime, "gh", ["api", f"repos/{{owner}}/{{repo}}/issues/{linked_issue}", "--jq", ".id"], f"resolve db id for #{linked_issue}"
    ).strip()
    wr.exec_or_throw(
        runtime,
        "gh",
        ["api", "--method", "POST", f"repos/{{owner}}/{{repo}}/issues/{target_issue}/{suffix}", "-F", f"{payload_field}={db_id}"],
        f"link #{linked_issue} to #{target_issue}",
    )
    runtime.write_stdout(success_message)
    return 0


def run_issue_helper_cli(argv: list[str], runtime: IssueHelperRuntime) -> int:
    """Run the issue_helper CLI workflow."""
    def _dispatch(opts: dict[str, Any]) -> int:
        cmd = opts["command"]
        if cmd == "inspect":
            return _run_inspect(runtime, opts["issue_number"])
        if cmd == "meta":
            return _run_meta(runtime, opts["json"])
        if cmd == "create":
            return _run_create(runtime, opts)
        if cmd == "edit":
            return _run_edit(runtime, opts)
        if cmd == "comment":
            return _post_issue_comment(runtime, opts["issue_number"], opts["body"], opts["body_file"], opts["dry_run"])
        if cmd == "close":
            return _run_close(runtime, opts)
        if cmd == "apply":
            return _run_apply(runtime, opts)
        if cmd == "link-sub":
            return _link_relation(
                runtime,
                target_issue=opts["parent"],
                linked_issue=opts["child"],
                suffix="sub_issues",
                payload_field="sub_issue_id",
                success_message=f"Linked #{opts['child']} as sub-issue of #{opts['parent']}",
                dry_run=opts["dry_run"],
            )
        return _link_relation(
            runtime,
            target_issue=opts["issue"],
            linked_issue=opts["blocker"],
            suffix="dependencies/blocked_by",
            payload_field="issue_id",
            success_message=f"Linked #{opts['issue']} as blocked by #{opts['blocker']}",
            dry_run=opts["dry_run"],
        )

    return wr.run_workflow_cli(
        argv,
        runtime.write_stdout,
        runtime.write_stderr,
        parse_args,
        format_usage,
        _dispatch,
        catch_execution_errors=True,
    )


def create_default_runtime(env: dict[str, str | None] | None = None) -> IssueHelperRuntime:
    """Build the default runtime for issue_helper."""
    return IssueHelperRuntime(
        base=wr.create_base_workflow_runtime(env),
        is_readable_file=lambda p: os.access(p, os.R_OK),
        read_text_file=wr.read_optional_text_file,
    )


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(
        wr.run_workflow_cli_main(True, run_issue_helper_cli, create_default_runtime) or 0
    )
