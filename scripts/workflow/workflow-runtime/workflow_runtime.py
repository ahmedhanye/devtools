"""Shared subprocess, JSONL/GraphQL parsing, and CLI runtime helpers for workflow scripts."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Protocol, TypeVar

T = TypeVar("T")
_POSITIVE_INT_RE = re.compile(r"^[0-9]+$")


@dataclass
class WorkflowCommandResult:
    """Captured result from executing a subprocess command."""

    exit_code: int
    stdout: str
    stderr: str
    timed_out: bool = False


@dataclass
class WorkflowCommandOptions:
    """Optional working directory, environment overrides, and timeout in ms."""

    cwd: str | None = None
    env: dict[str, str | None] | None = None
    timeout_ms: float | None = None


class WorkflowCommandTimeoutError(RuntimeError):
    """Raised when a workflow subprocess exceeds its timeout deadline."""


class ExecLike(Protocol):
    """Minimal runtime protocol exposing command execution."""

    def exec(
        self,
        command: str,
        args: list[str],
        options: WorkflowCommandOptions | None = None,
    ) -> WorkflowCommandResult: ...


@dataclass
class WorkflowIoRuntime:
    """Production or injected IO runtime for workflow CLIs."""

    exec_fn: Callable[
        [str, list[str], WorkflowCommandOptions | None], WorkflowCommandResult
    ]
    write_stdout: Callable[[str], object]
    write_stderr: Callable[[str], object]
    home_dir: str
    is_stderr_tty: bool = False

    def exec(
        self,
        command: str,
        args: list[str],
        options: WorkflowCommandOptions | None = None,
    ) -> WorkflowCommandResult:
        """Execute a subprocess command through the configured exec seam."""
        return self.exec_fn(command, args, options)


def is_record(value: Any) -> bool:
    """Return True when value is a plain dict."""
    return isinstance(value, dict)


def parse_jsonl_chunks(raw_out: str) -> list[Any]:
    """Parse newline-delimited JSON output into Python values."""
    chunks: list[Any] = []
    for line in raw_out.strip().split("\n"):
        if not line.strip():
            continue
        chunks.append(json.loads(line))
    return chunks


def parse_jsonl_pages(raw_out: str) -> list[dict[str, Any]]:
    """Parse newline-delimited JSON output into dict page objects."""
    return [chunk for chunk in parse_jsonl_chunks(raw_out) if is_record(chunk)]


def _parse_pull_request_graphql_pages(raw_out: str) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for page in parse_jsonl_pages(raw_out):
        data = page.get("data")
        if not is_record(data):
            continue
        repo = data.get("repository")
        if not is_record(repo) or not is_record(repo.get("pullRequest")):
            continue
        result.append(repo["pullRequest"])
    return result


def parse_review_thread_pages(raw_out: str) -> list[dict[str, Any]]:
    """Extract PR author login and review thread nodes from paginated GraphQL output."""
    result: list[dict[str, Any]] = []
    for pr in _parse_pull_request_graphql_pages(raw_out):
        author = pr.get("author")
        pr_author = (
            author["login"].lower()
            if is_record(author) and isinstance(author.get("login"), str)
            else ""
        )
        threads = pr.get("reviewThreads")
        if not is_record(threads) or not isinstance(threads.get("nodes"), list):
            continue
        nodes = [node for node in threads["nodes"] if is_record(node)]
        result.append({"prAuthor": pr_author, "nodes": nodes})
    return result


def count_unresolved_threads(raw_out: str) -> int:
    """Count unresolved review threads from paginated GraphQL output."""
    unresolved = 0
    for page in parse_review_thread_pages(raw_out):
        for node in page["nodes"]:
            if node.get("isResolved") is False:
                unresolved += 1
    return unresolved


def parse_check_run_records(raw_out: str) -> list[dict[str, Any]]:
    """Extract raw check-run objects from paginated check-runs API output."""
    records: list[dict[str, Any]] = []
    for page in parse_jsonl_pages(raw_out):
        check_runs = page.get("check_runs")
        if not isinstance(check_runs, list):
            continue
        for run in check_runs:
            if is_record(run):
                records.append(run)
    return records


def _exec_subprocess(
    cmd: str, args: list[str], options: WorkflowCommandOptions | None = None
) -> WorkflowCommandResult:
    timeout_ms = options.timeout_ms if options is not None else None
    if timeout_ms is not None and timeout_ms <= 0:
        return WorkflowCommandResult(
            exit_code=124,
            stdout="",
            stderr="Command timed out",
            timed_out=True,
        )
    merged_env = dict(os.environ)
    merged_env["GH_PAGER"] = "cat"
    merged_env["PAGER"] = "cat"
    if options is not None and options.env:
        for key, value in options.env.items():
            if value is None:
                merged_env.pop(key, None)
            else:
                merged_env[key] = value
    timeout_sec = timeout_ms / 1000.0 if timeout_ms is not None else None
    try:
        completed = subprocess.run(
            [cmd, *args],
            cwd=options.cwd if options is not None else None,
            env=merged_env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=timeout_sec,
            check=False,
        )
        return WorkflowCommandResult(
            exit_code=completed.returncode,
            stdout=completed.stdout,
            stderr=completed.stderr,
        )
    except subprocess.TimeoutExpired as exc:
        out = (
            exc.stdout.decode("utf-8", errors="replace")
            if isinstance(exc.stdout, bytes)
            else (exc.stdout or "")
        )
        err = (
            exc.stderr.decode("utf-8", errors="replace")
            if isinstance(exc.stderr, bytes)
            else (exc.stderr or "")
        )
        return WorkflowCommandResult(
            exit_code=124,
            stdout=out,
            stderr=err or f"Command timed out after {timeout_ms}ms",
            timed_out=True,
        )


def create_base_workflow_runtime(
    env: dict[str, str | None] | None = None,
    *,
    is_stderr_tty: bool | None = None,
) -> WorkflowIoRuntime:
    """Build the default subprocess and stdio IO runtime for workflow CLIs."""
    resolved_env: dict[str, str | None] = (
        dict(os.environ) if env is None else env
    )
    tty = sys.stderr.isatty() if is_stderr_tty is None else is_stderr_tty
    return WorkflowIoRuntime(
        exec_fn=_exec_subprocess,
        write_stdout=lambda msg: sys.stdout.write(f"{msg}\n"),
        write_stderr=lambda msg: sys.stderr.write(f"{msg}\n"),
        home_dir=resolved_env.get("HOME") or "",
        is_stderr_tty=tty,
    )


def format_error_message(error: object) -> str:
    """Format an exception or arbitrary value into a readable message string."""
    return str(error)


def is_positive_int_string(value: str) -> bool:
    """Return True when value consists of ASCII digits and represents >= 1."""
    return bool(_POSITIVE_INT_RE.match(value)) and int(value) >= 1


def parse_subcommand_head(
    argv: list[str], get_usage: Callable[[], str]
) -> tuple[str, list[str], bool]:
    """Parse subcommand name, remaining args, and help flag."""
    cmd = argv[0] if argv else ""
    if not cmd:
        raise RuntimeError(get_usage())
    rest = argv[1:]
    if (
        cmd in ("-h", "--help")
        or "-h" in rest
        or "--help" in rest
    ):
        return "", [], True
    return cmd, rest, False


def parse_json_record(raw: str) -> dict[str, Any] | None:
    """Parse a JSON string and return it when it is a dict, else None."""
    parsed = json.loads(raw)
    return parsed if is_record(parsed) else None


def exec_gh_view_json(
    runtime: ExecLike, kind: str, number: int, fields: str
) -> dict[str, Any]:
    """Run gh <kind> view <number> --json <fields> and return the parsed dict."""
    raw = exec_or_throw(
        runtime,
        "gh",
        [kind, "view", str(number), "--json", fields],
        f"gh {kind} view #{number}",
    )
    parsed = parse_json_record(raw)
    if parsed is None:
        raise RuntimeError(f"Unexpected JSON shape from gh {kind} view.")
    return parsed


def run_workflow_cli(
    argv: list[str],
    write_stdout: Callable[[str], object],
    write_stderr: Callable[[str], object],
    parse_args: Callable[[list[str]], T],
    get_usage: Callable[[], str],
    execute: Callable[[T], int],
    *,
    catch_execution_errors: bool = False,
) -> int:
    """Parse CLI args, handle --help, and dispatch workflow execution."""
    try:
        options = parse_args(argv)
    except Exception as exc:
        write_stderr(format_error_message(exc))
        return 2

    help_flag = (
        options.get("help")
        if isinstance(options, dict)
        else getattr(options, "help", False)
    )
    if help_flag:
        write_stdout(get_usage())
        return 0

    if not catch_execution_errors:
        return execute(options)

    try:
        return execute(options)
    except Exception as exc:
        write_stderr(format_error_message(exc))
        return 1


def run_workflow_cli_main(
    is_main: bool,
    runner: Callable[[list[str], Any], int],
    create_runtime: Callable[[], Any],
    argv: list[str] | None = None,
    *,
    exit_fn: Callable[[int], object] | None = None,
) -> int | None:
    """Execute a workflow CLI entrypoint when invoked directly."""
    if not is_main:
        return None
    args = sys.argv[1:] if argv is None else argv
    code = runner(args, create_runtime())
    if exit_fn is not None:
        exit_fn(code)
    return code


def read_optional_text_file(file_path: str) -> str | None:
    """Read a UTF-8 text file, returning None if missing or unreadable."""
    try:
        return Path(file_path).read_text(encoding="utf-8")
    except OSError:
        return None


def extract_open_blocker_summaries(
    records: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Filter issue/node records to open blockers returning number and title."""
    result: list[dict[str, Any]] = []
    for item in records:
        number = item.get("number")
        title = item.get("title")
        state = item.get("state")
        if (
            isinstance(number, int)
            and not isinstance(number, bool)
            and isinstance(title, str)
            and isinstance(state, str)
            and state.lower() == "open"
        ):
            result.append({"number": number, "title": title})
    return result


def assert_body_or_body_file(
    has_body: bool,
    has_file: bool,
    body: str,
    get_usage: Callable[[], str],
) -> None:
    """Validate that exactly one of --body or --body-file is provided and non-empty."""
    if has_body and has_file:
        raise RuntimeError("cannot pass both --body and --body-file")
    if not has_body and not has_file:
        raise RuntimeError(get_usage())
    if has_body and not body.strip():
        raise RuntimeError("invalid --body: must be non-empty")


def exec_or_throw(
    runtime: ExecLike,
    command: str,
    args: list[str],
    label: str,
    options: WorkflowCommandOptions | None = None,
) -> str:
    """Execute a subprocess via runtime.exec and raise on timeout or non-zero exit."""
    res = runtime.exec(command, args, options)
    if res.timed_out:
        detail = res.stderr.strip() or "deadline exceeded"
        raise WorkflowCommandTimeoutError(f"{label} timed out: {detail}")
    if res.exit_code != 0:
        detail = res.stderr.strip() or res.stdout.strip()
        raise RuntimeError(f"{label} failed: {detail}")
    return res.stdout
