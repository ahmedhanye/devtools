---
name: decide
description: Ground open blockers, claims, and trade-offs with expert advice, filter out obvious choices, and run grilling only when human decisions remain.
disable-model-invocation: true
---

## Workflow

1. **Ground facts with `expert-eye`.** Treat caller-supplied reports and prior confirmed summaries as fixed constraints. Read and run nested [`expert-eye`](../expert-eye/SKILL.md) first for any claim, defect, trade-off, or unknown not already verified by those inputs.
2. **Filter out obvious resolutions.** Drop single-right-choice fixes, repo-settled conventions, and verified false positives. Keep only genuine human decisions: real trade-offs, UX or design preferences, ambiguous requirements, scope changes, external blockers, or risky, hard-to-reverse actions.
3. **Grill and confirm remaining decisions.** If none remain, skip grilling rounds (reply concisely in chat on direct user invocation, or write only `grilling_summary_<topic>.md` when confirmation is required). Otherwise, read and run [`grilling`](../grilling/SKILL.md) with a fresh `<topic>` slug, running a targeted nested `expert-eye` pass if a user reply opens a new unknown.

## Notes

- Keep tracked repository files unmodified.
- Batch open blockers or findings from the same pass into one run; re-run in later passes with prior reports, confirmed summaries, and a fresh `<topic>` slug.
- Never spend a grilling question on `GLOSSARY.md` or ADRs (raise naming only on conflict or ambiguity); list any needed canonical term or ADR updates in a compact `Domain doc follow-ups` block inside the confirmation artifact.
- **Nested invocation:** Skip direct chat delivery when zero human decisions remain, and honor caller overrides for confirmation artifacts, inline previews, or option links.
