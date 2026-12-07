# Pull requests

Rules for triaging, titling, describing, opening, stacking, and merging pull requests. Use single pull requests when a changeset fits under **5,000 LOC** and **80 files** within one vertical slice; use stacked pull requests when it exceeds those limits or spans multiple architectural tiers. For replying to review threads, see [Pull request comments](pr-comments.md).

## Shared pull request rules

1. **Link the tracking issue.** `gh issue develop` links branches automatically. Include `Closes #<issue>` in the PR body (or `Part of #<issue>` on intermediate stack layers, reserving `Closes #<issue>` for the top layer).
2. **Assign and label.** Assign `@me` and attach matching `area:*` and `type:*` labels (`CODEOWNERS` requests maintainer review automatically).
3. **Follow the PR template.** Match [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) and [Description visuals and evidence](#description-visuals-and-evidence). Cite repository-relative paths only.
4. **Conventional Commit PR titles.** Squash merging commits only the PR title with an empty body on `main`, so [`.github/workflows/pr-title.yml`](../../.github/workflows/pr-title.yml) enforces syntax, allowed types, clean scope syntax, no `#123` references, and length (**65 characters or fewer**; **64** at PR `#1000+`). Follow [Commits](commits.md) for canonical scopes, release-triggering types, and breaking changes (`!:`).
5. **Sync issue checklists and project status.** Before opening a PR, toggle completed `- [ ]` checkboxes on the linked issue via `gh issue edit` and move the item to `In Review` via [`project-status.sh`](../../scripts/workflow/project-status.sh) per [Issue tracking](issues.md#project-board-status-lifecycle).

### GitHub CLI (`gh 2.46.0`) workarounds

- **Read or list PRs:** Pass explicit `--json` fields (`gh pr view <number> --json number,title,body,labels,comments`) because bare `gh pr view` and `gh pr edit` fail on deprecated `projectCards` GraphQL queries.
- **File-filtered diff:** `gh pr diff <number>` takes no path arguments; fetch the PR base and head (`git fetch origin <base> <head>`) and run `git diff origin/<base>...origin/<head> -- <path>`.
- **Checks and metadata:** `gh pr checks <number>` exits `8` while pending (`--json` is unsupported). Use [`pr-meta.sh`](../../scripts/workflow/pr-meta.sh) (`patch`) to update titles, bodies, labels, or assignees via REST.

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

| Domain                         | Deterministic automated checks                                                                                                       | Sensory verification                                                                                |
| :----------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- |
| **CLI (`apps/cli`)**           | Exit codes, `stdout`/`stderr` separation, `--json` schema conformance, signal teardown, temp-dir side effects, `bun run build:smoke` | Ergonomics of interactive TTY prompts, readability of `--help` copy for new users                   |
| **Frontend (`apps/frontend`)** | ARIA roles, DOM visibility, Portable Story `play()` interactions, `react-doctor`, `steiger`, Next.js build                           | Visual hierarchy, typography spacing, responsive feel across zoom levels, real screen-reader pacing |
| **Docs (`site`)**              | Link integrity, Fumadocs query symmetry, `/llms.txt` and search routes, MDX build                                                    | Narrative flow, diagram legibility, editorial clarity                                               |

## Single pull requests

Write the PR description matching [`.github/PULL_REQUEST_TEMPLATE.md`](../../.github/PULL_REQUEST_TEMPLATE.md) to a file, push the branch, and pass `--title` and `--body-file` (avoid `--fill`):

```bash
git push -u origin "$(git branch --show-current)"
gh pr create --assignee "@me" --label "<area-label>" --label "<type-label>" --title "<pr-title>" --body-file <pr_body_file>
```

Once `CODEOWNERS` approves, reviewers resolve all threads, and all required checks pass, squash merge with an empty body (`--body "Release-As: 1.0.0"` is the sole exception per [Releases](releases.md#how-milestones-pair-with-release-please)):

```bash
gh pr merge <pr_number> --squash --body "" --delete-branch
```

When merging from a linked worktree, omit `--delete-branch`, switch to the primary clone (since `branch-cleanup.sh` refuses to remove the active worktree), and run the audit and `branch-cleanup.sh delete` per [Branches](branches.md#auditing-and-cleaning-up-stale-branches-and-worktrees).

> [!WARNING]
> Never use `gh pr merge` on stacked pull requests. Merge stacks exclusively through `gh stack merge`.

## Stacked pull requests

Decompose multi-layer changesets into an ordered chain (`main <- layer-1 <- ... <- layer-N`) using `gh-stack` (`v0.3.0+`; install with `gh extension install github/gh-stack`):

1. **Layer 1 (foundation, tooling, or schemas):** Core types, database schemas, scripts, or CI configs.
2. **Layer 2 (shared packages):** Domain logic, shared libraries, and runtime seams.
3. **Layer 3 (backend applications):** API routes, CLI commands, or Daemon endpoints.
4. **Layer 4 (frontend or documentation):** Web UI components, Portable Stories, or cross-cutting Engineering Docs (`docs/**`, root `*.md`, `.agents/**`).

Use a distinct branch prefix per [Branches](branches.md#creating-and-naming-branches) to prevent Git ref collisions.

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

1. **Populate layers.** Build forward (`gh stack init <b1>` then `gh stack add <b2>`) or adopt pre-split branches bottom-to-top (`gh stack init --base main <b1> <b2> ...`). Never open a late layer standalone with `gh pr create`.
2. **Verify each layer.** Set `BASE_REF="<parent-layer-branch>"` (`origin/main` once lower layers merge) per [`REVIEW.md`](../../REVIEW.md). Confirm `git diff <original-branch>..<top-layer>` is empty and re-verify upper layers when lower branches change.
3. **Submit drafts, patch metadata, then open.** Because `gh stack submit --auto` copies the PR template verbatim and lacks labels/assignees, run `pr-meta.sh patch` for **each** draft PR layer before opening the stack:
   ```bash
   gh stack submit --auto
   ./scripts/workflow/pr-meta.sh patch <pr_number> --title "<title>" --body-file <body_file> --labels "<area-label>,<type-label>" --assign-self
   gh stack submit --auto --open
   ```
   Pass `--no-atomic` or `GH_STACK_NO_ATOMIC=1` if multi-branch push hits ref-update limits.

### Updating, rebasing, and syncing

When modifying a lower layer:

1. Switch via `gh stack checkout <branch>`, commit fixes, and verify.
2. Cascade-rebase upper branches (`gh stack rebase --upstack --no-trunk`; resolve conflicts with `git add` + `gh stack rebase --continue`).
3. Fetch and push (`git fetch origin && gh stack push`), then reply to comments per [Pull request comments](pr-comments.md). Multi-branch pushes trigger two `synchronize` webhooks (`github/gh-stack#628`); workflow concurrency cancels the first run and completes the second.

After lower layers squash-merge, run `gh stack sync --prune` to advance `main`, rebase remaining layers, and prune merged branches:

| Symptom                                                  | Cause                                                    | Recovery                                                                                                                                              |
| :------------------------------------------------------- | :------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sync aborted` with exit `0`                             | Local and remote stacks diverged non-interactively       | Compare `gh stack view --json` with remote PRs and reset via `unstack` + `checkout` or `init`.                                                        |
| `sync` exits `3` and restores branches                   | Rebase conflict during automatic `sync`                  | Run `gh stack rebase` to resolve conflicts step by step, then `git fetch origin && gh stack push`.                                                    |
| Base changed warning on `sync` or `rebase`               | GitHub retargeted PR base after unmerged branch deletion | Pass `--accept-base-change` if dropping old base commits is intended.                                                                                 |
| `current branch "..." is not part of a stack` (`exit 2`) | Local tracking missing or stale across merges            | Run `gh stack unstack --local && gh stack checkout <pr_number>` when the remote stack is truth.                                                       |
| Unstacked PR created via `gh pr create`                  | Branch was pushed outside `gh stack submit`              | Run `gh stack link <stack-number> <pr_number>`.                                                                                                       |
| Local branches differ from remote stack                  | Rebuilt stack locally or split layers after creation     | Run `gh stack unstack && gh stack init --base main <b1> <b2> ... && gh stack submit --auto`.                                                          |
| Lower PR merged but next PR targets old branch           | Remote base did not retarget `main` cleanly              | Run `gh stack unstack`, `gh api --method PATCH repos/{owner}/{repo}/pulls/<pr> -f base=main`, `gh stack sync --prune`, then `gh stack submit --auto`. |

### Merging and cleanup

Confirm every layer up to the target has `CODEOWNERS` approval, all review threads resolved, and all required checks passing before merging. Because a bare number matches a **stack number** before a **PR number**, verify the target stack with `gh stack view --json` and use the stack number (or omit the number when checked out on the target stack) before passing `--yes`:

```bash
./scripts/workflow/pr-meta.sh stack-ready [<pr-number>]
gh stack view --json
gh stack merge [<stack-number> | <pr-number>] --yes --squash
```

Afterward, run `git checkout main && git pull && gh stack sync --prune` (or `git fetch origin && gh stack sync --prune` inside a linked worktree) and audit stale branches/worktrees per [Branches](branches.md#auditing-and-cleaning-up-stale-branches-and-worktrees).
