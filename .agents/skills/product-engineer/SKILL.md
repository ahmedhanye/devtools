---
name: product-engineer
description: Plan features, code refactors, product direction, and backlogs through grounded discovery, grilling, settled plans, and outcome-based specs and tickets.
disable-model-invocation: true
---

## Workflow

1. **Gate scope and load context.** Require an explicit topic, goal, or backlog scope; if missing, stop and ask before proceeding. Read `CONTRIBUTING.md`, and consult `ARCHITECTURE.md` and `GLOSSARY.md` when present.
2. **Inspect tracker state and settle decisions.** Before asking questions or drafting artifacts, inspect relevant live issue tracker state, then read and run [decide](../decide/SKILL.md) to verify any unverified codebase or issue claims and settle open decisions. Infer whether the user wants GitHub issues or local issue drafts from their prompts, and ask if intent is unclear. Skip `grilling_summary_<topic>.md` inside product-engineer.
3. **Emit outputs, confirm once, and publish.** Once discovery and any grilling rounds settle, read [`references/plan.md`](references/plan.md) and follow it.

## Notes

- Keep tracked repository files unmodified, and record any needed `GLOSSARY.md` or ADR updates as follow-ups in `product_engineer_plan_<slug>.md`.
- Keep the issue tracker as the single durable source of truth and avoid overwriting earlier topic passes.
