# Pull request comments

Reply-only policy, disposition rules, and `just pr-comments` commands for unresolved review threads.

## Reply-only policy

Branch protection requires resolved threads before merge, but thread resolution belongs exclusively to the reviewer (human or review bot). Post replies only; never resolve threads manually.

> [!IMPORTANT]
> Never claim a comment is fixed until the fix commit has been pushed to the remote branch, and never resolve the thread manually.

## Dispositions

- **Valid defect.** Verified bug, regression, or standard breach. Fix, push, and reply citing the pushed commit SHA (`Addressed in <commit_sha>`).
- **False positive or declined suggestion.** Contradicted by code, tests, ADRs, or primary specs. Refute concisely with technical rationale and file citations.
- **Architectural trade-off.** Multiple valid designs or scope questions. State the chosen direction and reasoning for alignment.

## Actions

Use `just pr-comments` (`just pr-comments --help` for flags, `--batch` JSON schema, and classification rules; backed by [`pr_comments.py`](../../../../scripts/workflow/pr-comments/pr_comments.py)). It refuses to reply when local `HEAD` differs from the remote PR head unless `--allow-unpushed` is passed.

`just pr wait` already returns full details for `needs-reply` threads. Run `just pr-comments list` only when you need `awaiting-reviewer` thread bodies or top-level review summaries:

```bash
just pr-comments list [<pr_number>]
just pr-comments reply <pr_number> <comment_database_id> (--body "<reply_body>" | --body-file <file>) [--dry-run]
just pr-comments reply <pr_number> --batch <file.json|-> [--dry-run]
```
