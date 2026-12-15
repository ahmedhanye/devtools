---
name: pr-loop
description: Loop a single or stacked pull request through checks, review comments, investigation, fixes, and pushes until green.
disable-model-invocation: true
---

## Workflow

1. **Resolve scope and active phase.** Read `CONTRIBUTING.md` and `REVIEW.md`, then inspect the active branch, open pull request, and stack state using the documented workflow and start at the active phase (including reply-only cycles when checks are green).
2. **Wait for triggered checks and post-check updates.** Run the documented check-wait workflow once per cycle and proceed to step 3 with its output (including on timeout).
3. **Evaluate readiness or investigate findings.** Check the latest review decision, top-level review summaries, and unresolved review threads without re-fetching data already returned in step 2. Treat open threads where the author commented last as settled once confirmed or after the post-check wait finishes without new replies.
   - When core checks pass, no `CHANGES_REQUESTED` review remains active, and zero unanswered threads remain, mark the pull request green, surface any warnings and collected `- [ ]` manual checks for human follow-up, and finish (or advance upstack).
   - For outdated open threads with no author reply, verify the fix against the current branch and reply citing the commit SHA.
   - Otherwise, run [investigate](../investigate/SKILL.md) across all failing checks, metadata errors, and unanswered comments to prove root causes.
4. **Classify and escalate when needed.** Group verified findings into clear defects or mechanical metadata fixes, verified false positives, and items needing human alignment (architectural trade-offs, scope changes, ambiguous fixes or wording, or disagreement with a human reviewer). When alignment is needed, run [expert-eye](../expert-eye/SKILL.md) if needed, then pause and run [grill-with-docs](../grill-with-docs/SKILL.md) until the user confirms the summary.
5. **Apply fixes, push, and reply.**
   - For tracked repository file fixes, run [implement](../implement/SKILL.md) passing the investigation report path by reference, collecting any returned artifact paths and `- [ ]` manual checks. If `implement` halts without completing, stop the loop without pushing.
   - Patch clear mechanical PR title or description violations.
   - Push any new commits via [push](../push/SKILL.md).
   - Reply to resolved review threads (citing the fix commit SHA) and verified false positives (stating the verified reason).
6. **Repeat or halt.** After pushing changes, return to step 2 (up to 3 fix-and-push cycles per pull request or layer); after a reply-only or metadata-only cycle with checks already green, re-check readiness in step 3. If cycle 3 finishes without turning green, reply concisely in chat with a 1-line halt headline and one compact table (`PR / Layer | Blocker | Owner | Next step`).

## Notes

- Act as a thin coordinator.
- **Nested invocation:** Return status, blockers, reviewer notes, collected artifact paths, and any `- [ ]` manual checks to the calling skill.
- **Dependent PR stack:** [`references/stacked-prs.md`](references/stacked-prs.md)
