---
name: product-engineer
description: Plan features, code refactors, product direction, and backlogs through grounded discovery, grilling, settled plans, and outcome-based specs and tickets.
disable-model-invocation: true
---

## Workflow

1. **Gate scope and load context.** Require an explicit topic, goal, or backlog scope; if missing, stop and ask before proceeding. Read `CONTRIBUTING.md`, and consult `ARCHITECTURE.md` and `GLOSSARY.md` when present.
2. **Ground in facts before grilling.** Before asking questions or drafting artifacts, inspect relevant live issue tracker state and run nested [expert-eye](../expert-eye/SKILL.md) for any unverified codebase or issue claim.
3. **Grill unsettled decisions.** Run [grilling](../grilling/SKILL.md) until the decision tree settles. Infer whether the user wants GitHub issues or local issue drafts from their prompts, and ask during grilling if intent is unclear. If a reply opens a new unverified technical unknown, run a targeted nested expert-eye pass before publishing the next round. Skip grilling's `grilling_summary_<topic>.md` artifact inside product-engineer.
4. **Emit outputs, confirm once, and publish.** Once discovery and any grilling rounds settle, read [`references/plan.md`](references/plan.md) and follow it.

## Notes

- Keep tracked repository files unmodified, and record any needed `GLOSSARY.md` or ADR updates as follow-ups in `product_engineer_plan_<slug>.md`.
- Keep the issue tracker as the single durable source of truth and avoid overwriting earlier topic passes.
