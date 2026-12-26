# Pull requests

Rules for pull request strategy, metadata, descriptions, and single pull request workflows. For dependent stacks, see [Stacked pull requests](stacked-prs.md); for review thread replies, see [Pull request comments](pr-comments.md).

## Three-tier pull request strategy

Default to one pull request targeting `main`. Split only when changes are independent or a dependent stack is strictly required:

| Strategy                            | When to use                                                                                                                               | Hard requirements                                                                                                                                                                                                                                     | Tooling                                                |
| :---------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------- |
| **Single pull request (default)**   | Any cohesive, single-scope feature, fix, or refactor regardless of line count                                                             | Fits one Conventional Commit type and scope; passes full verification                                                                                                                                                                                 | `just pr create --mode single`                         |
| **Independent pull requests**       | A branch mixes unrelated scopes or Release Please categories (for example, runtime `feat`/`fix` mixed with unrelated `docs`/`ci`/`chore`) | Zero code dependency between groups; zero temporary edits needed to separate                                                                                                                                                                          | Separate branches targeting `main`                     |
| **Dependent stacked pull requests** | Rare multi-tier changes where Layer 2 cannot compile or pass tests without Layer 1                                                        | All four hold: (1) strict compile/test dependency, (2) combining breaches a real boundary (large refactor vs. risky behavior, or platform file limits), (3) every layer passes full verification with zero temporary edits, (4) at most 2 to 3 layers | `gh stack` and [Stacked pull requests](stacked-prs.md) |

> [!IMPORTANT]
> Never stack unrelated changes into a `gh stack` chain. Independent changes belong in separate pull requests targeting `main`.

## Shared pull request rules

1. **Link the tracking issue.** Include `Closes #<issue>` in the PR body (`Part of #<issue>` on intermediate stack layers, `Closes #<issue>` on the top layer). `gh issue develop` links branches automatically.
2. **Assign and label.** Assign `@me` and attach matching `area:*` and `type:*` labels (`CODEOWNERS` requests maintainer review automatically).
3. **Follow the PR template.** Match [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) and [Description visuals and evidence](#description-visuals-and-evidence) using repository-relative paths only.
4. **Conventional Commit PR titles.** Squash merging commits only the PR title with an empty body on `main`, so [`.github/workflows/pr-title.yml`](../../.github/workflows/pr-title.yml) runs [`pr-title-validator.mjs`](../../scripts/workflow/pr-title-validator/pr-title-validator.mjs). Follow [Clean commit subjects](commits.md#clean-commit-subjects) and [Canonical scopes and release safety](commits.md#canonical-scopes-and-release-safety) for syntax, dynamic length caps, `!:` breaking markers, `dependabot[bot]` exemptions, and release safety. Replace GitHub UI `Revert "..."` titles with `revert:` titles.
5. **Project board status.** Rely on GitHub's native Development sidebar links rather than manual `## Pull Requests` lists in issue bodies. `just pr create` moves the linked issue to `In Review` per [Project board status lifecycle](issues.md#project-board-status-lifecycle).

> [!NOTE]
> Platform ceilings: CodeRabbit skips automated review above **100 selected files** (after [`.coderabbit.yaml`](../../.coderabbit.yaml) `path_filters`), and GitHub UI truncates diffs above **300 files** or **20,000 lines**. Mixing `docs` or `scripts` with runtime code under `feat:`/`fix:` leaks non-runtime changes into releases ([`release-please-config.json`](../../release-please-config.json)) and triggers `.coderabbit.yaml` `pre_merge_checks.title` errors.

### Pull request workflow CLI

Use `just pr` (backed by [`pull_request.py`](../../scripts/workflow/pull-request/pull_request.py) and [`workflow.config.json`](../../workflow.config.json)):

| Command                                                                                                            | Behavior                                                                                                                                                                                                          |
| :----------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `just pr context [--base <ref>] [--issue <n>] [--json]`                                                            | Read-only snapshot of git status, branch, commits, diff stats (including CodeRabbit limits), open PR, stack state, and linked/parent issue details.                                                               |
| `just pr create --mode single --title <t> --body-file <f> --labels <csv> [--issue <n>] [--no-project] [--dry-run]` | Validates title, release safety, clean tree, and limits (`--dry-run` stops here); auto-detects `--issue` from body or `<n>-` branch prefix; runs configured verification; pushes, opens PR, and sets `In Review`. |
| `just pr update <pr-number> [--title <t>] [--body-file <f>] [--labels <csv>] [--assign-self] [--dry-run]`          | Validates `--title` locally and patches an existing PR via GitHub REST.                                                                                                                                           |

For `just pr create --mode stack` and `just pr stack-ready`, see [Stacked pull requests](stacked-prs.md). For `just pr wait`, see [Waiting for checks](push.md#waiting-for-checks).

### GitHub CLI (`gh 2.46.0`) workarounds

- **Read or list PRs:** Pass explicit `--json` fields (`gh pr view <number> --json number,title,body,labels,comments`); bare `gh pr view` and `gh pr edit` fail on deprecated `projectCards` GraphQL queries.
- **File-filtered diff:** `gh pr diff <number>` rejects path arguments; run `git fetch origin <base> <head> && git diff origin/<base>...origin/<head> -- <path>`.
- **Checks and metadata:** `gh pr checks <number>` exits `8` while pending and lacks `--json`. Patch titles, bodies, labels, or assignees with `just pr update`.

## Description visuals and evidence

Use canonical terms from [`GLOSSARY.md`](../../GLOSSARY.md). Keep PR descriptions strictly to `## Summary`, `## Evidence`, and `## Merge Danger` with no extra top-level headings.

### Summary visuals

Write `## Summary` as 1 short opening paragraph, 1 compact `diff` or `text` fence, and `Closes #<issue>` (or `Part of #<issue>` on intermediate stack layers). Omit Mermaid diagrams and trailing bulleted changelogs:

| Change shape                                      | Preferred fence | What to show                                                                 |
| :------------------------------------------------ | :-------------- | :--------------------------------------------------------------------------- |
| Delta inside an existing tree, component, or flow | ` ```diff `     | Prefix added lines with `+` and removed lines with `-` with minimal context. |
| New file layout or broad module responsibility    | ` ```text `     | Shallow file tree with short `#` responsibility comments.                    |
| New UI hierarchy or runtime call path             | ` ```text `     | Component tree (with file or package boundaries), call tree, or pseudocode.  |

Example `## Summary`:

````markdown
## Summary

Migrate the workflow helper scripts from TypeScript to zero-dependency Python 3 behind `justfile` and `workflow.config.json`, remove redundant script wrappers in favor of CI step timeouts, and streamline contributor docs.

```diff
- package.json (workflow script entrypoints)
+ justfile (pinned via mise.toml)
+ workflow.config.json (repo-specific setup and PR rules)
  scripts/workflow/
-   {issue-helper,pull-request}/*.ts
+   {issue-helper,pull-request}/*.py
```

Closes #233
````

### Evidence

Keep `## Evidence` strictly to **Before** and **After** bullets with no extra subheadings:

```markdown
## Evidence

- **Before:** <what happened, failed, or was missing before this change>
- **After:** <matching observable behavior or outcome after this change>
```

- **Behavioral deltas only.** Omit routine CI checks (`lint`, `format`, `typecheck`, `test:coverage`, `verify:diff-coverage`, and `Dependency Audit & Review`).
- **CLI runtime checks when relevant.** When changing CLI commands or formatters, include cold-start timing (`< 100ms` per [CLI tool standards](../coding-standards/cli.md#performance-and-programmatic-cli-seams)), `NO_COLOR=1`, and non-TTY `stdout`/`stderr` separation proof.

### Merge danger

- **Door.** `two-way` if cheap to revert cleanly; `one-way` for destructive or hard-to-reverse changes (migrations, removed public APIs, breaking wire contracts) with rationale.
- **Blast radius.** Concrete scope of impact (affected consumers, layout shift, CLI flags, or CI workflows).

## Single pull requests

Write the body matching [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) to a file and create the PR (pass `--dry-run` first to catch title or limit errors fast):

```bash
just pr create --mode single --title "<pr-title>" --body-file <pr_body_file> --labels "<area-label>,<type-label>"
```

Once `CODEOWNERS` approves, reviewers resolve all threads, and required checks pass, squash merge with an empty body (`--body "Release-As: 1.0.0"` is the sole exception per [How milestones pair with Release Please](milestones.md#how-milestones-pair-with-release-please)):

```bash
gh pr merge <pr_number> --squash --body "" --delete-branch
```

When merging from a linked worktree, omit `--delete-branch`, switch to the primary clone (since `just branches-clean` protects the active worktree), and run `just branches-clean` per [Cleaning up branches and worktrees](branches.md#cleaning-up-branches-and-worktrees).

> [!WARNING]
> Never use `gh pr merge` on stacked pull requests. Merge stacks exclusively through `gh stack merge` per [Stacked pull requests](stacked-prs.md#merging-and-cleanup).
