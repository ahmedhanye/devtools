# Pull request comments

Guidelines for inspecting, investigating, and replying to pull request review threads.

## Reply-only policy

Branch protection requires resolved threads before merge, but thread resolution belongs exclusively to the reviewer (human or review bot). Post replies only; never resolve threads manually.

> [!IMPORTANT]
> Never claim a comment is fixed until the fix commit has been pushed to the remote branch, and never resolve the thread manually.

## Investigation and classification

Evaluate each open thread along with follow-up replies and commits pushed since the last comment:

1. **Investigate code context.** Trace cited lines, surrounding logic, and callers.
2. **Verify against standards and domain rules.** Check coding standards, ADRs, and glossary terms.
3. **Assess risk.** Check public contracts, performance, and regression risk.
4. **Classify disposition:**
   - **Valid defect.** Verified bug, regression, or standard breach. Fix and add tests.
   - **False positive.** Contradicted by code, tests, ADRs, or primary specs. Refute concisely with file citations.
   - **Architectural trade-off.** Multiple valid designs or scope questions. Document trade-offs for alignment.

## Actions

Use `just pr-comments` ([`pr_comments.py`](../../scripts/workflow/pr-comments/pr_comments.py)) to list open threads and post single or `--batch` replies (refuses to reply when local HEAD differs from the remote PR head unless `--allow-unpushed` is passed).

[`just pr wait`](push.md#waiting-for-checks) already returns full details for `needs-reply` threads. Run `just pr-comments list` only when you need `awaiting-reviewer` thread bodies or top-level review summaries; it paginates unresolved inline threads (excluding general PR issue comments), classifies `needs-reply` vs. `awaiting-reviewer`, and marks outdated threads with `[outdated]`.

```bash
# 1. Fetch unresolved inline threads (classified, with numeric databaseId) and review summaries
just pr-comments list [<pr_number>]

# 2. Reply to one comment (leaves thread open)
just pr-comments reply <pr_number> <comment_database_id> (--body "<reply_body>" | --body-file <file>) [--allow-unpushed] [--dry-run]

# 3. Batch-reply in one command (JSON array of { commentId, body }, or "-" for stdin)
just pr-comments reply <pr_number> --batch <file.json|-> [--allow-unpushed] [--dry-run]
```

- **Fixes:** Cite the pushed commit SHA (`Addressed in <commit_sha>`).
- **False positives or declined suggestions:** Give the technical rationale and file citation.
- **Design trade-offs:** State the chosen direction and reasoning.
