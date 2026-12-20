# Decide summary layout

Write `decide_<topic>.md` following [human-report](../../human-report/SKILL.md) with these sections in order (omit empty optional sections and add no extra sections):

1. **Headline verdict (under `# Decide summary: <Topic>`).** Two to three plain sentences summarizing what was grounded, how many human decisions were settled (or that none remained), and what happens next. Follow with `**Next:**` naming the confirmation or execution step.
2. **Optional flow diagram.** Include one compact Mermaid diagram (`<=10` nodes) only when a multi-step flow or decision boundary beats prose.
3. **`## Settled decisions` (optional).** Include when grilling ran (one table per round or one compact combined table: `ID | Decision | Choice | Key effect`). Omit when zero human decisions remained.
4. **`## Direct resolutions and dropped false positives`.** One compact GFM table (`Area | Action | Scope`) covering single-right-choice fixes, repo-settled conventions, and verified false positives.
5. **`**Domain doc follow-ups.**`** Inline line or compact bullets listing needed `GLOSSARY.md` or ADR updates (or `None.`).
6. **`<details><summary>Evidence and linked artifacts</summary>`.** One collapsed block at the end listing clickable links to grilling rounds, investigation reports, and any inline itemized checklist or preview details.
