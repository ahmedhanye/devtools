# Lesson template

Use this template when authoring a new lesson under `.scratch/teach/<topic-slug>/lessons/<NNNN>-<lesson-slug>.md`:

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

- Apply [unslop](../../unslop/SKILL.md) to all lesson prose.
- Keep the header on one line without `<br>` tags or repeated fields.
- Include 2 or 3 drill questions with matched option lengths and varied correct answer letters.
- When a visual clarifies the concept, embed an image from `.scratch/teach/<topic-slug>/assets/<name>.<ext>` by absolute path below the takeaway, or include one Mermaid diagram leaving nodes unstyled or pairing `fill:` with a high-contrast `color:`.
