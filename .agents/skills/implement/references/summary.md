# Implement summary layout

Write `implement_<slug>.md` following [human-report](../../human-report/SKILL.md) with these exact sections in order (omit empty optional sections and add no extra sections):

1. **Headline outcome (under `# <Short title>`).** Explain what changed and what works now from a user or workflow viewpoint.
2. **`## Implementation`.** One compact GFM table (`Stage | Status | Details`) with these exact four rows: `Verification` (pass status and concise check counts), `Documentation` (updated doc names or skip/defer reason), `QA` (pass status, proven issue count, or skip reason), and `QA fixes` (resolved summary or `Not needed`).
3. **`## Decisions settled` (optional).** Include when `decide` settled decisions or dropped false positives. One compact GFM table (`Decision | Choice | Reason`) with one short clause per cell.
4. **`## Human checks needed` (optional).** Numbered checklist collected from worker handoffs and QA reports for checks automated tools cannot verify.
5. **`<details><summary>Linked artifacts</summary>`.** Clickable links to `grilling_summary_<topic>.md` artifacts, QA reports, and worker handoffs from the run.
