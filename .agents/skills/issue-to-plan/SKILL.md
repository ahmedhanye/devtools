---
name: issue-to-plan
description: Challenge an issue through grounded grilling to settle an implementation plan, update the issue if needed, and write a handoff.
argument-hint: "[issue-number-or-url]"
disable-model-invocation: true
---

## Workflow

1. **Inspect the issue.** Require a target issue number, URL, or local draft path (ask if missing), then inspect it with its comments, parent, sub-issues, and blocking dependencies.
2. **Settle the plan with `decide`.** Read and run [`decide`](../decide/SKILL.md) on the issue, always writing `decide_<topic>.md` with any proposed issue updates (or `None`) previewed inline per [`issues`](../issues/SKILL.md).
3. **Update the issue and hand off.** Pause for explicit user confirmation of `decide_<topic>.md`, then apply approved issue updates per `issues` if needed and, unless closed or deferred, run [`handoff`](../handoff/SKILL.md) with the self-contained plan (leaving code, `GLOSSARY.md`, and ADR edits to the next session).
