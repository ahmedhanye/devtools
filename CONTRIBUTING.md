# Contributing to DevTools

Routing index for contributor workflows, setup, issue tracking, pull requests, and releases.

## Contributing guides

| Guide                                                             | Read when                                                                            |
| :---------------------------------------------------------------- | :----------------------------------------------------------------------------------- |
| [Issue tracking and management](docs/contributing/issues.md)      | Creating/editing Specs or Tickets, `just issue`, or project board statuses.          |
| [Milestones and release cadence](docs/contributing/milestones.md) | Naming milestones, `Now`/`Next`/`Horizon` cadence, or Release Please pairing.        |
| [Branches](docs/contributing/branches.md)                         | Branch naming, worktrees (`just ticket-start`), and cleanup (`just branches-clean`). |
| [Commits](docs/contributing/commits.md)                           | Conventional Commit types, canonical scopes, release safety, or staging rules.       |
| [Pushing changes and review sync](docs/contributing/push.md)      | Pushing branches, `just pr context`, `just pr wait`, or post-push sync.              |
| [Pull requests](docs/contributing/pull-request.md)                | PR strategy, title/template rules, visuals/evidence, or single PR workflows.         |
| [Stacked pull requests](docs/contributing/stacked-prs.md)         | Non-interactive `gh-stack`, creating, rebasing, syncing, or merging stacks.          |
| [Pull request comments](docs/contributing/pr-comments.md)         | Inspecting, classifying, and replying to unresolved review threads.                  |
| [Releases and distribution](docs/contributing/releases.md)        | Release Please triggers, release PRs, native binaries, or GitHub Pages deploys.      |

## Contribution lifecycle

1. **Issue and branch.** Claim a Ticket and prepare its linked worktree ([Issue tracking](docs/contributing/issues.md), [Branches](docs/contributing/branches.md)).
2. **Commit.** Stage coherent changes with Conventional Commits ([Commits](docs/contributing/commits.md)).
3. **Verify and push.** Run checks in [REVIEW.md](REVIEW.md), push, and handle checks/replies ([Push](docs/contributing/push.md), [PR comments](docs/contributing/pr-comments.md)).
4. **Open, merge, and clean up.** Follow [Pull requests](docs/contributing/pull-request.md) (or [Stacked PRs](docs/contributing/stacked-prs.md)), squash merge when green, and clean stale refs ([Cleaning up branches and worktrees](docs/contributing/branches.md#cleaning-up-branches-and-worktrees)).

## Local setup

Requires [Mise](https://mise.jdx.dev/) (pinned tools in [`mise.toml`](mise.toml)), Python `3.10+` (`python3` for `scripts/workflow/` and `bun run test:workflow`), [GitHub CLI (`gh`)](https://cli.github.com/) `2.46.0+` with `gh-actions-lock` (optional `gh-stack` for stacks), Git `2.40.0+`, and Playwright Chromium.

```bash
git clone https://github.com/AhmedHanye/devtools.git
cd devtools
mise install
bun install
just git-setup
```
