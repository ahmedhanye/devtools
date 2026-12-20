# Pre-merge report layout

Write `guided_ship_<slug>.md` following [human-report](../../human-report/SKILL.md) with these exact sections in order (omit empty optional sections and add no extra sections):

1. **Headline readiness and outcome (under `# <Short title>`).** Lead with a ready-to-merge verdict when green (or a single `[!WARNING]` alert summarizing remaining blockers when stopped early), explaining what changed and what works now from a user or workflow viewpoint.
2. **`## Implementation` (optional).** Include when implementation ran or tracked files changed during the PR loop; omit when resuming on already-verified commits with zero code edits. Reuse the four-row table from [implement summary](../../implement/references/summary.md), combining implementation and loop fixes.
3. **`## Decisions settled` (optional).** Include when `decide` settled decisions or dropped false positives during implementation or the PR loop. One compact GFM table (`Decision | Choice | Reason`) with one short clause per cell.
4. **`## Pull requests`.** Reuse the pull request table and optional stack diagram from [PR loop report](../../pr-loop/references/report.md).
5. **`## Blockers and warnings` (optional).** Include only when stopped before green or when non-blocking warnings remain, reusing the blocker table and warning bullets from the PR loop report.
6. **`## Human checks needed` (optional).** Deduplicated numbered checklist merged from implementation and PR-loop runs.
7. **`**Next:**` line.** Merge order when green, or decision to unblock when halted.
8. **`<details><summary>Linked artifacts</summary>`.** Clickable links to the PR plan, investigation reports, worker handoffs, QA reports, and `grilling_summary_<topic>.md` artifacts, plus one-line cycle commit entries when more than one PR-loop cycle ran.
