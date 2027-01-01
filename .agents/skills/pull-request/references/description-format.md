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

Extract the shared config loader into a dedicated helper module so both the HTTP server and CLI reuse one validation path and drop duplicated parsing code.

```diff
- src/server/config.ts (inline env parsing)
- src/cli/config.ts (duplicate env parsing)
+ src/shared/load-config.ts (shared loader and schema check)
```

Closes #123
````

## Evidence

Keep `## Evidence` strictly to **Before** and **After** bullets with no extra subheadings:

```markdown
## Evidence

- **Before:** <what happened, failed, or was missing before this change>
- **After:** <matching observable behavior or outcome after this change>
```

- **Behavioral deltas only.** Omit routine CI checks (linting, formatting, typechecking, diff coverage, and dependency audits).
- **CLI runtime checks when relevant.** When changing CLI commands or formatters, verify cold-start latency against repository runtime or CLI standards, plus `NO_COLOR=1` and non-TTY `stdout`/`stderr` separation.

## Merge danger

- **Door.** `two-way` if cheap to revert cleanly; `one-way` for destructive or hard-to-reverse changes (migrations, removed public APIs, breaking wire contracts) with rationale.
- **Blast radius.** Concrete scope of impact (affected consumers, layout shift, CLI flags, or CI workflows).
