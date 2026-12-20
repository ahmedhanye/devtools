# PR loop report layout

Write `pr_loop_<slug>.md` following [human-report](../../human-report/SKILL.md) with these exact sections in order (omit empty optional sections and add no extra sections):

1. **Headline readiness (under `# <Short title>`).** Lead with a ready-to-merge verdict when green (naming what the loop resolved), or a single `[!WARNING]` alert summarizing remaining blockers when stopped early plus what resolved before halting.
2. **`## Loop fixes` (optional).** Include only when tracked repository files were edited during the loop. Use the four-row `Stage | Status | Details` table from [implement summary](../../implement/references/summary.md).
3. **`## Decisions settled` (optional).** Include when `decide` settled decisions or dropped false positives during the loop. One compact GFM table (`Decision | Choice | Reason`) with one short clause per cell.
4. **`## Pull requests`.** One compact GFM table (`Pull request | Order | Branches | Cycles | CI | Threads`, omitting `Order` for a single pull request) ordered bottom-up for stacks. For multi-PR stacks, include one compact `flowchart LR` Mermaid diagram showing merge order and ready or blocked status.
5. **`## Blockers and warnings` (optional).** Include only when stopped before green or when non-blocking warnings remain. When halted, add one compact GFM table (`PR / Layer | Blocker | Owner | Next step`). List non-blocking warnings (such as unconfirmed open threads) as short bullets below the table, or alone when green with warnings.
6. **`## Human checks needed` (optional).** Numbered checklist collected from loop fix runs and reviewer notes.
7. **`**Next:**` line.** Merge step when green, or decision to unblock when halted.
8. **`<details><summary>Linked artifacts</summary>`.** Investigation reports, worker handoffs, QA reports, and `grilling_summary_<topic>.md` links, plus one-line cycle commit entries when more than one cycle ran.
