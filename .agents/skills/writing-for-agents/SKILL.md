---
name: writing-for-agents
description: Write and maintain agent instructions, rules, and skills. Use when creating, editing, or reviewing AGENTS.md, .agents/skills/, or optional .agents/rules/.
---

- **Tier placement.**
  - Put repository-specific policies in human repo docs (`CODING_STANDARDS.md`, `REVIEW.md`, `TESTING.md`, etc.) and link them instead of copying. Keep agent-specific git, PR, and issue workflows in portable skills that discover repo-specific rules from root docs, configs, and `just` workflow helpers at runtime.
  - **Tier 1 (always loaded):** Keep `AGENTS.md` to universal execution boundaries and high-signal pointers, and model-invoked skill `description` fields to concise routing triggers (60 to 100 tokens).
  - **Tier 2 (loaded on demand):** Put task-scoped workflows and single-skill lifecycle rules in `SKILL.md`, and keep optional `.agents/rules/*.md` to cross-cutting or path-scoped invariants. Match degrees of freedom to fragility: prose for judgment, compact templates for repeatable reports, deterministic scripts in `scripts/` for brittle checks.
  - **Tier 3 (deferred):** Move conditional branches, worker playbooks, and heavy schemas into `references/*.md`, and executable helpers into `scripts/`.
- **Skill format.** If creating, editing, or reviewing a skill, read [`references/skill-format.md`](references/skill-format.md) first.
- **Deletion test and budgets.** Keep only lines whose removal would cause a mistake.
  - Root `AGENTS.md`: under 60 lines (~3 to 5 KB of scannable single-idea bullets; avoid 400+ char multi-clause bullets) and ~150 to 200 total active clauses.
  - Skills: `Workflow` skills 30 to 80 lines (500-line ceiling); `Directive` skills <=15 lines for single-action commands and <=40 lines for standards.
- **Single concern and single source of truth.**
  - Keep each file focused on one domain, state each rule once at its boundary, and link any skill, rule, or doc at most once per file via relative sibling links (`../<skill>/SKILL.md`, display text free of `.agents/skills/`).
  - Caller skills may keep a concise inline boundary ban when omitting it before reading the callee caused regressions.
  - Omit child-side `Nested invocation` sections and `"on direct user invocation"` delivery guards; state any step or delivery override inline at the caller.
- **Live sources and pointers.** Rely on manifests, scripts, configs, and CLI `--help` directly; point to canonical docs or skill-relative paths instead of copying code snippets, and prune obsolete or default-followed rules.
- **Prose and framing.**
  - Apply [unslop](../unslop/SKILL.md) to all prose; frame rules positively, pair hard safety bans with the positive action to take, state real stop conditions (`exit 0`, approval pause, read-only boundary) inline, and reuse compact domain terms (`tight`, `red`).
  - State a default once and name only the narrow exception condition instead of repeating the default or listing every non-matching case.
  - Keep skill steps directly readable by splitting multi-branch conditions instead of packing several branches or failure modes into one compressed sentence.
- **Portability.** Keep instructions agent-agnostic (name abstract capabilities rather than platform-specific tool names, slash commands, model names, reasoning-effort tiers, or user-controlled session settings) and use repository-relative paths (no absolute machine paths or `file://` URIs in `.agents/`).
