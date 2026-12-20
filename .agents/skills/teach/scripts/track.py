#!/usr/bin/env python3
"""Deterministic workspace CLI for the teach skill.

Manages topic tracks in `.scratch/teach/tracks.json` and validates lesson files.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import urllib.parse
from dataclasses import dataclass
from typing import Any

sys.dont_write_bytecode = True

STOP_WORDS = frozenset({"about", "and", "for", "from", "how", "into", "the", "using", "why", "with"})
REQUIRED_SECTIONS = ("core concepts", "interactive retrieval drill")
REQUIRED_ROADMAP_SECTIONS = ("goal", "concept map", "curriculum")
ALLOWED_ROADMAP_STATUSES = ("Planned", "Learning", "Mastered", "Review due")
ROADMAP_STATUS_MAP = {status.lower(): status for status in ALLOWED_ROADMAP_STATUSES}
ALLOWED_MERMAID_TYPES = (
    ("flowchart TD", "flowchart"),
    ("flowchart LR", "flowchart"),
    ("graph TD", "flowchart"),
    ("graph LR", "flowchart"),
    ("sequenceDiagram", "sequence"),
    ("stateDiagram-v2", "state"),
    ("stateDiagram", "state"),
    ("classDiagram", "class"),
    ("erDiagram", "er"),
    ("xychart-beta", "xychart"),
)
ROADMAP_MERMAID_TYPES = (
    ("flowchart TD", "flowchart"),
    ("flowchart LR", "flowchart"),
    ("graph TD", "flowchart"),
    ("graph LR", "flowchart"),
    ("stateDiagram-v2", "state"),
    ("stateDiagram", "state"),
)
MAX_MERMAID_BLOCKS = 3
MAX_MERMAID_NODES = 10
MAX_ROADMAP_MERMAID_NODES = 12
MAX_LESSON_IMAGES = 2

LESSON_FILENAME_RE = re.compile(r"^([0-9]{4})-([a-z0-9-]+)\.md$")
NUMBERED_MD_RE = re.compile(r"^([0-9]{4})-.*\.md$")
FENCE_RE = re.compile(r"^\s*(`{3,}|~{3,})(.*)$")
H1_RE = re.compile(r"^# Lesson ([0-9]{4}):\s+(.+)$")
ROADMAP_H1_RE = re.compile(r"^# Roadmap:\s+(.+)$")
H2_RE = re.compile(r"^##\s+(.+)$")
Q_HEADING_RE = re.compile(r"^###\s+question(?:\s|$)", re.IGNORECASE)
BR_TAG_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
META_SEP_RE = re.compile(r"[·|•]")
META_LESSON_SEG_RE = re.compile(r"^lesson\s+[0-9]+$")
META_KEY_RE = re.compile(r"^(?:\*\*([^*:]+):\*\*|\*\*([^*:]+)\*\*:|([a-z][a-z0-9 _-]*):)(?!//)")
MERMAID_FILL_RE = re.compile(r"(?:^|[\s,])fill\s*:\s*([^,\s;]+)", re.IGNORECASE)
MERMAID_COLOR_RE = re.compile(r"(?:^|[\s,])color\s*:\s*([^,\s;]+)", re.IGNORECASE)
MIN_CONTRAST_RATIO = 4.5
NAMED_COLORS: dict[str, tuple[int, int, int]] = {
    "black": (0, 0, 0),
    "white": (255, 255, 255),
    "red": (255, 0, 0),
    "green": (0, 128, 0),
    "blue": (0, 0, 255),
    "yellow": (255, 255, 0),
    "gray": (128, 128, 128),
    "grey": (128, 128, 128),
    "cyan": (0, 255, 255),
    "aqua": (0, 255, 255),
    "magenta": (255, 0, 255),
    "fuchsia": (255, 0, 255),
    "orange": (255, 165, 0),
    "purple": (128, 0, 128),
    "silver": (192, 192, 192),
    "navy": (0, 0, 128),
    "teal": (0, 128, 128),
    "lime": (0, 255, 0),
    "maroon": (128, 0, 0),
    "olive": (128, 128, 0),
}
IMAGE_ONLY_RE = re.compile(r"^!\[.*\]\(.*\)$")
INLINE_CODE_RE = re.compile(r"`[^`]*`")
MD_LINK_TEXT_RE = re.compile(r"\[([^\]]*)\]\([^)]*\)")
IMG_RE = re.compile(r"!\[[^\]]*\]\((<[^>]+>|[^)]+)\)")
LINK_RE = re.compile(r"\[[^\]]*\]\((<[^>]+>|[^)]+)\)")
OPTION_RE = re.compile(r"^[*+-]\s+\*\*([A-D])\)\*\*")
SUMMARY_TAG_RE = re.compile(r"<summary>.*?</summary>", re.IGNORECASE | re.DOTALL)
SOURCES_SUMMARY_RE = re.compile(r"^<summary>.*primary\s+sources.*</summary>$", re.IGNORECASE)
CORRECT_ANSWER_RE = re.compile(r">\s*\*\*Correct Answer:\s*([A-Da-d])\*\*", re.IGNORECASE)
WHY_RE = re.compile(r">\s*\*\*why:\*\*", re.IGNORECASE)
ABBREV_RE = re.compile(r"(^|[^A-Za-z])(e\.g|i\.e|vs|Dr|Mr|Ms|cf)$")
SINGLE_INITIAL_RE = re.compile(r"(^|\s)[A-Za-z]$")
IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]*")
FULL_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]*$")
POSITIVE_INT_RE = re.compile(r"^[1-9][0-9]*$")
NON_NEG_INT_RE = re.compile(r"^[0-9]+$")
SEQ_KEYWORDS_RE = re.compile(
    r"^(autonumber|activate|deactivate|[Nn]ote|loop|alt|else|opt|par|and|critical|option|break|rect|end|title|box|link|links|properties)([\s:]|$)"
)
SEQ_DECL_RE = re.compile(r"^(create\s+)?(participant|actor)\s+")
SEQ_ARROW_RE = re.compile(r"(<<-->>|<<->>|-->>|->>|-->|->|--x|-x|--\)|-\))")
FLOW_KEYWORDS_RE = re.compile(r"^(subgraph|end|direction|style|classDef|class|linkStyle|click|accTitle|accDescr)(\s|$)")
FLOW_RESERVED_RE = re.compile(r"^(end|subgraph|direction|style|classDef|class|linkStyle|click|flowchart)$")
FLOW_EDGE_OP_RE = re.compile(r"(<-->|o--o|x--x|-->|---|-\.->|==>|--o|--x|->|&|;)")
STATE_KEYWORDS_RE = re.compile(r"^(note|end\s+note|direction|classDef|class|style|accTitle|accDescr|\})(\s|$)")
STATE_COLON_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_-]*)\s*:")
CLASS_KEYWORDS_RE = re.compile(r"^(direction|namespace|note|classDef|style|cssClass|click|link|accTitle|accDescr|\})(\s|$)")
CLASS_REL_RE = re.compile(r"(<\|--|\|\|--|\*--|o--|-->|--|\.\.>|\.\.\|>|<\.\.|\|\.\.)")
ER_KEYWORDS_RE = re.compile(r"^(direction|accTitle|accDescr|style|classDef|class|\})(\s|$)")
ER_REL_RE = re.compile(r"(?:\|\||\|o|o\||\}\||\|\{|\}o|o\{)(?:--|\.\.)(?:\|\||\|o|o\||\}\||\|\{|\}o|o\{)")
XY_AXIS_CATS_RE = re.compile(r'^x-axis\s+(?:"[^"]*"\s+)?\[([^\]]*)\]', re.IGNORECASE)
BARE_URL_RE = re.compile(r"https?://[^\s)>\"'`\]]+")
GFM_TABLE_SEP_RE = re.compile(r"^:?-{3,}:?$")
MERMAID_HEADER_RE = re.compile(
    r"^(flowchart|graph|sequenceDiagram|stateDiagram-v2|stateDiagram|classDiagram|erDiagram|xychart-beta)(\s|;|$)"
)


HELP_TEXT = """\
Usage: track.py <command> [args] [options]

Commands:
  status [topic]                      Inspect tracks.json and workspace files
  init <topic> [--title <name>]       Create track directory and activate in tracks.json
  use <topic>                         Set activeTrack to an existing track
  complete <topic> [--lesson N]       Mark lesson completed and advance currentLesson
  validate <lesson-path> [--sync]     Validate lesson structure, drill, visuals, links, and sources
  validate-roadmap <topic-or-path>    Validate ROADMAP.md structure, Mermaid map, and statuses

Options:
  --root <dir>   Override workspace root (default: <repo>/.scratch/teach)
  -h, --help     Show this help message
"""


class TrackError(Exception):
    """Domain or CLI usage error reported to stderr with exit code 1."""


@dataclass
class ValidationIssue:
    message: str
    line: int = 0


def is_strict_int(val: Any) -> bool:
    return isinstance(val, int) and not isinstance(val, bool)


def slugify(text: str) -> str:
    lowered = text.lower()
    slug = re.sub(r"[^a-z0-9]+", "-", lowered)
    return slug.strip("-")


def pad4(num: int) -> str:
    return f"{num:04d}"


def iso_now() -> str:
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def to_file_uri(abs_path: str) -> str:
    return "file://" + urllib.parse.quote(abs_path, safe="/")


def abs_path_of(target: str, base: str | None = None) -> str:
    if base is None:
        base = os.getcwd()
    joined = target if os.path.isabs(target) else os.path.join(base, target)
    return str(pathlib.Path(joined).resolve(strict=False))


def resolve_repo_root(cwd: str | None = None) -> str:
    if cwd is None:
        cwd = os.getcwd()
    try:
        out = subprocess.check_output(
            ["git", "-C", cwd, "rev-parse", "--show-toplevel"],
            text=True,
            stderr=subprocess.DEVNULL,
            timeout=5,
        ).strip()
        if out:
            return out
    except (subprocess.SubprocessError, OSError):
        pass
    return abs_path_of(cwd)


def resolve_teach_root(explicit_root: str, cwd: str | None = None) -> str:
    if cwd is None:
        cwd = os.getcwd()
    if explicit_root:
        return abs_path_of(explicit_root, cwd)
    return os.path.join(resolve_repo_root(cwd), ".scratch", "teach")


def relative_to(base: str, target: str) -> str:
    base_clean = base.rstrip("/")
    if target == base_clean:
        return "."
    prefix = base_clean + "/"
    if target.startswith(prefix):
        return target[len(prefix) :]
    return ".."


def default_title_from_topic(topic: str, slug: str) -> str:
    trimmed = topic.strip()
    if trimmed != slug and re.search(r"[A-Z\s]", trimmed):
        return trimmed
    parts = [p for p in slug.split("-") if p]
    return " ".join(p[0].upper() + p[1:] for p in parts)


def compute_mission_file_path(root_dir: str, slug: str) -> str:
    abs_mission = os.path.join(root_dir, slug, "MISSION.md")
    repo_root = resolve_repo_root(root_dir)
    rel = relative_to(repo_root, abs_mission)
    if rel != ".." and rel:
        return rel
    return f"{slug}/MISSION.md"


def read_tracks_registry(root_dir: str) -> dict[str, Any]:
    tracks_json = os.path.join(root_dir, "tracks.json")
    if not os.path.isfile(tracks_json):
        return {"activeTrack": None, "tracks": {}}
    try:
        with open(tracks_json, encoding="utf-8") as fh:
            raw = json.load(fh)
    except json.JSONDecodeError as exc:
        raise TrackError(f"Invalid JSON in {tracks_json}: {exc}. Repair tracks.json before running track commands.")
    if not isinstance(raw, dict):
        raise TrackError(f"Invalid JSON in {tracks_json}: expected top-level object. Repair tracks.json before running track commands.")

    now = iso_now()
    tracks_out: dict[str, dict[str, Any]] = {}
    if "tracks" in raw:
        raw_tracks = raw["tracks"]
        if not isinstance(raw_tracks, dict):
            raise TrackError(
                f'Invalid tracks.json: field "tracks" must be an object (got {type(raw_tracks).__name__}).'
            )
    else:
        raw_tracks = {}

    for key, value in raw_tracks.items():
        if not isinstance(value, dict):
            continue
        raw_slug = value.get("slug")
        slug = raw_slug if isinstance(raw_slug, str) else str(key)

        if "completedLessons" in value:
            completed = value["completedLessons"]
            if not is_strict_int(completed):
                raise TrackError(
                    f'Invalid tracks.json: track "{slug}" field "completedLessons" must be an integer (got {type(completed).__name__}: {completed!r}).'
                )
            if completed < 0:
                raise TrackError(
                    f'Invalid tracks.json: track "{slug}" field "completedLessons" must be >= 0 (got {completed}).'
                )
        else:
            completed = 0

        if "currentLesson" in value:
            current = value["currentLesson"]
            if not is_strict_int(current):
                raise TrackError(
                    f'Invalid tracks.json: track "{slug}" field "currentLesson" must be an integer (got {type(current).__name__}: {current!r}).'
                )
            if current < 1:
                raise TrackError(
                    f'Invalid tracks.json: track "{slug}" field "currentLesson" must be >= 1 (got {current}).'
                )
        else:
            current = 1

        raw_title = value.get("title")
        raw_created = value.get("createdAt")
        raw_mission = value.get("missionFile")
        tracks_out[slug] = {
            "title": raw_title if isinstance(raw_title, str) else slug,
            "slug": slug,
            "createdAt": raw_created if isinstance(raw_created, str) else now,
            "missionFile": raw_mission if isinstance(raw_mission, str) else compute_mission_file_path(root_dir, slug),
            "completedLessons": completed,
            "currentLesson": current,
        }

    raw_active = raw.get("activeTrack")
    if raw_active is None:
        active_track = None
    elif isinstance(raw_active, str) and raw_active.strip():
        active_track = raw_active
        if active_track not in tracks_out:
            raise TrackError(
                f'Invalid tracks.json: "activeTrack" references unknown track "{active_track}".'
            )
    else:
        raise TrackError(
            f'Invalid tracks.json: field "activeTrack" must be null or a track slug string (got {raw_active!r}).'
        )

    return {"activeTrack": active_track, "tracks": tracks_out}


def write_tracks_registry(root_dir: str, registry: dict[str, Any]) -> None:
    os.makedirs(root_dir, exist_ok=True)
    tracks_json = os.path.join(root_dir, "tracks.json")
    tmp_path = ""
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=root_dir,
            prefix=".tracks.json.",
            delete=False,
        ) as tmp:
            tmp_path = tmp.name
            json.dump(registry, tmp, indent=2)
            tmp.write("\n")
        os.replace(tmp_path, tracks_json)
    except Exception:
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)
        raise


def inspect_file_state(file_path: str) -> dict[str, Any]:
    uri = to_file_uri(file_path)
    if not os.path.isfile(file_path):
        return {"path": file_path, "uri": uri, "exists": False, "nonEmpty": False}
    with open(file_path, encoding="utf-8", errors="replace") as fh:
        content = fh.read()
    return {"path": file_path, "uri": uri, "exists": True, "nonEmpty": bool(content.strip())}


def list_numbered_md(dir_path: str) -> list[dict[str, Any]]:
    if not os.path.isdir(dir_path):
        return []
    entries: list[dict[str, Any]] = []
    for name in os.listdir(dir_path):
        full = os.path.join(dir_path, name)
        if not os.path.isfile(full):
            continue
        match = NUMBERED_MD_RE.match(name)
        if match:
            entries.append(
                {
                    "number": int(match.group(1)),
                    "name": name,
                    "path": full,
                    "uri": to_file_uri(full),
                }
            )
    entries.sort(key=lambda item: (item["number"], item["name"]))
    return entries


def list_md_names(dir_path: str) -> list[str]:
    if not os.path.isdir(dir_path):
        return []
    names = [
        name
        for name in os.listdir(dir_path)
        if name.endswith(".md") and os.path.isfile(os.path.join(dir_path, name))
    ]
    names.sort()
    return names


def inspect_track_summary(
    root_dir: str,
    slug: str,
    active_track: str | None,
    entry: dict[str, Any] | None,
) -> dict[str, Any]:
    track_dir = os.path.join(root_dir, slug)
    lessons = list_numbered_md(os.path.join(track_dir, "lessons"))
    records = list_numbered_md(os.path.join(track_dir, "learning-records"))
    refs = list_md_names(os.path.join(track_dir, "reference"))

    mission = inspect_file_state(os.path.join(track_dir, "MISSION.md"))
    roadmap = inspect_file_state(os.path.join(track_dir, "ROADMAP.md"))
    notes = inspect_file_state(os.path.join(track_dir, "NOTES.md"))
    resources = inspect_file_state(os.path.join(track_dir, "RESOURCES.md"))
    glossary = inspect_file_state(os.path.join(track_dir, "GLOSSARY.md"))

    highest_lesson = lessons[-1]["number"] if lessons else 0
    highest_record = records[-1]["number"] if records else 0

    if entry is not None:
        registered = True
        title = entry["title"]
        completed = entry["completedLessons"]
        current = entry["currentLesson"]
    else:
        registered = False
        title = slug
        completed = 0
        current = highest_lesson if highest_lesson > 1 else 1

    pending = highest_lesson if highest_lesson > completed else None
    max_lesson = max(highest_lesson, completed)
    next_lesson = pad4(max_lesson + 1)
    next_record = pad4(highest_record + 1)

    return {
        "slug": slug,
        "title": title,
        "active": active_track == slug,
        "registered": registered,
        "trackDir": track_dir,
        "completedLessons": completed,
        "currentLesson": current,
        "highestLessonNumber": highest_lesson,
        "highestRecordNumber": highest_record,
        "nextLessonNumber": next_lesson,
        "nextRecordNumber": next_record,
        "pendingLesson": pending,
        "files": {
            "mission": mission,
            "roadmap": roadmap,
            "notes": notes,
            "resources": resources,
            "glossary": glossary,
        },
        "lessons": lessons,
        "learningRecords": [r["name"] for r in records],
        "referenceFiles": refs,
    }


def meaningful_tokens(slug: str) -> list[str]:
    return [tok for tok in slug.split("-") if len(tok) >= 3 and tok not in STOP_WORDS]


def find_fuzzy_matches(req_slug: str, candidates: list[str]) -> list[str]:
    if not req_slug:
        return []
    qtokens = set(meaningful_tokens(req_slug))
    matches: list[str] = []
    for candidate in candidates:
        if candidate == req_slug:
            continue
        if len(req_slug) >= 3 and (req_slug in candidate or candidate in req_slug):
            matches.append(candidate)
            continue
        if qtokens and qtokens.intersection(meaningful_tokens(candidate)):
            matches.append(candidate)
    return matches


def format_track_details(summary: dict[str, Any]) -> str:
    progress_parts = [f"completed:{summary['completedLessons']}", f"current:{summary['currentLesson']}"]
    if summary["pendingLesson"] is not None:
        progress_parts.append(f"pending:{pad4(summary['pendingLesson'])}")

    mission = summary["files"]["mission"]
    if not mission["exists"]:
        mission_state = "missing"
    elif mission["nonEmpty"]:
        mission_state = "ready"
    else:
        mission_state = "empty"

    roadmap = summary["files"]["roadmap"]
    if not roadmap["exists"]:
        roadmap_state = "missing"
    elif roadmap["nonEmpty"]:
        roadmap_state = "ready"
    else:
        roadmap_state = "empty"

    existing_files = [
        label
        for key, label in (("notes", "NOTES.md"), ("resources", "RESOURCES.md"), ("glossary", "GLOSSARY.md"))
        if summary["files"][key]["exists"]
    ]

    lines = [
        f'track={summary["slug"]} title="{summary["title"]}" active={"true" if summary["active"] else "false"} dir={summary["trackDir"]}',
        f'progress={",".join(progress_parts)}',
        f'next=lesson:{summary["nextLessonNumber"]},record:{summary["nextRecordNumber"]}',
        f"mission={mission_state}",
        f"roadmap={roadmap_state}",
    ]
    if roadmap["exists"]:
        lines.append(f'roadmap_path={roadmap["path"]}')
        lines.append(f'roadmap_uri={roadmap["uri"]}')
    if existing_files:
        lines.append(f'files={",".join(existing_files)}')

    lessons = summary["lessons"]
    if lessons:
        lines.append(f'lessons={len(lessons)}:{",".join(item["name"] for item in lessons)}')

    records = summary["learningRecords"]
    if records:
        lines.append(f'records={len(records)}:{",".join(records)}')

    refs = summary["referenceFiles"]
    if refs:
        lines.append(f'refs={len(refs)}:{",".join(refs)}')

    if lessons:
        lines.append(f'latest_lesson={lessons[-1]["path"]}')
        lines.append(f'latest_uri={lessons[-1]["uri"]}')

    return "\n".join(lines) + "\n"


def cmd_status(root_dir: str, query: str) -> None:
    registry = read_tracks_registry(root_dir)
    active_track = registry["activeTrack"]

    raw_slugs = set(registry["tracks"].keys())
    if os.path.isdir(root_dir):
        for entry in os.listdir(root_dir):
            if entry.startswith("."):
                continue
            if os.path.isdir(os.path.join(root_dir, entry)):
                raw_slugs.add(entry)
    all_slugs = sorted(raw_slugs)

    summaries = [
        inspect_track_summary(root_dir, slug, active_track, registry["tracks"].get(slug))
        for slug in all_slugs
    ]
    by_slug = {s["slug"]: s for s in summaries}

    requested: dict[str, Any] | None = None
    resolved: dict[str, Any] | None = None
    trimmed_query = query.strip()

    if trimmed_query:
        req_slug = slugify(trimmed_query)
        resolved = by_slug.get(req_slug)
        exists = resolved is not None
        fuzzy = [] if exists else find_fuzzy_matches(req_slug, all_slugs)
        requested = {"query": trimmed_query, "slug": req_slug, "exists": exists, "fuzzyMatches": fuzzy}
    elif active_track:
        resolved = by_slug.get(active_track)
    elif len(all_slugs) == 1:
        resolved = summaries[0]

    out = [
        f"root={root_dir}",
        f'active={active_track or "none"}',
    ]
    if requested is not None:
        req_line = f'requested={requested["query"]} slug={requested["slug"]} exists={"true" if requested["exists"] else "false"}'
        if requested["fuzzyMatches"]:
            req_line += f' fuzzy={",".join(requested["fuzzyMatches"])}'
        out.append(req_line)

    out.append(f"tracks={len(summaries)}")
    for item in summaries:
        out.append(
            f'- {item["slug"]} title="{item["title"]}" completed={item["completedLessons"]} '
            f'current={item["currentLesson"]} on_disk={item["highestLessonNumber"]}'
        )

    sys.stdout.write("\n".join(out) + "\n")
    if resolved is not None:
        sys.stdout.write(format_track_details(resolved))


def cmd_init(root_dir: str, topic: str, title_opt: str) -> None:
    slug = slugify(topic)
    if not slug:
        raise TrackError(f'Cannot derive a valid kebab-case slug from "{topic}". Provide alphanumeric characters.')

    registry = read_tracks_registry(root_dir)
    if slug in registry["tracks"]:
        raise TrackError(f'Track "{slug}" already exists in tracks.json. Run "use {slug}" to activate it.')

    track_title = title_opt.strip() or default_title_from_topic(topic, slug)
    os.makedirs(os.path.join(root_dir, slug, "lessons"), exist_ok=True)

    entry = {
        "title": track_title,
        "slug": slug,
        "createdAt": iso_now(),
        "missionFile": compute_mission_file_path(root_dir, slug),
        "completedLessons": 0,
        "currentLesson": 1,
    }
    registry["activeTrack"] = slug
    registry["tracks"][slug] = entry
    write_tracks_registry(root_dir, registry)

    summary = inspect_track_summary(root_dir, slug, slug, entry)
    mission = summary["files"]["mission"]
    sys.stdout.write(f'initialized={slug} mission_path={mission["path"]} mission_uri={mission["uri"]}\n')
    sys.stdout.write(format_track_details(summary))


def cmd_use(root_dir: str, topic: str) -> None:
    slug = slugify(topic)
    if not slug:
        raise TrackError(f'Cannot derive a valid kebab-case slug from "{topic}". Provide alphanumeric characters.')
    registry = read_tracks_registry(root_dir)
    has_entry = slug in registry["tracks"]

    if not has_entry and not os.path.isdir(os.path.join(root_dir, slug)):
        available = ", ".join(sorted(registry["tracks"].keys()))
        if available:
            raise TrackError(f'Track "{slug}" does not exist. Available tracks: {available}.')
        raise TrackError(f'Track "{slug}" does not exist. No tracks exist yet; run init first.')

    if not has_entry:
        registry["tracks"][slug] = {
            "title": default_title_from_topic(topic, slug),
            "slug": slug,
            "createdAt": iso_now(),
            "missionFile": compute_mission_file_path(root_dir, slug),
            "completedLessons": 0,
            "currentLesson": 1,
        }

    registry["activeTrack"] = slug
    write_tracks_registry(root_dir, registry)
    summary = inspect_track_summary(root_dir, slug, slug, registry["tracks"][slug])
    sys.stdout.write(format_track_details(summary))


def cmd_complete(root_dir: str, topic: str, explicit_lesson: str) -> None:
    slug = slugify(topic)
    if not slug:
        raise TrackError(f'Cannot derive a valid kebab-case slug from "{topic}". Provide alphanumeric characters.')
    registry = read_tracks_registry(root_dir)
    entry = registry["tracks"].get(slug)
    if entry is None:
        raise TrackError(f'Track "{slug}" is not registered in tracks.json. Run "status" or "init" first.')

    active_track = registry["activeTrack"]
    before = inspect_track_summary(root_dir, slug, active_track, entry)
    highest = before["highestLessonNumber"]
    completed = entry["completedLessons"]
    current = entry["currentLesson"]

    if explicit_lesson:
        if not POSITIVE_INT_RE.match(explicit_lesson):
            raise TrackError(f'Invalid lesson number "{explicit_lesson}". Expected a positive integer.')
        lesson_num = int(explicit_lesson)
    elif highest == 0:
        raise TrackError(f'Track "{slug}" has no lesson files in lessons/ yet. Author a lesson or pass --lesson <N>.')
    else:
        lesson_num = min(max(completed + 1, current), highest)

    new_completed = max(completed, lesson_num)
    new_current = max(current, new_completed + 1)

    entry["completedLessons"] = new_completed
    entry["currentLesson"] = new_current
    write_tracks_registry(root_dir, registry)

    summary = inspect_track_summary(root_dir, slug, active_track, entry)
    sys.stdout.write(format_track_details(summary))


def strip_link_title_and_fragment(raw: str) -> str:
    cleaned = raw.strip()
    cleaned = re.sub(r'\s+["\'].*$', "", cleaned)
    if cleaned.startswith("<") and cleaned.endswith(">"):
        cleaned = cleaned[1:-1]
    cleaned = cleaned.split("#", 1)[0]
    cleaned = cleaned.split("?", 1)[0]
    return cleaned


def parse_mermaid_color(raw: str) -> tuple[int, int, int] | None:
    val = raw.strip().lower()
    if val in NAMED_COLORS:
        return NAMED_COLORS[val]
    if val.startswith("#"):
        hex_part = val[1:]
        if len(hex_part) == 3 and all(ch in "0123456789abcdef" for ch in hex_part):
            return (int(hex_part[0] * 2, 16), int(hex_part[1] * 2, 16), int(hex_part[2] * 2, 16))
        if len(hex_part) == 6 and all(ch in "0123456789abcdef" for ch in hex_part):
            return (int(hex_part[0:2], 16), int(hex_part[2:4], 16), int(hex_part[4:6], 16))
    return None


def _channel_luminance(value: int) -> float:
    s = value / 255.0
    return s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4


def contrast_ratio(rgb1: tuple[int, int, int], rgb2: tuple[int, int, int]) -> float:
    l1 = 0.2126 * _channel_luminance(rgb1[0]) + 0.7152 * _channel_luminance(rgb1[1]) + 0.0722 * _channel_luminance(rgb1[2])
    l2 = 0.2126 * _channel_luminance(rgb2[0]) + 0.7152 * _channel_luminance(rgb2[1]) + 0.0722 * _channel_luminance(rgb2[2])
    lighter = max(l1, l2)
    darker = min(l1, l2)
    return (lighter + 0.05) / (darker + 0.05)


def count_mermaid_nodes(diagram_type: str, body_lines: list[tuple[int, str]]) -> int:
    nodes: set[str] = set()
    in_class_body = False
    in_er_body = False
    seen_header = False

    for _, raw_line in body_lines:
        line = raw_line.strip()
        if not line or line.startswith("%%"):
            continue
        if not seen_header:
            seen_header = True
            if MERMAID_HEADER_RE.match(line):
                continue

        if diagram_type == "sequence":
            if SEQ_KEYWORDS_RE.match(line):
                continue
            if SEQ_DECL_RE.match(line):
                rest = SEQ_DECL_RE.sub("", line, count=1)
                m = IDENT_RE.match(rest)
                if m:
                    nodes.add(m.group(0))
                continue
            head = line.split(":", 1)[0]
            if SEQ_ARROW_RE.search(head):
                for part in SEQ_ARROW_RE.split(head):
                    if SEQ_ARROW_RE.fullmatch(part):
                        continue
                    tok = re.sub(r"^[\s+-]+", "", part).strip()
                    m = IDENT_RE.match(tok)
                    if m:
                        nodes.add(m.group(0))

        elif diagram_type == "flowchart":
            if FLOW_KEYWORDS_RE.match(line):
                continue
            line = re.sub(r'"[^"]*"', "", line)
            line = re.sub(r"\|[^|]*\|", " ", line)
            line = re.sub(r":::[A-Za-z0-9_-]+", "", line)
            line = re.sub(r"--\s+[^-]+-->", "-->", line)
            line = re.sub(r"-\.\s+[^.]+\.->", "-.->", line)
            line = re.sub(r"==\s+[^=]+==>", "==>", line)
            clean_chars: list[str] = []
            d_sq = d_pa = d_cu = 0
            for ch in line:
                if ch == "[":
                    d_sq += 1
                    clean_chars.append(" ")
                elif ch == "]" and d_sq > 0:
                    d_sq -= 1
                    clean_chars.append(" ")
                elif ch == "(":
                    d_pa += 1
                    clean_chars.append(" ")
                elif ch == ")" and d_pa > 0:
                    d_pa -= 1
                    clean_chars.append(" ")
                elif ch == "{":
                    d_cu += 1
                    clean_chars.append(" ")
                elif ch == "}" and d_cu > 0:
                    d_cu -= 1
                    clean_chars.append(" ")
                elif d_sq == 0 and d_pa == 0 and d_cu == 0:
                    clean_chars.append(ch)
            clean = FLOW_EDGE_OP_RE.sub(" ", "".join(clean_chars))
            for tok in clean.split():
                if FULL_IDENT_RE.match(tok) and not FLOW_RESERVED_RE.match(tok):
                    nodes.add(tok)

        elif diagram_type == "state":
            if STATE_KEYWORDS_RE.match(line):
                continue
            if re.match(r"^state\s+", line):
                rest = re.sub(r"^state\s+", "", line)
                if re.search(r"\s+as\s+", rest):
                    rest = re.sub(r"^.*\s+as\s+", "", rest)
                m = IDENT_RE.match(rest)
                if m:
                    nodes.add(m.group(0))
                continue
            if "-->" in line:
                head = line.split(":", 1)[0].replace("-->", " ")
                for tok in head.split():
                    if FULL_IDENT_RE.match(tok) and tok != "[*]":
                        nodes.add(tok)
            else:
                m = STATE_COLON_RE.match(line)
                if m:
                    nodes.add(m.group(1))

        elif diagram_type == "class":
            if in_class_body:
                if "}" in line:
                    in_class_body = False
                continue
            if CLASS_KEYWORDS_RE.match(line):
                continue
            if re.match(r"^class\s+", line):
                rest = re.sub(r"^class\s+", "", line)
                m = IDENT_RE.match(rest)
                if m:
                    nodes.add(m.group(0))
                if "{" in line and "}" not in line:
                    in_class_body = True
                continue
            if CLASS_REL_RE.search(line):
                head = re.sub(r'"[^"]*"', " ", line.split(":", 1)[0])
                head = CLASS_REL_RE.sub(" ", head)
                for tok in head.split():
                    if FULL_IDENT_RE.match(tok):
                        nodes.add(tok)

        elif diagram_type == "er":
            if in_er_body:
                if "}" in line:
                    in_er_body = False
                continue
            if ER_KEYWORDS_RE.match(line):
                continue
            if ER_REL_RE.search(line):
                head = re.sub(r'"[^"]*"', " ", line.split(":", 1)[0])
                head = ER_REL_RE.sub(" ", head)
                for tok in head.split():
                    if FULL_IDENT_RE.match(tok):
                        nodes.add(tok)
                continue
            if line.endswith("{") or ("{" in line and "}" not in line):
                name_part = line.split("{", 1)[0].strip()
                m = IDENT_RE.match(name_part)
                if m:
                    nodes.add(m.group(0))
                if "}" not in line:
                    in_er_body = True
                continue
            if FULL_IDENT_RE.match(line):
                nodes.add(line)

        elif diagram_type == "xychart":
            m = XY_AXIS_CATS_RE.match(line)
            if m:
                raw_items = re.findall(r'"[^"]*"|[^,]+', m.group(1))
                for idx, item in enumerate(raw_items):
                    cleaned = item.strip().strip('"')
                    if cleaned:
                        nodes.add(f"x:{idx}:{cleaned}")

    nodes.discard("")
    nodes.discard("[*]")
    return len(nodes)


def detect_mermaid_type(header_line: str, allowed_types: tuple[tuple[str, str], ...]) -> str:
    for prefix, dtype in allowed_types:
        if header_line == prefix or header_line.startswith((prefix + " ", prefix + "\t", prefix + ";")):
            return dtype
    return ""


def parse_fences_and_mermaid(
    lines: list[str],
) -> tuple[list[bool], list[tuple[int, list[tuple[int, str]]]], int]:
    total_lines = len(lines)
    fence_mask = [False] * total_lines
    mermaid_blocks: list[tuple[int, list[tuple[int, str]]]] = []
    open_char = ""
    open_len = 0
    open_start = 0
    in_mermaid = False

    for i, line in enumerate(lines):
        fm = FENCE_RE.match(line)
        if fm:
            marker, info = fm.group(1), fm.group(2).strip()
            if not open_char:
                open_char = marker[0]
                open_len = len(marker)
                open_start = i + 1
                fence_mask[i] = True
                lang = info.split()[0].lower() if info else ""
                if lang == "mermaid":
                    in_mermaid = True
                    mermaid_blocks.append((open_start, []))
                else:
                    in_mermaid = False
                continue
            if len(marker) >= open_len and marker[0] == open_char and not info:
                fence_mask[i] = True
                open_char = ""
                open_len = 0
                in_mermaid = False
                continue
        if open_char:
            fence_mask[i] = True
            if in_mermaid:
                mermaid_blocks[-1][1].append((i + 1, line))

    return fence_mask, mermaid_blocks, (open_start if open_char else 0)


def validate_mermaid_blocks(
    issues: list[ValidationIssue],
    mermaid_blocks: list[tuple[int, list[tuple[int, str]]]],
    *,
    max_blocks: int,
    max_nodes: int,
    allowed_types: tuple[tuple[str, str], ...],
    context_label: str = "lesson",
) -> None:
    if len(mermaid_blocks) > max_blocks:
        noun = "diagram" if max_blocks == 1 else "diagrams"
        issues.append(
            ValidationIssue(
                f"Include at most {max_blocks} Mermaid {noun} per {context_label} (found {len(mermaid_blocks)}).",
                mermaid_blocks[max_blocks][0],
            )
        )

    allowed_list = ", ".join(prefix for prefix, _ in allowed_types)
    for mb_start, mb_lines in mermaid_blocks:
        first_content_line = ""
        first_content_num = 0
        for mb_line_num, mb_text in mb_lines:
            trimmed = mb_text.strip()
            if not first_content_line and trimmed and not trimmed.startswith("%%"):
                first_content_line = trimmed
                first_content_num = mb_line_num
            if trimmed.startswith(("style ", "classDef ")):
                fill_m = MERMAID_FILL_RE.search(trimmed)
                if fill_m:
                    color_m = MERMAID_COLOR_RE.search(trimmed)
                    if not color_m:
                        issues.append(
                            ValidationIssue(
                                "Custom Mermaid fill styles must also specify an explicit high-contrast 'color:' property.",
                                mb_line_num,
                            )
                        )
                    else:
                        fill_val = fill_m.group(1)
                        color_val = color_m.group(1)
                        fill_rgb = parse_mermaid_color(fill_val)
                        color_rgb = parse_mermaid_color(color_val)
                        if fill_rgb is not None and color_rgb is not None:
                            ratio = contrast_ratio(fill_rgb, color_rgb)
                            if ratio < MIN_CONTRAST_RATIO:
                                issues.append(
                                    ValidationIssue(
                                        f"Custom Mermaid style contrast ratio is {ratio:.2f}:1 "
                                        f"(fill:{fill_val}, color:{color_val}); minimum is {MIN_CONTRAST_RATIO}:1.",
                                        mb_line_num,
                                    )
                                )
                        elif fill_val.lower() == color_val.lower():
                            issues.append(
                                ValidationIssue(
                                    f"Custom Mermaid style uses identical fill and color ({fill_val}); minimum contrast is {MIN_CONTRAST_RATIO}:1.",
                                    mb_line_num,
                                )
                            )

        if not first_content_line:
            issues.append(ValidationIssue("Empty Mermaid block.", mb_start))
            continue

        diagram_type = detect_mermaid_type(first_content_line, allowed_types)
        if not diagram_type:
            issues.append(
                ValidationIssue(
                    f'Unsupported Mermaid diagram type "{first_content_line}". Use one of: {allowed_list}.',
                    first_content_num,
                )
            )
            continue

        node_count = count_mermaid_nodes(diagram_type, mb_lines)
        if node_count > max_nodes:
            issues.append(
                ValidationIssue(
                    f"Mermaid diagram exceeds the {max_nodes}-node cap (found {node_count} nodes). Split or simplify the diagram.",
                    first_content_num,
                )
            )


def normalize_source_url(raw_url: str) -> str:
    cleaned = re.sub(r'\s+["\'].*$', "", raw_url.strip())
    if cleaned.startswith("<") and cleaned.endswith(">"):
        cleaned = cleaned[1:-1]
    parts = urllib.parse.urlsplit(cleaned)
    scheme = parts.scheme.lower()
    netloc = parts.netloc.lower()
    host = netloc.split(":", 1)[0]
    if host.startswith("www."):
        host = host[4:]

    video_id = ""
    if host == "youtu.be":
        segs = [s for s in parts.path.split("/") if s]
        if segs:
            video_id = segs[0]
    elif host in ("youtube.com", "m.youtube.com"):
        segs = [s for s in parts.path.split("/") if s]
        if segs == ["watch"]:
            qs = urllib.parse.parse_qs(parts.query)
            if qs.get("v"):
                video_id = qs["v"][0]
        elif len(segs) >= 2 and segs[0] in ("live", "shorts"):
            video_id = segs[1]
    if video_id:
        return f"youtube:{video_id}"

    filtered_query = [
        (k, v)
        for k, v in urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
        if k.lower() not in ("t", "start")
    ]
    path = parts.path.rstrip("/") if parts.path != "/" else "/"
    return urllib.parse.urlunsplit((scheme, netloc, path, urllib.parse.urlencode(filtered_query), ""))


def extract_external_urls(text: str) -> list[str]:
    urls: list[str] = []
    seen: set[str] = set()
    for match in LINK_RE.finditer(text):
        cleaned = re.sub(r'\s+["\'].*$', "", match.group(1).strip())
        if cleaned.startswith("<") and cleaned.endswith(">"):
            cleaned = cleaned[1:-1]
        if cleaned.startswith(("http://", "https://")) and cleaned not in seen:
            seen.add(cleaned)
            urls.append(cleaned)
    for match in BARE_URL_RE.finditer(text):
        cleaned = match.group(0).rstrip(".,;:")
        if cleaned not in seen:
            seen.add(cleaned)
            urls.append(cleaned)
    return urls


def validate_images_and_links(
    issues: list[ValidationIssue],
    lines: list[str],
    fence_mask: list[bool],
    base_dir: str,
    repo_root: str,
    *,
    max_images: int | None = None,
) -> None:
    image_count = 0
    for i, line in enumerate(lines):
        if fence_mask[i]:
            continue
        cleaned = INLINE_CODE_RE.sub("", line)
        line_num = i + 1

        for img_m in IMG_RE.finditer(cleaned):
            img_clean = strip_link_title_and_fragment(img_m.group(1))
            if not img_clean or img_clean.startswith("data:"):
                continue
            image_count += 1
            if img_clean.startswith(("http://", "https://")):
                issues.append(
                    ValidationIssue(
                        f'Remote image URL "{img_clean}" is not allowed. Download verified official figures into "<track>/assets/" with attribution or generate a local image.',
                        line_num,
                    )
                )
                continue
            if not img_clean.startswith("/"):
                issues.append(
                    ValidationIssue(
                        f'Image "{img_clean}" uses a relative path. Embed gitignored lesson assets using an absolute filesystem path.',
                        line_num,
                    )
                )
                continue
            if not os.path.exists(img_clean):
                issues.append(
                    ValidationIssue(
                        f'Embedded image does not exist on disk: "{img_clean}".',
                        line_num,
                    )
                )

        without_imgs = IMG_RE.sub("", cleaned)
        for link_m in LINK_RE.finditer(without_imgs):
            check_link_target(issues, line_num, link_m.group(1), base_dir, repo_root)

    if max_images is not None and image_count > max_images:
        issues.append(
            ValidationIssue(
                f"Include at most {max_images} images per lesson (found {image_count}).",
            )
        )


def split_gfm_table_row(line: str) -> list[str]:
    stripped = line.strip()
    if stripped.startswith("|"):
        stripped = stripped[1:]
    if stripped.endswith("|") and not stripped.endswith(r"\|"):
        stripped = stripped[:-1]
    cells: list[str] = []
    buf: list[str] = []
    in_code = False
    i = 0
    while i < len(stripped):
        ch = stripped[i]
        if ch == "\\" and i + 1 < len(stripped) and stripped[i + 1] == "|":
            buf.append("|")
            i += 2
            continue
        if ch == "`":
            in_code = not in_code
            buf.append(ch)
            i += 1
            continue
        if ch == "|" and not in_code:
            cells.append("".join(buf).strip())
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    cells.append("".join(buf).strip())
    return cells


def count_sentences(text: str) -> int:
    cleaned = INLINE_CODE_RE.sub("code", text)
    cleaned = MD_LINK_TEXT_RE.sub(r"\1", cleaned).strip()
    if not cleaned:
        return 0
    count = 0
    for idx, ch in enumerate(cleaned):
        if ch not in ".!?":
            continue
        rest = cleaned[idx + 1 :]
        if re.match(r"^\s*$", rest) or re.match(r"^\s+[A-Z0-9\"'(]", rest):
            if ch == ".":
                prev = cleaned[max(0, idx - 4) : idx]
                if ABBREV_RE.search(prev) or SINGLE_INITIAL_RE.search(prev):
                    continue
            count += 1
    return count if count > 0 else 1


def check_link_target(
    issues: list[ValidationIssue],
    line_num: int,
    raw_target: str,
    lesson_dir: str,
    repo_root: str,
) -> None:
    target = strip_link_title_and_fragment(raw_target)
    if not target:
        return
    if target.startswith(("http://", "https://", "mailto:", "#", "data:")):
        return

    if target.startswith("file://"):
        raw_path = target[len("file://") :]
        if not raw_path.startswith("/"):
            issues.append(
                ValidationIssue(
                    f'Invalid file URI "{target}". Provide an absolute filesystem path after "file://".',
                    line_num,
                )
            )
            return
        decoded = urllib.parse.unquote(raw_path)
        if not os.path.exists(decoded):
            issues.append(ValidationIssue(f'Broken file:// link points to missing path: "{decoded}".', line_num))
        return

    if target.startswith("/"):
        if os.path.exists(target):
            return
        resolved = repo_root + target
    else:
        resolved = abs_path_of(target, lesson_dir)

    if not os.path.exists(resolved):
        issues.append(ValidationIssue(f'Broken local link "{target}" resolves to missing path "{resolved}".', line_num))


def cmd_validate(lesson_path: str, explicit_root: str, sync_flag: bool) -> bool:
    abs_path = abs_path_of(lesson_path)
    file_name = os.path.basename(abs_path)
    lessons_dir = os.path.dirname(abs_path)
    track_dir = os.path.dirname(lessons_dir)
    slug = os.path.basename(track_dir)
    root_dir = abs_path_of(explicit_root) if explicit_root else os.path.dirname(track_dir)
    repo_root = resolve_repo_root(root_dir)
    rel_to_repo = relative_to(repo_root, abs_path)
    workspace_file = rel_to_repo if rel_to_repo != ".." and rel_to_repo else f"{slug}/lessons/{file_name}"
    uri = to_file_uri(abs_path)

    issues: list[ValidationIssue] = []
    answers: list[str] = []
    question_count = 0
    lesson_number: int | None = None

    if not os.path.isfile(abs_path):
        issues.append(ValidationIssue(f'Lesson file not found: "{abs_path}".'))
    else:
        if os.path.basename(lessons_dir) != "lessons":
            issues.append(ValidationIssue(f'Lesson file must live under "<track>/lessons/", got "{abs_path}".'))

        fn_match = LESSON_FILENAME_RE.match(file_name)
        if fn_match:
            lesson_number = int(fn_match.group(1))
        else:
            issues.append(
                ValidationIssue(
                    f'Lesson filename "{file_name}" must follow "<NNNN>-<kebab-slug>.md" (for example, "0001-intro.md").'
                )
            )

        with open(abs_path, encoding="utf-8", errors="replace") as fh:
            lines = [line.rstrip("\r") for line in fh.read().splitlines()]

        total_lines = len(lines)
        fence_mask, mermaid_blocks, open_start = parse_fences_and_mermaid(lines)

        if open_start:
            issues.append(ValidationIssue(f"Unclosed code fence opened at line {open_start}.", open_start))

        # H1 title, single-line metadata header, divider, takeaway.
        first_non_empty = 0
        while first_non_empty < total_lines and not lines[first_non_empty].strip():
            first_non_empty += 1

        title_number: int | None = None
        first_line = lines[first_non_empty] if first_non_empty < total_lines else ""
        h1_match = H1_RE.match(first_line)
        if h1_match and h1_match.group(2).strip():
            title_number = int(h1_match.group(1))
        else:
            issues.append(
                ValidationIssue(
                    'First line must be "# Lesson <NNNN>: <Title>" with a 4-digit lesson number and non-empty title.',
                    first_non_empty + 1,
                )
            )

        if lesson_number is not None and title_number is not None and title_number != lesson_number:
            issues.append(
                ValidationIssue(
                    f"Lesson heading number ({pad4(title_number)}) does not match filename prefix ({pad4(lesson_number)}).",
                    1,
                )
            )

        divider_idx = -1
        meta_lines: list[tuple[int, str]] = []
        non_blockquote_line: tuple[int, str] | None = None
        for i in range(first_non_empty + 1, total_lines):
            trimmed = lines[i].strip()
            if not trimmed:
                continue
            if trimmed == "---":
                divider_idx = i
                break
            if H2_RE.match(trimmed):
                break
            if trimmed.startswith(">"):
                meta_lines.append((i + 1, trimmed))
                continue
            if not meta_lines and non_blockquote_line is None:
                non_blockquote_line = (i + 1, trimmed)

        if not meta_lines:
            if non_blockquote_line is not None:
                issues.append(
                    ValidationIssue(
                        f'Metadata header must be a single "> " blockquote line directly below the H1 title (found non-blockquote text on line {non_blockquote_line[0]}).',
                        non_blockquote_line[0],
                    )
                )
            else:
                issues.append(
                    ValidationIssue(
                        'Missing single-line "> " blockquote metadata header directly below the H1 title.',
                        first_non_empty + 2,
                    )
                )
        elif len(meta_lines) > 1:
            issues.append(
                ValidationIssue(
                    f"Metadata header must be a single line (found {len(meta_lines)} blockquote lines).",
                    meta_lines[1][0],
                )
            )

        for meta_ln, meta_text in meta_lines:
            if BR_TAG_RE.search(meta_text):
                issues.append(
                    ValidationIssue(
                        "Metadata header must not contain <br> tags. Keep metadata on one compact line.",
                        meta_ln,
                    )
                )

        if meta_lines:
            header_ln, header_raw = meta_lines[0]
            header_body = header_raw[1:].strip()
            seen_segments: set[str] = set()
            seen_keys: set[str] = set()
            for raw_seg in META_SEP_RE.split(header_body):
                seg = raw_seg.strip()
                norm_seg = seg.lower()
                if not norm_seg:
                    continue
                if META_LESSON_SEG_RE.match(norm_seg.replace("**", "").strip()):
                    issues.append(
                        ValidationIssue(
                            f'Metadata header repeats "{seg}" from the H1 title. Drop the lesson number from the header line.',
                            header_ln,
                        )
                    )
                if norm_seg in seen_segments:
                    issues.append(ValidationIssue(f'Metadata header repeats segment "{seg}".', header_ln))
                else:
                    seen_segments.add(norm_seg)

                key_match = META_KEY_RE.match(norm_seg)
                if key_match:
                    key_raw = key_match.group(1) or key_match.group(2) or key_match.group(3)
                    key_norm = key_raw.replace("**", "").strip().lower()
                    if key_norm in seen_keys:
                        issues.append(ValidationIssue(f'Metadata header repeats field "{key_norm}".', header_ln))
                    else:
                        seen_keys.add(key_norm)

        if divider_idx == -1:
            issues.append(
                ValidationIssue(
                    "Missing horizontal rule ('---') directly below header metadata.",
                    first_non_empty + 2,
                )
            )

        # Duplicate and non-sequential lesson numbers in lessons/.
        if lesson_number is not None and os.path.isdir(lessons_dir):
            max_prior = 0
            dup_name = ""
            for existing_base in os.listdir(lessons_dir):
                existing_full = os.path.join(lessons_dir, existing_base)
                if not os.path.isfile(existing_full):
                    continue
                m = NUMBERED_MD_RE.match(existing_base)
                if not m:
                    continue
                existing_num = int(m.group(1))
                if existing_num == lesson_number and existing_base != file_name and not dup_name:
                    dup_name = existing_base
                if existing_num < lesson_number and existing_num > max_prior:
                    max_prior = existing_num
            if dup_name:
                issues.append(ValidationIssue(f'Duplicate lesson number {pad4(lesson_number)} collides with "{dup_name}".'))
            if lesson_number > max_prior + 1:
                issues.append(
                    ValidationIssue(
                        f"Non-sequential lesson number {pad4(lesson_number)}: expected {pad4(max_prior + 1)} "
                        f"after highest prior lesson {pad4(max_prior)}."
                    )
                )

        # H2 headings outside code fences.
        h2_headings: list[tuple[str, int]] = []
        for i, line in enumerate(lines):
            if fence_mask[i]:
                continue
            m = H2_RE.match(line)
            if m:
                h2_headings.append((m.group(1).strip().lower(), i))

        # 2 to 3 sentence takeaway between --- and first ## heading.
        if divider_idx != -1:
            takeaway_end = h2_headings[0][1] if h2_headings else total_lines
            takeaway_parts = []
            for i in range(divider_idx + 1, takeaway_end):
                if fence_mask[i]:
                    continue
                trimmed = lines[i].strip()
                if not trimmed or IMAGE_ONLY_RE.match(trimmed):
                    continue
                takeaway_parts.append(trimmed)
            sentence_count = count_sentences(" ".join(takeaway_parts))
            if sentence_count < 2 or sentence_count > 3:
                issues.append(
                    ValidationIssue(
                        f"Takeaway below '---' must be 2 to 3 sentences (found {sentence_count}).",
                        divider_idx + 2,
                    )
                )

        # Required sections in order (optional Problem statement must precede Core concepts when present).
        prev_idx = -1
        core_idx = -1
        drill_start = -1
        drill_end = total_lines
        for req in REQUIRED_SECTIONS:
            found_idx = -1
            for h_text, h_idx in h2_headings:
                if h_text == req:
                    found_idx = h_idx
                    break
            if found_idx == -1:
                req_label = req[0].upper() + req[1:]
                issues.append(ValidationIssue(f'Missing required section heading "## {req_label}".'))
                continue
            if found_idx <= prev_idx:
                issues.append(ValidationIssue(f'Section "## {req}" is out of order.', found_idx + 1))
            prev_idx = found_idx
            if req == "core concepts":
                core_idx = found_idx
            if req == "interactive retrieval drill":
                drill_start = found_idx

        if core_idx != -1:
            for h_text, h_idx in h2_headings:
                if h_text == "problem statement" and h_idx > core_idx:
                    issues.append(
                        ValidationIssue(
                            'Section "## problem statement" is out of order; place it before "## Core concepts" or omit it.',
                            h_idx + 1,
                        )
                    )
                    break

        # Collapsed Primary sources drawer at end.
        sources_open = -1
        sources_close = -1
        sources_summary = False
        if drill_start != -1:
            for i in range(drill_start + 1, total_lines):
                if fence_mask[i]:
                    continue
                if lines[i].strip().lower() == "<details>":
                    next_idx = i + 1
                    while next_idx < total_lines and not lines[next_idx].strip():
                        next_idx += 1
                    if next_idx < total_lines and SOURCES_SUMMARY_RE.match(lines[next_idx].strip()):
                        sources_open = i
                        sources_summary = True
                        sources_close = -1
                        for j in range(next_idx + 1, total_lines):
                            if fence_mask[j]:
                                continue
                            if lines[j].strip().lower() == "</details>":
                                sources_close = j
                                break

        if not sources_summary or sources_open == -1:
            issues.append(
                ValidationIssue(
                    'Missing collapsed "<details><summary>Primary sources</summary>...</details>" drawer at the end of the lesson.'
                )
            )
        elif sources_close == -1:
            issues.append(
                ValidationIssue(
                    'Collapsed "Primary sources" <details> drawer is missing its closing "</details>" tag.',
                    sources_open + 1,
                )
            )
        else:
            drill_end = sources_open
            for trailing_idx in range(sources_close + 1, total_lines):
                if lines[trailing_idx].strip():
                    issues.append(
                        ValidationIssue(
                            'Collapsed "Primary sources" <details> drawer must be at the end of the lesson.',
                            trailing_idx + 1,
                        )
                    )
                    break

        if drill_start != -1:
            for _, h_idx in h2_headings:
                if h_idx > drill_start:
                    drill_end = min(drill_end, h_idx)
                    break

        # Verify Primary sources links and RESOURCES.md coverage for external URLs.
        cited_external_urls: list[tuple[int, str]] = []
        if sources_open != -1 and sources_close != -1:
            drawer_lines = [
                (idx + 1, lines[idx])
                for idx in range(sources_open + 1, sources_close)
                if not fence_mask[idx]
            ]
            drawer_has_link = any(LINK_RE.search(INLINE_CODE_RE.sub("", text)) for _, text in drawer_lines)
            if not drawer_has_link:
                issues.append(
                    ValidationIssue(
                        'Collapsed "Primary sources" drawer must contain at least one verified Markdown source link.',
                        sources_open + 1,
                    )
                )
            for ln_num, text in drawer_lines:
                cleaned = INLINE_CODE_RE.sub("", text)
                for url in extract_external_urls(cleaned):
                    cited_external_urls.append((ln_num, url))

        watch_idx = -1
        for h_text, h_idx in h2_headings:
            if h_text == "watch next":
                watch_idx = h_idx
                break
        if watch_idx != -1:
            watch_end = sources_open if sources_open > watch_idx else total_lines
            for _, h_idx in h2_headings:
                if h_idx > watch_idx:
                    watch_end = min(watch_end, h_idx)
                    break
            for idx in range(watch_idx + 1, watch_end):
                if fence_mask[idx]:
                    continue
                cleaned = INLINE_CODE_RE.sub("", lines[idx])
                for url in extract_external_urls(cleaned):
                    cited_external_urls.append((idx + 1, url))

        if cited_external_urls:
            resources_path = os.path.join(track_dir, "RESOURCES.md")
            if not os.path.isfile(resources_path):
                issues.append(
                    ValidationIssue(
                        f'Lesson cites external URLs but "{resources_path}" is missing. Log verified sources in RESOURCES.md first.',
                        cited_external_urls[0][0],
                    )
                )
            else:
                with open(resources_path, encoding="utf-8", errors="replace") as rf:
                    res_urls = {normalize_source_url(u) for u in extract_external_urls(rf.read())}
                for ln_num, cited_url in cited_external_urls:
                    if normalize_source_url(cited_url) not in res_urls:
                        issues.append(
                            ValidationIssue(
                                f'External URL "{cited_url}" is not listed in RESOURCES.md. Log verified sources before citing them.',
                                ln_num,
                            )
                        )

        # Interactive retrieval drill.
        if drill_start != -1:
            q_starts = [
                i
                for i in range(drill_start + 1, drill_end)
                if not fence_mask[i] and Q_HEADING_RE.match(lines[i].strip())
            ]
            question_count = len(q_starts)
            if question_count < 2 or question_count > 3:
                issues.append(
                    ValidationIssue(
                        f"Interactive retrieval drill must include 2 to 3 questions (found {question_count}).",
                        drill_start + 1,
                    )
                )
            else:
                for q_idx, q_start in enumerate(q_starts):
                    q_end = q_starts[q_idx + 1] if q_idx + 1 < question_count else drill_end
                    q_line = q_start + 1

                    present_opts: set[str] = set()
                    for i in range(q_start, q_end):
                        if fence_mask[i]:
                            continue
                        om = OPTION_RE.match(lines[i])
                        if om:
                            present_opts.add(om.group(1))

                    for req_opt in ("A", "B", "C"):
                        if req_opt not in present_opts:
                            issues.append(
                                ValidationIssue(
                                    f'Question {q_idx + 1} is missing symmetric option "- **{req_opt})** ...".',
                                    q_line,
                                )
                            )

                    d_open = -1
                    d_close = -1
                    for i in range(q_start, q_end):
                        if fence_mask[i]:
                            continue
                        ll = lines[i].strip().lower()
                        if d_open == -1 and ll == "<details>":
                            d_open = i
                        elif d_open != -1 and ll == "</details>":
                            d_close = i
                            break

                    if d_open == -1 or d_close == -1:
                        issues.append(
                            ValidationIssue(
                                f'Question {q_idx + 1} is missing a closed "<details>...</details>" answer block.',
                                q_line,
                            )
                        )
                        continue

                    details_body = "\n".join(lines[d_open : d_close + 1])
                    if not SUMMARY_TAG_RE.search(details_body):
                        issues.append(
                            ValidationIssue(
                                f'Question {q_idx + 1} answer block is missing "<summary>...</summary>".',
                                q_line,
                            )
                        )

                    ans_m = CORRECT_ANSWER_RE.search(details_body)
                    if ans_m:
                        ans_letter = ans_m.group(1).upper()
                        answers.append(ans_letter)
                        if ans_letter not in present_opts:
                            issues.append(
                                ValidationIssue(
                                    f'Question {q_idx + 1} marks Correct Answer "{ans_letter}" which is not among its options.',
                                    q_line,
                                )
                            )
                    else:
                        issues.append(
                            ValidationIssue(
                                f'Question {q_idx + 1} answer block is missing "> **Correct Answer: <A|B|C>**".',
                                q_line,
                            )
                        )

                    if not WHY_RE.search(details_body):
                        issues.append(
                            ValidationIssue(
                                f'Question {q_idx + 1} answer block is missing "> **Why:**".',
                                q_line,
                            )
                        )

                if len(answers) >= 2 and len(set(answers)) < 2:
                    issues.append(
                        ValidationIssue(
                            f'All {len(answers)} drill questions use Correct Answer "{answers[0]}". Vary correct options across questions.',
                            drill_start + 1,
                        )
                    )

        # Mermaid validation.
        validate_mermaid_blocks(
            issues,
            mermaid_blocks,
            max_blocks=MAX_MERMAID_BLOCKS,
            max_nodes=MAX_MERMAID_NODES,
            allowed_types=ALLOWED_MERMAID_TYPES,
            context_label="lesson",
        )

        # Images and links outside code fences.
        validate_images_and_links(
            issues,
            lines,
            fence_mask,
            lessons_dir,
            repo_root,
            max_images=MAX_LESSON_IMAGES,
        )

    valid = len(issues) == 0
    if valid and sync_flag and lesson_number is not None:
        registry = read_tracks_registry(root_dir)
        entry = registry["tracks"].get(slug)
        if entry is not None and lesson_number > entry["currentLesson"]:
            entry["currentLesson"] = lesson_number
            write_tracks_registry(root_dir, registry)

    if valid:
        lesson_disp = pad4(lesson_number) if lesson_number is not None else "?"
        sys.stdout.write(
            f"VALID: {workspace_file}\n"
            f"URI: {uri}\n"
            f'track={slug} lesson={lesson_disp} questions={question_count} answers={",".join(answers)}\n'
        )
        return True

    sys.stderr.write(f"INVALID: {abs_path}\n")
    for issue in issues:
        if issue.line:
            sys.stderr.write(f"- line {issue.line}: {issue.message}\n")
        else:
            sys.stderr.write(f"- {issue.message}\n")
    return False


def cmd_validate_roadmap(target: str, explicit_root: str) -> bool:
    if target.endswith(".md") or "/" in target or os.path.isfile(target):
        abs_path = abs_path_of(target)
        track_dir = os.path.dirname(abs_path)
        slug = os.path.basename(track_dir)
        root_dir = abs_path_of(explicit_root) if explicit_root else os.path.dirname(track_dir)
    else:
        slug = slugify(target)
        if not slug:
            raise TrackError(f'Cannot derive a valid kebab-case slug from "{target}". Provide a topic slug or ROADMAP.md path.')
        root_dir = resolve_teach_root(explicit_root)
        track_dir = os.path.join(root_dir, slug)
        abs_path = os.path.join(track_dir, "ROADMAP.md")

    file_name = os.path.basename(abs_path)
    repo_root = resolve_repo_root(root_dir)
    rel_to_repo = relative_to(repo_root, abs_path)
    workspace_file = rel_to_repo if rel_to_repo != ".." and rel_to_repo else f"{slug}/{file_name}"
    uri = to_file_uri(abs_path)

    issues: list[ValidationIssue] = []
    counts = {status: 0 for status in ALLOWED_ROADMAP_STATUSES}
    total_concepts = 0

    if not os.path.isfile(abs_path):
        issues.append(ValidationIssue(f'Roadmap file not found: "{abs_path}".'))
    else:
        if file_name != "ROADMAP.md":
            issues.append(ValidationIssue(f'Roadmap filename must be "ROADMAP.md", got "{file_name}".'))

        with open(abs_path, encoding="utf-8", errors="replace") as fh:
            lines = [line.rstrip("\r") for line in fh.read().splitlines()]

        total_lines = len(lines)
        fence_mask, mermaid_blocks, open_start = parse_fences_and_mermaid(lines)
        if open_start:
            issues.append(ValidationIssue(f"Unclosed code fence opened at line {open_start}.", open_start))

        first_non_empty = 0
        while first_non_empty < total_lines and not lines[first_non_empty].strip():
            first_non_empty += 1
        first_line = lines[first_non_empty] if first_non_empty < total_lines else ""
        h1_match = ROADMAP_H1_RE.match(first_line)
        if not (h1_match and h1_match.group(1).strip()):
            issues.append(
                ValidationIssue(
                    'First line must be "# Roadmap: <Topic Title>" with a non-empty title.',
                    first_non_empty + 1,
                )
            )

        h2_headings: list[tuple[str, int]] = []
        for i, line in enumerate(lines):
            if fence_mask[i]:
                continue
            m = H2_RE.match(line)
            if m:
                h2_headings.append((m.group(1).strip().lower(), i))

        section_ranges: dict[str, tuple[int, int]] = {}
        prev_idx = -1
        for req in REQUIRED_ROADMAP_SECTIONS:
            found_idx = -1
            for h_text, h_idx in h2_headings:
                if h_text == req:
                    found_idx = h_idx
                    break
            if found_idx == -1:
                req_label = req[0].upper() + req[1:]
                issues.append(ValidationIssue(f'Missing required section heading "## {req_label}".'))
                continue
            if found_idx <= prev_idx:
                issues.append(ValidationIssue(f'Section "## {req}" is out of order.', found_idx + 1))
            prev_idx = found_idx
            end_idx = total_lines
            for _, h_idx in h2_headings:
                if h_idx > found_idx:
                    end_idx = h_idx
                    break
            section_ranges[req] = (found_idx, end_idx)

        if "goal" in section_ranges:
            g_start, g_end = section_ranges["goal"]
            has_goal_text = any(
                not fence_mask[i] and lines[i].strip()
                for i in range(g_start + 1, g_end)
            )
            if not has_goal_text:
                issues.append(ValidationIssue('Section "## Goal" must describe the overarching goal.', g_start + 1))

        if "concept map" in section_ranges:
            c_start, c_end = section_ranges["concept map"]
            concept_blocks = [
                block for block in mermaid_blocks if c_start < block[0] - 1 < c_end
            ]
            if not concept_blocks:
                issues.append(
                    ValidationIssue(
                        'Section "## Concept map" must contain one Mermaid dependency diagram.',
                        c_start + 1,
                    )
                )
            else:
                validate_mermaid_blocks(
                    issues,
                    concept_blocks,
                    max_blocks=1,
                    max_nodes=MAX_ROADMAP_MERMAID_NODES,
                    allowed_types=ROADMAP_MERMAID_TYPES,
                    context_label="roadmap concept map",
                )

        if "curriculum" in section_ranges:
            cur_start, cur_end = section_ranges["curriculum"]
            table_start = -1
            header_cells: list[str] = []
            for i in range(cur_start + 1, cur_end):
                if fence_mask[i]:
                    continue
                stripped = lines[i].strip()
                if stripped.startswith("|"):
                    table_start = i
                    header_cells = [c.lower() for c in split_gfm_table_row(stripped)]
                    break
            if table_start == -1:
                issues.append(
                    ValidationIssue(
                        'Section "## Curriculum" must include a GFM table with Concept, Status, and Lesson columns.',
                        cur_start + 1,
                    )
                )
            else:
                req_cols = ("concept", "status", "lesson")
                col_indices: dict[str, int] = {}
                for col in req_cols:
                    if col in header_cells:
                        col_indices[col] = header_cells.index(col)
                    else:
                        issues.append(
                            ValidationIssue(
                                f'Curriculum table is missing required column "{col.capitalize()}".',
                                table_start + 1,
                            )
                        )

                sep_idx = table_start + 1
                if sep_idx >= cur_end or fence_mask[sep_idx] or not lines[sep_idx].strip().startswith("|"):
                    issues.append(
                        ValidationIssue(
                            "Curriculum table is missing its GFM separator row.",
                            table_start + 1,
                        )
                    )
                else:
                    sep_cells = split_gfm_table_row(lines[sep_idx])
                    if not sep_cells or not all(GFM_TABLE_SEP_RE.match(cell) for cell in sep_cells):
                        issues.append(
                            ValidationIssue(
                                "Curriculum table separator row must use valid GFM dashes (e.g., | --- | --- | --- |).",
                                sep_idx + 1,
                            )
                        )
                    else:
                        data_rows: list[tuple[int, list[str]]] = []
                        for i in range(sep_idx + 1, cur_end):
                            if fence_mask[i]:
                                continue
                            stripped = lines[i].strip()
                            if not stripped.startswith("|"):
                                if data_rows or not stripped:
                                    break
                                continue
                            data_rows.append((i + 1, split_gfm_table_row(stripped)))
                        if not data_rows:
                            issues.append(
                                ValidationIssue(
                                    "Curriculum table must list at least one concept row.",
                                    table_start + 1,
                                )
                            )
                        elif len(col_indices) == len(req_cols):
                            allowed_desc = ", ".join(ALLOWED_ROADMAP_STATUSES)
                            for row_ln, cells in data_rows:
                                concept_val = cells[col_indices["concept"]] if col_indices["concept"] < len(cells) else ""
                                status_val = cells[col_indices["status"]] if col_indices["status"] < len(cells) else ""
                                if not concept_val:
                                    issues.append(ValidationIssue("Curriculum row has an empty Concept cell.", row_ln))
                                    continue
                                canonical_status = ROADMAP_STATUS_MAP.get(status_val.strip().lower())
                                if canonical_status is None:
                                    issues.append(
                                        ValidationIssue(
                                            f'Invalid roadmap status "{status_val}" for concept "{concept_val}". Use one of: {allowed_desc}.',
                                            row_ln,
                                        )
                                    )
                                    continue
                                counts[canonical_status] += 1
                                total_concepts += 1

        validate_images_and_links(issues, lines, fence_mask, track_dir, repo_root, max_images=None)

    if not issues:
        sys.stdout.write(
            f"VALID: {workspace_file}\n"
            f"URI: {uri}\n"
            f"track={slug} concepts={total_concepts} "
            f"mastered={counts['Mastered']} learning={counts['Learning']} "
            f"planned={counts['Planned']} review_due={counts['Review due']}\n"
        )
        return True

    sys.stderr.write(f"INVALID: {abs_path}\n")
    for issue in issues:
        if issue.line:
            sys.stderr.write(f"- line {issue.line}: {issue.message}\n")
        else:
            sys.stderr.write(f"- {issue.message}\n")
    return False


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    root_opt = ""
    title_opt = ""
    lesson_opt = ""
    sync_flag = False
    help_flag = False
    positionals: list[str] = []

    idx = 0
    while idx < len(args):
        tok = args[idx]
        if tok in ("-h", "--help"):
            help_flag = True
            idx += 1
        elif tok == "--sync":
            sync_flag = True
            idx += 1
        elif tok == "--root":
            idx += 1
            if idx >= len(args):
                raise TrackError("Missing value for --root.")
            if args[idx].startswith("-"):
                raise TrackError(f'Missing value for --root (got flag "{args[idx]}").')
            root_opt = args[idx]
            idx += 1
        elif tok == "--title":
            idx += 1
            if idx >= len(args):
                raise TrackError("Missing value for --title.")
            if args[idx].startswith("-"):
                raise TrackError(f'Missing value for --title (got flag "{args[idx]}").')
            title_opt = args[idx]
            idx += 1
        elif tok == "--lesson":
            idx += 1
            if idx >= len(args):
                raise TrackError("Missing value for --lesson.")
            if args[idx].startswith("-"):
                raise TrackError(f'Missing value for --lesson (got flag "{args[idx]}").')
            if not NON_NEG_INT_RE.match(args[idx]):
                raise TrackError(f'Invalid --lesson integer "{args[idx]}".')
            lesson_opt = args[idx]
            idx += 1
        elif tok.startswith("-"):
            raise TrackError(f'Unknown flag "{tok}". Run with --help for usage.')
        else:
            positionals.append(tok)
            idx += 1

    if help_flag:
        sys.stdout.write(HELP_TEXT)
        return 0
    if not positionals:
        sys.stderr.write(HELP_TEXT)
        return 1

    command = positionals[0]
    extra_args = positionals[2:]
    if command in ("status", "init", "use", "complete", "validate", "validate-roadmap") and extra_args:
        raise TrackError(
            f'Unexpected extra argument(s) for "{command}": {" ".join(extra_args)}. Run with --help for usage.'
        )
    arg = positionals[1] if len(positionals) > 1 else ""
    root_dir = resolve_teach_root(root_opt)

    if command == "status":
        cmd_status(root_dir, arg)
        return 0
    if command == "init":
        if not arg:
            raise TrackError('Missing <topic> for "init".')
        cmd_init(root_dir, arg, title_opt)
        return 0
    if command == "use":
        if not arg:
            raise TrackError('Missing <topic> for "use".')
        cmd_use(root_dir, arg)
        return 0
    if command == "complete":
        if not arg:
            raise TrackError('Missing <topic> for "complete".')
        cmd_complete(root_dir, arg, lesson_opt)
        return 0
    if command == "validate":
        if not arg:
            raise TrackError('Missing <lesson-path> for "validate".')
        return 0 if cmd_validate(arg, root_opt, sync_flag) else 1
    if command == "validate-roadmap":
        if not arg:
            raise TrackError('Missing <topic-or-path> for "validate-roadmap".')
        return 0 if cmd_validate_roadmap(arg, root_opt) else 1

    raise TrackError(f'Unknown command "{command}". Run with --help for usage.')


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except TrackError as exc:
        sys.stderr.write(f"Error: {exc}\n")
        raise SystemExit(1)
