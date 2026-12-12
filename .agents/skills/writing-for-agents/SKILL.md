---
name: writing-for-agents
description: Write and maintain agent instructions, rules, and skills. Use when creating, editing, or reviewing AGENTS.md, .agents/skills/, or optional repository scoped rules if present.
---

# Writing for agents

Reference and workflow for authoring any document an agent reads in this repository, including `AGENTS.md`, `.agents/skills/<name>/SKILL.md`, linked reference files, and optional scoped rules if present.

Apply [unslop](../unslop/SKILL.md) to all prose for sentence-level clarity and formatting rules. When creating or editing a skill, also read [`SKILL-FORMAT.md`](SKILL-FORMAT.md) for frontmatter, invocation modes, optional `agents/openai.yaml`, and bundled scripts.

## Budgets and three-tier progressive disclosure

Every instruction spends one of two budgets:

- **Context load.** Always-loaded text in `AGENTS.md`, active rule headers, and model-invoked skill `description` fields consumes tokens and attention on every turn. Frontier models reliably follow roughly 150 to 200 instructions across the active context window before adherence drops.
- **Cognitive load.** User-invoked skills avoid loading trigger descriptions in supporting platforms until called, but require the human to remember when to invoke them.

Place each instruction on the lowest tier of the `.agents/` hierarchy that still triggers reliably when needed:

1. **Tier 1, always-loaded root and routing metadata.** Restrict `AGENTS.md` to universal execution boundaries and high-signal context pointers that apply to every task. Model-invoked `SKILL.md` frontmatter (`name` and `description`) costs roughly 60 to 100 tokens per skill.
2. **Tier 2, conditionally loaded rules and skill bodies.**
   - **Scoped rules (optional, when a repository uses `.agents/rules/`).** Move domain, package, or file-specific rules out of `AGENTS.md` into `.agents/rules/*.md` gated by YAML frontmatter. This repository's lint convention requires a single glob string `trigger` such as `"{README.md,CONTRIBUTING.md}"` (never a YAML array) and a `description` of at least 10 characters; other platforms use different rule schemas.
   - **Skill bodies in `.agents/skills/<name>/SKILL.md`.** Loaded on demand when triggered, holding ordered **steps** and core **reference** needed by every run of the skill.
3. **Tier 3, disclosed references and executable scripts.** Push branch-specific reference into supporting Markdown files (sibling `*.md` or `references/*.md`) behind a pointer. Move deterministic validation, parsing, or lookup logic into executable scripts under `scripts/` so the agent runs the CLI without loading script source code into context.

**Co-location.** Group a concept's definition, rules, and edge cases under one heading so reading that section loads the complete contract.

## Context pointers

A **context pointer** is an always-loaded line that names an out-of-context file and states when to read it, such as a model-invoked skill `description`, a rule `description`, or a pointer to a repository document (`TESTING.md`, `ARCHITECTURE.md`). When an agent misses a document, sharpen the pointer wording before inlining the target material.

- **Front-load trigger terms.** Format descriptions as `<What it does>. Use when <distinct trigger branches>.` so the primary action and domain nouns appear in the first clause.
- **Keep one trigger per branch.** Collapse synonyms that describe the same scenario into one trigger phrase.
- **Omit body details.** State what the target file covers and when to load it, leaving implementation steps to the target file.
- **No duplicate pointers for auto-loaded files.** Never add pointers to model-invoked skills, rules, or `AGENTS.md` inside `AGENTS.md` or scoped rules.

## Steps and sequence splitting

Do not add `Completion criterion:` lines to skills. State real stop conditions, such as an exit-`0` CLI gate, a user approval pause, or a read-only boundary, inline in the step sentence when needed. If visible follow-up steps still pull attention forward, split the sequence across a subagent or handoff boundary so later steps stay out of context until the current step finishes. Skills that write `.scratch/` files or dispatch file-writing subagents link [agent-notes](../agent-notes/SKILL.md) instead of restating write-capable dispatch, compact formatting, or path-only return rules.

## Leading words, positive framing, and structural encoding

- **Leading words.** Reuse compact domain terms from pretraining to anchor behavior across prompts, pointers, and steps without repeating definitions. Replace "fast, deterministic, low-overhead" with _tight_, and replace "a test that fails on the bug" with _red_.
- **Positive instructions.** State the target behavior directly rather than naming forbidden behavior, because prohibitions activate the banned pattern in context. Reserve negative rules for hard safety boundaries and pair each prohibition with the positive action to take.
- **Encode lessons in scripts.** Encode recurring deterministic checks in an executable script under `<skill>/scripts/` or a repository lint check rather than adding prose warnings. Follow [`SKILL-FORMAT.md`](SKILL-FORMAT.md) for bundled script requirements.

## Pruning

- **Size target.** Keep root `AGENTS.md` under 150 lines, or 30 to 50 lines for small repositories. Target 30 to 80 lines for focused skills, with 500 lines as a hard ceiling for complex multi-step workflows. Apply the deletion test to every line and delete any line whose removal would not cause a mistake.
- **Single-concern scope.** Restrict each skill or rule to its own domain. Never include git, pull request, ticketing, or unrelated workflow instructions inside a domain skill.
- **Single source of truth.** State each rule once at the boundary where it applies. Reference any skill, rule, or document at most once per file without repeating the link across sections or copying its rules into the body. Use relative sibling links (`../<skill>/SKILL.md`) for cross-skill references and never hardcode `.agents/skills/` in link display text. Skills that write human-facing session artifacts link [human-report](../human-report/SKILL.md) and state only their canonical filename and unique sections instead of repeating GFM, Mermaid, or chat-recap rules.
- **No environment caching.** Project manifests, task scripts, directory layouts, config files, and CLI `--help` output are live sources of truth. Document only unwritten conventions, architectural trade-offs, and non-obvious constraints that the agent cannot inspect directly.
- **File pointers over code copies.** Point to canonical docs, skill-relative files, or `.agents/` paths instead of pasting codebase snippets into instructions where they go stale.
- **No-op and stale line removal.** Delete instructions that the model already obeys by default or that reference obsolete files and workflows.
- **Repository-relative paths.** Reference tracked files with repository-relative paths. Never commit absolute filesystem paths or `file://` URIs in `.agents/` documents.
- **Agent-agnostic instructions.** Author instructions to work across any coding agent platform. Do not hardcode platform-specific tool names such as `invoke_subagent`, `write_file`, `ArtifactMetadata`, or `Call the Skill tool`. Keep session artifacts native to the platform.

## Vendor skills

- Never modify, rename, or delete a skill listed in `skills-lock.json` until the user asks or confirms detaching it by removing its entry from `skills-lock.json` first.

## Repository-agnostic skills

Author skills to work unchanged in any repository that follows the same root documentation structure, `.github/` templates, and `.scratch/`. Keep project-specific paths, workspace names, and toolchain commands in root docs, `AGENTS.md`, or `.agents/rules/*.md`.

- **Skill boundary.** Keep human-first repository docs as the single source of truth for repository-specific engineering, architecture, testing, and contribution policies. Author workflow skills strictly for agent orchestration without duplicating repo policy, and author methodology skills for portable general engineering craft without hardcoding repo-specific paths, workspaces, or script names.
- **Root hub docs only.** Skills may directly reference only standard root hub docs (`README.md`, `ARCHITECTURE.md`, `CODING_STANDARDS.md`, `CONTRIBUTING.md`, `GLOSSARY.md`, `REVIEW.md`, `TESTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`), `.github/` templates and workflows, `.agents/` configuration, skill-local `references/` and `scripts/`, and `.scratch/`. Never reference `docs/` or nested doc subpaths in any skill except `writing-docs` and `writing-for-agents`.
- **Required doc navigation line.** Open every doc-reading skill with a plain line listing only its strictly required root docs, assuming the adopting repository provides them and `AGENTS.md` handles following linked guides, for example `Read \`CONTRIBUTING.md\` and \`REVIEW.md\` before acting.`.
- **Ban executable codebase assumptions.** Never hardcode repository layout directories such as `apps/`, `packages/`, `site/`, `src/`, or root `scripts/`, internal module or package names, concrete repository artifacts such as actual ADR filenames, or repo-specific task script names inside shell filters, search scopes, or analysis logic unless the skill targets that specific ecosystem.
- **Discover structure and checks at runtime.** Inspect root docs, project manifests, and `git` to learn the repository's directory layout, language stack, and verification commands. Illustrative prose examples and general workstation CLI runtimes for bundled scripts remain acceptable when every operational step adapts to the active repository.

## Verification

Before finishing any `.agents/` edit, apply the unslop rules, discover and run the repository's agent-governance check and Markdown formatter from project manifests, and confirm every check exits `0` on all modified files.
