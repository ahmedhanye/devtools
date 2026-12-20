# PR loop report layout

Write `pr_loop_<slug>.md` following [human-report](../../human-report/SKILL.md) using a distinct `<slug>` per pull request or stack, with these exact sections in order (omit empty optional sections and add no extra sections):

1. **Headline readiness (under `# <Short title>`).** Lead with a ready-to-merge verdict in 2 to 3 plain sentences naming what the loop resolved when green, or a single `[!WARNING]` alert summarizing remaining blockers when stopped early plus what already resolved before halting.
2. **`## Pull requests`.** One compact GFM table (`Pull request | Order | Branches | Cycles | CI | Threads`, omitting `Order` for a single pull request) ordered bottom-up for stacks. For multi-PR stacks, include one compact `flowchart LR` Mermaid diagram showing merge order and ready or blocked status.
3. **`## How the loop went` (optional).** Omit when green on cycle 1 with zero findings. Summarize what happened across cycles in one compact GFM table (`Cycle | Trigger | Resolution`, adding a leading `PR` column for stacks) covering CI fixes, review fixes, replied false positives or outdated threads, metadata patches, and verification or QA outcomes in plain words.
4. **`## Decisions and blockers handled` (optional).** Include when `decide` settled choices or dropped false positives, or when loop fixes resolved a blocker or non-trivial QA issue. Use one compact GFM table (`Item | Choice | Why`) with one short clause per cell.
5. **`## Blockers and warnings` (optional).** Include only when stopped before green or when non-blocking warnings remain. When halted, add one compact GFM table (`PR / Layer | Blocker | Owner | Next step`). List non-blocking warnings (such as unconfirmed open threads or notable non-blocking out-of-scope discoveries from loop fixes) as short bullets below the table, or alone when green with warnings.
6. **`## Human checks needed` (optional).** Deduplicated numbered checklist collected from loop fix runs and reviewer notes.
7. **`**Next:**` line.** Merge step or merge order when green, or the single action needed to unblock when halted.
8. **`<details><summary>Linked artifacts</summary>`.** Investigation reports, worker handoffs, QA reports, and `grilling_summary_<topic>.md` links, plus one-line cycle commit entries when more than one cycle ran.
