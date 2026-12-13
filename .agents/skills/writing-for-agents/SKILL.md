---
name: writing-for-agents
description: Write and maintain agent instructions, rules, and skills. Use when creating, editing, or reviewing AGENTS.md, .agents/skills/, or optional repository scoped rules if present.
---

# Writing for agents

Reference and workflow for authoring `AGENTS.md`, `.agents/skills/<name>/SKILL.md`, linked reference files, and optional scoped rules.

Apply [unslop](../unslop/SKILL.md) to all prose. Read [`SKILL-FORMAT.md`](SKILL-FORMAT.md) for frontmatter, invocation modes, artifact contracts, `agents/openai.yaml`, and bundled scripts. Read [`references/authoring-guidelines.md`](references/authoring-guidelines.md) when pruning, checking vendor-skill boundaries, or auditing repository-agnostic portability.

## Budgets and three-tier progressive disclosure

Every instruction spends either **context load** (always-loaded text in `AGENTS.md`, active rule headers, and model-invoked skill `description` fields; keep active rules around 150 to 200 total instructions for reliable adherence) or **cognitive load** (user-invoked skills that stay hidden until the human recalls them).

Place each instruction on the lowest tier that still triggers reliably:

1. **Tier 1, always-loaded root and routing metadata.** Restrict `AGENTS.md` to universal execution boundaries and high-signal context pointers. Model-invoked `SKILL.md` frontmatter costs roughly 60 to 100 tokens per skill.
2. **Tier 2, conditionally loaded rules and skill bodies.**
   - **Scoped rules (optional, when a repository uses `.agents/rules/`).** Move domain, package, or file-specific rules into `.agents/rules/*.md` gated by YAML frontmatter matching the repository's agent-governance linter (discovered from project config or manifests).
   - **Skill bodies in `.agents/skills/<name>/SKILL.md`.** Loaded on demand, holding ordered **steps** and core **reference** needed on every run.
3. **Tier 3, disclosed references and executable scripts.** Move branch-specific reference into `references/*.md` or sibling `*.md` behind a pointer, and deterministic checks or parsers into `scripts/` so agents run CLIs without loading script source code.

Group each concept's definition, rules, and edge cases under one heading so reading that section loads the complete contract.

## Context pointers

A **context pointer** is an always-loaded line that names an out-of-context file and states when to read it. Sharpen pointer wording before inlining target material.

- **Front-load trigger terms.** Format model-invoked descriptions as `<What it does>. Use when <distinct trigger branches>.` with one trigger phrase per branch.
- **Keep pointers concise.** State what the target file covers and when to load it, leaving implementation steps inside the target file.
- **Point only to on-demand files.** Reserve pointers in `AGENTS.md` and scoped rules for files that are not already auto-loaded (authorization clauses that name workflow skills are exempt).

## Steps, leading words, and positive framing

- **Inline stop conditions.** State real stop conditions (such as an exit-`0` CLI gate, user approval pause, or read-only boundary) inline in the step sentence. Split sequences across a subagent or handoff boundary when later steps pull attention forward prematurely.
- **Shared contracts.** Delegate `.scratch/` note formatting, human-facing session artifacts, and deterministic script specs via `SKILL-FORMAT.md`.
- **Leading words.** Reuse compact domain terms from pretraining to anchor behavior (such as _tight_ instead of "fast, deterministic, low-overhead", and _red_ instead of "a test that fails on the bug").
- **Positive framing.** State the target behavior directly, reserving negative rules for hard safety boundaries paired with the positive action to take.

## Verification

Discover and run the repository's agent-governance check and Markdown formatter from project manifests, and confirm every check exits `0` on all modified files.
