# Skill format

Skill-specific rules for [`writing-for-agents`](../SKILL.md), covering `SKILL.md` frontmatter, archetypes, invocation modes, `agents/openai.yaml`, `references/` layout, bundled scripts, vendor boundaries, and repository-agnostic portability.

## Frontmatter requirements

Every `.agents/skills/<name>/SKILL.md` must start with a YAML frontmatter block delimited by `---`.

- **`name`.** Required string matching the `<name>` directory name for all repository and custom skills.
- **`description`.** Required string (1 to 1,024 characters; check the repository's doc linter for stricter minimums). Follow context-pointer rules (`<What it does>. Use when <distinct trigger branches>.`) for model-invoked skills, and quote any description containing a colon.
- **`disable-model-invocation`.** Optional boolean (outside core Agent Skills spec) hiding the skill's trigger description from model context on supporting platforms.
- **`argument-hint`.** Optional string displaying expected parameter placeholders in `/` command autocomplete menus, such as `"[issue-number]"`.
- **Optional spec fields.** `license`, `compatibility`, `metadata`, and `allowed-tools` are core Agent Skills specification fields.

## Archetypes

Every non-vendor skill uses one of two archetypes:

- **`Workflow`.** Starts directly after frontmatter with `## Workflow` (numbered sequential steps) and optional `## Notes` (cross-cutting guardrails, `Nested invocation` overrides, and conditional references; omit when empty). Do not add an H1 title or opening summary that repeats `description`. Reads required repository guides just in time inside the step, branch, or worker that needs them. Keep H1 titles in `references/*.md` only.
- **`Directive`.** Starts directly after frontmatter with actionable prose or bullets for single-action commands, standards, or contracts without restating `description` and without forced `## Workflow` or `## Notes` headings (use optional topic `##` headings only when grouping genuinely helps). Keep H1 titles in `references/*.md` only.

## Invocation modes and `agents/openai.yaml`

- **Model-invoked skills.** Omit `disable-model-invocation`. Both agent and user can invoke the skill. Write `description` with `<What it does>. Use when <distinct trigger branches>.`.
- **User-invoked skills.** Set `disable-model-invocation: true`. Only the user typing `/<name>` triggers it. Write a concise one-sentence `description` without `Use when...` branches.
- **`agents/openai.yaml` parity.** Every non-vendor skill includes `agents/openai.yaml` with `interface.display_name` and `interface.short_description`. Set `policy.allow_implicit_invocation: false` if and only if `disable-model-invocation: true` is set in `SKILL.md`.
- **Shared reference.** Two user-invoked skills cannot auto-invoke each other by model selection, but any skill may link directly to a sibling `SKILL.md` (or a shared model-invoked skill) to compose its workflow or rules.

## Supporting files in `references/`

Move worker-only playbooks, conditional branches, nested-skipped templates, and >5-line report schemas into `references/` (never as root sibling `.md` files). Keep 1 to 3 line deltas inline, and reuse repeated internal steps via intra-file step references.

- **Conditional references.** State only when to read the file (`<Condition>: references/x.md` or `If doing X, read references/x.md`) without restating its contents.
- **Worker playbooks.** Pass via a short (2 to 4 line) ` ```text ` prompt block instructing the worker to read `.agents/skills/<name>/references/<file>.md` with `<placeholders>`.

## Shared contracts

- Link sibling skills and shared contracts (such as [human-report](../../human-report/SKILL.md) or [agent-notes](../../agent-notes/SKILL.md)) directly without restating what they do; state only the calling skill's target filename or path, unique sections or fields, and any load-bearing override or wiring cue. Shared coordinator and worker orchestration rules live in `.agents/rules/orchestration.md`, so skills do not link or restate them.
- Reserve "return X" contracts for worker boundaries (such as path-only returns in `.agents/rules/orchestration.md`). Inline nested skills run in the same agent context, so `Nested invocation` notes should only state which user-facing prompts or final delivery steps to skip (and any non-delivery work to keep).

## Bundled scripts in `scripts/`

Place deterministic validation, lookup, or transformation logic in `.agents/skills/<name>/scripts/` so agents run CLIs without loading script source into context.

- **Executable permissions.** Include a portable shebang such as `#!/usr/bin/env bash` and `chmod +x`.
- **Non-interactive CLI.** Accept explicit flags or arguments and exit `0` on success or non-zero with actionable errors.
- **Documented invocation.** Show the exact command line and expected exit code inside `SKILL.md` (or `references/` when only needed in one branch).

## Vendor skills

Treat skills listed in `skills-lock.json` as read-only until the user asks to modify them or confirms detaching them by removing their entry from `skills-lock.json` first.

## Repository-agnostic skills

Write skills to work unchanged in any repository using standard root hub docs, `.github/` templates, and `.scratch/`. Keep project-specific paths, workspace names, and toolchain commands in root docs, `AGENTS.md`, or optional scoped rules.

- **Skill boundary.** Keep human-first repository docs as the single source of truth for repository-specific policies. Author workflow skills for portable agent orchestration and methodology skills for general engineering craft.
- **Allowed direct references.** Link only standard root hub docs (`README.md`, `ARCHITECTURE.md`, `CODING_STANDARDS.md`, `CONTRIBUTING.md`, `GLOSSARY.md`, `REVIEW.md`, `TESTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`), `.github/` templates and workflows, `.agents/` configuration, skill-local `references/` and `scripts/`, and `.scratch/`. Leave nested `docs/` subpaths exclusively to `writing-docs` and `writing-for-agents`.
- **Just-in-time doc reads.** Load strictly required root docs inside the step, conditional branch, or worker playbook that uses them rather than eagerly at the top of `SKILL.md`.
- **Runtime discovery over hardcoded layout.** Discover directory layouts, internal package names, concrete artifact filenames, and task script names from root docs, project manifests, and `git` at runtime. Use illustrative prose examples only when every operational step adapts to the active repository.
