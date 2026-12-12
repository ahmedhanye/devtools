---
name: teach
description: Teach a skill or concept through grounded multi-session lessons organized by topic tracks.
disable-model-invocation: true
argument-hint: "Which topic would you like to learn about?"
---

# Teach

Deliver progressive, source-grounded lessons inside topic tracks under `.scratch/teach/<topic-slug>/`. Pass `--root <dir>` when a repository uses another scratch directory.

## Track CLI

Run `.agents/skills/teach/scripts/track.py` instead of reading its source code. Read [references/track-files.md](references/track-files.md) when creating or updating `MISSION.md`, `NOTES.md`, `RESOURCES.md`, `GLOSSARY.md`, `learning-records/`, or `reference/`.

- `.agents/skills/teach/scripts/track.py status [topic]` inspects `tracks.json` and workspace files, printing `active=`, `progress=` (with `pending:<NNNN>` when set), `fuzzy=`, `mission=`, and `next=lesson:<NNNN>,record:<NNNN>`; exits `0`.
- `.agents/skills/teach/scripts/track.py init <topic> --title "<Title>"` creates `<topic-slug>/lessons/` and sets `activeTrack` in `tracks.json`; exits `0`.
- `.agents/skills/teach/scripts/track.py use <topic-slug>` sets `activeTrack` to an existing track; exits `0` when found.
- `.agents/skills/teach/scripts/track.py complete <topic-slug> [--lesson <N>]` advances `completedLessons` and `currentLesson`; exits `0`.
- `.agents/skills/teach/scripts/track.py validate <lesson-path> [--sync]` checks structure, drill, Mermaid, assets, links, and optionally syncs `currentLesson`, printing the exact `file://` URI; exits `0` when valid.

## Workflow

### 1. Resolve track and mission

Run `track.py status "<topic>"` when a topic is named, or `track.py status` when omitted, before researching sources.

- **Explicit topic.** If an exact track exists and is inactive, run `track.py use <topic-slug>`. If fuzzy matches appear without an exact match, ask whether to resume a match or start a new track, then end your turn.
- **Omitted topic.** If multiple tracks exist and the user is starting a fresh session rather than replying to an active drill or interview, list tracks with `completedLessons` and `currentLesson`, ask which track to open or what new topic to start, and end your turn. If one track exists, use it. If none exist, ask for the topic and outcome, then end your turn.
- **New track or missing mission.** Interview the user until the outcome, success criteria, constraints, and baseline knowledge are settled, ending your turn if any remain open. Then run `track.py init <topic-slug> --title "<Title>"` only for an unregistered track; if a track exists with `mission=missing` or `mission=empty`, run `track.py use <topic-slug>` when inactive so progress stays intact. Write `MISSION.md`, record disclosed baseline knowledge in `learning-records/<NNNN>-<slug>.md` (using `record:<NNNN>` from `next=lesson:<NNNN>,record:<NNNN>`), and record preferences in `NOTES.md`.

### 2. Review mastery and plan next concept

- **Evaluate replies.** When the user submits drill answers, shows skill, corrects a misconception, shifts goals, or asks to advance, give direct feedback on answers (or note skipped recall). Write `learning-records/<NNNN>-<slug>.md` for non-trivial evidence or corrections, promote demonstrated canonical terms to `GLOSSARY.md`, and run `track.py complete <topic-slug>`.
- **Build retention.** Check `NOTES.md` and `learning-records/*.md` to skip mastered material and pick the single next skill advancing `MISSION.md`, unless `NOTES.md` sets a broader scope. When `completed > 0` or `pending:` is set in `progress=`, include brief spaced recall in `## Core concepts` or one cross-lesson drill question.
- **Ground facts.** Verify claims against directly read docs or repository files. Update `RESOURCES.md` with verified sources, communities, and unverified gaps, and cite only directly observed files or URLs.

### 3. Author and validate lesson

Save one lesson to `.scratch/teach/<topic-slug>/lessons/<NNNN>-<lesson-slug>.md` (4-digit zero-padded `<NNNN>` matching `lesson:<NNNN>` from `next=lesson:<NNNN>,record:<NNNN>` and kebab-case `<lesson-slug>`), or save lookup material to `.scratch/teach/<topic-slug>/reference/<name>.md`. Follow [human-report](../human-report/SKILL.md) for prose scannability, tables, Mermaid limits, and chat delivery. Use this template and run `track.py validate <lesson-path> --sync` until it exits `0`:

```markdown
# Lesson <NNNN>: <Title>

> Teach workspace · <Topic Title> · ~<M> min read · Grounded in <Source>

---

<Two to three sentence takeaway stating what this lesson covers and why it matters.>

## Problem statement

<Failure mode or limitation that makes this skill necessary.>

## Core concepts

<Rules, definitions, and grounded comparisons.>

## Interactive retrieval drill

Test your recall from memory before expanding each answer.

### Question 1

<Question testing application or cross-lesson synthesis>

- **A)** <Option A>
- **B)** <Option B>
- **C)** <Option C>

<details>
<summary>Reveal Answer & Explanation</summary>

> **Correct Answer: <A|B|C>**
>
> **Why:** <Explain why the correct answer holds and why each distractor fails.>

</details>

<details>
<summary>Primary sources</summary>

- [<Source Title>](<URL or verified absolute file:// URI>)

</details>
```

Keep the header on one line without `<br>` tags or repeated fields. Include 2 or 3 drill questions with matched option lengths and varied correct answer letters. When a visual clarifies the concept, embed an image from `.scratch/teach/<topic-slug>/assets/<name>.<ext>` by absolute path below the takeaway, or include one Mermaid diagram leaving nodes unstyled or pairing `fill:` with a high-contrast `color:`.

### 4. Deliver in chat

Post the clickable link using the exact `file://` URI printed by `track.py validate`, a brief takeaway matching the human-report delivery rule, and a prompt asking the user to answer the retrieval drill from memory before expanding answers.
