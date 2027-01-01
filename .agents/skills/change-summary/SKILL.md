---
name: change-summary
description: Write plain-language, outcome-first session reports for code changes.
disable-model-invocation: true
---

Write a session change report following [human-report](../human-report/SKILL.md) (default filename `change_summary_<slug>.md`, or the caller's target filename) with these sections in order, omitting empty optional sections and adding no extra sections. Describe only the net final state, never intermediate edits or reverted attempts.

## Writing rules

- **End-to-end value, no code trivia.** Write for a reviewer deciding whether to accept or investigate without reading code. Lead with the problem solved and the end-to-end result for users, operators, or workflows. Leave function additions or removals, helper extractions, internal symbols, file counts, file paths, and package or framework API migrations out of visible text; reserve backticked names strictly for public user-facing contracts such as CLI flags, commands, config keys, URLs, or error messages.
- **Before and after impact.** State concrete observable before and after behavior. For pure refactors, infrastructure edits, or dependency upgrades with no visible behavior change, state explicitly that user-visible behavior stays unchanged and name the concrete payoff (such as faster builds, clean shutdown, tightened security, or unblocking another task).

## Report sections

1. **Outcome headline and verification strip (under `# <Short title>`).** Open with 1 to 2 plain sentences stating the problem solved and net end-to-end result (no file counts, file paths, internal symbols, or alert-box wrapper), followed by a compact 1-row GFM status table for applicable signals (verification checks, QA outcome, docs status).
2. **Visual overview (`## Flow at a glance`, optional).** Add one compact plain-language Mermaid diagram (at most 8 nodes) only when the change alters a multi-step user or workflow sequence.
3. **Outcome walkthrough (`## What changed`).** State plain-language end-to-end outcomes with before and after impact (or an explicit no-user-visible-change payoff). Use a flat bullet list for 1 area or paged four-backtick `carousel` slides separated by `<!-- slide -->` comments (`### <N> / <Total>: <Outcome area>`) for 2 or more outcome areas (or separate `###` subsections when carousels are unsupported). Include runnable public usage commands only when public behavior changed.
4. **Worth checking (`## Worth checking`, optional).** Omit on routine, reversible, fully verified work. Include only when autonomous choices, hard-to-reverse (`one-way`) boundaries, manual verification gaps, blockers, operational caveats, or high-impact follow-ups exist: concise bullets for autonomous choices or review focus, a GFM task checklist (`- [ ]`) for manual checks automated tools cannot verify, and a single `> [!WARNING]` callout for hard-to-reverse risks, blockers, caveats, or notable out-of-scope follow-ups.
5. **Collapsed `<details>` drill-downs (separated by `---`, non-empty only).**
   - `<details><summary>Changed files and technical notes</summary>` with grouped clickable file links and concise technical notes.
   - `<details><summary>QA fixes applied (<N>)</summary>` for concrete defects fixed during QA.
   - `<details><summary>Minor QA notes (<N>)</summary>` for unresolved `Worth a second look` hints.
   - `<details><summary>Linked artifacts</summary>` for `grilling_summary_<topic>.md`, QA reports, and worker handoffs.

## Chat delivery

Override `human-report`'s default 1 to 2 sentence pointer: post 2 to 4 plain-language lines directly in chat stating the end-to-end outcome, flagging anything worth checking or stating that it looks safe to accept, and linking to the full report artifact. Omit file counts, CI counts, and internal code symbols.
