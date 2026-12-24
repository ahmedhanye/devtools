# Contributing to DevTools

Setup instructions, development lifecycle, and operational guides for contributing to the DevTools monorepo.

## Getting started

### Prerequisites

- [Mise](https://mise.jdx.dev/) (recommended; `mise install` installs the pinned Bun, Just, Node, Gitleaks, Actionlint, Zizmor, and ShellCheck versions declared in [`mise.toml`](mise.toml))
- Python `3.10` or higher (`python3` on `PATH`, required for zero-dependency workflow scripts under `scripts/workflow/` and `bun run test:workflow`)
- [GitHub CLI (`gh`)](https://cli.github.com/) `2.46.0` or higher with the `gh-actions-lock` extension (`2.94.0+` adds native `--parent` and `--blocked-by`; install `gh-stack` optionally for stacked PRs)
- Git `2.40.0` or higher
- Playwright Chromium (for `@devtools/frontend` Storybook and accessibility tests)

### Local setup

```bash
git clone https://github.com/AhmedHanye/devtools.git
cd devtools
mise install
bun install
```

## Verification workflow

Follow [Review and verification guide](REVIEW.md) before opening a pull request.

## Contribution lifecycle

1. **Start from a tracking issue.** Claim an open ticket and prepare its linked branch in a worktree per [Issue tracking and management](docs/contributing/issues.md).
2. **Stage and commit logical changes.** Stage files by path and write Conventional Commits following [Commits](docs/contributing/commits.md). Keep issue references out of commit subjects.
3. **Verify and push.** Run the verification command in [REVIEW.md](REVIEW.md), push commits, and handle post-push review replies per [Pushing changes and review synchronization](docs/contributing/push.md).
4. **Open, review, and merge the pull request.** Follow [Pull requests](docs/contributing/pull-request.md) for title, template, label, evidence, single-PR, and stacked-PR rules. Squash merge only once all required checks pass and reviewers resolve all threads, then audit and clean up merged branches and worktrees per [Branches](docs/contributing/branches.md).

## Contributing guides

| Guide                                                                   | Read when                                                                                                              |
| :---------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------- |
| [Issue tracking and management](docs/contributing/issues.md)            | Creating Specs or Tickets, claiming work, linking sub-issues, or updating project board statuses.                      |
| [Branches](docs/contributing/branches.md)                               | Configuring local Git defaults, naming branches, managing Git worktrees, and cleaning up stale branches and worktrees. |
| [Commits](docs/contributing/commits.md)                                 | Choosing commit types and scopes, formatting headers or bodies, or splitting logical changes.                          |
| [Pull requests](docs/contributing/pull-request.md)                      | Creating, editing, stacking, or merging single and stacked pull requests.                                              |
| [Pull request comments](docs/contributing/pr-comments.md)               | Inspecting, classifying, and replying to unresolved pull request review threads.                                       |
| [Pushing changes and review synchronization](docs/contributing/push.md) | Pushing branches or stacks, inspecting active PRs, waiting for checks, and post-push replies.                          |
| [Releases and distribution](docs/contributing/releases.md)              | Managing milestones, release cadence, Release Please triggers, version bumps, and binary artifacts.                    |
