---
name: decide
description: Ground open blockers, claims, and trade-offs with expert advice, filter out obvious choices, and run grilling only when human decisions remain.
disable-model-invocation: true
---

## Workflow

1. **Ground facts with `expert-eye`.** Treat caller-supplied reports and prior decision summaries as fixed constraints. Read and run nested [`expert-eye`](../expert-eye/SKILL.md) first for any claim, defect, trade-off, or unknown not already verified by those inputs.
2. **Filter out obvious resolutions.** Drop single-right-choice fixes, repo-settled conventions, and verified false positives. Keep only genuine human decisions: real trade-offs, UX or design preferences, ambiguous requirements, scope changes, external blockers, or risky, hard-to-reverse actions.
3. **Grill remaining decisions if needed.** When human decisions remain, read and run nested [`grilling`](../grilling/SKILL.md) with a fresh `<topic>` slug. Run a targeted nested `expert-eye` pass if a user reply opens a new unknown.
4. **Write `decide_<topic>.md` and halt.** Read [`references/summary.md`](references/summary.md), write `decide_<topic>.md` following it (covering settled decisions or direct resolutions, dropped choices and false positives, `Domain doc follow-ups`, and collapsed evidence links), then halt.

## Notes

- Keep tracked repository files unmodified.
- Batch open blockers or findings from the same pass into one run; re-run in later passes with prior reports, decision summaries, and a fresh `<topic>` slug.
- Never spend a grilling question on `GLOSSARY.md` or ADRs (raise naming only on conflict or ambiguity); list any needed canonical term or ADR updates in a compact `Domain doc follow-ups` block inside `decide_<topic>.md` (or the caller's summary artifact).
- **Nested invocation:**
  - When zero human decisions remain, skip step 4 (unless the caller requests `decide_<topic>.md`) and continue into the caller immediately.
  - Whenever grilling ran, write `decide_<topic>.md` (or the caller's combined confirmation artifact, such as `product_engineer_<slug>.md`) and halt for explicit user confirmation before resuming the caller.
  - Honor caller overrides to skip `decide_<topic>.md` when embedding into a combined artifact, or to embed inline previews or option links.
