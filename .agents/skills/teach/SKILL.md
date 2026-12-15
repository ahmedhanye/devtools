---
name: teach
description: Teach a skill or concept through grounded multi-session lessons organized by topic tracks.
disable-model-invocation: true
argument-hint: "Which topic would you like to learn about?"
---

## Workflow

1. **Resolve track and mission.**
   - Check track status via `track.py` before researching sources.
   - **Explicit topic:** Switch to an exact inactive track via `track.py`. If only fuzzy matches exist, ask whether to resume or start a new track, then end your turn.
   - **Omitted topic:** Open the sole existing track automatically. If multiple tracks exist on a fresh session, list them with progress, ask which to open or start, and end your turn. If none exist, ask for the topic and outcome, then end your turn.
   - **New track or missing mission:** Interview until the mission is settled (ending your turn while open), initialize or activate the track via `track.py`, and write the initial track workspace files.
2. **Review mastery and plan the next concept.**
   - When the user submits drill answers, demonstrates mastery, corrects a misconception, or shifts goals, give direct feedback, update `learning-records/` and track-local `GLOSSARY.md` as warranted, and mark lesson completion via `track.py`.
   - Read `NOTES.md` and `learning-records/` to skip mastered material and pick the single next skill advancing `MISSION.md`; include spaced recall when prior or pending lessons exist.
   - Verify claims against directly read docs or repository files and update `RESOURCES.md`.
3. **Author and validate the lesson.** Write the lesson following `references/lesson-template.md` (or durable lookup material under `reference/`), then validate and sync via `track.py` until it exits `0`.
4. **Deliver in chat.** Post the exact `file://` URI printed by `track.py validate` alongside a brief takeaway and a prompt asking the user to answer the retrieval drill from memory before expanding answers.

## Notes

- Store topic tracks under `.scratch/teach/<topic-slug>/` (pass `--root <dir>` when a repository uses another scratch directory).
- Read these references whenever needed:
  - **Invoking `.agents/skills/teach/scripts/track.py`:** [`references/track-cli.md`](references/track-cli.md)
  - **Creating or updating track workspace files (`MISSION.md`, `NOTES.md`, `RESOURCES.md`, `GLOSSARY.md`, `learning-records/`, `reference/`):** [`references/track-files.md`](references/track-files.md)
  - **Authoring a new lesson:** [`references/lesson-template.md`](references/lesson-template.md)
