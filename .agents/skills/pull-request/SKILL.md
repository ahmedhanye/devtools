---
name: pull-request
description: Create, update, or stack pull requests with a validated PR plan and approval gate.
disable-model-invocation: true
---

# Pull requests

Read `CONTRIBUTING.md` and `REVIEW.md` before acting.

Create, update, or stack pull requests following repository rules without silent source edits.

## 1. Inspect branch, PR, and issue state

In parallel with reading the guides, inspect working tree status, commits and diff stats against the target base branch, any open pull request for the branch, and the linked tracking issue (plus parent issue if present) using repository tooling.

## 2. Route by mode and pause for confirmation

- **Fast-path update (open pull request exists).** Skip creation planning. For metadata-only changes (title, labels, reviewers), preview the diff concisely in chat, wait for confirmation, and apply. Whenever the PR body changes, write `pull_request_<slug>.md` following [human-report](../human-report/SKILL.md), pause for confirmation, and apply.
- **New pull request plan (no open pull request).** Choose the single matching strategy per repository policy (single PR by default, independent PRs targeting the default branch for unrelated zero-dependency scopes, or a short dependent stack only when all repository stacking criteria hold). Write `pull_request_<slug>.md` following `human-report` without switching branches or running heavy verification yet:
  - **Executive summary:** Chosen strategy and rationale, any non-blocking platform-limit or scope warnings, planned tracking-issue updates, and one validated overview table (`base`, `head`, validated title with character count, labels, assignee, issue link).
  - **Draft descriptions:** One clearly separated section per planned pull request showing the exact final body matching `.github/PULL_REQUEST_TEMPLATE.md` and repository visual rules.
  - Pause for explicit confirmation before running heavy verification or creating pull requests.

## 3. Verify, execute, and stop

After confirmation, run the repository's full unconditional pre-PR verification gate on every unverified commit SHA. Execute pull request creation, metadata updates, upstream tracking sync, and tracking-issue and project-board updates using the exact approved titles and bodies via repository tooling, then stop as soon as the pull request URLs are returned.

- **Plan lock and clean replacement recovery.** Never silently reorder layers or edit source files during pull request execution. If verification, branching, push, or API calls fail, restore the starting branch, leave the workspace clean, write a clean self-contained replacement PR plan artifact explaining the blocker and updated plan, post a 1 to 2 sentence blocker line plus artifact link per `human-report`, and wait for user approval.
