# Track workspace files

Store track state under `.scratch/teach/<topic-slug>/`. Write `MISSION.md` when initializing a track, draft and confirm `ROADMAP.md` before Lesson 1, and create `NOTES.md`, `RESOURCES.md`, `GLOSSARY.md`, `learning-records/`, `reference/`, and `assets/` lazily on first write.

## MISSION.md

Capture why the user is learning this topic and anchor every lesson. Keep `MISSION.md` under 25 lines. If the user states a broad goal such as "learn Rust", interview until `Why` names a concrete outcome and `Success looks like` lists observable capabilities. Update `MISSION.md` in place and add a learning record when the user confirms a goal shift.

```markdown
# Mission: <Topic>

## Why

<One to three sentences stating the concrete real-world outcome.>

## Success looks like

- <Observable capability the user will gain>

## Constraints

- <Time, prior knowledge, pacing, or environment limits>

## Out of scope

- <Adjacent topics excluded to preserve focus>
```

## ROADMAP.md

Track the overarching goal, concept dependencies, completed lessons, and upcoming topics in one scannable workspace file. Draft `ROADMAP.md` after settling `MISSION.md` and prior knowledge, confirm it with the user before writing Lesson 1, and update it whenever lessons start, finish, shift goals, or need review.

Allowed status values in `## Curriculum`: `Planned`, `Learning`, `Mastered`, `Review due`. Flag earlier concepts `Review due` after several later lessons pass or when a related check is missed, and adapt upcoming rows when goals change.

````markdown
# Roadmap: <Topic Title>

## Goal

<One to two sentences summarizing the concrete end goal and current focus.>

## Concept map

```mermaid
flowchart TD
  A["Foundations"] --> B["Core mechanism"]
  B --> C["Applied workflow"]
```

## Curriculum

| Concept          | Status   | Lesson                                 | Notes                         |
| ---------------- | -------- | -------------------------------------- | ----------------------------- |
| Foundations      | Mastered | [0001](lessons/0001-foundations.md)    | Baseline confirmed at kickoff |
| Core mechanism   | Learning | [0002](lessons/0002-core-mechanism.md) | Active lesson                 |
| Applied workflow | Planned  | -                                      | Upcoming                      |
````

## RESOURCES.md

Curate only sources opened this session or verified in the active investigation report: official docs, specifications, peer-reviewed texts, verified videos, and moderated practitioner communities. Annotate each entry with its scope and when to consult it. Preserve genuine expert disagreements instead of flattening conflicting claims, list missing coverage under `## Gaps`, remove shallow or inaccurate sources, and note when the user opts out of communities.

For video entries, note whether takeaways came from verified captions/transcripts or metadata fallback (when captions are unavailable). For downloaded official figures stored in `assets/`, record the saved filename, original source page URL, and license or attribution note next to the resource entry.

```markdown
# <Topic> Resources

## Knowledge

- [<Title>](<URL or repository path>)
  <Scope covered. Use for: specific concept or decision. Note disagreements or transcript/figure attribution.>

## Wisdom (Communities)

- [<Community or Forum>](URL)
  <Moderation signal. Use for: critique or troubleshooting.>

## Gaps

- <Missing area requiring source verification>
```

## GLOSSARY.md

Follow [glossary-format.md](../../domain-modeling/references/glossary-format.md) for entry format and `## Flagged ambiguities`. Track-local delta: store at `.scratch/teach/<topic-slug>/GLOSSARY.md` (not repo-root `GLOSSARY.md`), add a term only after the user applies it accurately, and omit unused repo-architecture sections.

## learning-records/

Store sequential records (`0001-<slug>.md`, incrementing from the highest existing number). Write a record only when one of these events occurs:

1. **Demonstrated mastery.** The user applies a non-trivial concept correctly, raising the floor for future lessons.
2. **Disclosed prior knowledge.** The user states existing familiarity and claimed depth.
3. **Corrected misconception.** The user replaces an incorrect mental model with an accurate one.
4. **Mission shift.** The user changes goals (link to `MISSION.md`).

Reserve learning records for these state transitions rather than lesson coverage logs or glossary definitions. When a later insight replaces an earlier record, keep the original file and add `Status: superseded by <NNNN>-<slug>.md` at the top.

```markdown
# <Short title of what was established>

<One to three sentences stating what was established and how it changes future lessons.>
```

Include optional `Status:`, `## Evidence`, or `## Implications` sections only when traceability adds value.

## NOTES.md, reference/, and assets/

- **`NOTES.md`.** Record pacing preferences, preferred lesson depth, and workspace constraints. Read before planning each lesson and update when preferences change.
- **`reference/<name>.md`.** Store durable lookup tables, syntax guides, cheat sheets, and algorithms without retrieval drills. Keep live curriculum sequencing and progress inside `ROADMAP.md`.
- **`assets/<name>.<ext>`.** Store generated conceptual visuals and locally downloaded official doc figures with attribution recorded in `RESOURCES.md` (no remote image hotlinks).
