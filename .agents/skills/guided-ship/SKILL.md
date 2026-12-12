---
name: guided-ship
description: Orchestrate implementation, commits, pull requests, PR loop checks, and a pre-merge report.
disable-model-invocation: true
---

# Guided ship

Read `CONTRIBUTING.md` and `REVIEW.md` before acting.

Drive a task from implementation through commits, pull request creation, and PR loop checks, then present an executive pre-merge report without merging.

## Workflow

1. **Inspect state and guard the default branch.** In parallel with reading the guides, inspect working tree status, active branch, local commits against the target base branch, and open pull requests. If checked out on the default branch before editing code, pause, warn the user, propose a feature branch or worktree following `CONTRIBUTING.md`, and wait for confirmation before switching.
2. **Route entry and implement when needed.** When the user provides a task, run [`implement`](../implement/SKILL.md) with the request and any explicit options, collecting its returned worker handoff, QA report, and grilling summary paths. If implementation exits with `blocked-dead-end`, halt and report the blocker and handoff path in chat without committing, opening a pull request, or writing a pre-merge report. When invoked without a new task, skip already-completed stages and start at the earliest unfinished stage from live git and pull request state.
3. **Commit changes.** When uncommitted changes exist, run [`commit`](../commit/SKILL.md).
4. **Open or update pull requests.** Run [`pull-request`](../pull-request/SKILL.md) while keeping its confirmation pause before creating or updating pull requests. Skip this step when resuming on an already-open pull request with no new commits and no metadata changes. When an already-open pull request has unpushed local commits after a fast-path update or resume, push them via [`push`](../push/SKILL.md) before entering the PR loop.
5. **Run the PR loop.** Run [`pr-loop`](../pr-loop/SKILL.md) across the resulting single pull request or dependent stack. When pull request creation split unrelated changes into multiple independent pull requests, run the PR loop sequentially across every created pull request. Record final CI status, unresolved threads, dismissed bot false positives, notable reviewer feedback, and any cycle-limit blockers.
6. **Write the pre-merge report and stop.** Once pull requests exist, write one executive pre-merge report as a Markdown session artifact following the format below, even when the PR loop stopped before green. Post a brief chat recap with readiness status, urgent blockers or manual checks, and a clickable link to the report artifact. Never merge pull requests automatically.

## Pre-merge report format

Write for quick human scanning before merge without code walkthroughs or file lists. Omit any optional section that has zero items.

- **Readiness status.** Open with a clear ready-to-merge line when all checks pass and zero unaddressed threads remain, or a `> [!WARNING]` "Not ready to merge" callout listing every remaining failure, open thread, and blocker when the PR loop stopped early.
- **Outcome.** Two to three plain sentences describing what changed and what works now from a user or workflow viewpoint.
- **Pull requests.** One compact GFM table with each pull request link, merge order for stacks, base and head branches, CI status, and review thread status.
- **Decisions settled (optional).** Plain-language bullets of any grilling decisions settled during implementation or the PR loop, linked to their grilling summary artifacts.
- **Check before merging (optional).** One GFM alert callout (`> [!IMPORTANT]` or `> [!WARNING]`) grouping copy-pasteable manual verification steps, QA `Worth a second look` hints, dismissed bot false positives or notable reviewer feedback, risks or deferred follow-ups, and non-blocking out-of-scope discoveries.
- **Deep-dive links.** Clickable links to the PR plan, worker handoffs, QA reports, and grilling summaries from the run.
