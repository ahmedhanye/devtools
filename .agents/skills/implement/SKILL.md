---
name: implement
description: Implement a task in workers with blocker decision rounds, QA, review confirmation, and commit.
disable-model-invocation: true
---

## Workflow

1. **Implement until completed.** Dispatch one worker with this prompt, or resume the existing worker on follow-up passes, and read its handoff for exit status and details:

   ```text
   Read .agents/skills/implement/references/playbook.md and implement <task>.
   Context paths (optional, scoped to active PR/layer): <spec, ticket, investigation, QA reports, grilling_summary_<topic>.md, or prior handoff paths>.
   ```

   When the worker exits `blocked`, read and run [`decide`](../decide/SKILL.md). Halt without committing if `decide` settles on aborting or deferring; otherwise resume the worker or dispatch a fresh one and repeat until exit status is `completed`.

2. **Run QA.** Read and run [`quality-assurance`](../quality-assurance/SKILL.md) on the changed files.
3. **Resolve QA findings.** When QA reports `Proven issues`, read and run `decide` across all of them. If fixes remain, run step 1 for those fixes and proceed directly to step 4.
4. **Write the summary and confirm.** Read [`references/summary.md`](references/summary.md) and follow it, then pause for user confirmation or feedback. If the user requests changes or raises issues, read and run `decide`, then return to step 1. Once confirmed, proceed to step 5.
5. **Commit verified changes.** When uncommitted changes exist, read and run [`commit`](../commit/SKILL.md).

## Notes

- Stay a thin coordinator regardless of diff size: leave implementation source files unread, delegate all tracked file edits and verification to workers, and run the full workflow.
- Pass relevant context paths, including specs, tickets, QA reports, `grilling_summary_<topic>.md`, and prior handoffs, into every `decide` run and worker dispatch or resume.
- Commit only in the final step.
- **Nested invocation:** When the calling workflow writes its own final report, skip step 4 and proceed directly to step 5.
