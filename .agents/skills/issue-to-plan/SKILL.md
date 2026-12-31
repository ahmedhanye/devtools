---
name: issue-to-plan
description: Challenge an issue in decision rounds to settle an implementation plan, update the issue if needed, and write a handoff.
argument-hint: "[issue-number-or-url]"
disable-model-invocation: true
---

## Workflow

1. **Inspect the issue.** Require a target issue number, URL, or local draft path (ask if missing). Run `just issue inspect <number>` to read the issue with its comments, parent, sub-issues, and blocking dependencies (run `just issue --help` for flags).
2. **Settle the plan with `decide`.** Read and run [`decide`](../decide/SKILL.md) on the issue.
3. **Confirm updates and handoff.** If the issue needs updates, read and run [`issues`](../issues/SKILL.md) to preview them. Ask the user to confirm applying any updates and creating the handoff, or offer another `decide` pass.
4. **Update and hand off.** Apply approved issue updates if needed and, unless closed or deferred, run [`handoff`](../handoff/SKILL.md) with the self-contained plan and post the handoff link in chat.

## Notes

- Stay a coordinator; keep tracked repository files unmodified and mutate the issue tracker only after explicit user confirmation.
