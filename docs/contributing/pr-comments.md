# Pull request comments

Guidelines for inspecting, investigating, and replying to pull request review threads.

## Reply-only policy

Branch protection requires review threads to be resolved before merge, but thread resolution belongs exclusively to the reviewer (human or automated review bot).

Post comment replies only; never resolve review threads yourself.

> [!IMPORTANT]
> Never state that a review comment is fixed until the commit containing the fix has been pushed to the remote branch, and never resolve the thread manually.

## Investigation and classification

Evaluate each open thread along with follow-up replies and commits pushed since the last comment:

1. **Investigate code context.** Trace cited lines, surrounding logic, and callers or dependencies.
2. **Verify against standards and domain rules.** Confirm whether the claim matches repository coding standards, ADRs, and canonical glossary terms.
3. **Assess risk.** Check whether the proposed change alters public contracts, degrades performance, or introduces regressions.
4. **Classify disposition:**
   - **Valid defect.** Verified bug, regression, or standard breach. Fix the defect and add tests.
   - **False positive.** Claim contradicted by codebase implementation, tests, ADRs, or primary specs. Prepare a concise technical refutation with file citations.
   - **Architectural trade-off.** Multiple valid designs or scope questions. Document trade-offs for maintainer alignment.

## Actions

Use [`pr_comments.py`](../../scripts/workflow/pr-comments/pr_comments.py) via `bun run pr:comments` to inspect open review threads and post single or `--batch` reply-only responses (refuses to reply while the local PR branch tip differs from the PR's remote head unless `--allow-unpushed` is passed). When [`bun run pr wait`](push.md#waiting-for-checks) runs, it watches open `awaiting-reviewer` threads during its bounded post-check comment window for reviewer replies, positive acknowledgement reactions (`👍`, `🚀`, `🎉`, `❤️`), or resolution (not `isOutdated` alone) and prints `Warnings:` if any remain unconfirmed; its output also includes full details (`dbId`, location, `[outdated]`, author, body) for `needs-reply` threads. Run `bun run pr:comments list` when you need to inspect all open threads (including `awaiting-reviewer` threads) or top-level review summaries; it paginates all inline comments inside every open thread (general PR issue comments stay excluded by default), classifies each thread as `needs-reply` (someone other than the PR author commented last) or `awaiting-reviewer` (the PR author commented last), and appends `[outdated]` to outdated open threads so you verify the fix and reply citing the pushed commit SHA:

```bash
# 1. Fetch paginated unresolved inline threads (classified, with numeric databaseId) and review summaries
bun run pr:comments list [<pr_number>]

# 2. Reply to one comment using its numeric databaseId (leaves thread open)
bun run pr:comments reply <pr_number> <comment_database_id> (--body "<reply_body>" | --body-file <file>) [--allow-unpushed] [--dry-run]

# 3. Batch-reply to multiple comments in one command (JSON array of { commentId, body }, or "-" for stdin)
bun run pr:comments reply <pr_number> --batch <file.json|-> [--allow-unpushed] [--dry-run]
```

- **For fixes:** Cite the pushed commit SHA (`Addressed in <commit_sha>`).
- **For false positives or declined suggestions:** Provide the technical rationale and file citation.
- **For design trade-offs:** State the chosen direction and reasoning.
