# Report layout

Write one artifact per run, `product_engineer_<slug>.md`, following [human-report](../../human-report/SKILL.md), and link it in chat. Follow [issues](../../issues/SKILL.md) whenever tracker writes or local issue drafts are planned, and embed the issue preview below `---` in `product_engineer_<slug>.md` instead of writing a separate preview file. Wait for one explicit confirmation before mutating GitHub or writing local issue drafts.

Keep the summary sections above `---` within the 700-word budget; verbatim issue blocks below it are exempt. Include only sections that add concrete value:

- **Headline and scope.** Two to three plain sentences stating the problem, goal, and non-goals; include brief discovery rationale when no grilling ran. Follow with `**Next:**` stating the required confirmation action when tracker writes or local drafts are planned.
- **Settled decisions (when grilling ran).** Compact table (`Decision | Choice | Rationale`) grounded in verified facts, keeping Rationale to one short clause (<=120 chars) and linking the grilling round for detail.
- **Plan (when actionable work exists).** Summarize expected outcomes and external contracts in 2 to 3 short bullets without listing exit codes, status codes, or flags (leave exact lists to issue bodies). Then add:
  - For multi-issue batches or >7 slices: one compact Mermaid `flowchart TD` dependency diagram (for tracker batches, follow `issues` hierarchy and `blocked_by` edge conventions).
  - For <=7 slices: an ordered slice table (`# | Slice | Kind | Scope boundary | Depends on`), or a disposition table (`Action | Count | Scope`) for triage.
  - For >7 slices: a compact `# | Slice | Depends on` table (overriding the 7-row cap; keep scope boundaries in the issue blocks below), or a disposition count table (`Action | Count | Scope`) for triage.
- **Issue preview (when tracker writes or local drafts are planned).** Place below a horizontal rule (`---`) using `issues` preview formatting for any closures warning block, large-batch grouping headings, and verbatim issue blocks. Omit the top summary, count table, and Mermaid graph from this section because **Plan** covers them above `---`.
