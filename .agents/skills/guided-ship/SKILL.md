---
name: guided-ship
description: Implement, open or update pull requests, and drive checks and reviews to green.
disable-model-invocation: true
---

## Workflow

1. Run [`implement`](../implement/SKILL.md).
2. Run [`pull-request`](../pull-request/SKILL.md).
3. Run [`pr-loop`](../pr-loop/SKILL.md).

## Notes

- When resuming without a new task, start at the earliest unfinished stage from live git and pull request state.
- Stop if any stage halts for confirmation or a blocker.
