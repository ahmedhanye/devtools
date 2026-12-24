# Grilling round format

Write each round as a single non-executable discussion draft (omit one-click plan execution markers). Keep the top compact so domain-familiar readers jump straight to `Q1`, and collapse richer context, visuals, and terms into `<details>` blocks when needed.

## Rules

- **Fast-path header:** Start with `# Grilling Round <N>: <Topic>` and 1 to 2 short plain sentences for **Goal** (omit **Goal** when self-evident), followed by optional collapsed `<details>` blocks and `---`, then immediately `### ❓ Q1`. Leave reply instructions in chat instead of repeating them in the artifact.
- **Agile `<details>` briefing (when needed):** Omit `<details>` blocks entirely for simple, self-explanatory rounds. When research findings, system flows, or unfamiliar terms help answer the questions, put them in collapsed `<details>` block(s) directly above `---` (for example, `<details><summary>Context and explanations</summary>` and `<details><summary>Terms used below</summary>`, or one combined `<details><summary>Context, explanations, and terms</summary>` when concise).
- **Visuals over overview tables:** Inside `<details>`, scale cleanly to bigger explanations using short verified findings bullets (with code links), 1 to 4 focused `mermaid` diagrams (`flowchart TD`, `flowchart LR`, `stateDiagram-v2`, `sequenceDiagram`, or `classDiagram`, <=10 nodes each, quoted 2 to 5 word labels), and 1-line plain-English term definitions. Use diagrams and bullets instead of overview tables.
- **One decision per question:** Split multi-part choices into separate numbered questions, committing each option to one concrete behavior (never bundle `"X or Y"` inside one option).
- **Plain behavior over internals:** Write plain, jargon-free sentences stating the real-world stake (what breaks, changes, or stays limited). Keep file paths, symbol names, and line numbers out of question text, use neutral option wording, and define unavoidable terms in the collapsed **Terms used below** block.
- **Option flow diagrams (optional):** When an option changes a flow, execution order, or boundary, place a collapsed `<details><summary>Flow</summary>` block with a compact `mermaid` diagram (<=6 nodes) directly under the option title and above its bullets.

## Round template (`grilling_round_<N>_<topic>.md`)

````markdown
# Grilling Round <N>: <Topic>

**Goal:** <1 to 2 short plain sentences on what this round decides; omit when self-evident.>

<details>
<summary>Context and explanations</summary>

- <short verified fact from code, docs, or constraints that motivates the questions> (<optional code link>)
- <short constraint or boundary to keep in mind>

### <Diagram 1 title>

```mermaid
flowchart TD
  A["Entry point"] --> B["Decision area"]
```

### <Diagram 2 title>

```mermaid
sequenceDiagram
  User->>System: Action
  System-->>User: Result
```

</details>

<details>
<summary>Terms used below</summary>

- **<term>:** <1-line plain-English definition>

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
````
