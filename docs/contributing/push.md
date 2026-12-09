# Pushing changes and review synchronization

Guidelines for verifying branch readiness, pushing commits, inspecting active pull requests, and replying to review comments after pushing.

## Pre-push quality gate

Before pushing to `origin`, run the verification steps in [Review and verification guide](../../REVIEW.md). `lefthook.yml` runs `verify:push-secrets` and read-only `verify:check` automatically on `git push` (except remote branch-deletion pushes in `bun run branches:clean`, which set `LEFTHOOK=0`).

Keep GitHub native Push Protection, non-provider pattern scanning, and token validity checks enabled in repository Code Security settings.

## Remote push execution

- **Standard branch push:**
  ```bash
  git push origin <branch>
  ```
- **Stacked PR branches (`gh-stack`):**
  When committing fixes on a lower stack branch, cascade-rebase upper branches before pushing (`git fetch origin && gh stack push`), or run `gh stack sync --prune` after lower layers merge per [Pull requests](pull-request.md#updating-rebasing-and-syncing).

## Active pull request inspection

Check whether an open pull request already exists for the current branch:

```bash
gh pr list --head $(git branch --show-current) --json number,title,state,url
```

If no pull request exists yet, open one following [Pull requests](pull-request.md).

## Post-push review comment replies

When the branch has an open pull request and pushed commits address review comments, reply to each addressed comment right after pushing (never before pushing) using `./scripts/workflow/pr-comments.sh reply` per [Pull request comments](pr-comments.md).
