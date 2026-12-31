# Grilling round format

Write each round as a single non-executable discussion draft (omit one-click plan execution markers). Keep the top compact so domain-familiar readers jump straight to `Q1`, and collapse prerequisite background, terms, and settled scope into separate `<details>` blocks when needed.

## Rules

- **Fast-path header.** Start with `# Grilling Round <N>: <Topic>`, followed by 1 to 2 short plain sentences for **Problem** and 1 short plain sentence for **Goal**. Omit **Problem** or **Goal** only when self-evident. Follow with optional collapsed `<details>` blocks and `---`, then immediately `### ❓ Q1:`. Leave reply instructions in chat.
- **Prerequisites (when needed).** Omit `<details>` blocks for simple rounds. When readers need shared background before `Q1`, put short bullets (under 400 characters each) in `<details><summary>Prerequisites</summary>` with optional 1 to 2 focused `mermaid` diagrams (`flowchart TD`, `flowchart LR`, `stateDiagram-v2`, `sequenceDiagram`, or `classDiagram`, at most 10 nodes each, quoted 2 to 5 word labels, no HTML tags). Never restate per-question facts or diagram already-settled fixes.
- **Separate settled scope (optional).** Put confirmed non-controversial defects or baseline facts in `<details><summary>Already settled (no decision needed)</summary>` as short grouped bullets (with optional source links).
- **One verified decision per question.** Split multi-part choices into separate numbered questions, committing each option to one concrete behavior (never bundle `"X or Y"`). Verify every option against live code, docs, tool output, or primary sources before writing it; never list an unverified or `"untested"` option.
- **Plain-English opener and structured options.** Open every question with 1 short jargon-free sentence stating what the user is deciding and what breaks, changes, or stays limited. Keep file paths, symbol names, and line numbers out of the opener and option labels. Present structured `Option A` and `Option B` blocks with `_Decision:_` (concrete observable behavior, not repeating the option title), `_Upside:_` (advantage over the other options), and `_Downside:_` (trade-off compared to the other options). Follow with a `> ➡️ **Recommended:** Option A` blockquote containing `- **Why:**`, `- **Based on:**`, and optional `- **Code refs:**`. Define unavoidable terms in `<details><summary>Terms used below</summary>`. Leave reply instructions in chat.
- **Question separators.** Place `---` on its own line with surrounding blank lines between consecutive questions.
- **Option flow diagrams (optional).** When an option changes a flow, execution order, or boundary, place a collapsed `<details><summary>Flow</summary>` block with a compact `mermaid` diagram (at most 6 nodes) under that option.

## Round template (`grilling_round_<N>_<topic>.md`)

````markdown
# Grilling Round <N>: <Topic>

**Problem:** <1 to 2 short plain sentences on what is broken, limited, or changing; omit when self-evident.>

**Goal:** <1 short plain sentence on what this round settles and unblocks; omit when self-evident.>

<details>
<summary>Prerequisites</summary>

- <short shared background fact, standing rule, external limit, or roadmap boundary needed before reading Q1>

```mermaid
flowchart LR
  A["Current component"] --> B["Existing boundary"]
```

</details>

<details>
<summary>Terms used below</summary>

- **<term>:** <1-line plain-English definition>

</details>

<details>
<summary>Already settled (no decision needed)</summary>

- **<Grouped area>.** <1 short bullet summarizing confirmed fixes settled outside these questions.>

</details>

---

### ❓ Q1: <short question title>

**What you are deciding:** <1 short plain sentence framing the single decision and real-world stake.>

- **Option A: <short option name>**

  <details>
  <summary>Flow</summary>

  ```mermaid
  flowchart LR
    A["Step one"] --> B["Step two"]
  ```

  </details>

  - _Decision:_ <concrete observable behavior; do not repeat the option title.>
  - _Upside:_ <advantage over the other options.>
  - _Downside:_ <trade-off compared to the other options.>

- **Option B: <short option name>**
  - _Decision:_ <concrete observable behavior; do not repeat the option title.>
  - _Upside:_ <advantage over the other options.>
  - _Downside:_ <trade-off compared to the other options.>

> ➡️ **Recommended:** Option A
>
> - **Why:** <1 short sentence naming the key reason and trade-off.>
> - **Based on:** <specific ADR, repo file, tool check, user constraint, or primary source>
> - **Code refs:** <optional repo-relative path:line anchors; omit when not needed>

---

### ❓ Q2: <short question title>

**What you are deciding:** <1 short plain sentence framing the next single decision and real-world stake.>

- **Option A: <short option name>**
  - _Decision:_ <concrete observable behavior; do not repeat the option title.>
  - _Upside:_ <advantage over the other options.>
  - _Downside:_ <trade-off compared to the other options.>

- **Option B: <short option name>**
  - _Decision:_ <concrete observable behavior; do not repeat the option title.>
  - _Upside:_ <advantage over the other options.>
  - _Downside:_ <trade-off compared to the other options.>

> ➡️ **Recommended:** Option A
>
> - **Why:** <1 short sentence naming the key reason and trade-off.>
> - **Based on:** <specific ADR, repo file, tool check, user constraint, or primary source>
````
