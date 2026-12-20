---
name: teach
description: Teach a skill or concept through grounded multi-session lessons organized by topic tracks.
disable-model-invocation: true
argument-hint: "Which topic would you like to learn about?"
---

## Workflow

1. **Resolve track, mission, and prior knowledge.**
   - Check track status via `track.py` before researching sources.
   - **Explicit topic:** Switch to an exact inactive track via `track.py`. If only fuzzy matches exist, ask whether to resume or start a new track, then end your turn.
   - **Omitted topic:** Open the sole existing track automatically. If multiple tracks exist on a fresh session, list them with progress, ask which to open or start, and end your turn. If none exist, ask for the topic, concrete outcome, and prior familiarity, then end your turn.
   - **New track or missing mission:** Interview until the goal, observable outcome, and prior familiarity are settled (ending your turn while open). Initialize or activate the track via `track.py`, write `MISSION.md`, and log disclosed prior knowledge in `learning-records/`.
2. **Confirm or update the learning roadmap.**
   - **New track or missing `ROADMAP.md`:** Run a kickoff investigation via [investigate](../investigate/SKILL.md) to map the topic and seed `RESOURCES.md`. Draft `ROADMAP.md` (goal, Mermaid concept map, and initial statuses reflecting prior knowledge), validate it via `track.py`, post its `file://` URI, and end your turn for user confirmation or edits before writing Lesson 1.
   - **Returning turn:** When the user submits drill answers, demonstrates mastery, corrects a misconception, or shifts goals, give direct feedback, update `learning-records/`, track-local `GLOSSARY.md`, and `ROADMAP.md`, and mark completion via `track.py`.
   - Read `NOTES.md`, `ROADMAP.md`, and `learning-records/` to skip mastered material and pick the single next concept advancing `MISSION.md`. Flag earlier concepts `Review due` after several later lessons or a missed check, and weave one spaced-recall question into the next drill.
3. **Ground missing coverage.**
   - When `RESOURCES.md` lacks verified coverage for the next concept or sources are stale, dispatch a delegated investigation (via the `investigate` skill linked in step 2) to verify primary docs, repository facts, official figures, and relevant video captions or transcripts. Otherwise reuse verified track sources directly.
   - Log newly verified sources in `RESOURCES.md`, preserve genuine expert disagreements instead of flattening conflicting claims, and cite only URLs or files opened this session or verified in the active investigation report.
   - For judgment or ecosystem questions, give a grounded take and point to moderated practitioner communities in `RESOURCES.md` unless the user opted out.
4. **Author, validate, and deliver.**
   - Write the lesson following `references/lesson-template.md` (or durable lookup material under `reference/`), saving any generated conceptual visuals or locally downloaded official doc figures into `<track>/assets/` with attribution instead of hotlinking remote images.
   - Validate and sync the lesson (and `ROADMAP.md` whenever updated) via `track.py` until each exits `0`.
   - Post only the workspace `file://` URIs printed by `track.py` (the active lesson, plus `ROADMAP.md` when updated), a brief takeaway, and a prompt asking the user to answer the retrieval drill from memory before expanding answers.

## Notes

- Keep all track files (`MISSION.md`, `ROADMAP.md`, `NOTES.md`, `RESOURCES.md`, `GLOSSARY.md`, `lessons/`, `learning-records/`, `reference/`, `assets/`) strictly under `.scratch/teach/<topic-slug>/` (pass `--root <dir>` when a repository uses another scratch directory) without mirroring them into conversation artifact folders.
- Read these references whenever needed:
  - **Invoking `.agents/skills/teach/scripts/track.py`:** [`references/track-cli.md`](references/track-cli.md)
  - **Creating or updating track workspace files:** [`references/track-files.md`](references/track-files.md)
  - **Authoring a new lesson:** [`references/lesson-template.md`](references/lesson-template.md)
