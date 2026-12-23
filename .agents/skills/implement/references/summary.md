# Implement summary layout

Write `implement_<slug>.md` following [human-report](../../human-report/SKILL.md) with these exact sections in order (omit empty optional sections and add no extra sections):

1. **Headline outcome and status (under `# <Short title>`).** Give a text-only end-result summary explaining what changed and what works now in 1 to 2 plain sentences from a user or workflow viewpoint, followed by one compact `**Status:**` line summarizing verification checks, QA outcome (including any QA fix pass), and updated or deferred docs. Avoid tables in the summary.
2. **Per-commit or per-topic `<details><summary>...</summary>` blocks.** Group changes by logical commit or topic. Inside each collapsed block, summarize the change in short plain prose with an optional compact Mermaid diagram (<=6 nodes) and the key changed files. This overrides the single-diagram and single-`<details>` caps in [human-report](../../human-report/SKILL.md).
3. **`## Needs your attention` (optional).** Include only when manual checks, notable non-blocking follow-ups, decisions, or blockers exist. List checks automated tools cannot verify as a numbered checklist, and add short bullets below it for any notable non-blocking discoveries, `decide` resolutions, or blockers.
4. **`<details><summary>Linked artifacts</summary>` (optional).** Clickable links to `grilling_summary_<topic>.md` artifacts, QA reports, and worker handoffs from the run.
