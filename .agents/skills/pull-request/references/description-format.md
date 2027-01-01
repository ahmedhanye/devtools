# Pull request description format

Format PR descriptions using canonical terms from [`GLOSSARY.md`](../../../../GLOSSARY.md) and apply [unslop](../../unslop/SKILL.md) to all prose. Describe only the net final state, never intermediate edits or reverted attempts. Keep bodies strictly to `## Summary`, `## Evidence`, and `## Merge Danger` with no extra top-level headings and no collapsed technical appendix (GitHub Files and review bots provide file walkthroughs).

## Summary visuals

Write `## Summary` as 1 short plain-language opening paragraph explaining the problem solved and end-to-end outcome, 1 compact `diff` or `text` fence, and `Closes #<issue>` (or `Part of #<issue>` on intermediate stack layers). Omit Mermaid diagrams and trailing bulleted changelogs:

| Change shape                                      | Preferred fence | What to show                                                                 |
| :------------------------------------------------ | :-------------- | :--------------------------------------------------------------------------- |
| Delta inside an existing tree, component, or flow | ` ```diff `     | Prefix added lines with `+` and removed lines with `-` with minimal context. |
| New file layout or broad module responsibility    | ` ```text `     | Shallow file tree with short `#` responsibility comments.                    |
| New UI hierarchy or runtime call path             | ` ```text `     | Component tree (with file or package boundaries), call tree, or pseudocode.  |

Example `## Summary`:

````markdown
## Summary

HTTP server and CLI runs previously parsed environment variables differently, so configuration errors showed up inconsistently across entry points. Both now share one configuration check and reject invalid settings with the same error message at startup.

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
- **Pure refactors and upgrades.** When user-visible behavior stays unchanged, state that explicitly and name the concrete operational or engineering payoff.
- **CLI runtime checks when relevant.** When changing CLI commands or formatters, verify cold-start latency against repository runtime or CLI standards, plus `NO_COLOR=1` and non-TTY `stdout`/`stderr` separation.

## Merge danger

- **Door.** `two-way` if cheap to revert cleanly; `one-way` for destructive or hard-to-reverse changes (migrations, removed public APIs, breaking wire contracts) with rationale.
- **Blast radius.** Concrete plain-language impact scope (affected users, operators, layout shift, CLI flags, or CI workflows).
- **Worth checking (optional).** Autonomous choices, non-obvious assumptions, or the specific area needing close review when present; omit on routine changes.
