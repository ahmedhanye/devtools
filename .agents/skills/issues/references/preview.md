# Issue preview format

Format multi-issue or standalone tracker previews following [human-report](../../human-report/SKILL.md) as `issues_preview_<slug>.md`, or the calling skill's preview filename.

- **Single unified preview.** Combine all planned creates, edits, links, comments, status updates, and closures in one file, placing closures in a dedicated warning block. Keep the top summary within the 700-word budget; verbatim issue bodies below it are exempt.
- **Hierarchy and dependency graph.** Open multi-issue summaries with a compact Mermaid `flowchart TD` of at most 10 nodes showing Spec-to-Ticket hierarchy as solid edges and `blocked_by` dependencies as dashed edges. Group sequential chains when a batch exceeds 10 items.
- **Large-batch grouping.** When proposing more than 7 actions, add a summary count table and group items under `Close`, `Create / Edit`, and `Defer / No change`.
- **Issue blocks.** Render each issue as an H3 heading, one compact metadata line with `Type`, `Labels`, and `Milestone`, and its verbatim body inside a four-backtick `md` fence so nested triple-backtick blocks render intact.
