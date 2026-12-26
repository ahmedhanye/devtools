# Grilling round format

Write each round as a single non-executable discussion draft (omit one-click plan execution markers). Keep the top compact so domain-familiar readers jump straight to `Q1`, and collapse prerequisite background, terms, and settled scope into separate `<details>` blocks when needed.

## Rules

- **Fast-path header.** Start with `# Grilling Round <N>: <Topic>`, followed by 1 to 2 short plain sentences for **Problem** stating what is broken, limited, or changing, and 1 short plain sentence for **Goal** stating what this round settles and unblocks. Omit **Problem** or **Goal** only when self-evident. Follow with optional collapsed `<details>` blocks and `---`, then immediately `### ❓ Q1`. Leave reply instructions in chat instead of repeating them in the artifact.
- **Prerequisites (when needed).** Omit `<details>` blocks entirely for simple, self-explanatory rounds. When readers need background knowledge before reading any question, put it in `<details><summary>Prerequisites</summary>`.
  - Include only shared prior context needed upfront: how the current system works, relevant roadmap or issue boundaries, standing repo rules or external limits, or prior-round decisions. Never restate per-question facts, trade-offs, or recommendations already covered under `Q1` through `Qn`, and keep investigation logs, version inventories, and stacked file links out of this block.
  - Use short bullets (under 400 characters each) and optional 1 to 2 focused `mermaid` diagrams (`flowchart TD`, `flowchart LR`, `stateDiagram-v2`, `sequenceDiagram`, or `classDiagram`, <=10 nodes each, quoted 2 to 5 word labels, no HTML tags) showing the current system, flow, or roadmap instead of overview tables. Never diagram already-settled fixes or generic agent workflows.
- **Separate settled scope (optional).** When prior investigation confirmed non-controversial defects or baseline facts readers might expect to see accounted for, place them in a separate collapsed `<details><summary>Already settled (no decision needed)</summary>` block as short grouped bullets (with optional source links) instead of mixing them into `Prerequisites`.
- **Question separators.** Place a horizontal rule (`---`) on its own line with surrounding blank lines between every consecutive question section, right after the previous `> ➡️ **Recommended:**` block and before the next `### ❓ Q<N>` heading.
- **One decision per question.** Split multi-part choices into separate numbered questions, committing each option to one concrete behavior (never bundle `"X or Y"` inside one option).
- **Plain behavior over internals.** Write plain, jargon-free sentences stating the real-world stake (what breaks, changes, or stays limited). Keep file paths, symbol names, and line numbers out of question text, use neutral option wording, and define every unavoidable term used in `Q1` through `Qn` in `<details><summary>Terms used below</summary>` (omitting unused terms).
- **Option flow diagrams (optional).** When an option changes a flow, execution order, or boundary, place a collapsed `<details><summary>Flow</summary>` block with a compact `mermaid` diagram (<=6 nodes) directly under the option title and above its bullets.

## Round template (`grilling_round_<N>_<topic>.md`)

````markdown
# Grilling Round <N>: <Topic>

**Problem:** <1 to 2 short plain sentences on what is broken, limited, or changing; omit when self-evident.>

**Goal:** <1 short plain sentence on what this round settles and unblocks; omit when self-evident.>

<details>
<summary>Prerequisites</summary>

- <short shared background fact, standing rule, external limit, or roadmap boundary needed before reading Q1>
- <short prior-round decision or current-system behavior that applies across the round>

### <Current system or roadmap diagram title (optional)>

```mermaid
flowchart LR
  A["Current component"] --> B["Existing boundary"]
  B --> C["Downstream dependency"]
```

</details>

<details>
<summary>Terms used below</summary>

- **<term>:** <1-line plain-English definition for a term used in Q1 through Qn>

</details>

<details>
<summary>Already settled (no decision needed)</summary>

<Optional block: include only when confirmed fixes or baseline facts were excluded from the questions.>

- **<Grouped area>.** <1 short bullet summarizing confirmed fixes already settled outside these questions.>

</details>

---

### ❓ Q1: <short question title>

<1 to 2 short plain sentences framing the single decision.>

- **Option A: <short option name>**

  <details>
  <summary>Flow</summary>

  ```mermaid
  flowchart LR
    A["Step one"] --> B["Step two"]
  ```

  </details>

  - _What happens:_ <1 short sentence on user-visible behavior>
  - _Upside:_ <main benefit, or None>
  - _Downside:_ <main cost or risk, or None>

- **Option B: <short option name>**
  - _What happens:_ <1 short sentence on user-visible behavior>
  - _Upside:_ <main benefit, or None>
  - _Downside:_ <main cost or risk, or None>

> ➡️ **Recommended:** Option A
>
> - **Why:** <key reason and cost/risk, without repeating Option A verbatim>
> - **Based on:** <specific ADR, repo file, tool check, user constraint, or "General practice (not verified in repo)">
> - **Code refs:** <optional file links; omit when not needed>

---

### ❓ Q2: <short question title>

<1 to 2 short plain sentences framing the next single decision.>

- **Option A: <short option name>**
  - _What happens:_ <1 short sentence on user-visible behavior>
  - _Upside:_ <main benefit, or None>
  - _Downside:_ <main cost or risk, or None>

- **Option B: <short option name>**
  - _What happens:_ <1 short sentence on user-visible behavior>
  - _Upside:_ <main benefit, or None>
  - _Downside:_ <main cost or risk, or None>

> ➡️ **Recommended:** Option A
>
> - **Why:** <key reason and cost/risk, without repeating Option A verbatim>
> - **Based on:** <specific ADR, repo file, tool check, user constraint, or "General practice (not verified in repo)">
> - **Code refs:** <optional file links; omit when not needed>
````
