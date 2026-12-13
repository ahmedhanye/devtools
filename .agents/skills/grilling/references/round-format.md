# Grilling round format

Author each round artifact following `human-report` plus these grilling-specific rules (including the declared `❓` and `➡️` marker exception).

- Use a small `mermaid` diagram (`flowchart TD` or `stateDiagram-v2`, bare `(Q1)` tags) in **Big picture** only when the round covers a connected flow, state machine, or component boundary.
- Use a compact Markdown table (`# | Trigger | Affected area | Decision`) in **Big picture** when the round covers independent scenarios or edge cases.
- Omit **Big picture** when **Goal** already frames the round.
- Place one **Quick reply** cue near the top instead of repeating `(reply "yes" to accept)` on every question.

```markdown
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
```
