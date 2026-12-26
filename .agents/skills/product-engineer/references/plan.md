# Report layout

Write one artifact per run, `product_engineer_<slug>.md`, following [human-report](../../human-report/SKILL.md), and link it in chat. Follow [issues](../../issues/SKILL.md) and [`preview.md`](../../issues/references/preview.md) only when tracker writes, board-status updates, or local issue drafts are planned, embedding the preview below `---` in `product_engineer_<slug>.md` instead of writing a separate preview file. Wait for one explicit confirmation before mutating the tracker or writing local drafts; for read-only `Explore` runs or no-op audits, stop after posting the report link.

Include only sections that add concrete value:

- **Headline and scope.** Mode(s) run, problem, goal, and non-goals (plus brief discovery rationale when no grilling ran).
- **Settled decisions (when `decide` or `prototype` ran).** Compact table (`Decision | Choice | Rationale`) grounded in verified facts, keeping Rationale to one short clause and linking any grilling rounds or prototypes written.
- **Findings and options (for `Explore` or multi-option discovery).** Verified product or interface gaps, compared options with trade-offs, and the recommended direction.
- **Plan (when actionable work exists).** Summarize expected outcomes and external contracts in 2 to 3 short bullets without listing exit codes, status codes, or flags (leave exact lists to issue bodies). Then add the mode-appropriate summary:
  - `Shape`: One compact Mermaid `flowchart TD` dependency diagram for multi-issue batches or >7 slices (solid hierarchy and dashed `blocked_by` edges; group sequential chains when exceeding 10 items), plus an ordered slice table (`# | Slice | Kind | Scope boundary | Depends on` for <=7 slices; `# | Slice | Depends on` for >7 slices).
  - `Triage`: Disposition table (`Action | Count | Scope`) with brief verification notes for closures or board-sync fixes.
  - `Roadmap`: Milestone and sequence table (`Milestone or Slot | Item | Status | Blocker or Cut candidate`) plus brief release-readiness or debt-balance notes.
- **Domain doc follow-ups (optional).** Compact bullets listing deferred `GLOSSARY.md` or ADR updates.
- **Tracker preview (when tracker writes, board updates, or local drafts are planned).** Place below `---` using `preview.md` formatting (closures warning block, large-batch grouping headings, verbatim creates, diff updates, and planned board-status updates). Omit the top summary, count table, and Mermaid graph from this section because **Plan** covers them above `---`.
- **Discovery links (optional).** One collapsed `<details><summary>Discovery links</summary>` block at the end listing clickable links to investigation reports, `grilling_summary_<topic>.md`, grilling rounds, and prototypes.
