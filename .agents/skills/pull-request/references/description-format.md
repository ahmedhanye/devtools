# Pull request description format

Format PR descriptions using canonical terms from [`GLOSSARY.md`](../../../../GLOSSARY.md). Keep bodies strictly to `## Summary`, `## Evidence`, and `## Merge Danger` with no extra top-level headings.

## Summary visuals

Write `## Summary` as 1 short opening paragraph, 1 compact `diff` or `text` fence, and `Closes #<issue>` (or `Part of #<issue>` on intermediate stack layers). Omit Mermaid diagrams and trailing bulleted changelogs:

| Change shape                                      | Preferred fence | What to show                                                                 |
| :------------------------------------------------ | :-------------- | :--------------------------------------------------------------------------- |
| Delta inside an existing tree, component, or flow | ` ```diff `     | Prefix added lines with `+` and removed lines with `-` with minimal context. |
| New file layout or broad module responsibility    | ` ```text `     | Shallow file tree with short `#` responsibility comments.                    |
| New UI hierarchy or runtime call path             | ` ```text `     | Component tree (with file or package boundaries), call tree, or pseudocode.  |

Example `## Summary`:

````markdown
## Summary

Migrate the workflow helper scripts from TypeScript to zero-dependency Python 3 behind `justfile` and `workflow.config.json`, remove redundant script wrappers in favor of CI step timeouts, and streamline contributor docs.

```diff
- package.json (workflow script entrypoints)
+ justfile (pinned via mise.toml)
+ workflow.config.json (repo-specific setup and PR rules)
  scripts/workflow/
-   {issue-helper,pull-request}/*.ts
+   {issue-helper,pull-request}/*.py
```

Closes #233
````

## Evidence

Keep `## Evidence` strictly to **Before** and **After** bullets with no extra subheadings:

```markdown
## Evidence

- **Before:** <what happened, failed, or was missing before this change>
- **After:** <matching observable behavior or outcome after this change>
```

- **Behavioral deltas only.** Omit routine CI checks (`lint`, `format`, `typecheck`, `test:coverage`, `verify:diff-coverage`, and `Dependency Audit & Review`).
- **CLI runtime checks when relevant.** When changing CLI commands or formatters, include cold-start timing (`< 100ms` per [CLI tool standards](../../../../docs/coding-standards/cli.md#performance-and-programmatic-cli-seams)), `NO_COLOR=1`, and non-TTY `stdout`/`stderr` separation proof.

## Merge danger

- **Door.** `two-way` if cheap to revert cleanly; `one-way` for destructive or hard-to-reverse changes (migrations, removed public APIs, breaking wire contracts) with rationale.
- **Blast radius.** Concrete scope of impact (affected consumers, layout shift, CLI flags, or CI workflows).
