# Report layout

Write one artifact per run, `product_engineer_<slug>.md`, following [human-report](../../human-report/SKILL.md), and link it in chat. Follow [issues](../../issues/SKILL.md) and [`preview.md`](../../issues/references/preview.md) whenever tracker writes or local issue drafts are planned, embedding the preview below `---` in `product_engineer_<slug>.md` instead of writing a separate preview file. Wait for one explicit confirmation before mutating GitHub or writing local issue drafts.

Include only sections that add concrete value:

- **Headline and scope.** State the problem, goal, and non-goals (plus brief discovery rationale when no grilling ran). Follow with `**Next:**` naming the confirmation action when tracker writes or local drafts are planned.
- **Settled decisions (when `decide` ran).** Compact table (`Decision | Choice | Rationale`) grounded in verified facts, keeping Rationale to one short clause and linking any grilling rounds written.
- **Plan (when actionable work exists).** Summarize expected outcomes and external contracts in 2 to 3 short bullets without listing exit codes, status codes, or flags (leave exact lists to issue bodies). Then add:
  - For multi-issue batches or >7 slices: one compact Mermaid `flowchart TD` dependency diagram (solid hierarchy and dashed `blocked_by` edges; group sequential chains when exceeding 10 items).
  - For <=7 slices: an ordered slice table (`# | Slice | Kind | Scope boundary | Depends on`); for >7 slices (overriding the 7-row cap): `# | Slice | Depends on` (keeping scope boundaries in the issue blocks below). For triage, use a disposition table (`Action | Count | Scope`).
- **Domain doc follow-ups (optional).** Compact bullets listing needed `GLOSSARY.md` or ADR updates deferred from this planning run.
- **Issue preview (when tracker writes or local drafts are planned).** Place below `---` using `preview.md` formatting for any closures warning block, large-batch grouping headings, and verbatim issue blocks. Omit the top summary, count table, and Mermaid graph from this section because **Plan** covers them above `---`.
- **Discovery links (optional).** One collapsed `<details><summary>Discovery links</summary>` block at the end listing clickable links to investigation reports and any grilling rounds.
