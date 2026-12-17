# Output selection and plan layout

Format outputs following [human-report](../../human-report/SKILL.md) using only `product_engineer_plan_<slug>.md` and `product_engineer_preview_<slug>.md`. Follow [issues](../../issues/SKILL.md) whenever writing a preview or publishing.

## What to emit

- **Plan and tracker writes:** Write both `product_engineer_plan_<slug>.md` and `product_engineer_preview_<slug>.md` in the same turn, link both in chat, and wait for one explicit confirmation before mutating GitHub.
- **Direct draft or mechanical triage (zero grilled decisions):** Write only `product_engineer_preview_<slug>.md` with brief discovery rationale at the top, then wait for confirmation.
- **Plan only or no-action outcome:** Write only `product_engineer_plan_<slug>.md`, omitting **Plan** when no action is needed.

## Plan layout

Include only sections that add concrete value in `product_engineer_plan_<slug>.md`:

- **Headline and scope.** Two to three plain sentences stating the problem, goal, and non-goals, followed by `**Next:**` with the required confirmation action.
- **Settled decisions.** Compact table (`Decision | Choice | Rationale`) grounded in verified facts, keeping Rationale to one short clause (<=120 chars) and linking the grilling round for detail.
- **Plan (when actionable work exists).** Summarize expected outcomes and external contracts in 2 to 3 short bullets without listing exit codes, status codes, or flags (leave exact lists to issue bodies). Then add:
  - For <=7 slices: an ordered slice table (`# | Slice | Kind | Scope boundary | Depends on`), or a disposition table (`Action | Count | Scope`) for triage.
  - For >7 slices: a Mermaid dependency diagram plus a compact `# | Slice | Depends on` table (overriding the 7-row cap; keep scope boundaries in the preview).
- **Constraints and follow-ups (optional).** Short bullets for architecture risks and flagged `GLOSSARY.md` or ADR updates only. Keep internal `file:line` defect checklists and execution notes in `.scratch/investigate/` and link them from Discovery links.
- **Discovery links.** One collapsed `<details>` block listing `.scratch/research/`, `.scratch/investigate/`, and any paired preview path.
