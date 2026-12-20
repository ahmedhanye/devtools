# Pull requests

Rules for choosing pull request strategy, validating titles and descriptions, running pre-PR verification, and managing single, independent, or stacked pull requests. For replying to review threads, see [Pull request comments](pr-comments.md).

## Three-tier pull request strategy

Default to one single pull request targeting `main`. Split work only when changes are genuinely independent or when a dependent stack is strictly necessary:

| Strategy                            | When to use                                                                                                                                       | Hard requirements                                                                                                                                                                                                                                                       | Tooling                                         |
| :---------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------- |
| **Single pull request (default)**   | Any cohesive, single-scope feature, fix, or refactor regardless of line count                                                                     | Fits one Conventional Commit type and scope; passes full verification                                                                                                                                                                                                   | `bun run pr create --mode single`               |
| **Independent pull requests**       | A branch mixes unrelated scopes or Release Please categories (for example, runtime `feat` or `fix` mixed with unrelated `docs`, `ci`, or `chore`) | Zero code dependency between groups; zero temporary edits needed to separate                                                                                                                                                                                            | Separate branches targeting `main`              |
| **Dependent stacked pull requests** | Rare multi-tier changes where Layer 2 cannot compile or pass tests without Layer 1                                                                | All four hold: (1) strict compile or test dependency, (2) combining breaches a real boundary (large structural refactor vs. risky behavior, or platform file limits), (3) every layer passes full verification with zero temporary edits, and (4) at most 2 to 3 layers | `gh stack` and `bun run pr create --mode stack` |

> [!IMPORTANT]
> Never stack unrelated changes into a `gh stack` chain. Independent changes with zero code dependency belong in separate pull requests targeting `main` so they never block or cascade-rebase each other, and stacked layers must never rely on temporary intermediate edits that a higher layer restores.

## Shared pull request rules

1. **Link the tracking issue.** `gh issue develop` links branches automatically. Include `Closes #<issue>` in the PR body (or `Part of #<issue>` on intermediate stack layers, reserving `Closes #<issue>` for the top layer).
2. **Assign and label.** Assign `@me` and attach matching `area:*` and `type:*` labels (`CODEOWNERS` requests maintainer review automatically).
3. **Follow the PR template.** Match [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) and [Description visuals and evidence](#description-visuals-and-evidence). Cite repository-relative paths only.
4. **Conventional Commit PR titles.** Squash merging commits only the PR title with an empty body on `main`, so [`.github/workflows/pr-title.yml`](../../.github/workflows/pr-title.yml) runs [`scripts/workflow/pr-title-validator/pr-title-validator.mjs`](../../scripts/workflow/pr-title-validator/pr-title-validator.mjs) to enforce syntax, allowed types, flat lowercase kebab-case scope syntax (`^[a-z0-9-]+$`), no leading whitespace after `: `, no trailing period (unless `...`), no leading uppercase or titlecase letter, no `#123` references, and dynamic length (`72 - (" (#NNN)").length`: **65** through PR `#999`, **64** at PR `#1000` to `#9999`, **63** at PR `#10000 to #99999`; `dependabot[bot]` is exempt from the length cap only). Mark breaking changes with `!:` in the PR title (not PR description footers) and replace GitHub UI `Revert "..."` titles with Conventional Commit `revert:` titles. Follow [Commits](commits.md) for canonical workspace scopes and release-triggering types.
5. **Update project status.** Rely on GitHub's native Development sidebar and timeline links from `Closes #<issue>` / `Part of #<issue>` (do not maintain manual `## Pull Requests` lists or checkboxes in issue bodies). Move the linked issue to `In Review` via [`project-status.ts`](../../scripts/workflow/project-status/project-status.ts) (`bun run project:status`, run automatically by `bun run pr create`) per [Issue tracking](issues.md#project-board-status-lifecycle).

> [!NOTE]
> Two hard platform ceilings apply regardless of line count: CodeRabbit skips automated review above **100 selected files** (after [`.coderabbit.yaml`](../../.coderabbit.yaml) `path_filters`), and the GitHub UI truncates diffs above **300 files** or **20,000 lines**. Because [`release-please-config.json`](../../release-please-config.json) `exclude-paths` applies per squash commit, mixing `docs` or `scripts` with runtime code under `feat:` or `fix:` leaks non-runtime changes into releases and triggers `.coderabbit.yaml` `pre_merge_checks.title` errors.

### Pull request workflow CLI

Use [`pull-request.ts`](../../scripts/workflow/pull-request/pull-request.ts) via `bun run pr` to inspect branch/PR/issue context in one call, run the end-to-end PR pipeline (1. validate title, release safety, and platform limits, 2. run unconditional read-only `bun run verify:check`, `bun run lint:workflows`, and `bun run audit`, and 3. push, open PRs, and update Project `#8` status to `In Review`), patch existing PRs, or check stack readiness:

| Command                                                                                                               | Behavior                                                                                                                                                                                                                                                                                                                                                         |
| :-------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run pr context [--base <ref>] [--issue <n>] [--json]`                                                            | Read-only parallel snapshot of git status, current branch, commits and diff stats (including CodeRabbit limits), open PR, stack state, and linked issue body/comments plus parent issue                                                                                                                                                                          |
| `bun run pr create --mode single --title <t> --body-file <f> --labels <csv> [--issue <n>] [--no-project] [--dry-run]` | Validates title, release safety, clean tree, and CodeRabbit/GitHub limits; auto-detects `--issue` from PR body keywords or branch `<n>-` prefix when omitted; runs `bun run verify:check`, `bun run lint:workflows`, and `bun run audit`; pushes, opens the PR, and updates Project `#8` status to `In Review` (`--dry-run` stops after Step 1)                  |
| `bun run pr create --mode stack --layer "<branch>\|<title>\|<body-file>\|<labels>" ... [--issue <n>] [--dry-run]`     | Validates every layer title against its own changed files and runs a single top-branch read-only verification (`bun run verify:check`, `bun run lint:workflows`, and `bun run audit`), then runs `gh stack init`, `gh stack submit --auto`, patches each draft PR, opens the stack, syncs upstream tracking refs, and updates Project `#8` status to `In Review` |
| `bun run pr update <pr-number> [--title <t>] [--body-file <f>] [--labels <csv>] [--assign-self] [--dry-run]`          | Validates `--title` locally and patches an existing PR title, body, labels, or assignee via GitHub REST                                                                                                                                                                                                                                                          |
| `bun run pr stack-ready [<pr-or-stack>]`                                                                              | Verifies approvals, unresolved threads (`isResolved == false`), check runs, and stack-number collisions before `gh stack merge`                                                                                                                                                                                                                                  |

For `bun run pr wait`, see [Waiting for checks](push.md#waiting-for-checks).

> [!TIP]
> Pass `--dry-run` to `bun run pr create` to validate the title, release safety, and CodeRabbit/GitHub file-count warnings in milliseconds before running full verification and opening the pull request.

### GitHub CLI (`gh 2.46.0`) workarounds

- **Read or list PRs:** Pass explicit `--json` fields (`gh pr view <number> --json number,title,body,labels,comments`) because bare `gh pr view` and `gh pr edit` fail on deprecated `projectCards` GraphQL queries.
- **File-filtered diff:** `gh pr diff <number>` takes no path arguments; fetch the PR base and head (`git fetch origin <base> <head>`) and run `git diff origin/<base>...origin/<head> -- <path>`.
- **Checks and metadata:** `gh pr checks <number>` exits `8` while pending (`--json` is unsupported). Use `bun run pr update` to patch titles, bodies, labels, or assignees via REST.

## Description visuals and evidence

Skip preambles, keep prose brief, and use canonical domain terms from [`GLOSSARY.md`](../../GLOSSARY.md).

### Summary visuals

Pick the smallest view that makes the change clear next to the sentence it supports:

| Change shape                                      | Preferred fence | What to show                                                                                    |
| :------------------------------------------------ | :-------------- | :---------------------------------------------------------------------------------------------- |
| Delta inside an existing tree, component, or flow | ` ```diff `     | Prefix added lines with `+` and removed lines with `-` while keeping minimal unchanged context. |
| New file layout or broad module responsibility    | ` ```text `     | Shallow file tree with short `#` responsibility comments.                                       |
| New UI hierarchy or runtime call path             | ` ```text `     | Component tree (with file or package boundaries), call tree, or short pseudocode.               |
| Multi-component interaction or data flow          | ` ```mermaid `  | Focused `sequenceDiagram` or `flowchart`.                                                       |

### Evidence

Keep `## Evidence` strictly to **Before** and **After** on separate lines, with no extra subheadings:

```markdown
## Evidence

- **Before:** <what happened, failed, or was missing before this change>
- **After:** <matching observable behavior or outcome after this change>
```

- **Show behavioral deltas, not CI checklists.** Pair what failed or was missing before with what happens now. Omit routine CI gates (`lint`, `format`, `typecheck`, `test:coverage`, `verify:diff-coverage`, `audit`) that GitHub Actions already reports.
- **Include non-CI runtime checks when relevant.** When touching CLI commands or terminal formatters, report cold-start timing (`< 100ms` per [CLI tool standards](../coding-standards/cli.md#performance-and-programmatic-cli-seams)), `NO_COLOR=1`, and non-TTY `stdout`/`stderr` separation proof.

### Merge danger

- **Door.** Mark `two-way` when the PR is cheap to revert cleanly. Mark `one-way` for destructive or hard-to-reverse changes (database migrations, removed public APIs, breaking wire contracts) and state the rationale.
- **Blast radius.** State the concrete scope of impact (affected consumers, layout shift, CLI flags, or CI workflows).

### Sensory verification

Automate all deterministic checks; reserve a sensory verification section at the end of the PR description for visual, typography, or unmocked credential checks:

| Domain                         | Deterministic automated checks                                                                                                     | Sensory verification                                                                                |
| :----------------------------- | :--------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **CLI (`apps/cli`)**           | Exit codes, `stdout`/`stderr` separation, `--json` schema conformance, signal teardown, temp-dir side effects, `bun run smoke:bin` | Ergonomics of interactive TTY prompts, readability of `--help` copy for new users                   |
| **Frontend (`apps/frontend`)** | ARIA roles, DOM visibility, Portable Story `play()` interactions, `react-doctor`, `steiger`, Next.js build                         | Visual hierarchy, typography spacing, responsive feel across zoom levels, real screen-reader pacing |
| **Docs (`site`)**              | Link integrity, Fumadocs query symmetry, `/llms.txt` and search routes, MDX build                                                  | Narrative flow, diagram legibility, editorial clarity                                               |

## Single pull requests

Write the PR description matching [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) to a file and create the PR in one command (auto-detects `--issue` from `Closes #<n>` / `Part of #<n>` or branch prefix `<n>-`, validates title, runs read-only `bun run verify:check`, `bun run lint:workflows`, and `bun run audit`, then pushes, opens, and moves Project `#8` to `In Review`):

```bash
bun run pr create --mode single --title "<pr-title>" --body-file <pr_body_file> --labels "<area-label>,<type-label>"
```

Once `CODEOWNERS` approves, reviewers resolve all threads, and all required checks pass, squash merge with an empty body (`--body "Release-As: 1.0.0"` is the sole exception per [Releases](releases.md#how-milestones-pair-with-release-please)):

```bash
gh pr merge <pr_number> --squash --body "" --delete-branch
```

When merging from a linked worktree, omit `--delete-branch`, switch to the primary clone (since `bun run branches:clean` protects the active worktree), and run `bun run branches:clean` per [Branches](branches.md#auditing-and-cleaning-up-stale-branches-and-worktrees).

> [!WARNING]
> Never use `gh pr merge` on stacked pull requests. Merge stacks exclusively through `gh stack merge`.

## Stacked pull requests

Use `gh-stack` (`v0.3.0+`; install with `gh extension install github/gh-stack`) only for the rare 2 to 3 layer dependent stacks that satisfy [Three-tier pull request strategy](#three-tier-pull-request-strategy). Use a distinct branch prefix per [Branches](branches.md#creating-and-naming-branches) to prevent Git ref collisions.

### Non-interactive `gh-stack` commands

In non-interactive shells, export `GH_STACK_NO_UPDATE_NOTIFIER=1` and run `gh stack <command> --help` (not `gh stack help <command>`). Always use non-TUI forms:

| Action            | Safe non-interactive form                                        | Avoid                                          |
| :---------------- | :--------------------------------------------------------------- | :--------------------------------------------- |
| View stack        | `gh stack view --json` or `gh stack view --short`                | `gh stack view`, `gh stack status`             |
| Initialize stack  | `gh stack init [--base main] <branch>...`                        | `gh stack init`, `gh stack adopt`              |
| Add branch        | `gh stack add <branch>` or `gh stack add -A -m "<msg>" <branch>` | `gh stack add` or `-m` without `<branch>`      |
| Switch branch     | `gh stack checkout <target>` or `up` / `down` / `top` / `bottom` | `gh stack checkout`, `gh stack switch`         |
| Submit PRs        | `gh stack submit --auto` then `gh stack submit --auto --open`    | Bare `gh stack submit`                         |
| Sync stack        | `gh stack sync --prune [--accept-base-change]`                   | `gh stack sync`, `gh stack clean`              |
| Restructure stack | `gh stack unstack [--local]` + Git + `gh stack init`             | `gh stack modify`, `gh stack untrack`, `split` |
| Merge stack       | `gh stack merge [<stack> \| <pr>] --yes --squash`                | `gh pr merge`                                  |

Key `gh-stack` exit codes: `0` (success or non-interactive `Sync aborted`), `2` (branch not in a stack), `3` (rebase conflict), `6` (branch in multiple stacks), `7`/`10` (interrupted `rebase`/`modify`), `8` (clone-wide lock held), `9` (repo lacks Stacked PRs support).

### Creating, verifying, and submitting a stack

1. **Build forward.** Start Layer 1 from `main`, verify with `BASE_REF=origin/main bun run verify:check && bun run lint:workflows && bun run audit`, then create Layer 2 on top (`gh stack add <b2>`) and verify with `BASE_REF=<b1> bun run verify:check && bun run lint:workflows && bun run audit`.
2. **Submit drafts, patch metadata, open, and sync tracking refs.** Run `bun run pr create --mode stack` with `--layer` specs (pass `--no-atomic` if multi-branch push hits ref-update limits). The CLI validates each layer title against its own changed files, runs a single top-branch read-only verification (`bun run verify:check`, `bun run lint:workflows`, and `bun run audit`), submits drafts via `gh stack submit --auto`, patches each PR title, body, labels, and `@me` assignee, opens the stack, runs `git fetch origin` plus `git branch --set-upstream-to=origin/<branch> <branch>`, and moves the linked issue to `In Review` on Project `#8`.

> [!WARNING]
> Submitting or pushing multiple stacked PRs at once fires concurrent review events under one author identity, which frequently exhausts CodeRabbit's hourly OSS review limit on upper layers. Keep stacks to 2 to 3 layers only when strictly required.

### Updating, rebasing, and syncing

When modifying a lower layer:

1. Check `git diff <layer>..<upper-layer>` for overlapping files before editing shared files in a lower layer.
2. Switch via `gh stack checkout <branch>`, commit fixes, and verify with `BASE_REF=<parent-branch> bun run verify:check && bun run lint:workflows && bun run audit`.
3. Cascade-rebase upper branches (`gh stack rebase --upstack --no-trunk`; resolve conflicts with `git add` + `gh stack rebase --continue`).
4. Fetch and push (`git fetch origin && BASE_REF=<parent-branch> gh stack push`), then reply to comments per [Pull request comments](pr-comments.md). Multi-branch pushes trigger two `synchronize` webhooks (`github/gh-stack#628`); workflow concurrency cancels the first run and completes the second.

After lower layers squash-merge, run `gh stack sync --prune` to advance `main`, rebase remaining layers, and prune merged branches. Always confirm `git branch --show-current` after `gh stack sync --prune` before making further edits:

| Symptom                                                  | Cause                                                      | Recovery                                                                                                                                              |
| :------------------------------------------------------- | :--------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sync aborted` with exit `0`                             | Local and remote stacks diverged non-interactively         | Compare `gh stack view --json` with remote PRs and reset via `unstack` + `checkout` or `init`.                                                        |
| `sync` exits `3` and restores branches                   | Rebase conflict during automatic `sync`                    | Run `gh stack rebase` to resolve conflicts step by step, then `git fetch origin && gh stack push`.                                                    |
| Base changed warning on `sync` or `rebase`               | GitHub retargeted PR base after unmerged branch deletion   | Pass `--accept-base-change` if dropping old base commits is intended.                                                                                 |
| `current branch "..." is not part of a stack` (`exit 2`) | Local tracking missing or stale across worktrees or merges | Run `gh stack unstack --local && gh stack checkout <pr_number>` when the remote stack is truth.                                                       |
| Append a new layer to an existing stack                  | Branch was pushed outside `gh stack submit`                | Run `gh stack link <stack-number> <branch-or-pr>` to append without dropping existing PRs.                                                            |
| Local branches differ from remote stack                  | Rebuilt stack locally or split layers after creation       | Run `gh stack unstack && gh stack init --base main <b1> <b2> ... && gh stack submit --auto`.                                                          |
| Lower PR merged but next PR targets old branch           | Remote base did not retarget `main` cleanly                | Run `gh stack unstack`, `gh api --method PATCH repos/{owner}/{repo}/pulls/<pr> -f base=main`, `gh stack sync --prune`, then `gh stack submit --auto`. |

### Merging and cleanup

Confirm every layer up to the target has `CODEOWNERS` approval, all review threads resolved, and all required checks passing before merging. Because a bare number matches a **stack number** before a **PR number**, verify the target stack with `gh stack view --json` and use the stack number (or omit the number when checked out on the target stack) before passing `--yes`:

```bash
bun run pr stack-ready [<pr-number>]
gh stack view --json
gh stack merge [<stack-number> | <pr-number>] --yes --squash
```

Afterward, run `git checkout main && git pull && gh stack sync --prune` (or `git fetch origin && gh stack sync --prune` inside a linked worktree) and audit stale branches and worktrees per [Branches](branches.md#auditing-and-cleaning-up-stale-branches-and-worktrees).
