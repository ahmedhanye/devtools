# Issue preview format

Format tracker previews following [human-report](../../human-report/SKILL.md) as `issues_preview_<slug>.md`, or embed them in the calling skill's artifact when it defines one.

- **Pre-write self-check.** Confirm every issue states only the problem, observable outcome, and verifiable acceptance criteria; remove internal file paths, helper names, and step-by-step fixes before writing.
- **Single unified preview.** Combine all planned creates, edits, links, comments, status updates, and closures in one file, placing closures in a dedicated warning block.
- **Opening summary.** Lead with affected issue links and brief bullets of what changes or is created. Omit boilerplate and unchanged fields.
- **Hierarchy and dependency graph.** Open multi-issue summaries with a compact Mermaid `flowchart TD` of at most 10 nodes showing Spec-to-Ticket hierarchy as solid edges and `blocked_by` dependencies as dashed edges. Group sequential chains when a batch exceeds 10 items.
- **Large-batch grouping.** When proposing more than 7 actions, add a short summary count list (without tables) and group items under `Close`, `Create / Edit`, and `Defer / No change`.
- **Issue blocks.** Render each issue with an H3 heading, metadata inside a collapsed `<details><summary>Metadata</summary>` block with one field per line (`Type`, `Labels`, `Milestone`, and links for creates; only changed fields for updates, omitted when metadata is unchanged), and the body directly below without `<details>`.
  - **Creates.** Render the verbatim body inside a four-backtick `md` fence so nested triple-backtick blocks render intact.
  - **Updates.** Render exact body changes inside a `diff` fence.
