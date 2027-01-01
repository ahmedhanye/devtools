---
name: pull-request
description: Create or update single pull requests directly, and halt to report problems or stacks.
disable-model-invocation: true
---

## Workflow

1. **Inspect branch, PR, and issue state.** Run `just pr context [--base <ref>] [--issue <n>] [--json]` in parallel with any needed read-only checks to inspect git status, commits, diff stats (including platform limits), open PR, stack state, and linked/parent issue details. Skip [`references/stacked-prs.md`](references/stacked-prs.md) unless the branch is or needs a stack.
2. **Choose strategy and guard anomalies.** Default to a single PR targeting `main`; use a dependent stack only when strictly required:

| Strategy                | When to use                                                                                                        | Requirements                                                                                                                                                          |
| :---------------------- | :----------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Single PR (default)** | Any cohesive, single-scope feature, fix, or refactor regardless of line count                                      | One Conventional Commit type/scope; passes full verification (`just pr create --mode single`)                                                                         |
| **Dependent stack**     | Rare multi-tier changes where Layer 2 cannot compile or pass tests without Layer 1 (never stack unrelated changes) | Strict compile/test dependency; combining breaches a real boundary or limit; every layer passes verification cleanly; 2 to 3 layers max (`references/stacked-prs.md`) |

- **Dependent stack.** Read [`references/pr-plan.md`](references/pr-plan.md), draft the plan, and pause for explicit confirmation before step 3.
- **Anomalies or blockers.** Halt without mutating state and report concisely in chat on a dirty tree, default branch or detached `HEAD`, zero commits ahead of base, unexpected remote divergence, unresolvable platform-limit warnings (CodeRabbit skips above 100 selected files; GitHub UI truncates above 300 files or 20,000 lines), release-safety or title conflicts, unconfirmed breaking changes, failed/conflicting issue lookup, or out-of-scope diff entries.
- **Clean single PR.** Proceed straight to step 3 without a preview or confirmation pause.

3. **Verify and execute.** Run `just pr create --mode single --title "<t>" --body-file <f> --labels "<csv>"` (pass `--dry-run` first to catch title or limit errors) or `just pr update <pr> ...` (run `just pr --help` for flags, `just pr wait`, and `gh 2.46.0` workarounds). `just pr create` passes `BASE_REF` into `git push` so git pre-push hooks run verification once without bypassing hooks. Sync upstream tracking refs, update tracking-issue/board state (`just pr create` sets `In Review`), and share the pull request URLs in chat.

## Shared rules

- **Tracking issue and metadata.** Include `Closes #<issue>` (`Part of #<issue>` on intermediate stack layers) in the body, assign `@me`, and attach matching `area:*` and `type:*` labels (`CODEOWNERS` requests review automatically). Rely on native Development sidebar links rather than manual `## Pull Requests` lists in issue bodies.
- **Template and description.** Match [`.github/PULL_REQUEST_TEMPLATE.md`](../../../.github/PULL_REQUEST_TEMPLATE.md) and [`references/description-format.md`](references/description-format.md) using repository-relative paths only.
- **Titles and release safety.** Rely on `just pr create --dry-run` for automated Conventional Commit syntax, dynamic PR title length-cap (leaving room for ` (#NNN)` on `main`), and release-safety validation. Check repository release or contributing docs for choosing user-facing vs internal types, scopes, and `!:` breaking markers (replace GitHub UI `Revert "..."` titles with `revert:`).

## Notes

- Never silently reorder layers, commit uncommitted changes, or edit tracked repository files during pull request execution.
- If verification, branching, push, or API calls fail, halt and report the full `stdout` and `stderr` failure output and any partial remote state (such as a pushed branch without a PR or draft stack PRs) directly in chat without running `just pr wait` on an unpushed commit.
