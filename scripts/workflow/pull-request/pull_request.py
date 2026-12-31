"""End-to-end PR context, create, update, stack-ready, and wait workflow CLI."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_WORKFLOW_DIR = Path(__file__).resolve().parent.parent
for _sub in ("workflow-runtime", "issue-helper", "pr-wait", "project-status"):
    _p = str(_WORKFLOW_DIR / _sub)
    if _p not in sys.path:  # pragma: no cover
        sys.path.insert(0, _p)

import issue_helper as ih
import pr_wait as pw
import project_status as ps
import workflow_runtime as wr

_VALIDATOR_MJS = _WORKFLOW_DIR / "pr-title-validator" / "pr-title-validator.mjs"
_DIGITS_RE = re.compile(r"^\d+$")
_ISSUE_REF_KEYWORD_RE = re.compile(
    r"\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|part\s+of)\s+#([1-9]\d*)\b", re.IGNORECASE
)
_BRANCH_ISSUE_PREFIX_RE = re.compile(r"^([1-9]\d*)-")

RELEASE_TYPES = frozenset({"feat", "fix", "perf", "revert"})
CODERABBIT_BUILTIN_EXCLUDES = (
    "*.lock",
    "**/*.lock",
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "**/dist/**",
    "**/.next/**",
    "**/*.min.js",
    "**/*.min.css",
    "**/*.map",
)
CODERABBIT_MAX_SELECTED_FILES = 100
GITHUB_UI_MAX_FILES = 300
GITHUB_UI_MAX_LINES = 20_000


@dataclass
class PullRequestRuntime:
    """IO and filesystem runtime for pull_request."""

    base: wr.WorkflowIoRuntime
    file_exists: Callable[[str], bool]
    read_text: Callable[[str], str]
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


def create_default_runtime(env: dict[str, str | None] | None = None) -> PullRequestRuntime:
    """Build the default runtime for pull_request."""
    base = wr.create_base_workflow_runtime(env)

    def _exec(
        cmd: str, args: list[str], opts: wr.WorkflowCommandOptions | None = None
    ) -> wr.WorkflowCommandResult:
        merged_env: dict[str, str | None] = {"GH_STACK_NO_UPDATE_NOTIFIER": "1"}
        if opts is not None and opts.env:
            merged_env.update(opts.env)
        next_opts = wr.WorkflowCommandOptions(
            cwd=opts.cwd if opts is not None else None,
            env=merged_env,
            timeout_ms=opts.timeout_ms if opts is not None else None,
        )
        return base.exec(cmd, args, next_opts)

    wrapped = wr.WorkflowIoRuntime(
        exec_fn=_exec,
        write_stdout=base.write_stdout,
        write_stderr=base.write_stderr,
        home_dir=base.home_dir,
        is_stderr_tty=base.is_stderr_tty,
    )
    return PullRequestRuntime(
        base=wrapped,
        file_exists=os.path.exists,
        read_text=lambda p: Path(p).read_text(encoding="utf-8"),
    )


def format_usage() -> str:
    """Return short CLI usage summary."""
    return (
        "Usage: just pr <subcommand> [options]\n"
        "\n"
        "Subcommands:\n"
        "  create [--mode single|stack] [--base <ref>] [--title <t>] [--body-file <f>] [--labels <csv>]\n"
        "         [--layer <branch>|<title>|<body-file>[|<labels-csv>]]... [--issue <n>]\n"
        "         [--no-project] [--no-atomic] [--dry-run]\n"
        "         (--layer labels-csv is optional; --issue auto-detects from body closes/fixes/resolves/part of #N or <n>- branch prefix)\n"
        "  context [--base <ref>] [--issue <n>] [--json]\n"
        "          (warns above CodeRabbit 100-selected-file limit and GitHub UI 300-file / 20,000-line limits)\n"
        "  update <pr-number> [--title <t>] [--body-file <f>] [--labels <csv>] [--assign-self] [--dry-run]\n"
        "  stack-ready [pr-or-stack]\n"
        "  wait [pr-number] [--timeout <sec>] [--interval <sec>] [--settle <sec>] [--comment-wait <sec>]\n"
        "       Exits 0 (green or awaiting-human), 1 (failed), 3 (timed out), or 143 (interrupted).\n"
        "       Defaults: timeout 1800s, settle 10s, interval 15s, comment-wait 120s, 10s confirmation poll.\n"
        "       Retries transient GitHub HTTP 502/503/504 errors with 1s/2s/4s backoff.\n"
        "       When only human-gated pending checks remain after 2 stable polls, still runs comment-wait,\n"
        "       emits Warnings: and Next action:, prints Awaiting human action: URLs, and exits 0.\n"
        "       Confirms awaiting-reviewer threads on non-PR-author THUMBS_UP/ROCKET/HOORAY/HEART reactions\n"
        "       (EYES and self-reactions do not confirm) and tags outdated threads with [outdated].\n"
        "\n"
        "Flags:\n"
        "  -h, --help   Show this help message"
    )


def _split_csv(raw: str) -> list[str]:
    return [item.strip() for item in raw.split(",") if item.strip()]


def _parse_layer_spec(raw: str) -> dict[str, Any]:
    parts = raw.split("|")
    if len(parts) < 3 or len(parts) > 4:
        raise RuntimeError(
            f'Invalid --layer "{raw}". Expected "<branch>|<title>|<body-file>[|<labels-csv>]".'
        )
    branch = parts[0].strip()
    title = parts[1].strip()
    body_file = parts[2].strip()
    labels = _split_csv(parts[3]) if len(parts) == 4 else []
    if not branch or not title or not body_file:
        raise RuntimeError(
            f'Invalid --layer "{raw}". Branch, title, and body-file are required.'
        )
    return {"branch": branch, "title": title, "body_file": body_file, "labels": labels}


def _parse_positive_int(raw: str, label: str) -> int:
    if not _DIGITS_RE.match(raw) or int(raw) <= 0:
        raise RuntimeError(f'Invalid {label}: "{raw}". Expected a positive integer.')
    return int(raw)


def _parse_non_negative_int(raw: str, label: str) -> int:
    if not _DIGITS_RE.match(raw):
        raise RuntimeError(f'Invalid {label}: "{raw}". Expected a non-negative integer.')
    return int(raw)


def _parse_flags(
    args: list[str],
    value_flags: dict[str, Callable[[str], None]],
    bool_flags: dict[str, Callable[[], None]],
    subcommand: str,
) -> None:
    i = 0
    while i < len(args):
        arg = args[i]
        if arg in value_flags:
            val = args[i + 1] if i + 1 < len(args) else None
            if val is None or (val.startswith("-") and not re.match(r"^-\d+$", val)):
                raise RuntimeError(f"Missing value for {arg}.")
            value_flags[arg](val)
            i += 2
            continue
        if arg in bool_flags:
            bool_flags[arg]()
            i += 1
            continue
        raise RuntimeError(f"Unknown {subcommand} option: {arg}")


def _parse_create_args(args: list[str]) -> dict[str, Any]:
    state: dict[str, Any] = {
        "command": "create",
        "help": False,
        "mode": "single",
        "base": "main",
        "title": None,
        "body_file": None,
        "labels": [],
        "layers": [],
        "issue": None,
        "no_project": False,
        "no_atomic": False,
        "dry_run": False,
    }

    def set_mode(v: str) -> None:
        if v not in ("single", "stack"):
            raise RuntimeError(f'Invalid --mode "{v}". Expected "single" or "stack".')
        state["mode"] = v

    _parse_flags(
        args,
        {
            "--mode": set_mode,
            "--base": lambda v: state.__setitem__("base", v),
            "--title": lambda v: state.__setitem__("title", v),
            "--body-file": lambda v: state.__setitem__("body_file", v),
            "--labels": lambda v: state["labels"].extend(_split_csv(v)),
            "--layer": lambda v: state["layers"].append(_parse_layer_spec(v)),
            "--issue": lambda v: state.__setitem__("issue", _parse_positive_int(v, "issue number")),
        },
        {
            "--no-project": lambda: state.__setitem__("no_project", True),
            "--no-atomic": lambda: state.__setitem__("no_atomic", True),
            "--dry-run": lambda: state.__setitem__("dry_run", True),
        },
        "create",
    )
    if state["mode"] == "single" and (not state["title"] or not state["body_file"]):
        raise RuntimeError("create --mode single requires --title and --body-file.")
    if state["mode"] == "stack" and len(state["layers"]) < 2:
        raise RuntimeError("create --mode stack requires at least two --layer specifications.")
    return state


def _parse_context_args(args: list[str]) -> dict[str, Any]:
    state: dict[str, Any] = {"command": "context", "help": False, "base": "main", "issue": None, "json": False}
    _parse_flags(
        args,
        {
            "--base": lambda v: state.__setitem__("base", v),
            "--issue": lambda v: state.__setitem__("issue", _parse_positive_int(v, "issue number")),
        },
        {"--json": lambda: state.__setitem__("json", True)},
        "context",
    )
    return state


def _parse_update_args(args: list[str]) -> dict[str, Any]:
    if not args:
        raise RuntimeError("update requires <pr-number>.")
    state: dict[str, Any] = {
        "command": "update",
        "help": False,
        "pr_number": _parse_positive_int(args[0], "PR number"),
        "title": None,
        "body_file": None,
        "labels": [],
        "assign_self": False,
        "dry_run": False,
    }
    _parse_flags(
        args[1:],
        {
            "--title": lambda v: state.__setitem__("title", v),
            "--body-file": lambda v: state.__setitem__("body_file", v),
            "--labels": lambda v: state["labels"].extend(_split_csv(v)),
        },
        {
            "--assign-self": lambda: state.__setitem__("assign_self", True),
            "--dry-run": lambda: state.__setitem__("dry_run", True),
        },
        "update",
    )
    if not state["title"] and not state["body_file"] and not state["labels"] and not state["assign_self"]:
        raise RuntimeError(
            "update requires at least one of --title, --body-file, --labels, or --assign-self."
        )
    return state


def _parse_wait_args(args: list[str]) -> dict[str, Any]:
    pr_number: int | None = None
    flag_start = 0
    if args and not args[0].startswith("-"):
        pr_number = _parse_positive_int(args[0], "PR number")
        flag_start = 1
    state: dict[str, Any] = {
        "command": "wait",
        "help": False,
        "pr_number": pr_number,
        "timeout_sec": 1800,
        "interval_sec": 15,
        "settle_sec": 10,
        "comment_wait_sec": 120,
    }
    _parse_flags(
        args[flag_start:],
        {
            "--timeout": lambda v: state.__setitem__("timeout_sec", _parse_positive_int(v, "--timeout")),
            "--interval": lambda v: state.__setitem__("interval_sec", _parse_positive_int(v, "--interval")),
            "--settle": lambda v: state.__setitem__("settle_sec", _parse_non_negative_int(v, "--settle")),
            "--comment-wait": lambda v: state.__setitem__("comment_wait_sec", _parse_non_negative_int(v, "--comment-wait")),
        },
        {},
        "wait",
    )
    return state


def parse_args(argv: list[str]) -> dict[str, Any]:
    """Parse CLI arguments for pull_request."""
    if not argv:
        raise RuntimeError(format_usage())
    subcommand = argv[0]
    if subcommand in ("-h", "--help"):
        return {"command": "help", "help": True}
    rest = argv[1:]
    if subcommand not in ("create", "context", "update", "stack-ready", "wait"):
        raise RuntimeError(f'Unknown subcommand "{subcommand}". Run with --help for usage.')
    if "-h" in rest or "--help" in rest:
        return {"command": "help", "help": True}
    if subcommand == "create":
        return _parse_create_args(rest)
    if subcommand == "context":
        return _parse_context_args(rest)
    if subcommand == "update":
        return _parse_update_args(rest)
    if subcommand == "stack-ready":
        if len(rest) > 1:
            raise RuntimeError("stack-ready accepts at most one [pr-or-stack] argument.")
        target = _parse_positive_int(rest[0], "pr-or-stack") if rest else None
        return {"command": "stack-ready", "help": False, "target": target}
    return _parse_wait_args(rest)


def are_all_paths_non_runtime(
    paths: list[str],
    *,
    pr_config: wr.PullRequestConfig | None = None,
) -> bool:
    """Return True when every changed path is non-runtime per release-safety rules."""
    if not paths:
        return False
    cfg = wr.load_workflow_config().pull_request if pr_config is None else pr_config
    return all(
        p in cfg.non_runtime_exact
        or any(p.startswith(prefix) for prefix in cfg.non_runtime_prefixes)
        for p in paths
    )


def _call_shared_title_validators(
    items: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    js = (
        "import { validatePrTitleHeader } from "
        f"{json.dumps(_VALIDATOR_MJS.as_uri())};"
        "const items = JSON.parse(process.argv[1]);"
        "console.log(JSON.stringify(items.map((i) => validatePrTitleHeader(i.title, i.opts))));"
    )
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", js, json.dumps(items)],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


def validate_pr_titles(
    items: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Validate a batch of PR titles via one Node ESM validator invocation."""
    payloads = []
    for item in items:
        opts: dict[str, Any] = {}
        if item.get("prNumber") is not None:
            opts["prNumber"] = item["prNumber"]
        if item.get("author") is not None:
            opts["author"] = item["author"]
        payloads.append({"title": item["title"], "opts": opts})
    headers = _call_shared_title_validators(payloads)
    results: list[dict[str, Any]] = []
    for item, header in zip(items, headers):
        errors = list(header.get("errors", []))
        title_type = header.get("type", "")
        changed_paths = item.get("changedPaths")
        if (
            title_type
            and changed_paths is not None
            and title_type in RELEASE_TYPES
            and are_all_paths_non_runtime(changed_paths)
        ):
            errors.append(
                f'Release-triggering type "{title_type}" cannot be used when all changed files are non-runtime (docs, site, .agents, scripts, .github).'
            )
        results.append(
            {
                "valid": len(errors) == 0,
                "length": header.get("length", len(item["title"].strip())),
                "maxLength": header.get("maxLength", 65),
                "errors": errors,
            }
        )
    return results


def validate_pr_title(
    raw_title: str,
    *,
    pr_number: int | None = None,
    author: str | None = None,
    changed_paths: list[str] | None = None,
) -> dict[str, Any]:
    """Validate a PR title using the shared Node ESM validator plus release-safety rules."""
    return validate_pr_titles(
        [
            {
                "title": raw_title,
                "prNumber": pr_number,
                "author": author,
                "changedPaths": changed_paths,
            }
        ]
    )[0]


def parse_numstat(stdout: str) -> list[dict[str, Any]]:
    """Parse git diff --numstat output into per-file line counts."""
    stats: list[dict[str, Any]] = []
    for line in stdout.split("\n"):
        parts = line.strip().split("\t")
        if len(parts) < 3:
            continue
        add = 0 if parts[0] == "-" else int(parts[0])
        delete = 0 if parts[1] == "-" else int(parts[1])
        stats.append({"path": "\t".join(parts[2:]), "additions": add, "deletions": delete})
    return stats


def _strip_yaml_scalar(raw: str) -> str:
    trimmed = raw.strip()
    if len(trimmed) >= 2 and trimmed[0] == trimmed[-1] and trimmed[0] in ('"', "'"):
        return trimmed[1:-1]
    return re.sub(r"\s+#.*$", "", trimmed).strip()


def parse_coderabbit_path_filters(yaml_content: str) -> list[str]:
    """Extract reviews.path_filters string items from .coderabbit.yaml."""
    in_reviews = False
    in_filters = False
    reviews_indent = -1
    filters_indent = -1
    filters: list[str] = []
    for raw_line in re.split(r"\r?\n", yaml_content):
        stripped = raw_line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        indent = len(raw_line) - len(raw_line.lstrip(" "))
        if not in_reviews:
            if stripped == "reviews:":
                in_reviews = True
                reviews_indent = indent
            continue
        if indent <= reviews_indent:
            break
        if in_filters:
            if indent <= filters_indent and not stripped.startswith("- "):
                in_filters = False
            elif stripped.startswith("- "):
                filters.append(_strip_yaml_scalar(stripped[2:]))
                continue
        if stripped == "path_filters:":
            in_filters = True
            filters_indent = indent
    return [f for f in filters if f]


def _find_char_class_end(pattern: str, start: int) -> int:
    n = len(pattern)
    i = start + 1
    if i < n and pattern[i] in ("!", "^"):
        i += 1
    if i < n and pattern[i] == "]":
        i += 1
    while i < n:
        if pattern[i] == "\\":
            i += 2
            continue
        if pattern[i] == "]":
            return i
        i += 1
    return -1


def _translate_char_class(inner: str) -> str:
    negated = inner.startswith(("!", "^"))
    body = inner[1:] if negated else inner
    out: list[str] = []
    i = 0
    n = len(body)
    while i < n:
        ch = body[i]
        if ch == "\\":
            if i + 1 < n:
                out.append(re.escape(body[i + 1]))
                i += 2
            else:
                out.append(r"\\")
                i += 1
        elif ch in ("[", "]"):
            out.append(f"\\{ch}")
            i += 1
        elif ch in ("&", "~"):
            out.append(f"\\{ch}")
            i += 1
        elif ch == "-" and i + 1 < n and body[i + 1] == "-":
            # Escape consecutive hyphens so Python's re engine never forms a bogus range like \--z.
            while i < n and body[i] == "-":
                out.append(r"\-")
                i += 1
        else:
            out.append(ch)
            i += 1
    cls = "".join(out)
    # Use a lookahead for "/" so negated classes like [!-a] avoid range bugs with "/".
    return f"(?!/)[^{cls}]" if negated else f"[{cls}]"


def _split_brace_group(pattern: str, start: int) -> tuple[list[str], int] | None:
    n = len(pattern)
    depth = 1
    i = start + 1
    seg_start = i
    parts: list[str] = []
    while i < n:
        ch = pattern[i]
        if ch == "\\":
            i += 2
            continue
        if ch == "[":
            end = _find_char_class_end(pattern, i)
            if end != -1:
                i = end + 1
                continue
        elif ch == "{":
            depth += 1
        elif ch == "," and depth == 1:
            parts.append(pattern[seg_start:i])
            seg_start = i + 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                parts.append(pattern[seg_start:i])
                return parts, i
        i += 1
    return None


def _glob_fragment_to_regex(pattern: str) -> str:
    parts: list[str] = []
    i = 0
    n = len(pattern)
    while i < n:
        ch = pattern[i]
        if ch == "\\" and i + 1 < n:
            parts.append(re.escape(pattern[i + 1]))
            i += 2
        elif ch == "*":
            if i + 1 < n and pattern[i + 1] == "*":
                if i + 2 < n and pattern[i + 2] == "/":
                    parts.append("(?:.*/)?")
                    i += 3
                else:
                    parts.append(".*")
                    i += 2
            else:
                parts.append("[^/]*")
                i += 1
        elif ch == "?":
            parts.append("[^/]")
            i += 1
        elif ch == "[":
            end = _find_char_class_end(pattern, i)
            if end == -1:
                parts.append(re.escape(ch))
                i += 1
            else:
                parts.append(_translate_char_class(pattern[i + 1 : end]))
                i = end + 1
        elif ch == "{":
            group = _split_brace_group(pattern, i)
            if group is not None and len(group[0]) > 1:
                alts, end = group
                parts.append(
                    "(?:" + "|".join(_glob_fragment_to_regex(a) for a in alts) + ")"
                )
                i = end + 1
            else:
                parts.append(re.escape(ch))
                i += 1
        else:
            parts.append(re.escape(ch))
            i += 1
    return "".join(parts)


def _glob_to_regex(pattern: str) -> re.Pattern[str]:
    return re.compile(f"^{_glob_fragment_to_regex(pattern)}$")


def _matches_glob(pattern: str, file_path: str) -> bool:
    try:
        return bool(_glob_to_regex(pattern).match(file_path))
    except re.error:
        return False


def count_coderabbit_selected_files(paths: list[str], path_filters: list[str]) -> int:
    """Count changed files selected by CodeRabbit after built-in and repo exclusions."""
    includes = [p for p in path_filters if not p.startswith("!")]
    excludes = [*CODERABBIT_BUILTIN_EXCLUDES, *(p[1:] for p in path_filters if p.startswith("!"))]
    count = 0
    for fp in paths:
        if includes and not any(_matches_glob(pat, fp) for pat in includes):
            continue
        if any(_matches_glob(pat, fp) for pat in excludes):
            continue
        count += 1
    return count


def detect_issue_number(
    *, explicit_issue: int | None = None, body: str = "", branch: str = ""
) -> int | None:
    """Resolve tracking issue number from explicit override, PR body, or branch prefix."""
    if explicit_issue is not None:
        return explicit_issue
    body_match = _ISSUE_REF_KEYWORD_RE.search(body)
    if body_match:
        return int(body_match.group(1))
    branch_match = _BRANCH_ISSUE_PREFIX_RE.match(branch)
    if branch_match:
        return int(branch_match.group(1))
    return None


def extract_stack_pr_numbers(raw_json: str) -> list[int]:
    """Extract ordered PR numbers from gh stack view --json output."""
    parsed = json.loads(raw_json)
    if not wr.is_record(parsed):
        return []
    entries = parsed.get("branches") or parsed.get("layers") or parsed.get("prs") or []
    if not isinstance(entries, list):
        return []
    numbers: list[int] = []
    for entry in entries:
        if not wr.is_record(entry):
            continue
        nested = entry.get("pr") or entry.get("pullRequest")
        candidate = (
            nested.get("number")
            if wr.is_record(nested)
            else entry.get("prNumber", entry.get("number"))
        )
        if isinstance(candidate, int) and not isinstance(candidate, bool) and candidate > 0:
            numbers.append(candidate)
    return numbers


def _normalize_base_ref(base: str) -> tuple[str, str]:
    base_branch = re.sub(r"^origin/", "", base)
    base_ref = base if "/" in base else f"origin/{base}"
    return base_branch, base_ref


def _read_lines(res: wr.WorkflowCommandResult, trim_all: bool) -> list[str]:
    if res.exit_code != 0:
        return []
    lines = [ln.strip() if trim_all else ln.rstrip() for ln in res.stdout.split("\n")]
    return [ln for ln in lines if ln]


def _collect_git_diff_summary(runtime: PullRequestRuntime, base_ref: str) -> dict[str, Any]:
    status_res = runtime.exec("git", ["status", "--short"])
    branch_res = runtime.exec("git", ["branch", "--show-current"])
    numstat_res = runtime.exec("git", ["diff", "--numstat", f"{base_ref}...HEAD"])
    status_lines = _read_lines(status_res, False)
    branch = branch_res.stdout.strip()
    if numstat_res.exit_code != 0:
        raise RuntimeError(
            f"Failed to diff {base_ref}...HEAD: {numstat_res.stderr.strip() or f'exit {numstat_res.exit_code}'}"
        )
    stats = parse_numstat(numstat_res.stdout)
    changed_paths = [s["path"] for s in stats]
    total_lines = sum(s["additions"] + s["deletions"] for s in stats)
    filters = (
        parse_coderabbit_path_filters(runtime.read_text(".coderabbit.yaml"))
        if runtime.file_exists(".coderabbit.yaml")
        else []
    )
    return {
        "statusLines": status_lines,
        "cleanWorkingTree": status_res.exit_code == 0 and not status_lines,
        "branch": branch,
        "changedPaths": changed_paths,
        "totalFiles": len(stats),
        "totalLines": total_lines,
        "codeRabbitSelectedFiles": count_coderabbit_selected_files(changed_paths, filters),
    }


def _collect_limit_warnings(summary: dict[str, Any]) -> list[str]:
    warnings: list[str] = []
    if summary["codeRabbitSelectedFiles"] > CODERABBIT_MAX_SELECTED_FILES:
        warnings.append(
            f"CodeRabbit-selected files ({summary['codeRabbitSelectedFiles']}) exceed the "
            f"{CODERABBIT_MAX_SELECTED_FILES}-file OSS limit; CodeRabbit may skip automated review."
        )
    if summary["totalFiles"] > GITHUB_UI_MAX_FILES or summary["totalLines"] > GITHUB_UI_MAX_LINES:
        warnings.append(
            f"Diff size ({summary['totalFiles']} files, {summary['totalLines']} lines) exceeds GitHub UI limits "
            f"({GITHUB_UI_MAX_FILES} files / {GITHUB_UI_MAX_LINES} lines); diffs may truncate in the browser."
        )
    return warnings


def _run_create_preflight(runtime: PullRequestRuntime, base_ref: str, dry_run: bool) -> dict[str, Any]:
    summary = _collect_git_diff_summary(runtime, base_ref)
    for warning in _collect_limit_warnings(summary):
        runtime.write_stdout(f"WARNING: {warning}")
    if not summary["cleanWorkingTree"]:
        if dry_run:
            runtime.write_stdout("WARNING: Working tree has uncommitted changes.")
        else:
            raise RuntimeError(
                "Working tree has uncommitted changes. Commit or stash them before creating a PR."
            )
    return summary


def _parse_open_pr_list(raw_stdout: str) -> dict[str, Any] | None:
    if not raw_stdout.strip():
        return None
    parsed = json.loads(raw_stdout)
    if not isinstance(parsed, list) or not parsed:
        return None
    return parsed[0] if wr.is_record(parsed[0]) else None


def _run_context(runtime: PullRequestRuntime, opts: dict[str, Any]) -> int:
    _, base_ref = _normalize_base_ref(opts["base"])
    summary = _collect_git_diff_summary(runtime, base_ref)
    log_res = runtime.exec("git", ["log", "--oneline", f"{base_ref}..HEAD"])
    stack_res = runtime.exec("gh", ["stack", "view", "--json"])
    commits = _read_lines(log_res, True)
    pr_res = (
        runtime.exec(
            "gh",
            [
                "pr",
                "list",
                "--head",
                summary["branch"],
                "--state",
                "open",
                "--json",
                "number,title,state,url,headRefName,baseRefName",
            ],
        )
        if summary["branch"]
        else wr.WorkflowCommandResult(1, "", "")
    )
    open_pr = _parse_open_pr_list(pr_res.stdout) if pr_res.exit_code == 0 else None
    stack_prs = (
        extract_stack_pr_numbers(stack_res.stdout)
        if stack_res.exit_code == 0 and stack_res.stdout.strip()
        else []
    )
    detected = detect_issue_number(explicit_issue=opts["issue"], branch=summary["branch"])
    issue_snapshot: dict[str, Any] | None = None
    issue_failed = False
    if detected is not None:
        issue_snapshot, issue_failed = ih.fetch_issue_snapshot(runtime, runtime.write_stderr, detected)
    warnings = _collect_limit_warnings(summary)
    if opts["json"]:
        runtime.write_stdout(
            json.dumps(
                {
                    "branch": summary["branch"],
                    "base": base_ref,
                    "clean": summary["cleanWorkingTree"],
                    "statusLines": summary["statusLines"],
                    "commits": commits,
                    "diff": {
                        "totalFiles": summary["totalFiles"],
                        "totalLines": summary["totalLines"],
                        "codeRabbitSelectedFiles": summary["codeRabbitSelectedFiles"],
                        "changedPaths": summary["changedPaths"],
                        "warnings": warnings,
                    },
                    "openPr": open_pr,
                    "stackPrNumbers": stack_prs,
                    "issue": issue_snapshot,
                },
                indent=2,
            )
        )
        return 1 if issue_failed else 0
    runtime.write_stdout(f"Branch: {summary['branch']} (base: {base_ref})")
    if summary["cleanWorkingTree"]:
        runtime.write_stdout("Status: clean")
    else:
        count = len(summary["statusLines"])
        noun = "entry" if count == 1 else "entries"
        detail = "\n".join(f"  {ln}" for ln in summary["statusLines"])
        runtime.write_stdout(f"Status: dirty ({count} {noun})\n{detail}")
    c_lines = "\n".join(f"  - {c}" for c in commits) or "  (none)"
    runtime.write_stdout(f"Commits ({len(commits)}):\n{c_lines}")
    runtime.write_stdout(
        f"Diff: {summary['totalFiles']} files, {summary['totalLines']} lines "
        f"({summary['codeRabbitSelectedFiles']} CodeRabbit-selected)"
    )
    for w in warnings:
        runtime.write_stdout(f"WARNING: {w}")
    if (
        open_pr
        and isinstance(open_pr.get("number"), int)
        and isinstance(open_pr.get("state"), str)
        and isinstance(open_pr.get("title"), str)
    ):
        url = open_pr["url"] if isinstance(open_pr.get("url"), str) else ""
        runtime.write_stdout(f"Open PR: #{open_pr['number']} [{open_pr['state']}] {open_pr['title']} ({url})")
    else:
        runtime.write_stdout("Open PR: none")
    runtime.write_stdout(
        f"Stack PRs: {' -> '.join(f'#{n}' for n in stack_prs)}" if stack_prs else "Stack PRs: none"
    )
    if issue_snapshot is not None:
        for line in ih.format_issue_snapshot_lines(issue_snapshot):
            runtime.write_stdout(line)
    else:
        runtime.write_stdout("Linked issue: none")
    return 1 if issue_failed else 0


def _run_verify(
    runtime: PullRequestRuntime,
    base: str,
    *,
    pr_config: wr.PullRequestConfig | None = None,
) -> int:
    cfg = wr.load_workflow_config().pull_request if pr_config is None else pr_config
    if not cfg.verify_commands:
        runtime.write_stdout("No verify commands configured; skipping verification.")
        return 0
    for cmd_parts in cfg.verify_commands:
        label = " ".join(cmd_parts)
        cmd, args = cmd_parts[0], list(cmd_parts[1:])
        runtime.write_stdout(f"Running {label} (BASE_REF={base})...")
        res = runtime.exec(cmd, args, wr.WorkflowCommandOptions(env={"BASE_REF": base}))
        if res.stdout.strip():
            runtime.write_stdout(res.stdout.strip())
        if res.exit_code != 0:
            if res.stderr.strip():
                runtime.write_stderr(res.stderr.strip())
            runtime.write_stderr(f"{label} failed with exit code {res.exit_code}.")
            return res.exit_code
    runtime.write_stdout("All unconditional CI-parity verification checks passed.")
    return 0


def _run_gh_api_or_dry_run(
    runtime: PullRequestRuntime, dry_run: bool, args: list[str], label: str, ok_msg: str
) -> None:
    if dry_run:
        runtime.write_stdout(f"[dry-run] gh api {' '.join(args)}")
        return
    wr.exec_or_throw(runtime, "gh", ["api", *args], label)
    runtime.write_stdout(ok_msg)


def _patch_pr_metadata(
    runtime: PullRequestRuntime,
    *,
    pr_number: int,
    title: str | None,
    body_file: str | None,
    labels: list[str],
    assign_self: bool,
    dry_run: bool,
) -> None:
    if title is not None:
        check = validate_pr_title(title, pr_number=pr_number)
        if not check["valid"]:
            raise RuntimeError(" ".join(check["errors"]))
    if body_file and not runtime.file_exists(body_file):
        raise RuntimeError(f"Unreadable body file: {body_file}")
    if title is not None or body_file is not None:
        args = ["--method", "PATCH", f"repos/{{owner}}/{{repo}}/pulls/{pr_number}"]
        if title is not None:
            args.extend(["-f", f"title={title}"])
        if body_file is not None:
            args.extend(["-F", f"body=@{body_file}"])
        _run_gh_api_or_dry_run(runtime, dry_run, args, f"Patch PR #{pr_number}", f"Patched PR #{pr_number} title/body")
    if labels:
        args = ["--method", "POST", f"repos/{{owner}}/{{repo}}/issues/{pr_number}/labels"]
        for lbl in labels:
            args.extend(["-f", f"labels[]={lbl}"])
        _run_gh_api_or_dry_run(
            runtime, dry_run, args, f"Label PR #{pr_number}", f"Added labels to PR #{pr_number}: {', '.join(labels)}"
        )
    if assign_self:
        login = "<self>" if dry_run else wr.exec_or_throw(runtime, "gh", ["api", "user", "--jq", ".login"], "Resolve gh login").strip()
        _run_gh_api_or_dry_run(
            runtime,
            dry_run,
            ["--method", "POST", f"repos/{{owner}}/{{repo}}/issues/{pr_number}/assignees", "-f", f"assignees[]={login}"],
            f"Assign PR #{pr_number}",
            f"Assigned @{login} to PR #{pr_number}",
        )


def _sync_issue_project(runtime: PullRequestRuntime, issue: int, no_project: bool, dry_run: bool) -> None:
    if no_project:
        return
    for line in ps.update_project_status(
        runtime, issue_number=issue, status="In Review", with_parent=False, dry_run=dry_run
    ):
        runtime.write_stdout(line)


def _run_create(runtime: PullRequestRuntime, opts: dict[str, Any]) -> int:
    base_branch, base_ref = _normalize_base_ref(opts["base"])
    preflight = _run_create_preflight(runtime, base_ref, opts["dry_run"])
    if opts["mode"] == "single":
        title = opts["title"] or ""
        body_file = opts["body_file"] or ""
        check = validate_pr_title(title, changed_paths=preflight["changedPaths"])
        if not check["valid"]:
            raise RuntimeError(" ".join(check["errors"]))
        if not runtime.file_exists(body_file):
            raise RuntimeError(f"Unreadable body file: {body_file}")
        resolved_issue = detect_issue_number(
            explicit_issue=opts["issue"], body=runtime.read_text(body_file), branch=preflight["branch"]
        )
        runtime.write_stdout(
            f"Diff: {preflight['totalFiles']} files, {preflight['totalLines']} lines "
            f"({preflight['codeRabbitSelectedFiles']} CodeRabbit-selected)"
        )
        if opts["dry_run"]:
            runtime.write_stdout(f"[dry-run] git push -u origin {preflight['branch']}")
            runtime.write_stdout(
                f'[dry-run] gh pr create --base {base_branch} --head {preflight["branch"]} --title "{title}"'
            )
            if resolved_issue is not None:
                _sync_issue_project(runtime, resolved_issue, opts["no_project"], True)
            return 0
        verify_code = _run_verify(runtime, base_ref)
        if verify_code != 0:
            return verify_code
        wr.exec_or_throw(
            runtime, "git", ["push", "-u", "origin", preflight["branch"]], "Push branch", wr.WorkflowCommandOptions(env={"BASE_REF": base_ref})
        )
        create_args = [
            "pr", "create", "--base", base_branch, "--head", preflight["branch"],
            "--assignee", "@me", "--title", title, "--body-file", body_file,
        ]
        for lbl in opts["labels"]:
            create_args.extend(["--label", lbl])
        pr_url = wr.exec_or_throw(runtime, "gh", create_args, "Create pull request").strip()
        runtime.write_stdout(pr_url)
        m = re.search(r"/pull/(\d+)", pr_url)
        if resolved_issue is not None and m:
            _sync_issue_project(runtime, resolved_issue, opts["no_project"], False)
        return 0

    layers: list[dict[str, Any]] = opts["layers"]
    if len(layers) > 3:
        runtime.write_stdout(
            f"WARNING: Stack has {len(layers)} layers; keep dependent stacks to 2-3 layers max."
        )
    for idx, layer in enumerate(layers):
        layer_base = layers[idx - 1]["branch"] if idx > 0 else base_ref
        diff_res = runtime.exec("git", ["diff", "--numstat", f"{layer_base}...{layer['branch']}"])
        if diff_res.exit_code != 0:
            raise RuntimeError(
                f"Failed to diff {layer_base}...{layer['branch']}: {diff_res.stderr.strip() or f'exit {diff_res.exit_code}'}"
            )
        paths = [s["path"] for s in parse_numstat(diff_res.stdout)]
        check = validate_pr_title(layer["title"], changed_paths=paths)
        if not check["valid"]:
            raise RuntimeError(f"Layer \"{layer['branch']}\" invalid title: {' '.join(check['errors'])}")
        if not runtime.file_exists(layer["body_file"]):
            raise RuntimeError(f"Unreadable body file for {layer['branch']}: {layer['body_file']}")
    runtime.write_stdout(
        f"Diff: {preflight['totalFiles']} files, {preflight['totalLines']} lines "
        f"({preflight['codeRabbitSelectedFiles']} CodeRabbit-selected)"
    )
    branch_names = [l["branch"] for l in layers]
    if opts["dry_run"]:
        runtime.write_stdout(f"[dry-run] gh stack init --base {base_branch} {' '.join(branch_names)}")
        runtime.write_stdout("[dry-run] gh stack submit --auto -> patch layers -> gh stack submit --auto --open")
        return 0
    top = layers[-1]
    if preflight["branch"] != top["branch"]:
        raise RuntimeError(
            f'Stack creation must run from the top layer branch "{top["branch"]}" '
            f'(current branch: "{preflight["branch"] or "(detached)"}").'
        )
    verify_code = _run_verify(runtime, base_ref)
    if verify_code != 0:
        return verify_code
    wr.exec_or_throw(runtime, "gh", ["stack", "init", "--base", base_branch, *branch_names], "Initialize gh stack")
    submit_base = ["stack", "submit", "--auto", *(["--no-atomic"] if opts["no_atomic"] else [])]
    env_opt = wr.WorkflowCommandOptions(env={"BASE_REF": base_ref})
    wr.exec_or_throw(runtime, "gh", submit_base, "Submit draft stack", env_opt)
    view_json = wr.exec_or_throw(runtime, "gh", ["stack", "view", "--json"], "Inspect submitted stack PRs")
    pr_numbers = extract_stack_pr_numbers(view_json)
    if len(pr_numbers) != len(layers):
        raise RuntimeError(f"Expected {len(layers)} stack PRs, found {len(pr_numbers)}.")
    for pr_num, layer in zip(pr_numbers, layers):
        _patch_pr_metadata(
            runtime,
            pr_number=pr_num,
            title=layer["title"],
            body_file=layer["body_file"],
            labels=layer["labels"],
            assign_self=True,
            dry_run=False,
        )
    wr.exec_or_throw(runtime, "gh", [*submit_base, "--open"], "Open stack PRs", env_opt)
    wr.exec_or_throw(runtime, "git", ["fetch", "origin"], "Fetch origin refs")
    for b in branch_names:
        wr.exec_or_throw(runtime, "git", ["branch", f"--set-upstream-to=origin/{b}", b], f"Sync upstream for {b}")
    resolved_issue = detect_issue_number(
        explicit_issue=opts["issue"], body=runtime.read_text(top["body_file"]), branch=preflight["branch"]
    )
    if resolved_issue is not None:
        _sync_issue_project(runtime, resolved_issue, opts["no_project"], False)
    for pr_num, layer in zip(pr_numbers, layers):
        runtime.write_stdout(f"Opened stack PR #{pr_num}: {layer['title']}")
    return 0


def _summarize_check_runs(raw_out: str) -> str:
    runs = wr.parse_check_run_records(raw_out)
    if not runs:
        return "none"
    pending = sum(1 for r in runs if r.get("status") != "completed")
    failed = sum(
        1
        for r in runs
        if r.get("status") == "completed" and r.get("conclusion") not in ("success", "neutral", "skipped")
    )
    return f"{pending}p/{failed}f"


def _run_stack_ready(runtime: PullRequestRuntime, target: int | None) -> int:
    stack_json = wr.exec_or_throw(runtime, "gh", ["stack", "view", "--json"], "Read current stack")
    layer_prs = extract_stack_pr_numbers(stack_json)
    if not layer_prs:
        raise RuntimeError("No pull requests found in current stack.")
    stop_pr: int | None = None
    if target is not None:
        stacks_raw = wr.exec_or_throw_with_retry(
            runtime,
            "gh",
            ["api", "--paginate", "repos/{owner}/{repo}/stacks"],
            "List repository stacks",
            sleep_fn=runtime.sleep_fn,
            now_fn=runtime.now_fn,
        )
        stacks = [item for chunk in wr.parse_jsonl_chunks(stacks_raw) if isinstance(chunk, list) for item in chunk]
        current_stack = next(
            (
                entry
                for entry in stacks
                if wr.is_record(entry)
                and entry.get("open") is True
                and isinstance(entry.get("pull_requests"), list)
                and any(
                    wr.is_record(p) and p.get("number") in layer_prs
                    for p in entry["pull_requests"]
                )
            ),
            None,
        )
        current_num = current_stack.get("number") if wr.is_record(current_stack) and isinstance(current_stack.get("number"), int) else None
        collides = any(
            wr.is_record(entry)
            and entry.get("open") is True
            and entry.get("number") == target
            and entry.get("number") != current_num
            for entry in stacks
        )
        if collides:
            raise RuntimeError(
                f"COLLISION WARNING: {target} matches another active stack number! Verify target stack before running gh stack merge --yes."
            )
        if current_num != target:
            if target not in layer_prs:
                raise RuntimeError(
                    f"Target {target} is not in the current stack (PRs: {' '.join(str(n) for n in layer_prs)})."
                )
            stop_pr = target
    target_prs = layer_prs[: layer_prs.index(stop_pr) + 1] if stop_pr is not None else layer_prs
    ready = 0
    runtime.write_stdout("PR    | Review           | Unresolved | Checks       | Title")
    for pr in target_prs:
        pr_raw = wr.exec_or_throw_with_retry(
            runtime,
            "gh",
            ["pr", "view", str(pr), "--json", "number,title,headRefOid,reviewDecision,state"],
            f"Inspect PR #{pr}",
            sleep_fn=runtime.sleep_fn,
            now_fn=runtime.now_fn,
        )
        info = json.loads(pr_raw)
        if not wr.is_record(info) or info.get("state") == "MERGED":
            continue
        sha = info["headRefOid"] if isinstance(info.get("headRefOid"), str) else ""
        decision = info["reviewDecision"] if isinstance(info.get("reviewDecision"), str) and info["reviewDecision"] else "NONE"
        pr_title = info["title"] if isinstance(info.get("title"), str) else ""
        state = info["state"] if isinstance(info.get("state"), str) else ""
        unresolved_raw = wr.exec_or_throw_with_retry(
            runtime,
            "gh",
            [
                "api", "graphql", "--paginate", "-F", "owner={owner}", "-F", "repo={repo}", "-F", f"pr={pr}",
                "-f", "query=query($owner: String!, $repo: String!, $pr: Int!, $endCursor: String) { repository(owner: $owner, name: $repo) { pullRequest(number: $pr) { reviewThreads(first: 100, after: $endCursor) { pageInfo { hasNextPage endCursor } nodes { isResolved } } } } }",
            ],
            f"Query review threads for PR #{pr}",
            sleep_fn=runtime.sleep_fn,
            now_fn=runtime.now_fn,
        )
        checks_raw = wr.exec_or_throw_with_retry(
            runtime,
            "gh",
            ["api", "--paginate", f"repos/{{owner}}/{{repo}}/commits/{sha}/check-runs?per_page=100"],
            f"Query check-runs for PR #{pr}",
            sleep_fn=runtime.sleep_fn,
            now_fn=runtime.now_fn,
        )
        unresolved = wr.count_unresolved_threads(unresolved_raw)
        checks_summary = _summarize_check_runs(checks_raw)
        runtime.write_stdout(
            f"#{str(pr).ljust(4)} | {decision.ljust(16)} | {str(unresolved).ljust(10)} | {checks_summary.ljust(12)} | {pr_title}"
        )
        if state != "OPEN" or decision != "APPROVED" or unresolved > 0 or checks_summary != "0p/0f":
            ready = 1
    return ready


def run_pull_request_cli(argv: list[str], runtime: PullRequestRuntime | None = None) -> int:
    """Execute the pull_request workflow CLI."""
    rt = create_default_runtime() if runtime is None else runtime

    def _dispatch(opts: dict[str, Any]) -> int:
        try:
            cmd = opts["command"]
            if cmd == "create":
                return _run_create(rt, opts)
            if cmd == "context":
                return _run_context(rt, opts)
            if cmd == "update":
                _patch_pr_metadata(
                    rt,
                    pr_number=opts["pr_number"],
                    title=opts["title"],
                    body_file=opts["body_file"],
                    labels=opts["labels"],
                    assign_self=opts["assign_self"],
                    dry_run=opts["dry_run"],
                )
                return 0
            if cmd == "wait":
                wait_rt = pw.PrWaitRuntime(base=rt.base, now_fn=rt.now_fn, sleep_fn=rt.sleep_fn)
                return pw.run_pr_wait(
                    wait_rt,
                    pr_number=opts["pr_number"],
                    timeout_sec=opts["timeout_sec"],
                    interval_sec=opts["interval_sec"],
                    settle_sec=opts["settle_sec"],
                    comment_wait_sec=opts["comment_wait_sec"],
                )
            return _run_stack_ready(rt, opts["target"])
        except (RuntimeError, TypeError, ValueError, OSError) as exc:
            rt.write_stderr(wr.format_error_message(exc))
            return 1

    return wr.run_workflow_cli(argv, rt.write_stdout, rt.write_stderr, parse_args, format_usage, _dispatch)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(
        wr.run_workflow_cli_main(True, run_pull_request_cli, create_default_runtime) or 0
    )
