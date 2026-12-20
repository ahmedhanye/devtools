# Implement summary layout

Write `implement_<slug>.md` following [human-report](../../human-report/SKILL.md) with these exact sections in order (omit empty optional sections and add no extra sections):

1. **Headline outcome and status (under `# <Short title>`).** Explain what changed and what works now in 1 to 2 plain sentences from a user or workflow viewpoint, followed by one compact `**Status:**` line summarizing verification checks, QA outcome (including any QA fix pass), and updated or deferred docs.
2. **`## Decisions and blockers` (optional).** Include only when `decide` settled a choice or dropped a false positive, a worker hit a blocker, or QA required a non-trivial fix. Use short bullets for 1 to 2 items or one compact GFM table (`Item | Resolution | Why`) for 3 or more items, stating what happened and how it was resolved.
3. **`## Needs your attention` (optional).** Include only when manual checks or notable non-blocking follow-ups exist. List checks automated tools cannot verify as a numbered checklist, and add short bullets below it for any notable non-blocking out-of-scope discoveries from worker handoffs.
4. **`<details><summary>Linked artifacts</summary>`.** Clickable links to `grilling_summary_<topic>.md` artifacts, QA reports, and worker handoffs from the run.
