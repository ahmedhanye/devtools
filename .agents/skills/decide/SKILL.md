---
name: decide
description: Ground open blockers, claims, and trade-offs with expert advice, filter out obvious choices, and run grilling only when human decisions remain.
disable-model-invocation: true
---

## Workflow

1. **Ground facts with `expert-eye`.** Treat caller-supplied reports and prior decision summaries as fixed constraints. Read and run nested [`expert-eye`](../expert-eye/SKILL.md) first for any claim, defect, trade-off, or unknown not already verified by those inputs.
2. **Filter out obvious resolutions.** Drop single-right-choice fixes, repo-settled conventions, and verified false positives. Keep only genuine human decisions: real trade-offs, UX or design preferences, ambiguous requirements, scope changes, external blockers, or risky, hard-to-reverse actions.
3. **Grill remaining decisions if needed.** When human decisions remain, read and run nested [`grilling`](../grilling/SKILL.md) with a fresh `<topic>` slug. Run a targeted nested `expert-eye` pass if a user reply opens a new unknown.
4. **Write `decide_<topic>.md` and halt.** Write `decide_<topic>.md` following [`human-report`](../human-report/SKILL.md) with the settled decisions or direct resolutions, dropped obvious choices and false positives, and collapsed evidence links, then halt.

## Notes

- Keep tracked repository files unmodified.
- Batch open blockers or findings from the same pass into one run; re-run in later passes with prior reports, decision summaries, and a fresh `<topic>` slug.
- Never spend a grilling question on `GLOSSARY.md` or ADRs (raise naming only on conflict or ambiguity); list any needed canonical term or ADR updates in a compact `Domain doc follow-ups` block inside `decide_<topic>.md` (or the caller's summary artifact).
- **Nested invocation:** Continue into the caller instead of halting after step 4 unless the caller asks to halt. Skip step 4 when zero human decisions remain unless the caller requests `decide_<topic>.md`, and honor caller overrides to skip `decide_<topic>.md` or embed inline previews or option links.
