# PR loop report layout

Write `pr_loop_<slug>.md` following [human-report](../../human-report/SKILL.md) with these exact sections in order (omit empty optional sections and add no extra sections):

1. **Headline readiness (under `# <Short title>`).** Open with a clear ready-to-merge verdict in two to three plain sentences when green (naming what the loop resolved), or open with a single `[!WARNING]` alert summarizing every remaining blocker when stopped early followed by one to two plain sentences on what the loop resolved before halting.
2. **`## Loop fixes` (optional).** Include only when tracked repository files were edited during the loop. One compact GFM table (`Stage | Status | Details`) using the exact four rows from [implement summary](../../implement/references/summary.md): `Verification`, `Documentation`, `QA`, and `QA fixes`.
3. **`## Decisions settled` (optional).** Include only when grilling ran during the loop. One compact GFM table (`Decision | Choice | Reason`) with one short clause per cell.
4. **`## Pull requests`.** One compact GFM table (`Pull request | Order | Branches | Cycles | CI | Threads`, omitting `Order` for a single pull request) ordered bottom-up for stacks. For multi-PR stacks, include one compact `flowchart LR` Mermaid diagram showing merge order and ready or blocked status.
5. **`## Blockers and warnings` (optional).** Include only when stopped before green or when non-blocking warnings remain. When halted, add one compact GFM table (`PR / Layer | Blocker | Owner | Next step`). List non-blocking warnings (such as slow non-required checks or unconfirmed open threads) as short bullets below the table, or alone when green with warnings.
6. **`## Human checks needed` (optional).** Numbered checklist collected from loop fix runs and reviewer notes.
7. **`**Next:**` line.** One concrete reader action (merge step when green, or decision to unblock when halted).
8. **`<details><summary>Linked artifacts</summary>`.** One collapsed block at the end listing clickable links to investigation reports, worker handoffs, QA reports, and confirmed grilling summaries, plus one-line cycle commit entries when more than one cycle ran.
