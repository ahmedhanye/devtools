---
name: guided-ship
description: Orchestrate implementation, commits, pull requests, PR loop checks, and a pre-merge report.
disable-model-invocation: true
---

# Guided ship

Read `CONTRIBUTING.md` and `REVIEW.md` before acting.

Drive a task from implementation through commits, pull request creation, and PR loop checks, then present an executive pre-merge report without merging. Act as a thin coordinator across every stage. Read subagent handoffs, pass context paths to the next stage, and keep all tracked repository file edits inside the delegated workflows.

## Workflow

1. **Inspect state and guard the default branch.** In parallel with reading the guides, inspect working tree state and open pull requests. If checked out on the default branch before editing code, pause, warn the user, propose a feature branch or worktree following `CONTRIBUTING.md`, and wait for confirmation before switching.
2. **Route entry and implement when needed.** When the user provides a task, run [`implement`](../implement/SKILL.md) with the request and any explicit options, collecting its returned worker handoff, QA report, and grilling summary paths. If implementation exits with `blocked-dead-end`, halt and report the blocker and handoff path in chat without committing, opening a pull request, or writing a pre-merge report. When invoked without a new task, skip already-completed stages and start at the earliest unfinished stage from live git and pull request state.
3. **Commit changes.** When uncommitted changes exist, run [`commit`](../commit/SKILL.md).
4. **Open or update pull requests.** Run [`pull-request`](../pull-request/SKILL.md) while keeping its confirmation pause before creating or updating pull requests. At that pause, ask the user to confirm to continue without listing upcoming workflow steps or slash commands. Skip this step when resuming on an already-open pull request with no new commits and no metadata changes. When an already-open pull request has unpushed local commits after a fast-path update or resume, push them via [`push`](../push/SKILL.md) before entering the PR loop.
5. **Run the PR loop.** Run [`pr-loop`](../pr-loop/SKILL.md) in the main coordinator across the resulting single pull request or dependent stack (sequentially when creation split unrelated changes into multiple independent pull requests), collecting its reported status, blockers, and reviewer notes.
6. **Write the pre-merge report and stop.** Once pull requests exist, write `guided_ship_<slug>.md` following [human-report](../human-report/SKILL.md) with the sections below, even when the PR loop stopped before green. Never merge pull requests automatically.

## Pre-merge report format

- **Readiness status.** Open with a clear ready-to-merge line when green with zero unaddressed threads (including any PR-loop warnings such as unconfirmed open threads or slow non-required checks), or a warning listing every remaining failure, open thread, and blocker when stopped early.
- **Outcome.** Two to three plain sentences describing what changed and what works now from a user or workflow viewpoint.
- **Pull requests.** One compact GFM table with each pull request link, merge order for stacks, base and head branches, CI status, and review thread status.
- **Decisions settled (optional).** Plain-language bullets of any grilling decisions settled during implementation or the PR loop, linked to their grilling summary artifacts.
- **Action required (optional).** Copy-pasteable `- [ ]` manual verification checklist (UI, visual, accessibility, or smoke checks).
- **FYI / deferred (optional).** Collapsed `<details>` block (or up to 3 short bullets) for QA `Worth a second look` hints, dismissed bot false positives or notable reviewer feedback, risks, and non-blocking out-of-scope discoveries.
- **Deep-dive links.** Clickable links to the PR plan, worker handoffs, QA reports, and grilling summaries from the run.
