#!/usr/bin/env python3
"""Extract compact, agent-ready telemetry and skeletons from Antigravity logs."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import pathlib
import re
import sqlite3
import subprocess
import sys
import urllib.parse

sys.dont_write_bytecode = True
from dataclasses import dataclass, field
from typing import Any

UI_NOISE_TOOLS = {"update_focus", "update_steps"}
BIG_OUTPUT_BYTES = 16_000
MAX_PREVIEW_CHARS = 240
MAX_ERR_SNIPPET = 180
CHARS_PER_TOKEN = 4

EXIT_CODE_RE = re.compile(r"Command exited with code ([1-9]\d*)")
USER_REQ_RE = re.compile(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", re.DOTALL)
CREATED_RE = re.compile(r"Created At:\s*(\S+)")
COMPLETED_RE = re.compile(r"Completed At:\s*(\S+)")
SKILL_PATH_RE = re.compile(r"\.agents/skills/([a-zA-Z0-9_-]+)/SKILL\.md")
SLASH_CMD_RE = re.compile(r"(?:^|\s)/([a-zA-Z0-9_-]{2,40})\b")
CORRECTION_RE = re.compile(
    r"^(?:no[,!.\s]|stop\b|wrong\b|don't\b|do not\b|instead\b|actually[,:\s]|"
    r"wait[,:\s]|why did you\b|undo\b|revert\b|not what\b|fix that\b)",
    re.IGNORECASE,
)
NORMALIZE_HEX_RE = re.compile(r"\b[0-9a-f]{7,40}\b", re.IGNORECASE)
NORMALIZE_NUM_RE = re.compile(r"\b\d+\b")
NORMALIZE_PATH_RE = re.compile(r"/[^\s:'\"]+")
HEADER_LINE_RE = re.compile(r"^(?:Created At|Completed At):[^\n]*\n?", re.MULTILINE)
ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")
ISO_TS_RE = re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?")
ERR_LINE_RE = re.compile(
    r"(?:error|err\b|fail|404|not found|no such file|cannot|denied|exception|traceback|invalid|unexpected|missing|unknown|refused|timed out)",
    re.IGNORECASE,
)
BOILERPLATE_ERR_RE = re.compile(r"^(?:Command exited with code \d+\.?|Command output:?)$")


def est_tokens(text: str) -> int:
    return max(1, (len(text) + CHARS_PER_TOKEN - 1) // CHARS_PER_TOKEN) if text else 0


def clean_one_line(text: str, limit: int = MAX_PREVIEW_CHARS) -> str:
    collapsed = " ".join(text.replace("\t", " ").split())
    if len(collapsed) <= limit:
        return collapsed
    return collapsed[: limit - 3].rstrip() + "..."


def parse_iso_ts(raw: str | None) -> dt.datetime | None:
    if not raw:
        return None
    s = raw.strip().replace("Z", "+00:00")
    # Truncate sub-microsecond fractional digits if > 6 digits
    m = re.match(r"^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2})(\.(\d+))?(.*)$", s)
    if m:
        base, _, frac, tz = m.groups()
        base = base.replace(" ", "T")
        if frac:
            frac = (frac + "000000")[:6]
            s = f"{base}.{frac}{tz}"
        else:
            s = f"{base}{tz}"
    try:
        parsed = dt.datetime.fromisoformat(s)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone.utc)
        return parsed
    except ValueError:
        return None


def parse_since(raw: str | None) -> dt.datetime | None:
    if not raw:
        return None
    m = re.fullmatch(r"(\d+)\s*([dhm])", raw.strip().lower())
    if m:
        val, unit = int(m.group(1)), m.group(2)
        delta = {
            "d": dt.timedelta(days=val),
            "h": dt.timedelta(hours=val),
            "m": dt.timedelta(minutes=val),
        }[unit]
        return dt.datetime.now(dt.timezone.utc) - delta
    parsed = parse_iso_ts(raw)
    if parsed is None:
        raise ValueError(f"Invalid time expression: {raw!r} (expected e.g. 7d, 24h, or ISO date)")
    return parsed


def default_store_path(override: str | None) -> pathlib.Path:
    if override:
        return pathlib.Path(override).expanduser().resolve()
    env = os.environ.get("ANTIGRAVITY_HOME")
    if env:
        return pathlib.Path(env).expanduser().resolve()
    return (pathlib.Path.home() / ".gemini" / "antigravity").resolve()


def validate_antigravity_store(store: pathlib.Path) -> tuple[pathlib.Path, pathlib.Path]:
    db_path = store / "conversation_summaries.db"
    brain_dir = store / "brain"
    if not db_path.is_file() or not brain_dir.is_dir():
        sys.stderr.write(
            "Error: Only Antigravity local stores are supported right now. "
            f"Expected conversation_summaries.db and brain/ under {store}. "
            "Pass --store <path> if your Antigravity data lives elsewhere.\n"
        )
        raise SystemExit(2)
    return db_path, brain_dir


def discover_repo_matchers(repo: pathlib.Path) -> tuple[pathlib.Path, list[str]]:
    """Return repo root and path prefixes covering main checkout, sibling, and removed worktrees."""
    repo = repo.resolve()
    prefixes: list[str] = []
    try:
        top = subprocess.check_output(
            ["git", "-C", str(repo), "rev-parse", "--show-toplevel"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        repo_root = pathlib.Path(top).resolve()
    except subprocess.CalledProcessError:
        repo_root = repo

    prefixes.append(str(repo_root))

    try:
        wt_out = subprocess.check_output(
            ["git", "-C", str(repo_root), "worktree", "list", "--porcelain"],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        for line in wt_out.splitlines():
            if line.startswith("worktree "):
                p = line[len("worktree ") :].strip()
                if p and p not in prefixes:
                    prefixes.append(p)
    except subprocess.CalledProcessError:
        pass

    try:
        common = subprocess.check_output(
            ["git", "-C", str(repo_root), "rev-parse", "--path-format=absolute", "--git-common-dir"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip()
        common_path = pathlib.Path(common)
        # If common dir is <main>/.git, add <main> and check if repo sits under .../worktrees/<repo-name>/...
        if common_path.name == ".git":
            main_checkout = str(common_path.parent)
            if main_checkout not in prefixes:
                prefixes.append(main_checkout)
            repo_name = common_path.parent.name
            for part_idx, part in enumerate(repo_root.parts):
                if part == "worktrees" and part_idx + 1 < len(repo_root.parts):
                    wt_parent = str(pathlib.Path(*repo_root.parts[: part_idx + 2]))
                    if wt_parent not in prefixes:
                        prefixes.append(wt_parent)
                    break
            # Also match sibling worktrees/<repo_name>/ even if current repo is main checkout
            if repo_name:
                for p in list(prefixes):
                    parent = pathlib.Path(p).parent
                    if parent.name == repo_name and parent.parent.name == "worktrees":
                        if str(parent) not in prefixes:
                            prefixes.append(str(parent))
    except subprocess.CalledProcessError:
        pass

    return repo_root, prefixes


def matches_repo_uris(workspace_uris_raw: str, prefixes: list[str]) -> bool:
    if not workspace_uris_raw:
        return False
    try:
        uris = json.loads(workspace_uris_raw)
        if not isinstance(uris, list):
            uris = [str(workspace_uris_raw)]
    except json.JSONDecodeError:
        uris = [workspace_uris_raw]

    for uri in uris:
        s = str(uri)
        if s.startswith("file://"):
            s = urllib.parse.unquote(s[len("file://") :])
        for pref in prefixes:
            if s == pref or s.startswith(pref.rstrip("/") + "/"):
                return True
    return False


def relativize_path(
    path_str: str,
    repo_prefixes: list[str] | None = None,
    brain_dir: pathlib.Path | None = None,
) -> str:
    if not path_str:
        return path_str
    s = path_str
    if brain_dir is not None:
        bpref = str(brain_dir).rstrip("/") + "/"
        if s.startswith(bpref):
            rest = s[len(bpref) :]
            parts = rest.split("/", 1)
            if len(parts) == 2:
                return f"<brain>/{parts[0][:8]}/{parts[1]}"
            return f"<brain>/{parts[0][:8]}"
    if repo_prefixes:
        for pref in sorted((p.rstrip("/") for p in repo_prefixes if p), key=len, reverse=True):
            if s == pref:
                return "."
            if s.startswith(pref + "/"):
                rel = s[len(pref) + 1 :]
                # If prefix is .../worktrees/<repo_name>, strip the <worktree-branch>/ segment too
                p_parts = pathlib.Path(pref).parts
                if len(p_parts) >= 2 and p_parts[-2] == "worktrees" and "/" in rel:
                    return rel.split("/", 1)[1]
                return rel
    return s


def relativize_text(text: str, repo_prefixes: list[str] | None = None) -> str:
    if not text or not repo_prefixes:
        return text
    s = text
    for pref in sorted((p.rstrip("/") for p in repo_prefixes if p), key=len, reverse=True):
        p_parts = pathlib.Path(pref).parts
        if len(p_parts) >= 2 and p_parts[-2] == "worktrees":
            s = re.sub(re.escape(pref) + r"/[^/\s:'\"]+/", "", s)
        s = s.replace(pref + "/", "").replace(pref, ".")
    return s


def extract_error_body(content: str) -> str:
    cleaned = HEADER_LINE_RE.sub("", content)
    cleaned = ANSI_RE.sub("", cleaned)
    lines: list[str] = []
    for raw_line in cleaned.splitlines():
        if "\r" in raw_line:
            segs = [seg for seg in raw_line.split("\r") if seg.strip()]
            line = segs[-1] if segs else ""
        else:
            line = raw_line
        line = line.strip()
        if not line or BOILERPLATE_ERR_RE.match(line):
            continue
        lines.append(line)
    if not lines:
        return ""
    for line in lines:
        if ERR_LINE_RE.search(line):
            return clean_one_line(line, MAX_ERR_SNIPPET)
    return clean_one_line(" ".join(lines[-2:]), MAX_ERR_SNIPPET)


def normalize_error_key(snippet: str, repo_prefixes: list[str] | None = None) -> str:
    s = ISO_TS_RE.sub("<ts>", snippet)
    s = relativize_text(s, repo_prefixes)
    s = NORMALIZE_PATH_RE.sub("<abs_path>", s)
    s = NORMALIZE_HEX_RE.sub("<hex>", s)
    s = NORMALIZE_NUM_RE.sub("<n>", s)
    return clean_one_line(s, 130)


@dataclass
class ChildSummary:
    conv_id: str
    title: str
    steps: int
    input_tokens: int
    cache_read_tokens: int
    output_tokens: int
    errors: int
    error_snippets: list[str] = field(default_factory=list)


@dataclass
class ThreadMetrics:
    conv_id: str
    title: str
    last_modified: str
    parent_id: str
    is_retro_self: bool
    transcript_path: str
    steps_raw: int = 0
    steps_dedup: int = 0
    planner_turns: int = 0
    user_turns: int = 0
    input_tokens: int = 0
    cache_read_tokens: int = 0
    output_tokens: int = 0
    peak_context_tokens: int = 0
    cache_hit_pct: float = 0.0
    cache_drops: int = 0
    tool_calls_total: int = 0
    tool_errors: int = 0
    retry_clusters: int = 0
    redundant_reads: int = 0
    unused_reads: int = 0
    oversized_outputs: int = 0
    plan_bounces: int = 0
    user_corrections: int = 0
    child_count: int = 0
    child_errors: int = 0
    child_input_tokens: int = 0
    child_cache_read_tokens: int = 0
    child_output_tokens: int = 0
    anomaly_score: float = 0.0
    slow_score: float = 0.0
    opening_prompt: str = ""
    prompts: list[tuple[int, str, str]] = field(default_factory=list)
    skills_used: list[str] = field(default_factory=list)
    error_snippets: list[str] = field(default_factory=list)
    reread_paths: list[str] = field(default_factory=list)
    unused_read_paths: list[str] = field(default_factory=list)
    children: list[ChildSummary] = field(default_factory=list)
    skeleton_lines: list[tuple[bool, str]] = field(default_factory=list)

    @property
    def total_input_with_children(self) -> int:
        return self.input_tokens + self.child_input_tokens

    @property
    def total_cache_with_children(self) -> int:
        return self.cache_read_tokens + self.child_cache_read_tokens

    @property
    def total_output_with_children(self) -> int:
        return self.output_tokens + self.child_output_tokens


def extract_user_text(raw_content: str) -> str:
    m = USER_REQ_RE.search(raw_content)
    if m:
        return m.group(1).strip()
    return raw_content.strip()


def ranges_overlap(a: tuple[int | None, int | None], b: tuple[int | None, int | None]) -> bool:
    if a == (None, None) or b == (None, None):
        return True
    a_start = a[0] if a[0] is not None else 1
    a_end = a[1] if a[1] is not None else 10**9
    b_start = b[0] if b[0] is not None else 1
    b_end = b[1] if b[1] is not None else 10**9
    return not (a_end < b_start or b_end < a_start)


def summarize_tool_args(
    name: str,
    args: Any,
    repo_prefixes: list[str] | None = None,
    brain_dir: pathlib.Path | None = None,
) -> str:
    if not isinstance(args, dict):
        return clean_one_line(str(args), 80)
    if name == "read_file":
        p = relativize_path(str(args.get("Path") or ""), repo_prefixes, brain_dir)
        s, e = args.get("StartLine"), args.get("EndLine")
        loc = f"{p}:{s}-{e}" if s is not None or e is not None else p
        return clean_one_line(loc, 100)
    if name in ("edit_file", "write_file"):
        p = relativize_path(str(args.get("Path") or ""), repo_prefixes, brain_dir)
        return clean_one_line(p, 100)
    if name == "run_command":
        cmd = relativize_text(str(args.get("CommandLine") or args.get("toolSummary") or ""), repo_prefixes)
        return clean_one_line(cmd, 100)
    if name == "invoke_subagent":
        return clean_one_line(f"{args.get('TypeName', '')} ({args.get('Role', '')})", 80)
    if name == "search_web":
        return clean_one_line(str(args.get("query") or ""), 80)
    keys = ", ".join(f"{k}={clean_one_line(str(v), 35)}" for k, v in list(args.items())[:2])
    return clean_one_line(keys, 90)


def parse_transcript(
    conv_id: str,
    title: str,
    last_modified: str,
    parent_id: str,
    brain_dir: pathlib.Path,
    repo_prefixes: list[str] | None = None,
    known_skills: set[str] | None = None,
) -> ThreadMetrics:
    log_dir = brain_dir / conv_id / ".system_generated" / "logs"
    full_path = log_dir / "transcript_full.jsonl"
    compact_path = log_dir / "transcript.jsonl"
    src_path = full_path if full_path.is_file() else compact_path

    tm = ThreadMetrics(
        conv_id=conv_id,
        title=title or "",
        last_modified=last_modified or "",
        parent_id=parent_id or "",
        is_retro_self=bool(re.search(r"(^|\s)/retro\b|\bretrospective\b", title or "", re.IGNORECASE)),
        transcript_path=str(src_path) if src_path.is_file() else "",
    )
    if not src_path.is_file():
        return tm

    raw_lines = src_path.read_text(encoding="utf-8", errors="replace").splitlines()
    tm.steps_raw = len(raw_lines)

    # Deduplicate by step_index keeping the latest occurrence with its 1-based line number
    dedup_map: dict[int, tuple[int, dict[str, Any]]] = {}
    ordered_records: list[tuple[int, dict[str, Any]]] = []
    for line_no, line in enumerate(raw_lines, 1):
        if not line.strip():
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        si = obj.get("step_index")
        if isinstance(si, int):
            dedup_map[si] = (line_no, obj)
        else:
            ordered_records.append((line_no, obj))

    if dedup_map:
        dedup_records = [dedup_map[k] for k in sorted(dedup_map)]
    else:
        dedup_records = ordered_records
    tm.steps_dedup = len(dedup_records)

    prev_model: str | None = None
    prev_ctx = 0
    pending_tools: list[tuple[int, str, Any]] = []
    read_history: dict[str, list[tuple[int | None, int | None]]] = {}
    edited_paths: set[str] = set()
    read_paths_all: list[str] = []
    skills_seen: set[str] = set()
    last_cmd_sig: str | None = None
    consecutive_same_cmd = 0
    final_assistant_text = ""
    written_chunks: list[str] = []

    for line_no, obj in dedup_records:
        rtype = obj.get("type") or ""
        status = obj.get("status") or ""
        step_idx = obj.get("step_index", "?")
        content = obj.get("content") or ""

        if rtype == "USER_INPUT":
            tm.user_turns += 1
            utext = extract_user_text(content)
            preview = clean_one_line(utext, MAX_PREVIEW_CHARS)
            for sm in SKILL_PATH_RE.finditer(content):
                skills_seen.add(sm.group(1))
                if sm.group(1) == "retro":
                    tm.is_retro_self = True
            for scm in SLASH_CMD_RE.finditer(utext):
                cmd_name = scm.group(1)
                if cmd_name == "retro":
                    tm.is_retro_self = True
                if known_skills is None or cmd_name in known_skills or cmd_name == "retro":
                    skills_seen.add(cmd_name)
            if tm.user_turns == 1:
                tm.opening_prompt = preview
                tm.prompts.append((step_idx if isinstance(step_idx, int) else 0, "opening", preview))
                tm.skeleton_lines.append((True, f"L{line_no} USER: {preview}"))
            else:
                is_corr = bool(CORRECTION_RE.search(utext))
                if is_corr:
                    tm.user_corrections += 1
                    tm.prompts.append((step_idx if isinstance(step_idx, int) else 0, "correction", preview))
                    tm.skeleton_lines.append((True, f"L{line_no} [CORRECTION] USER: {preview}"))
                else:
                    if len(utext) <= 300:
                        tm.prompts.append((step_idx if isinstance(step_idx, int) else 0, "followup_short", preview))
                    tm.skeleton_lines.append((True, f"L{line_no} USER: {preview}"))

        elif rtype == "PLANNER_RESPONSE":
            tm.planner_turns += 1
            model = str(obj.get("model") or "")
            inp = int(obj.get("input_tokens") or 0)
            cache = int(obj.get("cache_read_tokens") or 0)
            out = int(obj.get("output_tokens") or 0)
            ctx = inp + cache
            tm.input_tokens += inp
            tm.cache_read_tokens += cache
            tm.output_tokens += out
            if ctx > tm.peak_context_tokens:
                tm.peak_context_tokens = ctx

            cache_drop_tag = ""
            if prev_model and model == prev_model and prev_ctx >= 15_000 and cache < 0.5 * prev_ctx:
                tm.cache_drops += 1
                cache_drop_tag = f" [CACHE_DROP {prev_ctx}->{cache}]"
            if model:
                prev_model = model
                prev_ctx = ctx

            if content:
                final_assistant_text = content

            if status == "ERROR" or obj.get("error"):
                tm.tool_errors += 1
                snip = clean_one_line(str(obj.get("error") or content or "planner error"), MAX_ERR_SNIPPET)
                tm.error_snippets.append(snip)
                tm.skeleton_lines.append((True, f"L{line_no} [ERR] PLANNER({model}): {snip}"))

            tcs = obj.get("tool_calls") or []
            pending_tools.clear()
            visible_calls: list[str] = []
            skill_reads_in_turn: list[str] = []
            for tc in tcs:
                if not isinstance(tc, dict):
                    continue
                tname = str(tc.get("name") or "")
                targs = tc.get("args")
                tm.tool_calls_total += 1
                pending_tools.append((line_no, tname, targs))

                if tname == "enter_plan_mode":
                    tm.plan_bounces += 1
                    visible_calls.append("[PLAN_BOUNCE] enter_plan_mode")
                    continue

                if tname in UI_NOISE_TOOLS:
                    continue

                arg_summary = summarize_tool_args(tname, targs, repo_prefixes, brain_dir)

                if tname == "read_file" and isinstance(targs, dict):
                    raw_fpath = str(targs.get("Path") or "")
                    fpath = relativize_path(raw_fpath, repo_prefixes, brain_dir)
                    if fpath:
                        read_paths_all.append(fpath)
                        sm = SKILL_PATH_RE.search(raw_fpath)
                        if sm:
                            skill_reads_in_turn.append(sm.group(1))
                        rng = (targs.get("StartLine"), targs.get("EndLine"))
                        prev_ranges = read_history.get(fpath, [])
                        if any(ranges_overlap(rng, pr) for pr in prev_ranges):
                            tm.redundant_reads += 1
                            tm.reread_paths.append(fpath)
                            visible_calls.append(f"[REREAD] read_file({arg_summary})")
                        else:
                            visible_calls.append(f"read_file({arg_summary})")
                        read_history.setdefault(fpath, []).append(rng)
                    continue

                if tname in ("edit_file", "write_file") and isinstance(targs, dict):
                    fpath = relativize_path(str(targs.get("Path") or ""), repo_prefixes, brain_dir)
                    if fpath:
                        edited_paths.add(fpath)
                        read_history.pop(fpath, None)
                    if tname == "write_file":
                        if targs.get("Content"):
                            written_chunks.append(str(targs["Content"]))
                    else:
                        if targs.get("Replacement"):
                            written_chunks.append(str(targs["Replacement"]))
                        for ed in targs.get("Edits") or []:
                            if isinstance(ed, dict) and ed.get("Replacement"):
                                written_chunks.append(str(ed["Replacement"]))
                    visible_calls.append(f"{tname}({arg_summary})")
                    continue

                if tname == "run_command" and isinstance(targs, dict):
                    cmd_sig = f"run_command:{clean_one_line(str(targs.get('CommandLine') or ''), 80)}"
                else:
                    cmd_sig = f"{tname}:{arg_summary[:60]}"
                if cmd_sig == last_cmd_sig:
                    consecutive_same_cmd += 1
                    if consecutive_same_cmd == 2:
                        tm.retry_clusters += 1
                else:
                    last_cmd_sig = cmd_sig
                    consecutive_same_cmd = 1

                visible_calls.append(f"{tname}({arg_summary})")

            if not tm.is_retro_self and 0 < len(skill_reads_in_turn) <= 2:
                skills_seen.update(skill_reads_in_turn)

            if visible_calls or cache_drop_tag:
                is_tagged = bool(cache_drop_tag) or any(
                    tag in c for c in visible_calls for tag in ("[ERR]", "[REREAD]", "[PLAN_BOUNCE]")
                )
                calls_str = "; ".join(visible_calls) if visible_calls else "text_response"
                tm.skeleton_lines.append(
                    (is_tagged, f"L{line_no} CALL({model} in={inp} cache={cache} out={out}){cache_drop_tag}: {calls_str}")
                )
            elif content:
                tm.skeleton_lines.append(
                    (False, f"L{line_no} REPLY({model} in={inp} cache={cache} out={out}): {clean_one_line(content, 120)}")
                )

        elif rtype in ("GENERIC", "ERROR_MESSAGE"):
            tname = ""
            targs: Any = None
            if pending_tools:
                _, tname, targs = pending_tools.pop(0)
            c_bytes = len(content.encode("utf-8", errors="replace"))
            exit_m = EXIT_CODE_RE.search(content) if tname == "run_command" else None
            is_err = rtype == "ERROR_MESSAGE" or status == "ERROR" or exit_m is not None
            is_big = c_bytes >= BIG_OUTPUT_BYTES
            if tname in UI_NOISE_TOOLS and not is_err and not is_big:
                continue

            dur_str = ""
            cm = CREATED_RE.search(content)
            dm = COMPLETED_RE.search(content)
            if cm and dm:
                t0, t1 = parse_iso_ts(cm.group(1)), parse_iso_ts(dm.group(1))
                if t0 and t1:
                    secs = max(0.0, (t1 - t0).total_seconds())
                    if secs >= 1.0:
                        dur_str = f" {secs:.1f}s"

            tags: list[str] = []
            err_body = ""
            if is_err:
                tm.tool_errors += 1
                code_str = f"exit={exit_m.group(1)} " if exit_m else ""
                tags.append(f"[ERR {code_str}{tname}]".strip())
                err_body = extract_error_body(content) or (f"exit {exit_m.group(1)}" if exit_m else "error")
                if tname == "run_command" and isinstance(targs, dict):
                    cmd_raw = clean_one_line(str(targs.get("CommandLine") or ""), 70)
                    cmd_ctx = relativize_text(cmd_raw, repo_prefixes)
                    err_snip = f"run_command({cmd_ctx}) -> {err_body}" if cmd_ctx else f"run_command: {err_body}"
                else:
                    err_snip = f"{tname or rtype}: {err_body}"
                tm.error_snippets.append(err_snip)
            if is_big:
                tm.oversized_outputs += 1
                tags.append(f"[BIG {c_bytes // 1024}KB]")

            if tags:
                snip = err_body if err_body else clean_one_line(HEADER_LINE_RE.sub("", content), 160)
                tm.skeleton_lines.append((True, f"L{line_no} {' '.join(tags)}{dur_str}: {snip}"))
            elif dur_str:
                tm.skeleton_lines.append((False, f"L{line_no} RESULT({tname or rtype}{dur_str})"))

    # Compute unused reads only for sessions that edited files (read-only sessions naturally read without editing)
    if edited_paths:
        reference_text = final_assistant_text + "\n" + "\n".join(written_chunks)
        seen_unused: set[str] = set()
        for fp in read_paths_all:
            is_instruction_doc = (
                (fp.startswith(".agents/skills/") or "/.agents/skills/" in fp)
                and not fp.endswith("/playbook.md")
            ) or fp.startswith(".agents/rules/") or "/.agents/rules/" in fp
            if fp in edited_paths or fp in seen_unused or is_instruction_doc:
                continue
            base = pathlib.Path(fp).name
            if base and base not in reference_text and fp not in reference_text:
                seen_unused.add(fp)
                tm.unused_read_paths.append(fp)
    tm.unused_reads = len(tm.unused_read_paths)

    tm.skills_used = sorted(skills_seen)
    denom = tm.input_tokens + tm.cache_read_tokens
    tm.cache_hit_pct = round(100.0 * tm.cache_read_tokens / denom, 1) if denom > 0 else 0.0
    return tm


def finalize_scores(tm: ThreadMetrics) -> None:
    tm.anomaly_score = round(
        tm.tool_errors * 10.0
        + tm.child_errors * 8.0
        + tm.retry_clusters * 8.0
        + tm.user_corrections * 7.0
        + tm.plan_bounces * 6.0
        + tm.cache_drops * 5.0
        + tm.redundant_reads * 4.0
        + tm.oversized_outputs * 3.0
        + tm.unused_reads * 1.5
        + (tm.total_input_with_children / 50_000.0),
        2,
    )
    tm.slow_score = round(
        tm.peak_context_tokens + tm.total_input_with_children + tm.planner_turns * 500.0,
        2,
    )


def render_thread_skeleton(tm: ThreadMetrics, max_tokens: int) -> str:
    header = [
        f"# Thread {tm.conv_id}",
        f"- Title: {tm.title or '(untitled)'}",
        f"- Last modified: {tm.last_modified}",
        f"- Turns: user={tm.user_turns}, planner={tm.planner_turns}, raw_lines={tm.steps_raw}, dedup_steps={tm.steps_dedup}",
        (
            f"- Tokens (root): in={tm.input_tokens:,}, cache_read={tm.cache_read_tokens:,} "
            f"({tm.cache_hit_pct}%), out={tm.output_tokens:,}, peak_ctx={tm.peak_context_tokens:,}"
        ),
        (
            f"- Friction: errors={tm.tool_errors}, retries={tm.retry_clusters}, rereads={tm.redundant_reads}, "
            f"unused_reads={tm.unused_reads}, big_outputs={tm.oversized_outputs}, "
            f"cache_drops={tm.cache_drops}, plan_bounces={tm.plan_bounces}, corrections={tm.user_corrections}, "
            f"anomaly_score={tm.anomaly_score}"
        ),
    ]
    if tm.skills_used:
        header.append(f"- Skills used: {', '.join(tm.skills_used)}")
    if tm.children:
        header.append(
            f"- Child subagents ({tm.child_count}): in={tm.child_input_tokens:,}, "
            f"cache_read={tm.child_cache_read_tokens:,}, out={tm.child_output_tokens:,}, errors={tm.child_errors}"
        )
        for ch in tm.children:
            header.append(
                f"  - [SUBAGENT] {ch.conv_id[:8]} steps={ch.steps} in={ch.input_tokens:,} "
                f"cache={ch.cache_read_tokens:,} out={ch.output_tokens:,} err={ch.errors} title={clean_one_line(ch.title, 70)}"
            )
            for esnip in ch.error_snippets[:3]:
                header.append(f"    - [SUBAGENT_ERR] {clean_one_line(esnip, 160)}")
    header.append("")
    header.append("## Timeline")

    body_lines = list(tm.skeleton_lines)
    full_text = "\n".join(header + [line for _, line in body_lines]) + "\n"
    if est_tokens(full_text) <= max_tokens:
        return full_text

    # Preserve first 2 lines, last 2 lines, and all tagged lines; drop routine middle lines if over budget
    kept: list[str] = []
    elided = 0
    total = len(body_lines)
    for idx, (is_tagged, line) in enumerate(body_lines):
        if idx < 2 or idx >= total - 2 or is_tagged:
            if elided > 0:
                kept.append(f"[... {elided} routine steps elided ...]")
                elided = 0
            kept.append(line)
        else:
            elided += 1
    if elided > 0:
        kept.append(f"[... {elided} routine steps elided ...]")

    trimmed = "\n".join(header + kept) + "\n"
    if est_tokens(trimmed) <= max_tokens:
        return trimmed

    # Hard cap fallback keeping header + as many kept lines as fit
    max_chars = max_tokens * CHARS_PER_TOKEN
    out_lines = list(header)
    cur_len = sum(len(x) + 1 for x in out_lines)
    for line in kept:
        if cur_len + len(line) + 60 > max_chars:
            out_lines.append("[... truncated to stay under thread token cap ...]")
            break
        out_lines.append(line)
        cur_len += len(line) + 1
    return "\n".join(out_lines) + "\n"


def pack_batches(thread_docs: list[tuple[str, str]], max_batch_tokens: int) -> list[tuple[str, list[str], int]]:
    batches: list[tuple[str, list[str], int]] = []
    cur_parts: list[str] = []
    cur_ids: list[str] = []
    cur_tokens = 0

    for cid, doc in thread_docs:
        wrapped = f"=== THREAD {cid} ===\n{doc}\n"
        t = est_tokens(wrapped)
        if cur_parts and cur_tokens + t > max_batch_tokens:
            batches.append(("\n".join(cur_parts), cur_ids, cur_tokens))
            cur_parts = []
            cur_ids = []
            cur_tokens = 0
        cur_parts.append(wrapped)
        cur_ids.append(cid)
        cur_tokens += t

    if cur_parts:
        batches.append(("\n".join(cur_parts), cur_ids, cur_tokens))
    return batches


def query_conversations(db_path: pathlib.Path) -> tuple[list[dict[str, Any]], dict[str, str]]:
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        cols = {row[1] for row in conn.execute("PRAGMA table_info(conversation_summaries)")}
        wanted = [
            "conversation_id",
            "title",
            "step_count",
            "last_modified_time",
            "workspace_uris",
            "status",
            "parent_conversation_id",
            "not_fully_idle",
        ]
        select_cols = [c if c in cols else f"'' AS {c}" for c in wanted]
        rows = conn.execute(
            f"SELECT {', '.join(select_cols)} FROM conversation_summaries ORDER BY last_modified_time DESC"
        ).fetchall()
        records = [dict(zip(wanted, r)) for r in rows]

        parent_map: dict[str, str] = {}
        tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "conversation_parents" in tables:
            for cid, pid in conn.execute("SELECT conversation_id, parent_id FROM conversation_parents"):
                if cid and pid:
                    parent_map[cid] = pid
        for rec in records:
            if rec.get("parent_conversation_id") and rec["conversation_id"] not in parent_map:
                parent_map[rec["conversation_id"]] = rec["parent_conversation_id"]
        return records, parent_map
    finally:
        conn.close()


def resolve_root_id(cid: str, parent_map: dict[str, str]) -> str:
    seen: set[str] = set()
    cur = cid
    while cur in parent_map and parent_map[cur] and cur not in seen:
        seen.add(cur)
        cur = parent_map[cur]
    return cur


def find_target_ancestor(cid: str, parent_map: dict[str, str], target_ids: set[str]) -> str | None:
    seen: set[str] = set()
    cur = cid
    while cur in parent_map and parent_map[cur] and cur not in seen:
        seen.add(cur)
        cur = parent_map[cur]
        if cur in target_ids:
            return cur
    return None


def run_scan(args: argparse.Namespace) -> int:
    store = default_store_path(args.store)
    db_path, brain_dir = validate_antigravity_store(store)
    repo_root, repo_prefixes = discover_repo_matchers(pathlib.Path(args.repo))
    skills_dir = repo_root / ".agents" / "skills"
    known_skills = {p.name for p in skills_dir.iterdir() if p.is_dir()} if skills_dir.is_dir() else None

    since_dt = parse_since(args.since)
    until_dt = parse_since(args.until)
    branch_filter = (args.branch or "").strip().lower()
    session_filters: list[str] = []
    for item in args.sessions or []:
        for part in item.split(","):
            p = part.strip()
            if p:
                session_filters.append(p)
    exclude_ids = [x.strip() for x in (args.exclude_id or []) if x.strip()]

    records, parent_map = query_conversations(db_path)

    # Filter records belonging to current repo (or explicitly requested by --sessions + their descendants)
    roots_by_id: dict[str, dict[str, Any]] = {}
    children_by_root: dict[str, list[dict[str, Any]]] = {}
    by_id = {r["conversation_id"]: r for r in records}

    if session_filters:
        target_ids = {
            r["conversation_id"]
            for r in records
            if any(r["conversation_id"].startswith(sf) for sf in session_filters)
        }
        for rec in records:
            cid = rec["conversation_id"]
            if cid in target_ids:
                roots_by_id[cid] = rec
            else:
                anc = find_target_ancestor(cid, parent_map, target_ids)
                if anc:
                    children_by_root.setdefault(anc, []).append(rec)
    else:
        for rec in records:
            if not matches_repo_uris(str(rec.get("workspace_uris") or ""), repo_prefixes):
                continue
            cid = rec["conversation_id"]
            root_id = resolve_root_id(cid, parent_map)
            if root_id == cid:
                roots_by_id[cid] = rec
            else:
                children_by_root.setdefault(root_id, []).append(rec)
                if root_id not in roots_by_id and root_id in by_id:
                    roots_by_id[root_id] = by_id[root_id]

    # Apply time, exclusion, and retro self-exclusion filters on roots
    matched_roots: list[ThreadMetrics] = []
    skipped_retro = 0
    for cid, rec in roots_by_id.items():
        if any(cid.startswith(ex) for ex in exclude_ids):
            continue
        if not args.include_retro:
            if str(rec.get("status") or "") == "RUNNING" or str(rec.get("not_fully_idle") or "").lower() in ("1", "true"):
                skipped_retro += 1
                continue
        lmt = parse_iso_ts(str(rec.get("last_modified_time") or ""))
        if since_dt and lmt and lmt < since_dt:
            continue
        if until_dt and lmt and lmt > until_dt:
            continue

        tm = parse_transcript(
            conv_id=cid,
            title=str(rec.get("title") or ""),
            last_modified=str(rec.get("last_modified_time") or ""),
            parent_id=str(rec.get("parent_conversation_id") or ""),
            brain_dir=brain_dir,
            repo_prefixes=repo_prefixes,
            known_skills=known_skills,
        )
        if not args.include_retro and tm.is_retro_self:
            skipped_retro += 1
            continue
        if branch_filter:
            haystack = f"{rec.get('workspace_uris', '')} {tm.title} {tm.opening_prompt}".lower()
            if branch_filter not in haystack:
                continue

        # Roll up child subagents
        for ch_rec in children_by_root.get(cid, []):
            ch_id = ch_rec["conversation_id"]
            ch_tm = parse_transcript(
                conv_id=ch_id,
                title=str(ch_rec.get("title") or ""),
                last_modified=str(ch_rec.get("last_modified_time") or ""),
                parent_id=cid,
                brain_dir=brain_dir,
                repo_prefixes=repo_prefixes,
                known_skills=known_skills,
            )
            tm.child_count += 1
            tm.child_input_tokens += ch_tm.input_tokens
            tm.child_cache_read_tokens += ch_tm.cache_read_tokens
            tm.child_output_tokens += ch_tm.output_tokens
            tm.child_errors += ch_tm.tool_errors
            dedup_child_errs = list(dict.fromkeys(ch_tm.error_snippets))[:5]
            tm.children.append(
                ChildSummary(
                    conv_id=ch_id,
                    title=ch_tm.title,
                    steps=ch_tm.steps_dedup,
                    input_tokens=ch_tm.input_tokens,
                    cache_read_tokens=ch_tm.cache_read_tokens,
                    output_tokens=ch_tm.output_tokens,
                    errors=ch_tm.tool_errors,
                    error_snippets=dedup_child_errs,
                )
            )
            tm.error_snippets.extend(ch_tm.error_snippets)

        total_in = tm.input_tokens + tm.child_input_tokens
        total_cache = tm.cache_read_tokens + tm.child_cache_read_tokens
        total_denom = total_in + total_cache
        tm.cache_hit_pct = round(100.0 * total_cache / total_denom, 1) if total_denom > 0 else 0.0
        finalize_scores(tm)
        matched_roots.append(tm)

    matched_roots.sort(key=lambda x: x.last_modified, reverse=True)
    if args.limit and args.limit > 0:
        matched_roots = matched_roots[: args.limit]

    # Select threads for deep reading
    selected: list[ThreadMetrics] = []
    if len(matched_roots) <= 3:
        selected = list(matched_roots)
    else:
        by_anom = sorted([t for t in matched_roots if t.anomaly_score > 0], key=lambda x: -x.anomaly_score)
        selected.extend(by_anom[: args.top_anomalies])
        selected_ids = {t.conv_id for t in selected}
        passing_pool = [t for t in matched_roots if t.conv_id not in selected_ids and t.planner_turns > 0]
        by_slow = sorted(passing_pool, key=lambda x: -x.slow_score)
        selected.extend(by_slow[: args.top_slow])

    run_id = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H-%M-%SZ")
    out_dir = pathlib.Path(args.out).resolve() if args.out else (repo_root / ".scratch" / "retro" / run_id)
    threads_dir = out_dir / "threads"
    batches_dir = out_dir / "batches"
    threads_dir.mkdir(parents=True, exist_ok=True)
    batches_dir.mkdir(parents=True, exist_ok=True)

    # Write prompts.tsv across all matched roots
    prompt_lines = ["conv_id\tstep\tkind\tpreview"]
    for tm in matched_roots:
        for step_idx, kind, preview in tm.prompts:
            prompt_lines.append(f"{tm.conv_id[:8]}\t{step_idx}\t{kind}\t{preview}")
    (out_dir / "prompts.tsv").write_text("\n".join(prompt_lines) + "\n", encoding="utf-8")

    # Write thread skeletons and pack batches
    thread_docs: list[tuple[str, str]] = []
    for tm in selected:
        skel = render_thread_skeleton(tm, args.max_thread_tokens)
        (threads_dir / f"{tm.conv_id}.md").write_text(skel, encoding="utf-8")
        thread_docs.append((tm.conv_id, skel))

    batches = pack_batches(thread_docs, args.max_batch_tokens)
    batch_manifest: list[tuple[str, list[str], int]] = []
    for idx, (content, ids, tok) in enumerate(batches, 1):
        bname = f"batch_{idx:02d}.md"
        (batches_dir / bname).write_text(content, encoding="utf-8")
        batch_manifest.append((f"batches/{bname}", ids, tok))

    # Aggregate stats for summary.md
    total_in = sum(t.total_input_with_children for t in matched_roots)
    total_cache = sum(t.total_cache_with_children for t in matched_roots)
    total_out = sum(t.total_output_with_children for t in matched_roots)
    total_children = sum(t.child_count for t in matched_roots)
    total_errors = sum(t.tool_errors + t.child_errors for t in matched_roots)
    total_bounces = sum(t.plan_bounces for t in matched_roots)
    total_rereads = sum(t.redundant_reads for t in matched_roots)
    total_unused = sum(t.unused_reads for t in matched_roots)
    overall_cache_pct = round(100.0 * total_cache / max(1, total_in + total_cache), 1)

    err_clusters: dict[str, list[Any]] = {}
    reread_counts: dict[str, int] = {}
    unused_counts: dict[str, int] = {}
    for t in matched_roots:
        for snip in t.error_snippets:
            k = normalize_error_key(snip, repo_prefixes)
            entry = err_clusters.setdefault(k, [0, set()])
            entry[0] += 1
            entry[1].add(t.conv_id[:8])
        for p in t.reread_paths:
            reread_counts[p] = reread_counts.get(p, 0) + 1
        for p in t.unused_read_paths:
            unused_counts[p] = unused_counts.get(p, 0) + 1

    anom_ids = {t.conv_id for t in sorted([x for x in selected if x.anomaly_score > 0], key=lambda x: -x.anomaly_score)[: args.top_anomalies]}
    summary_lines = [
        "# Retro Extraction Summary",
        "",
        f"- **Repository:** `{repo_root}`",
        f"- **Matched root conversations:** {len(matched_roots)} (rolled up {total_children} child subagents; skipped {skipped_retro} active/retro threads)",
        f"- **Selected for deep reading:** {len(selected)} threads packed into {len(batch_manifest)} batch(es)",
        f"- **Token totals (with subagents):** fresh_input={total_in:,}, cache_read={total_cache:,} ({overall_cache_pct}% hit), output={total_out:,}",
        f"- **Friction totals:** errors={total_errors}, rereads={total_rereads}, unused_reads={total_unused}, plan_bounces={total_bounces}",
        "",
        "## Selected Threads",
        "",
        "| Thread | Bucket | Anomaly | Peak Ctx | Fresh In | Cache % | Errors | Rereads | Bounces | Title |",
        "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |",
    ]
    for t in selected:
        bucket = "anomaly" if (t.conv_id in anom_ids and t.anomaly_score > 0) else "slow-pass"
        summary_lines.append(
            f"| `{t.conv_id[:8]}` | {bucket} | {t.anomaly_score} | {t.peak_context_tokens:,} | "
            f"{t.total_input_with_children:,} | {t.cache_hit_pct}% | {t.tool_errors + t.child_errors} | "
            f"{t.redundant_reads} | {t.plan_bounces} | {clean_one_line(t.title, 45)} |"
        )

    summary_lines.extend(["", "## Batch Manifest", "", "| Batch | Threads | Est. Tokens |", "| :--- | :--- | ---: |"])
    for bpath, ids, tok in batch_manifest:
        summary_lines.append(f"| `{bpath}` | {', '.join(i[:8] for i in ids)} | {tok:,} |")

    if err_clusters:
        summary_lines.extend(
            ["", "## Top Normalized Error Clusters", "", "| Count | Threads | Pattern |", "| ---: | :--- | :--- |"]
        )
        for pat, (cnt, tids) in sorted(err_clusters.items(), key=lambda x: (-x[1][0], -len(x[1][1])))[:20]:
            tid_list = sorted(tids)
            tid_str = ", ".join(tid_list[:4]) + (f" (+{len(tid_list) - 4})" if len(tid_list) > 4 else "")
            summary_lines.append(f"| {cnt} | `{tid_str}` | `{pat}` |")

    if reread_counts or unused_counts:
        summary_lines.extend(["", "## Top Wasted File Reads", "", "| Kind | Count | Path |", "| :--- | ---: | :--- |"])
        for fp, cnt in sorted(reread_counts.items(), key=lambda x: -x[1])[:8]:
            summary_lines.append(f"| reread | {cnt} | `{clean_one_line(fp, 90)}` |")
        for fp, cnt in sorted(unused_counts.items(), key=lambda x: -x[1])[:8]:
            summary_lines.append(f"| unused | {cnt} | `{clean_one_line(fp, 90)}` |")

    (out_dir / "summary.md").write_text("\n".join(summary_lines) + "\n", encoding="utf-8")

    # Write machine-readable metrics.json
    metrics_payload = {
        "repo_root": str(repo_root),
        "matched_roots": len(matched_roots),
        "rolled_up_children": total_children,
        "skipped_retro": skipped_retro,
        "selected_ids": [t.conv_id for t in selected],
        "batches": [{"path": p, "thread_ids": ids, "est_tokens": tok} for p, ids, tok in batch_manifest],
        "threads": [
            {
                "conv_id": t.conv_id,
                "title": t.title,
                "last_modified": t.last_modified,
                "user_turns": t.user_turns,
                "planner_turns": t.planner_turns,
                "input_tokens": t.input_tokens,
                "cache_read_tokens": t.cache_read_tokens,
                "output_tokens": t.output_tokens,
                "peak_context_tokens": t.peak_context_tokens,
                "cache_hit_pct": t.cache_hit_pct,
                "cache_drops": t.cache_drops,
                "tool_errors": t.tool_errors,
                "retry_clusters": t.retry_clusters,
                "redundant_reads": t.redundant_reads,
                "unused_reads": t.unused_reads,
                "oversized_outputs": t.oversized_outputs,
                "plan_bounces": t.plan_bounces,
                "user_corrections": t.user_corrections,
                "child_count": t.child_count,
                "child_errors": t.child_errors,
                "child_input_tokens": t.child_input_tokens,
                "anomaly_score": t.anomaly_score,
                "slow_score": t.slow_score,
                "skills_used": t.skills_used,
            }
            for t in matched_roots
        ],
    }
    (out_dir / "metrics.json").write_text(json.dumps(metrics_payload, indent=2) + "\n", encoding="utf-8")

    print(
        f"out_dir={out_dir}\n"
        f"matched_roots={len(matched_roots)} rolled_up_children={total_children} "
        f"selected={len(selected)} batches={len(batch_manifest)} skipped_retro={skipped_retro}"
    )
    return 0


def run_drill(args: argparse.Namespace) -> int:
    store = default_store_path(args.store)
    _, brain_dir = validate_antigravity_store(store)

    prefix = args.conv_id.strip()
    matches = [p for p in brain_dir.iterdir() if p.is_dir() and p.name.startswith(prefix)]
    if not matches:
        sys.stderr.write(f"Error: No conversation directory matching prefix {prefix!r} under {brain_dir}\n")
        return 1
    if len(matches) > 1:
        names = ", ".join(m.name[:12] for m in matches[:5])
        sys.stderr.write(f"Error: Ambiguous prefix {prefix!r} matched {len(matches)} conversations ({names})\n")
        return 1

    log_dir = matches[0] / ".system_generated" / "logs"
    src = log_dir / "transcript_full.jsonl"
    if not src.is_file():
        src = log_dir / "transcript.jsonl"
    if not src.is_file():
        sys.stderr.write(f"Error: No transcript file found under {log_dir}\n")
        return 1

    m = re.fullmatch(r"(\d+):(\d+)", args.lines.strip())
    if not m:
        sys.stderr.write(f"Error: Invalid --lines {args.lines!r}; expected start:end (1-based)\n")
        return 2
    start, end = int(m.group(1)), int(m.group(2))
    if start < 1 or end < start:
        sys.stderr.write("Error: --lines requires 1 <= start <= end\n")
        return 2

    lines = src.read_text(encoding="utf-8", errors="replace").splitlines()
    out: list[str] = []
    total_chars = 0
    for idx in range(start, min(end, len(lines)) + 1):
        raw = lines[idx - 1]
        try:
            obj = json.loads(raw)
            formatted = (
                f"L{idx} step={obj.get('step_index')} type={obj.get('type')} "
                f"status={obj.get('status')} model={obj.get('model', '')}\n"
            )
            if obj.get("tool_calls"):
                formatted += f"  tool_calls={json.dumps(obj['tool_calls'])[:800]}\n"
            if obj.get("error"):
                formatted += f"  error={str(obj['error'])[:800]}\n"
            if obj.get("content"):
                formatted += f"  content={str(obj['content'])[:2500]}\n"
        except json.JSONDecodeError:
            formatted = f"L{idx} raw={raw[:1000]}\n"
        if total_chars + len(formatted) > args.max_chars:
            out.append(f"[... truncated at --max-chars={args.max_chars} ...]\n")
            break
        out.append(formatted)
        total_chars += len(formatted)

    sys.stdout.write("".join(out))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Extract Antigravity conversation telemetry for /retro.")
    sub = parser.add_subparsers(dest="command", required=True)

    scan = sub.add_parser("scan", help="Scan Antigravity logs for the current repository.")
    scan.add_argument("--repo", default=".", help="Repository path (default: current directory).")
    scan.add_argument("--store", default=None, help="Antigravity store path (default: $ANTIGRAVITY_HOME or ~/.gemini/antigravity).")
    scan.add_argument("--out", default=None, help="Output directory (default: <repo>/.scratch/retro/<timestamp>/).")
    scan.add_argument("--since", default=None, help="Lower time bound (e.g. 7d, 24h, or ISO date).")
    scan.add_argument("--until", default=None, help="Upper time bound (e.g. 7d, 24h, or ISO date).")
    scan.add_argument("--branch", default=None, help="Filter by substring in workspace URI, title, or opening prompt.")
    scan.add_argument("--sessions", action="append", default=[], help="Target conversation ID or prefix (repeatable or comma-separated).")
    scan.add_argument("--limit", type=int, default=0, help="Max newest matched root conversations (0 = unlimited).")
    scan.add_argument("--top-anomalies", type=int, default=15, help="Top anomaly threads to extract (default: 15).")
    scan.add_argument("--top-slow", type=int, default=5, help="Top slow passing threads to extract (default: 5).")
    scan.add_argument("--max-thread-tokens", type=int, default=4500, help="Estimated token cap per thread skeleton (default: 4500).")
    scan.add_argument("--max-batch-tokens", type=int, default=28000, help="Estimated token cap per worker batch (default: 28000).")
    scan.add_argument("--include-retro", action="store_true", help="Include active and prior /retro sessions.")
    scan.add_argument("--exclude-id", action="append", default=[], help="Conversation ID or prefix to exclude.")

    drill = sub.add_parser("drill", help="Inspect exact 1-based lines from a raw Antigravity transcript.")
    drill.add_argument("conv_id", help="Conversation ID or unique prefix.")
    drill.add_argument("--lines", required=True, help="1-based inclusive line range, e.g. 12:45.")
    drill.add_argument("--store", default=None, help="Antigravity store path.")
    drill.add_argument("--max-chars", type=int, default=12000, help="Max output characters (default: 12000).")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "scan":
        return run_scan(args)
    if args.command == "drill":
        return run_drill(args)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
