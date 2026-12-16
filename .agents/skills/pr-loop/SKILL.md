---
name: pr-loop
description: Loop a single or stacked pull request through checks, review comments, investigation, fixes, and pushes until green.
disable-model-invocation: true
---

## Workflow

1. **Resolve scope and active phase.** Read `CONTRIBUTING.md` and `REVIEW.md`, then inspect the active branch, open pull request, and stack state using the documented workflow and start at the active phase (including reply-only cycles when checks are green).
2. **Wait for triggered checks and post-check updates.** Run the documented check-wait workflow once per cycle and proceed to step 3 with its output (including on timeout).
3. **Evaluate readiness or investigate findings.** Check the latest review decision, top-level review summaries, and unresolved review threads without re-fetching data already returned in step 2. Treat open threads where the author commented last as settled once confirmed or after the post-check wait finishes without new replies.
   - When all triggered checks pass, no `CHANGES_REQUESTED` review remains active, and zero unanswered threads remain, mark the pull request green and finish (or advance upstack).
   - For outdated open threads with no author reply, verify the fix against the current branch and reply citing the commit SHA.
   - Otherwise, run [investigate](../investigate/SKILL.md) across all failing checks, metadata errors, and unanswered comments to prove root causes.
4. **Classify and escalate when needed.** Group verified findings into clear defects or mechanical metadata fixes, verified false positives, and items needing human alignment (architectural trade-offs, scope changes, ambiguous fixes or wording, or disagreement with a human reviewer). When alignment is needed, run [expert-eye](../expert-eye/SKILL.md) if needed, then pause and run [grill-with-docs](../grill-with-docs/SKILL.md) until the user confirms the summary.
5. **Apply fixes, push, and reply.**
   - For tracked repository file fixes, run [implement](../implement/SKILL.md) passing the investigation report path by reference. If `implement` halts without completing, stop the loop without pushing.
   - Patch clear mechanical PR title or description violations.
   - Push any new commits via [push](../push/SKILL.md).
   - Reply to resolved review threads (citing the fix commit SHA) and verified false positives (stating the verified reason).
6. **Repeat or halt.** After pushing changes, return to step 2 (up to 3 fix-and-push cycles per pull request or layer); after a reply-only or metadata-only cycle with checks already green, re-check readiness in step 3. Stop when every pull request in scope is green or after cycle 3 finishes without turning green.
7. **Write the report.** Read [`references/report.md`](references/report.md) and follow it.

## Notes

- Act as a thin coordinator.
- **Nested invocation:** Skip step 7 and return the loop outcomes and artifact paths to the calling skill.
- **Dependent PR stack:** [`references/stacked-prs.md`](references/stacked-prs.md)
