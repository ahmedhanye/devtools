# Implement summary layout

Write `implement_<slug>.md` following [human-report](../../human-report/SKILL.md) with these sections in order (omit empty optional sections and add no extra sections). Describe only the net end result, never intermediate edits or reverted attempts, and keep confirmation prompts in chat rather than inside the artifact.

1. **Summary and metrics strip (under `# <Short title>`).**
   - Open directly with a plain 1 to 2 sentence summary explaining what changed and what works now, the net file footprint (`+added`, `-deleted`, `~modified`), and any manual checks, blockers, or caveats needing review (do not wrap the summary in an alert box).
   - Follow immediately with a compact 1-row GitHub Flavored Markdown metrics table summarizing only the applicable signals (verification checks, QA outcome with fixed and open-note counts, and docs status).
2. **Visual overview (optional).** When the change alters architecture, module boundaries, control flow, or workflows, add `## Architecture at a glance` (or `## Flow at a glance`) with one compact Mermaid diagram (at most 8 nodes). Omit for small or single-file changes.
3. **Area-by-area walkthrough (`## What changed`).**
   - Keep core changes visible rather than collapsed in `<details>`. Use short scannable bullets with clickable file links and any changed runnable usage or test commands, avoiding multi-clause prose paragraphs.
   - For 2 or more logical change areas, put each area on its own slide inside a four-backtick `carousel` block separated by `<!-- slide -->` comments (`### <N> / <Total>: <Area>`) when supported by the viewer, or separate `###` subsections otherwise. For a single area, use a flat bullet list directly under `## What changed`.
4. **Action items and watch-outs (`## Action items and watch-outs`, optional).** Include only when manual checks, blockers, operational caveats, or high-impact follow-ups exist:
   - List checks automated tools cannot verify as a GFM task checklist (`- [ ]`).
   - Put high-signal caveats, compatibility constraints, usage gotchas, blockers, or important out-of-scope follow-ups in a single `> [!WARNING]` callout.
5. **Optional `<details>` drill-downs (separated by `---`).** Include only non-empty blocks for secondary reference:
   - `<details><summary>QA fixes applied (<N>)</summary>` summarizing concrete defects caught and fixed during QA.
   - `<details><summary>Minor QA notes (<N>)</summary>` listing unresolved `Worth a second look` QA hints.
   - `<details><summary>Linked artifacts</summary>` with clickable links to `grilling_summary_<topic>.md`, QA reports, and worker handoffs from the run.
