---
name: issue-to-plan
description: Challenge an issue through grounded grilling to settle an implementation plan, update the issue if needed, and write a handoff.
argument-hint: "[issue-number-or-url]"
disable-model-invocation: true
---

## Workflow

1. **Inspect the issue.** Require a target issue number, URL, or local draft path; if missing, stop and ask. Read `CONTRIBUTING.md`, then inspect the issue with its comments, parent issue, sub-issues, and blocking dependencies.
2. **Scrutinize and settle the plan.** Read and run [`decide`](../decide/SKILL.md) with mandatory upfront `expert-eye` scrutiny against the issue, pushing back on flawed requirements, scope, or anything that does not add up. Always require confirmation via `grilling_summary_<topic>.md` (going straight to the summary if verification leaves zero open decisions and no issue defects), and preview any proposed issue updates per [`issues`](../issues/SKILL.md), or `None`, inside `grilling_summary_<topic>.md`.
3. **Update the issue and hand off.** After confirmation, apply approved issue updates per `issues` if needed, and unless closed or deferred, run [`handoff`](../handoff/SKILL.md) with the settled implementation plan self-contained for the next session.

## Notes

- Keep tracked repository files, git state, and the issue tracker read-only until confirmation; after confirmation, only apply approved issue updates and write the handoff, deferring implementation and any agreed `GLOSSARY.md` or ADR edits to the handoff.
