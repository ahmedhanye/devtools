# Contributing to DevTools

Human contributor guide covering local environment setup, branches and worktrees, the `just`-backed contribution flow, manual Git/GitHub fallback, and links to Engineering Docs.

## Local setup

Requires [Mise](https://mise.jdx.dev/) (pinned tools in [`mise.toml`](mise.toml)), Python `3.10+` (`python3` for `scripts/workflow/` and `just test-workflow`), [GitHub CLI (`gh`)](https://cli.github.com/) `2.46.0+` with `gh-actions-lock` (optional `gh-stack` for stacks), Git `2.40.0+`, and Playwright Chromium.

```bash
git clone https://github.com/AhmedHanye/devtools.git
cd devtools
mise install
bun install
just git-setup
```

## Contribution workflow overview

```mermaid
flowchart LR
  Issue["Issue / Spec<br/>(just issue)"] --> Start["Branch & worktree<br/>(just ticket-start)"]
  Start --> Edit["Code & verify<br/>(bun run fix && bun run check)"]
  Edit --> Commit["Commit & push<br/>(commit / push)"]
  Commit --> PR["Open PR & checks<br/>(just pr / pr-loop)"]
  PR --> Merge["Squash merge & clean<br/>(just branches-clean)"]
```

| Stage             | `just` helper / skill                                                   | Notes                                                                             |
| :---------------- | :---------------------------------------------------------------------- | :-------------------------------------------------------------------------------- |
| Plan & track      | `just issue --help` (`issues`, `issue-to-plan`)                         | Create, inspect, edit, or link Specs and Tickets (`--dry-run`).                   |
| Start ticket      | `just ticket-start <issue-number-or-url>`                               | Creates linked branch and worktree, moves board to `In Progress`.                 |
| Commit & push     | `commit`, `push` skills                                                 | Conventional Commits checked by [`commitlint.config.mjs`](commitlint.config.mjs). |
| Open & iterate PR | `just pr --help`, `just pr-comments --help` (`pull-request`, `pr-loop`) | Validates title/limits, waits on checks, lists/replies to threads.                |
| Clean up          | `just branches-clean --dry-run`                                         | Audits and removes merged local/remote branches and worktrees.                    |

Run `just --list` for all recipes and pass `--help` to any recipe for full flags, schemas, and exit codes.

## Branches and worktrees

Keep the primary clone on `main` and work inside linked worktrees at `~/worktrees/<repo_name>/<branch_name>` (folder name matching the branch name). Git forbids checking out the same branch in two worktrees simultaneously.

- **Ticket branches.** Start from a clean primary clone on `main` and run `just ticket-start <issue-number-or-url>` (accepts `183`, quoted `"#183"`, or an issue URL; see `just ticket-start --help` for `--dry-run` and `--no-project`).
- **Stacked branches.** Name layers `<issue>-<topic>/<layer-number>-<layer-name>` (for example, `102-audit/01-schemas-and-core`) to avoid Git ref collisions with `<branch>`. Stay in the ticket's worktree folder and check out layers there.

### Cleaning up branches and worktrees

Run `just branches-clean [--dry-run | --yes | --no-fetch]` (see `just branches-clean --help` for protection rules) to audit and delete stale local branches, remote branches, and linked worktrees.

- Do not pipe `[gone]` branches directly into `git branch -D`; because `main` squash-merges, verify PR state and unpushed commits first (which `just branches-clean` does).
- Do not pass `--force` to `git worktree remove` without inspecting dirty or untracked files first.
- For merged stacked PR layers, run `gh stack sync --prune`.

## Manual fallback

When contributing without coding skills or `just` helpers:

1. Create a ticket branch and worktree from an up-to-date `main` (`git worktree add ~/worktrees/devtools/<branch> -b <branch>`).
2. Stage logical changes together with matching tests and write Conventional Commits matching [`commitlint.config.mjs`](commitlint.config.mjs) (reserve `feat:`, `fix:`, `perf:`, and `revert:` for user-facing runtime changes).
3. Run the matching verification commands from [REVIEW.md](REVIEW.md) before pushing (`bun run fix && bun run check` runs the full suite).
4. Open a PR using [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md) with a Conventional Commit title short enough for ` (#NNN)` on `main`, pass explicit `--json` fields on `gh pr view` (`gh 2.46.0`), reply to review threads without resolving them manually, and squash merge with an empty body once required checks and approvals pass.

## Engineering Docs

| Document                                                   | Covers                                                                    |
| :--------------------------------------------------------- | :------------------------------------------------------------------------ |
| [ARCHITECTURE.md](ARCHITECTURE.md)                         | System topology, subsystem internals, and ADRs (`docs/adr/`).             |
| [CODING_STANDARDS.md](CODING_STANDARDS.md)                 | TypeScript, package, CLI, API, frontend, and comment rules.               |
| [TESTING.md](TESTING.md)                                   | Unit, integration, E2E, Storybook tests, and coverage gates.              |
| [REVIEW.md](REVIEW.md)                                     | Fast edit-loop checks, pre-push verification, hooks, and failure triage.  |
| [Releases and distribution](docs/architecture/releases.md) | Release Please triggers, native binaries, and GitHub Pages deploys.       |
| [GLOSSARY.md](GLOSSARY.md)                                 | Canonical domain vocabulary and avoided synonyms.                         |
| [SECURITY.md](SECURITY.md)                                 | Vulnerability reporting, supported release lines, and automated security. |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)                   | Community participation and conduct expectations.                         |
