"""Shared subprocess, JSONL/GraphQL parsing, and CLI runtime helpers for workflow scripts."""

from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol, TypeVar

T = TypeVar("T")
_POSITIVE_INT_RE = re.compile(r"^[0-9]+$")
_TRANSIENT_HTTP_RE = re.compile(
    r"\bHTTP(?:/\d(?:\.\d)?)?\s+(?:502|503|504)\b|"
    r"\b(?:502\s+Bad\s+Gateway|503\s+Service\s+Unavailable|504\s+Gateway\s+Timeout)\b",
    re.IGNORECASE,
)
TRANSIENT_RETRY_DELAYS_MS: tuple[float, ...] = (1000.0, 2000.0, 4000.0)
_DEFAULT_REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_NATIVE_STATUSES: dict[str, str] = {
    "Todo": "Todo",
    "In Progress": "In progress",
    "In Review": "In review",
    "Done": "Done",
}
DEFAULT_NON_RUNTIME_PREFIXES: tuple[str, ...] = (
    ".agents/",
    ".github/",
    "docs/",
    "scripts/",
)
DEFAULT_NON_RUNTIME_EXACT: frozenset[str] = frozenset(
    {"README.md", "CONTRIBUTING.md", "LICENSE"}
)


@dataclass(frozen=True)
class WorkflowProjectConfig:
    """Repository-specific GitHub Project v2 auto-discovery settings."""

    enabled: bool = True
    title: str | None = None
    status_field: str = "Status"


@dataclass(frozen=True)
class TicketStartConfig:
    """Repository-specific ticket-start post-create hook configuration."""

    post_create_cmd: tuple[str, ...] = ()
    post_create_check_path: str | None = None


@dataclass(frozen=True)
class PullRequestConfig:
    """Repository-specific pull-request non-runtime path rules."""

    non_runtime_prefixes: tuple[str, ...] = DEFAULT_NON_RUNTIME_PREFIXES
    non_runtime_exact: frozenset[str] = DEFAULT_NON_RUNTIME_EXACT


@dataclass(frozen=True)
class WorkflowConfig:
    """Parsed repository workflow configuration loaded from workflow.config.json."""

    project: WorkflowProjectConfig = WorkflowProjectConfig()
    ticket_start: TicketStartConfig = TicketStartConfig()
    pull_request: PullRequestConfig = PullRequestConfig()


def _require_non_empty_str(value: Any, label: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise RuntimeError(f"Invalid workflow config: {label} must be a non-empty string.")
    return value


def _parse_str_tuple(value: Any, label: str) -> tuple[str, ...]:
    if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
        raise RuntimeError(f"Invalid workflow config: {label} must be a list of strings.")
    return tuple(value)


def _parse_project_config(raw: Any) -> WorkflowProjectConfig:
    if raw is None or raw is False:
        return WorkflowProjectConfig(enabled=False)
    if raw is True:
        return WorkflowProjectConfig(enabled=True)
    if not is_record(raw):
        raise RuntimeError("Invalid workflow config: project must be an object, boolean, or null.")
    raw_enabled = raw.get("enabled", True)
    if not isinstance(raw_enabled, bool):
        raise TypeError("Invalid workflow config: project.enabled must be a boolean.")
    raw_title = raw.get("title")
    title = None if raw_title is None else _require_non_empty_str(raw_title, "project.title")
    raw_field = raw.get("statusField")
    status_field = (
        "Status"
        if raw_field is None
        else _require_non_empty_str(raw_field, "project.statusField")
    )
    return WorkflowProjectConfig(enabled=raw_enabled, title=title, status_field=status_field)


def _parse_ticket_start_config(raw: Any) -> TicketStartConfig:
    if raw is None:
        return TicketStartConfig()
    if not is_record(raw):
        raise RuntimeError("Invalid workflow config: ticketStart must be an object.")
    cmd = (
        _parse_str_tuple(raw["postCreateCmd"], "ticketStart.postCreateCmd")
        if "postCreateCmd" in raw and raw["postCreateCmd"] is not None
        else ()
    )
    if cmd and any(not part.strip() for part in cmd):
        raise RuntimeError("Invalid workflow config: ticketStart.postCreateCmd entries must be non-empty strings.")
    raw_check = raw.get("postCreateCheckPath")
    check_path = None if raw_check is None else _require_non_empty_str(raw_check, "ticketStart.postCreateCheckPath")
    return TicketStartConfig(post_create_cmd=cmd, post_create_check_path=check_path)


def _parse_pull_request_config(raw: Any) -> PullRequestConfig:
    if raw is None:
        return PullRequestConfig()
    if not is_record(raw):
        raise RuntimeError("Invalid workflow config: pullRequest must be an object.")
    prefixes = (
        _parse_str_tuple(raw["nonRuntimePrefixes"], "pullRequest.nonRuntimePrefixes")
        if "nonRuntimePrefixes" in raw and raw["nonRuntimePrefixes"] is not None
        else DEFAULT_NON_RUNTIME_PREFIXES
    )
    exact = (
        frozenset(_parse_str_tuple(raw["nonRuntimeExact"], "pullRequest.nonRuntimeExact"))
        if "nonRuntimeExact" in raw and raw["nonRuntimeExact"] is not None
        else DEFAULT_NON_RUNTIME_EXACT
    )
    return PullRequestConfig(
        non_runtime_prefixes=prefixes,
        non_runtime_exact=exact,
    )


def load_workflow_config(
    repo_root: Path | str | None = None,
    *,
    env: dict[str, str | None] | None = None,
) -> WorkflowConfig:
    """Load workflow configuration from WORKFLOW_CONFIG or <repo_root>/workflow.config.json."""
    resolved_env: dict[str, str | None] = dict(os.environ) if env is None else env
    explicit_path = resolved_env.get("WORKFLOW_CONFIG")
    if explicit_path is not None and explicit_path.strip():
        config_path = Path(explicit_path)
        is_explicit = True
    else:
        root = _DEFAULT_REPO_ROOT if repo_root is None else Path(repo_root)
        config_path = root / "workflow.config.json"
        is_explicit = False

    if not config_path.is_file():
        if is_explicit:
            raise RuntimeError(f"WORKFLOW_CONFIG file not found: {config_path}")
        config = WorkflowConfig()
    else:
        try:
            raw_text = config_path.read_text(encoding="utf-8")
            parsed = json.loads(raw_text)
        except (OSError, json.JSONDecodeError) as exc:
            raise RuntimeError(f"Failed to load workflow config {config_path}: {exc}") from exc
        if not is_record(parsed):
            raise RuntimeError(f"Invalid workflow config {config_path}: root must be an object.")
        config = WorkflowConfig(
            project=(
                _parse_project_config(parsed["project"])
                if "project" in parsed
                else WorkflowProjectConfig()
            ),
            ticket_start=_parse_ticket_start_config(parsed.get("ticketStart")),
            pull_request=_parse_pull_request_config(parsed.get("pullRequest")),
        )

    if "WORKFLOW_PROJECT_TITLE" in resolved_env and resolved_env["WORKFLOW_PROJECT_TITLE"] is not None:
        raw_title = resolved_env["WORKFLOW_PROJECT_TITLE"].strip()
        if not raw_title:
            override_project = WorkflowProjectConfig(
                enabled=False,
                title=None,
                status_field=config.project.status_field,
            )
        else:
            override_project = WorkflowProjectConfig(
                enabled=True,
                title=raw_title,
                status_field=config.project.status_field,
            )
        config = WorkflowConfig(
            project=override_project,
            ticket_start=config.ticket_start,
            pull_request=config.pull_request,
        )

    if "WORKFLOW_POST_CREATE_CMD" in resolved_env and resolved_env["WORKFLOW_POST_CREATE_CMD"] is not None:
        raw_override = resolved_env["WORKFLOW_POST_CREATE_CMD"].strip()
        override_cmd = tuple(shlex.split(raw_override)) if raw_override else ()
        config = WorkflowConfig(
            project=config.project,
            ticket_start=TicketStartConfig(
                post_create_cmd=override_cmd,
                post_create_check_path=config.ticket_start.post_create_check_path,
            ),
            pull_request=config.pull_request,
        )
    return config


@dataclass
class WorkflowCommandResult:
    """Captured result from executing a subprocess command."""

    exit_code: int
    stdout: str
    stderr: str
    timed_out: bool = False


@dataclass
class WorkflowCommandOptions:
    """Optional working directory, environment overrides, timeout in ms, and cancel event."""

    cwd: str | None = None
    env: dict[str, str | None] | None = None
    timeout_ms: float | None = None
    cancel_event: threading.Event | None = None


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


_CANCEL_POLL_INTERVAL_SEC = 0.05
_TERMINATE_GRACE_SEC = 0.2


def _terminate_subprocess(
    proc: subprocess.Popen[str], reason: str, *, force: bool = False
) -> WorkflowCommandResult:
    try:
        if force:
            proc.kill()
        else:
            proc.terminate()
    except OSError:
        pass
    try:
        if force:
            stdout, stderr = proc.communicate()
        else:
            stdout, stderr = proc.communicate(timeout=_TERMINATE_GRACE_SEC)
    except subprocess.TimeoutExpired:
        try:
            proc.kill()
        except OSError:
            pass
        stdout, stderr = proc.communicate()
    return WorkflowCommandResult(
        exit_code=124,
        stdout=stdout or "",
        stderr=(stderr or "") or reason,
        timed_out=True,
    )


def _exec_subprocess(
    cmd: str, args: list[str], options: WorkflowCommandOptions | None = None
) -> WorkflowCommandResult:
    cancel_event = options.cancel_event if options is not None else None
    if cancel_event is not None and cancel_event.is_set():
        return WorkflowCommandResult(
            exit_code=124,
            stdout="",
            stderr="Command aborted",
            timed_out=True,
        )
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
    proc = subprocess.Popen(
        [cmd, *args],
        cwd=options.cwd if options is not None else None,
        env=merged_env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    if cancel_event is None:
        try:
            stdout, stderr = proc.communicate(timeout=timeout_sec)
            return WorkflowCommandResult(
                exit_code=proc.returncode,
                stdout=stdout,
                stderr=stderr,
            )
        except subprocess.TimeoutExpired:
            return _terminate_subprocess(
                proc, f"Command timed out after {timeout_ms}ms", force=True
            )
    deadline = time.monotonic() + timeout_sec if timeout_sec is not None else None
    while True:
        if cancel_event.is_set():
            return _terminate_subprocess(proc, "Command aborted")
        if deadline is not None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return _terminate_subprocess(
                    proc, f"Command timed out after {timeout_ms}ms", force=True
                )
            slice_sec = min(_CANCEL_POLL_INTERVAL_SEC, remaining)
        else:
            slice_sec = _CANCEL_POLL_INTERVAL_SEC
        try:
            stdout, stderr = proc.communicate(timeout=slice_sec)
            return WorkflowCommandResult(
                exit_code=proc.returncode,
                stdout=stdout,
                stderr=stderr,
            )
        except subprocess.TimeoutExpired:
            continue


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
    except Exception as exc:  # noqa: BLE001 - top-level CLI error boundary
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
    except Exception as exc:  # noqa: BLE001 - top-level CLI error boundary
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


def _format_failure_output(stdout: str, stderr: str) -> str:
    return "\n".join(part for part in (stderr.strip(), stdout.strip()) if part)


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
        detail = _format_failure_output(res.stdout, res.stderr) or "deadline exceeded"
        raise WorkflowCommandTimeoutError(f"{label} timed out: {detail}")
    if res.exit_code != 0:
        detail = _format_failure_output(res.stdout, res.stderr)
        raise RuntimeError(f"{label} failed: {detail}")
    return res.stdout


def is_transient_http_error(message: str) -> bool:
    """Return True when error text indicates a transient GitHub HTTP 502/503/504 failure."""
    return bool(_TRANSIENT_HTTP_RE.search(message))


def exec_or_throw_with_retry(
    runtime: ExecLike,
    command: str,
    args: list[str],
    label: str,
    options: WorkflowCommandOptions | None = None,
    *,
    sleep_fn: Callable[[float], object] | None = None,
    now_fn: Callable[[], float] | None = None,
    deadline_ms: float | None = None,
    retry_delays_ms: tuple[float, ...] = TRANSIENT_RETRY_DELAYS_MS,
    abort_check: Callable[[], bool] | None = None,
    cancel_event: threading.Event | None = None,
) -> str:
    """Execute a command with bounded backoff retries on transient HTTP 502/503/504 errors."""
    clock = (lambda: time.time() * 1000.0) if now_fn is None else now_fn
    sleeper = (lambda ms: time.sleep(max(0.0, ms / 1000.0))) if sleep_fn is None else sleep_fn
    existing_cancel = options.cancel_event if options is not None else None
    effective_cancel = cancel_event if cancel_event is not None else existing_cancel

    def _is_aborted() -> bool:
        return (abort_check is not None and abort_check()) or (
            effective_cancel is not None and effective_cancel.is_set()
        )

    for attempt in range(len(retry_delays_ms) + 1):
        if _is_aborted():
            raise WorkflowCommandTimeoutError(f"{label} aborted")
        call_opts = options
        if deadline_ms is not None or effective_cancel is not existing_cancel:
            remaining_ms = (
                deadline_ms - clock()
                if deadline_ms is not None
                else (options.timeout_ms if options is not None else None)
            )
            call_opts = WorkflowCommandOptions(
                cwd=options.cwd if options is not None else None,
                env=options.env if options is not None else None,
                timeout_ms=remaining_ms,
                cancel_event=effective_cancel,
            )
        try:
            return exec_or_throw(runtime, command, args, label, call_opts)
        except WorkflowCommandTimeoutError:
            raise
        except RuntimeError as exc:
            if _is_aborted():
                raise WorkflowCommandTimeoutError(
                    f"{label} aborted while retrying transient HTTP error: {exc}"
                ) from exc
            if attempt >= len(retry_delays_ms) or not is_transient_http_error(str(exc)):
                raise
            delay_ms = retry_delays_ms[attempt]
            if deadline_ms is not None and deadline_ms - clock() <= delay_ms:
                raise WorkflowCommandTimeoutError(
                    f"{label} timed out while retrying transient HTTP error: {exc}"
                ) from exc
            sleeper(delay_ms)
    raise RuntimeError(f"{label} failed: retry loop exited unexpectedly")  # pragma: no cover
