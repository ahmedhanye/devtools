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
- Keep pure multiple-choice drills: 2 or 3 `### Question` blocks with `A`/`B`/`C` options, matched option lengths, and varied correct answer letters (weaving one spaced-recall question for any `Review due` concept).
- Use inline Mermaid diagrams where structure or flow beats prose, adding a 1-sentence "how to read this diagram" cue when helpful. Diagram caps, allowed types, and contrast rules live in [`track-cli.md`](track-cli.md).
- Embed 1 or 2 local images from `<track>/assets/<name>.<ext>` using an absolute filesystem path only when visuals genuinely clarify the concept (follow [`track-files.md`](track-files.md) for asset attribution and no-hotlink rules).
- Keep `## Watch next` optional with clickable timestamped watch links; record all external `http(s)://` URLs cited anywhere in the lesson inside `RESOURCES.md` (source rules live in `track-files.md`).
