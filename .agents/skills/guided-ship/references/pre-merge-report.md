# Pre-merge report layout

Write `guided_ship_<slug>.md` following [human-report](../../human-report/SKILL.md) with these exact sections in order (omit empty optional sections and add no extra sections):

1. **Headline readiness and outcome (under `# <Short title>`).** Open with a clear ready-to-merge verdict when green (or a single `[!WARNING]` alert summarizing every remaining blocker when stopped early), followed by two to three plain sentences explaining what changed and what works now from a user or workflow viewpoint.
2. **`## Implementation` (optional).** Include when implementation ran or tracked files changed during the PR loop; omit when resuming on already-verified commits with zero code edits. Use the exact four-row `Stage | Status | Details` table (`Verification`, `Documentation`, `QA`, `QA fixes`) from [implement summary](../../implement/references/summary.md), combining implementation and loop fixes.
3. **`## Decisions settled` (optional).** Include only when grilling ran during implementation or the PR loop. One compact GFM table (`Decision | Choice | Reason`) with one short clause per cell.
4. **`## Pull requests`.** Use the exact pull request table (`Pull request | Order | Branches | Cycles | CI | Threads`, omitting `Order` for a single pull request) and optional stack `flowchart LR` Mermaid diagram from [PR loop report](../../pr-loop/references/report.md).
5. **`## Blockers and warnings` (optional).** Include only when stopped before green or when non-blocking warnings remain, using the blocker table (`PR / Layer | Blocker | Owner | Next step`) and warning bullets from the PR loop report.
6. **`## Human checks needed` (optional).** Deduplicated numbered checklist merged from implementation and PR-loop runs.
7. **`**Next:**` line.** One concrete reader action (merge order when green, or decision to unblock when halted).
8. **`<details><summary>Linked artifacts</summary>`.** One collapsed block at the end listing clickable links to the PR plan, investigation reports, worker handoffs, QA reports, and confirmed grilling summaries, plus one-line cycle commit entries when more than one PR-loop cycle ran.
