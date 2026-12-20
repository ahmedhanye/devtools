# Lesson template

Use this template when authoring a new lesson under `.scratch/teach/<topic-slug>/lessons/<NNNN>-<lesson-slug>.md`:

```markdown
# Lesson <NNNN>: <Title>

> Teach workspace · <Topic Title> · ~<M> min read · Grounded in <Source>

---

<Two to three sentence takeaway stating what this lesson covers and why it matters.>

## Problem statement

<!-- Optional: include only when the lesson addresses a concrete failure mode, conflict, or trade-off; omit otherwise. -->

<Failure mode, conflict, or limitation that makes this skill necessary.>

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

## Watch next

<!-- Optional: include only when a verified, relevant talk or walkthrough exists; omit this section otherwise. -->

- [<Video Title> at <MM:SS>](<timestamped URL matching RESOURCES.md>): <What to look for in this segment. Note if metadata-only when captions are unavailable.>

<details>
<summary>Primary sources</summary>

- [<Source Title>](<URL matching RESOURCES.md or verified absolute file:// URI>)

</details>
```

- Apply [unslop](../../unslop/SKILL.md) to all lesson prose.
- Keep the header on one line without `<br>` tags or repeated fields.
- Keep pure multiple-choice drills: 2 or 3 `### Question` blocks with `A`/`B`/`C` options, matched option lengths, and varied correct answer letters. Weave one spaced-recall question when a `ROADMAP.md` concept is `Review due`.
- Use up to 3 inline Mermaid diagrams placed where structure or flow beats prose (max 10 nodes each across `flowchart TD`, `flowchart LR`, `graph TD`, `graph LR`, `sequenceDiagram`, `stateDiagram-v2`, `stateDiagram`, `classDiagram`, `erDiagram`, `xychart-beta`). Leave nodes unstyled or pair `fill:` with a `color:` reaching at least `4.5:1` contrast, and add a 1-sentence "how to read this diagram" cue when helpful.
- Add 1 or 2 local images from `.scratch/teach/<topic-slug>/assets/<name>.<ext>` by absolute path only when visual intuition or an official figure genuinely clarifies the concept. Generate local visuals for conceptual metaphors and download verified official doc figures locally with attribution; never hotlink remote image URLs.
- Keep `## Watch next` optional and transcript-grounded with clickable timestamped watch links (falling back to verified metadata only when captions are unavailable).
- Cite only URLs or files opened this session or verified in the active investigation report, and record every external URL cited in `## Watch next` or `Primary sources` inside `RESOURCES.md`.
