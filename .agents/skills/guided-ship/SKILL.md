---
name: guided-ship
description: Implement, open or update pull requests, and drive checks and reviews to green.
disable-model-invocation: true
---

## Workflow

1. **Guard the branch.** Check the current branch and working tree state. If checked out on the default branch or detached `HEAD`, stop and confirm creating or switching to a task branch before editing.
2. Run [`implement`](../implement/SKILL.md), skipping step 4's summary and confirmation pause to proceed directly to step 5 while keeping upstream `grilling_summary` confirmation and other approval gates.
3. Run [`pull-request`](../pull-request/SKILL.md), skipping its direct-chat pull request URL share because `pr-loop` delivers the final report.
4. **Push existing-PR commits when ahead.** If an open pull request already exists for the branch and local commits are ahead of its upstream tracking branch (including after updating pull request metadata or on resume), push them via [`push`](../push/SKILL.md) before entering the loop.
5. Run [`pr-loop`](../pr-loop/SKILL.md).

## Notes

- When resuming without a new task, start at the earliest unfinished stage from live git and pull request state, running step 4 before `pr-loop` whenever an open pull request has unpushed local commits.
- Stop if any stage halts for confirmation or a blocker.
- Never edit tracked repository files in the coordinator; delegate all tracked edits to worker skills.
