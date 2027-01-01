# Contributing to DevTools

Guide for human contributors covering local setup, the contribution workflow, branches and worktrees, and contributing with AI agents.

## Local setup

Requires [Mise](https://mise.jdx.dev/) (pinned tools in [`mise.toml`](mise.toml)), Python `3.10+`, [GitHub CLI (`gh`)](https://cli.github.com/) `2.46.0+`, and Git `2.40.0+`.

```bash
git clone https://github.com/AhmedHanye/devtools.git # or your fork
cd devtools
mise install
bun install
just git-setup
bun --cwd apps/frontend playwright install chromium --only-shell --with-deps
gh extension install github/gh-actions-lock # optional: gh extension install github/gh-stack
```

Run `bun run dev` for the dashboard and API, `bun run dev:site` for Product Docs, and `just --list` for maintainer workflow helpers.

## Contribution workflow

```mermaid
flowchart LR
  Issue["Issue / Spec"] --> Branch["Branch & worktree"]
  Branch --> Edit["Edit & verify"]
  Edit --> Commit["Commit & push"]
  Commit --> PR["Open PR & review"]
  PR --> Merge["Squash merge & clean"]
```

- **Issues.** Open bugs, feature requests, Specs, or Tickets via [`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/). Blank issues are disabled, and maintainers may use `just issue --help`. Attach milestones to Specs only. Release Please ignores milestones and derives SemVer from merged commits on `main` ([Releases and distribution](docs/architecture/releases.md)).
- **Commits and verification.** Write Conventional Commits matching [`commitlint.config.mjs`](commitlint.config.mjs), reserving `feat:`, `fix:`, `perf:`, and `revert:` for user-facing runtime changes. Run `bun run fix && bun run check` before pushing (see [REVIEW.md](REVIEW.md)).
- **Pull requests and review.** Open a pull request from your branch or fork using [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md) with a Conventional Commit title leaving room for ` (#NNN)` on `main` (`just pr --help` for maintainers; pass explicit `--json` fields on `gh pr view` with `gh 2.46.0`). Reply to review comments (`just pr-comments --help`) and let reviewers resolve threads. Once checks and [`.github/CODEOWNERS`](.github/CODEOWNERS) approval pass, squash merge with an empty body (or `gh stack merge` for stacks).
- **License and community.** Contributions fall under the repository [MIT License](LICENSE) and follow [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) and [SECURITY.md](SECURITY.md).

### Branches and worktrees

Keep the primary clone on `main` and work in linked worktrees at `~/worktrees/<repo_name>/<branch_name>` (`just ticket-start <issue>` for maintainers, or `git worktree add ~/worktrees/devtools/<branch> -b <branch>` manually). Git forbids checking out the same branch in two worktrees.

Prefer a single pull request targeting `main`. Keep stacked pull requests rare (2 to 3 dependent layers) and name layer branches `<issue>-<topic>/<layer-number>-<layer-name>` to avoid Git ref collisions.

### Cleaning up branches and worktrees

Run `just branches-clean --dry-run` (see `just branches-clean --help`) from the primary clone on `main` to remove merged branches and worktrees safely. Omit `--delete-branch` when merging via `gh pr merge` from a linked worktree, then clean up from the primary clone. Run `gh stack sync --prune` after stacked layers merge.

## Contributing with AI agents

The repository provides instructions and reusable workflow skills for coding agents:

- [`AGENTS.md`](AGENTS.md) holds the always-loaded repository context, structural navigation commands, and execution boundaries read automatically by compatible coding agents.
- [`.agents/skills/`](.agents/skills/) holds reusable workflow skills paired with the `just` helpers:

| Stage                         | Skills                                                                                                                                                                                   |
| :---------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plan and track issues         | [`issues`](.agents/skills/issues/SKILL.md), [`issue-to-plan`](.agents/skills/issue-to-plan/SKILL.md)                                                                                     |
| Implement and verify          | [`implement`](.agents/skills/implement/SKILL.md), [`quality-assurance`](.agents/skills/quality-assurance/SKILL.md)                                                                       |
| Commit, push, and iterate PRs | [`commit`](.agents/skills/commit/SKILL.md), [`push`](.agents/skills/push/SKILL.md), [`pull-request`](.agents/skills/pull-request/SKILL.md), [`pr-loop`](.agents/skills/pr-loop/SKILL.md) |

Repository rules live in Engineering Docs as the single source of truth, and agent workflow automation stays inside `.agents/` (see [`writing-for-agents`](.agents/skills/writing-for-agents/SKILL.md)).

When using AI tools to contribute:

- **Accountability and review.** You own every line submitted. Review the full diff, verify behavior locally, and be able to explain every change and trade-off in your own words.
- **Same verification bar.** AI-assisted changes must pass `bun run fix && bun run check` and the same code and test standards as hand-written code. Do not open unreviewed or speculative bulk pull requests.
- **Licensing and third-party code.** Confirm your tool's terms are compatible with the [MIT License](LICENSE) and do not submit unattributed or incompatible third-party code.
- **Disclosure.** Note material AI assistance in the pull request summary or commit footer when helpful for reviewers.

## Engineering Docs

| Document                                                   | Covers                                                                    |
| :--------------------------------------------------------- | :------------------------------------------------------------------------ |
| [ARCHITECTURE.md](ARCHITECTURE.md)                         | System topology, subsystem internals, and ADRs (`docs/adr/`).             |
| [CODING_STANDARDS.md](CODING_STANDARDS.md)                 | TypeScript, package, CLI, API, frontend, and comment rules.               |
| [TESTING.md](TESTING.md)                                   | Unit, integration, E2E, Storybook tests, and coverage gates.              |
| [REVIEW.md](REVIEW.md)                                     | Verification commands, Git hooks, failure rules, and baseline triage.     |
| [Releases and distribution](docs/architecture/releases.md) | Release Please triggers, native binaries, and GitHub Pages deploys.       |
| [GLOSSARY.md](GLOSSARY.md)                                 | Canonical domain vocabulary and avoided synonyms.                         |
| [SECURITY.md](SECURITY.md)                                 | Vulnerability reporting, supported release lines, and automated security. |
| [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)                   | Community participation and conduct expectations.                         |
