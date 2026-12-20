# Track CLI reference

Run `.agents/skills/teach/scripts/track.py` instead of reading its source code (all commands accept `--root <dir>` to override `.scratch/teach`):

- `status [topic]` inspects `tracks.json` and workspace files; exits `0`. Prints `root=`, `active=`, `tracks=` (with per-track summary lines), query keys (`requested=`, `slug=`, `exists=`, optional `fuzzy=`), and when a track resolves: `track=`, `title=`, `active=`, `dir=`, `progress=` (with `pending:<NNNN>` when set), `next=lesson:<NNNN>,record:<NNNN>`, `mission=`, `roadmap=`, plus optional `roadmap_path=`, `roadmap_uri=`, `files=`, `lessons=`, `records=`, `refs=`, `latest_lesson=`, `latest_uri=`.
- `init <topic> --title "<Title>"` creates `<track>/lessons/` and sets `activeTrack` in `tracks.json`; exits `0`.
- `use <topic-slug>` sets `activeTrack` to an existing track; exits `0` when found.
- `complete <topic-slug> [--lesson <N>]` advances `completedLessons` and `currentLesson`; exits `0`. When `ROADMAP.md` exists, exits non-zero if the completed lesson row is missing or its status is not `Mastered` or `Review due`.
- `validate <lesson-path> [--sync]` checks structure, drill (`2 to 3` questions), links, `RESOURCES.md` coverage, Mermaid blocks, and images, and optionally syncs `currentLesson`; prints the exact `file://` URI and exits `0` when valid.
  - **Mermaid limits:** max `3` blocks, max `10` nodes each (`xychart-beta` excludes `x-axis` category labels from node count), allowed types `flowchart TD`, `flowchart LR`, `graph TD`, `graph LR`, `sequenceDiagram`, `stateDiagram-v2`, `stateDiagram`, `classDiagram`, `erDiagram`, `xychart-beta`; any `fill:` style requires a paired `color:` reaching `>=4.5:1` WCAG contrast.
  - **Image limits:** max `2` images total (including `data:` URIs); remote `http(s)://` image hotlinks are rejected, and local `<track>/assets/` images must use existing absolute filesystem paths.
  - **Source coverage:** every external `http(s)://` URL anywhere in the lesson outside fenced code blocks, inline code spans, HTML comments, local links, and image URLs must appear in `RESOURCES.md` (with YouTube URLs normalized by video ID across `watch`, `live`, `shorts`, `embed`, and `youtu.be`).
- `validate-roadmap <topic-or-path>` accepts a topic slug, track directory path (resolved to `<dir>/ROADMAP.md`), or `ROADMAP.md` path; exits `0` when valid, printing the exact `file://` URI and status counts.
  - **Checks:** required `# Roadmap: <Topic Title>`, `## Goal`, `## Concept map` (must hold 1 Mermaid block), and `## Curriculum` (`Concept`, `Status`, `Lesson` columns with `Planned`, `Learning`, `Mastered`, or `Review due`), plus links and local images (no image count cap).
  - **Roadmap Mermaid limits:** max `1` diagram across all Mermaid blocks in the file, max `12` nodes, allowed types `flowchart TD`, `flowchart LR`, `graph TD`, `graph LR`, `stateDiagram-v2`, `stateDiagram`, and the same `>=4.5:1` contrast rule.
