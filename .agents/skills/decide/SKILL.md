---
name: decide
description: Ground open blockers, claims, and trade-offs with expert advice, filter out obvious choices, and run grilling only when human decisions remain.
disable-model-invocation: true
---

## Workflow

1. **Ground facts with `expert-eye` as needed.** Review any caller-supplied `.scratch/` reports and prior confirmed grilling summaries as fixed constraints. Run nested [`expert-eye`](../expert-eye/SKILL.md) whenever unverified codebase claims, suspected bugs or false positives (such as AI reviewer comments), architectural trade-offs, or missing external facts remain; skip subagents only when complete evidence is already in hand.
2. **Separate obvious resolutions from human decisions.** Filter out single-right-choice fixes, repo-settled conventions, and verified false positives so the user is never grilled on obvious answers. Keep genuine human decisions: real trade-offs, UX or design preferences, ambiguous requirements, scope changes, external blockers, or risky and hard-to-reverse actions.
3. **Grill only remaining human decisions.** If zero genuine human decisions remain, skip grilling rounds (reply concisely in chat on direct user invocation, or write only `grilling_summary_<topic>.md` when a confirmation gate is required). Otherwise, exit read-only planning mode upfront and read and run [`grilling`](../grilling/SKILL.md) (never interactive multiple-choice prompt tools) with a distinct `<topic>` slug for this run. Whenever a user reply opens a new unverified technical unknown, run another targeted nested `expert-eye` pass before publishing the next round.
4. **Propose domain-doc follow-ups at confirmation time.** Keep tracked repository files unmodified, and never spend a grilling question asking whether to update `GLOSSARY.md` or write an ADR (raise terminology during normal rounds only when a name conflicts with `GLOSSARY.md` or is genuinely ambiguous). When settled decisions add or change a canonical domain term or satisfy all technical ADR criteria (hard to reverse, surprising without context, real trade-off), include a compact `Domain doc follow-ups` block inside `grilling_summary_<topic>.md` (or the calling workflow's confirmation artifact) so summary confirmation approves or drops them in one reply.

## Notes

- Batch all currently open blockers or findings from the same workflow pass into one `decide` run, and allow `decide` to run again in later phases or loop cycles by passing prior reports and confirmed summaries with a fresh `<topic>` slug.
- **Nested invocation:** Skip direct chat delivery when zero human decisions remain, and honor calling workflow overrides (mandatory upfront `expert-eye` scrutiny, custom summary suppression, inline preview blocks inside `grilling_summary_<topic>.md`, or prototype preview URLs on options).
