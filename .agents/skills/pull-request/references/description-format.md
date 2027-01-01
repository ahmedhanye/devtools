# Pull request description format

Format PR descriptions using canonical terms from [`GLOSSARY.md`](../../../../GLOSSARY.md) and apply [unslop](../../unslop/SKILL.md) to all prose. Describe only the net final state, never intermediate edits or reverted attempts. Keep bodies strictly to `## Summary`, `## Evidence`, and `## Merge Danger` with no extra top-level headings and no collapsed technical appendix (GitHub Files and review bots provide file walkthroughs).

## Summary

Write for a reviewer deciding whether to accept or investigate without reading code. Lead with 1 short plain-language paragraph stating the problem solved and end-to-end outcome for users, operators, or workflows, add concise plain-language outcome bullets only when spanning multiple distinct areas, and end with `Closes #<issue>` (or `Part of #<issue>` on intermediate stack layers). Omit function additions or removals, helper extractions, internal symbols, file paths, `diff` or `text` file blocks, file trees, call trees, package or framework API migrations, Mermaid diagrams, and trailing changelogs. Reserve backticked names strictly for public user-facing contracts such as CLI flags, commands, config keys, URLs, or error messages.

Example `## Summary`:

```markdown
## Summary

HTTP server and CLI runs previously parsed environment variables differently, so configuration errors showed up inconsistently across entry points. Both now share one configuration check and reject invalid settings with the same error message at startup.

Closes #123
```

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
