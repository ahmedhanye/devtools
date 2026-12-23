# Grilling round format

Write each round as a non-executable discussion draft (never mark round artifacts for one-click plan execution).

- **One decision per question:** Split multi-part choices into separate numbered questions, committing each option to one concrete behavior (never bundle `"X or Y"` inside one option).
- **Plain behavior over internals:** Describe user or system behavior in short, jargon-free sentences that state the real-world stake (what breaks, changes, or stays limited). Define any unavoidable term in **Terms used below**, keep file paths, symbol names, and line numbers out of question text, and use neutral option wording.
- **Big picture:** Use a small `mermaid` diagram (`flowchart TD` or `stateDiagram-v2`, bare `(Q1)` tags) for a connected flow, state machine, or component boundary; use a compact Markdown table (`# | Trigger | Affected area | Decision`) for independent scenarios or edge cases; omit when **Goal** already frames the round.
- **Option flow diagrams (optional):** When an option changes a flow, execution order, or boundary, place a collapsed `<details><summary>Flow</summary>` block with a compact `mermaid` diagram (<=6 nodes) directly under the option title and above its bullets. This overrides the single-diagram and single-`<details>` caps in [human-report](../../human-report/SKILL.md).
- **Quick reply:** Place one **Quick reply** cue near the top instead of repeating `(reply "yes" to accept)` on every question.

````markdown
# Grilling Round <N>: <Topic>

## Context and terms

- **Goal:** <2 to 3 short plain sentences on the problem, what changed since last round, and what this round decides.>
- **Quick reply:** Reply "yes" to accept all recommended options below, or list overrides (for example, "Q2-B").
- **Big picture:** <optional `mermaid` diagram or compact Markdown table; omit when Goal is enough>

- **Terms used below:**
  - **<term>:** <1-line plain-English definition>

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
