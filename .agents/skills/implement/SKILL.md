---
name: implement
description: Implement a task in workers with blocker decision rounds, QA, commit, and summary.
disable-model-invocation: true
---

## Workflow

1. **Guard the branch and implement until complete.** Check the current branch and working tree state. If checked out on the default branch or detached `HEAD`, stop and confirm creating or switching to a task branch before editing. Otherwise dispatch a worker with this prompt and read its handoff for exit status and details. For large plans spanning multiple packages, layers, or milestones, split work into bounded sequential slices (one cohesive layer or module boundary per worker, avoiding oversized diffs) and pass only the scoped doc/context paths for that slice plus the prior slice handoff before proceeding to step 2:

   ```text
   Read .agents/skills/implement/references/playbook.md and implement <task>.
   Context paths (optional, scoped to active PR/layer): <spec, ticket, investigation, QA reports, grilling_summary_<topic>.md, or prior handoff paths>.
   ```

   When a worker exits `blocked`, read and run [`decide`](../decide/SKILL.md). Halt without committing if `decide` settles on aborting or deferring. Resume that worker only when the unblock decision is small and keeps the plan intact; otherwise start a new worker and repeat until exit status is `complete`.

2. **Run QA.** Read and run [`quality-assurance`](../quality-assurance/SKILL.md) on the changed files. Keep step 3's lens report reading and deduplication (including any `Proven issues`), skipping `references/direct-report.md`, chat delivery, and the QA-skip chat notice.
3. **Resolve QA findings.** When QA reports `Proven issues`, read and run `decide` across all of them. If fixes remain, run step 1 for those fixes and proceed directly to step 4.
4. **Commit verified changes.** Read and run [`commit`](../commit/SKILL.md).
5. **Write the summary.** Read and follow [`change-summary`](../change-summary/SKILL.md), writing `implement_<slug>.md`.

## Notes

- Stay a thin coordinator regardless of diff size: leave implementation source files unread, delegate all tracked file edits and verification to workers, and run the full workflow.
- Pass relevant context paths, including specs, tickets, QA reports, `grilling_summary_<topic>.md`, and prior handoffs, into every `decide` run and worker dispatch.
- Commit only in step 4.
