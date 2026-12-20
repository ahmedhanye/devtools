# Track CLI reference

Run `.agents/skills/teach/scripts/track.py` instead of reading its source code:

- `.agents/skills/teach/scripts/track.py status [topic]` inspects `tracks.json` and workspace files, printing `active=`, `progress=` (with `pending:<NNNN>` when set), `fuzzy=`, `mission=`, `roadmap=`, `roadmap_uri=` (when present), and `next=lesson:<NNNN>,record:<NNNN>`; exits `0`.
- `.agents/skills/teach/scripts/track.py init <topic> --title "<Title>"` creates `<topic-slug>/lessons/` and sets `activeTrack` in `tracks.json`; exits `0`.
- `.agents/skills/teach/scripts/track.py use <topic-slug>` sets `activeTrack` to an existing track; exits `0` when found.
- `.agents/skills/teach/scripts/track.py complete <topic-slug> [--lesson <N>]` advances `completedLessons` and `currentLesson`; exits `0`.
- `.agents/skills/teach/scripts/track.py validate <lesson-path> [--sync]` checks structure, drill, multi-Mermaid diagrams, local images, links, `RESOURCES.md` source coverage, and optionally syncs `currentLesson`, printing the exact `file://` URI; exits `0` when valid.
- `.agents/skills/teach/scripts/track.py validate-roadmap <topic-or-roadmap-path>` checks `ROADMAP.md` sections, Mermaid concept map, curriculum table statuses, images, and links, printing the exact `file://` URI and status counts; exits `0` when valid.
