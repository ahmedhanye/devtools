---
name: pull-request
description: Create or update single pull requests directly, and halt to report problems, multi-PR splits, or stacks.
disable-model-invocation: true
---

## Workflow

1. **Inspect branch, PR, and issue state.** Use `CONTRIBUTING.md` to locate and read only the pull-request guide (skip stacked-PR guidance unless the branch is or needs a stack). In parallel, inspect working tree status, commits, diff stats, stack state, any open pull request for the branch, and the linked tracking issue (plus parent issue if present) using repository tooling.
2. **Check strategy and guard anomalies.** Evaluate the diff against repository pull request rules and run any non-mutating validation checks before writing to Git or GitHub.
   - **Multi-PR split or dependent stack.** When changes need multiple independent pull requests, a dependent stack, stack restructuring, or splitting to resolve combined-diff platform-limit warnings, read [`references/pr-plan.md`](references/pr-plan.md), follow it, and pause for explicit confirmation before step 3.
   - **Anomalies or blockers.** When you notice anything wrong, stop without mutating state and report the problem concisely in chat. Halt on a dirty working tree, default branch or detached `HEAD`, zero commits ahead of base, unexpected remote divergence, unresolvable single-PR or per-layer platform-limit warnings, release-safety or title conflicts, unconfirmed breaking changes, failed or conflicting issue lookup, or unexpected out-of-scope diff entries.
   - **Clean single pull request.** For a new single pull request or an update to an existing single pull request (including title, body, labels, or assignees), proceed straight to step 3 without a preview or confirmation pause.
3. **Verify and execute.** Check `REVIEW.md` and run pre-PR verification before creating pull requests, execute pull request creation or updates with approved titles and bodies when coming from a confirmed plan, sync upstream tracking refs, and update tracking-issue and project-board state. Share the pull request URLs in chat on direct user invocation.

## Notes

- Never silently reorder layers, commit uncommitted changes, or edit tracked repository files during pull request execution.
- If verification, branching, push, or API calls fail, restore the starting branch, leave the workspace clean, and halt to report the failure and any partial remote state directly in chat.
- Draft pull request descriptions from `.github/PULL_REQUEST_TEMPLATE.md` and the pull-request guide linked from `CONTRIBUTING.md`.
