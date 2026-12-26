---
name: human-report
description: Format scannable human-facing Markdown session artifacts and brief chat links.
disable-model-invocation: true
---

- **Artifact storage.** Write to the platform's native session artifact directory as snake_case `<skill_snake>_<slug>.md` (with an optional kind or round suffix when required, or `<topic>.md` on direct use). Keep repository files and `.scratch/` notes out of the artifact body except as links.
- **Scannable Markdown.**
  - Lead with a concise summary in 1 to 3 plain sentences.
  - Include only sections that add concrete value for the topic or calling skill; omit empty sections and avoid repeating facts or metadata.
  - Keep paragraphs and bullets short (split blocks over 400 chars) and keep lists brief by linking or collapsing overflow.
  - Collapse secondary details (such as raw logs, traces, long file lists, or linked artifact lists) in `<details>` blocks instead of cluttering main prose.
  - Use GFM alerts sparingly and never nested or stacked.
  - When referencing issues or pull requests, link them as `[#123 Short title](url)` or `[PR #123 Short title](url)` on first mention per section, then `#123` or `PR #123`.
  - When a diagram is needed, use compact Mermaid (`flowchart TD`, `flowchart LR`, `sequenceDiagram`, `stateDiagram-v2`, or `classDiagram`), capped at 10 nodes with quoted 2 to 5 word labels, no HTML tags, and no ASCII box diagrams.
- **Chat delivery.** Post only a clickable link to the artifact and 1 to 2 plain sentences stating the main takeaway or next action; never restate the artifact body in chat.

## Notes

- Apply [unslop](../unslop/SKILL.md) to all prose, keeping tracker identifiers and version strings (`#123`, `PR #123`, `v1.2`) intact.
- Calling skill templates or format rules take precedence over these defaults.
- **Scope boundary.** Apply this skill only to local session artifacts and chat reports.
