---
name: guided-ship
description: Orchestrate implementation, commits, pull requests, PR loop checks, and a pre-merge report.
disable-model-invocation: true
---

## Workflow

1. **Inspect state and guard the default branch.** Read `CONTRIBUTING.md`. In parallel, inspect working tree state and open pull requests. If checked out on the default branch before editing code, pause, warn the user, propose a feature branch or worktree following `CONTRIBUTING.md`, and wait for confirmation before switching.
2. **Route entry and implement when needed.** When the user provides a task, read and run [`implement`](../implement/SKILL.md) with the request and any explicit options. If `implement` halts without completing, stop without committing, opening a pull request, or writing a pre-merge report. When invoked without a new task, skip already-completed stages and start at the earliest unfinished stage from live git and pull request state.
3. **Commit changes.** When uncommitted changes exist, run [`commit`](../commit/SKILL.md).
4. **Open or update pull requests.** Run [`pull-request`](../pull-request/SKILL.md) while keeping its confirmation pause before creating or updating pull requests. At that pause, ask the user to confirm to continue without listing upcoming workflow steps or slash commands. Skip this step when resuming on an already-open pull request with no new commits and no metadata changes. When an already-open pull request has unpushed local commits after a fast-path update or resume, push them via [`push`](../push/SKILL.md) before entering the PR loop.
5. **Run the PR loop.** Run [`pr-loop`](../pr-loop/SKILL.md) in the main coordinator across the resulting single pull request or dependent stack (sequentially when creation split unrelated changes into multiple independent pull requests).
6. **Write the pre-merge report.** Once pull requests exist, read [`references/pre-merge-report.md`](references/pre-merge-report.md) and follow it, even when the PR loop stopped before green.

## Notes

- Stay a thin coordinator across every stage and never merge pull requests automatically. Route every tracked repository file edit across initial implementation and `pr-loop` fixes (regardless of diff size) through `implement`; never read source files to plan code edits or edit tracked files directly in the coordinator.
