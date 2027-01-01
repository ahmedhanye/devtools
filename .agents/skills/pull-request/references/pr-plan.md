# Pull request plan format

Format dependent stack and stack restructuring plans as `pull_request_<slug>.md` following [human-report](../../human-report/SKILL.md) before switching branches or running heavy verification.

- **Stack criteria.** Confirm every stacking criterion from [`pull-request`](../SKILL.md) and [`stacked-prs.md`](stacked-prs.md) holds before drafting layers.
- **Opening summary.** Lead with the stack rationale and planned tracking-issue updates in 2 to 3 plain sentences. Place superseded PR closures or real platform-limit warnings in a warning alert only when present.
- **PR graph.** Show target bases and layer dependencies in one compact Mermaid `flowchart LR` of at most 10 nodes.
- **Pull request blocks.** Render each planned pull request with an H3 heading, its validated metadata inside a collapsed `<details><summary>Metadata</summary>` block with one field per line (`Base`, `Head`, `Title` with character count, `Labels`, `Assignee`, `Issue`, and `Action` when restructuring; include only changed fields for updates), and the draft description directly below as top-level content.
  - **Creates.** Render the verbatim body matching `.github/PULL_REQUEST_TEMPLATE.md` and [`description-format.md`](description-format.md) inside a four-backtick `md` fence so nested triple-backtick blocks render intact.
  - **Updates.** Render exact body changes inside a `diff` fence, or a four-backtick `md` fence for full rewrites.
