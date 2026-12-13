# Authoring guidelines

Detailed pruning, portability, and style checklists for `writing-for-agents`.

## Pruning

- **Size target.** Keep root `AGENTS.md` under 150 lines (30 to 50 lines for small repositories). Target 30 to 80 lines for focused skills, with 500 lines as a hard ceiling for multi-step workflows. Apply the deletion test to every line and keep only lines whose removal would cause a mistake.
- **Single-concern scope.** Keep each skill or rule focused on its own domain, leaving git, pull request, ticketing, and unrelated workflows to their dedicated skills.
- **Single source of truth.** State each rule once at the boundary where it applies. Link any skill, rule, or document at most once per file using relative sibling links (`../<skill>/SKILL.md`), keeping link display text free of `.agents/skills/`.
- **Live sources of truth.** Rely on project manifests, task scripts, directory layouts, config files, and CLI `--help` output directly. Document only unwritten conventions, trade-offs, and non-obvious constraints.
- **File pointers over code copies.** Point to canonical docs, skill-relative files, or `.agents/` paths instead of copying code snippets into instructions.
- **Active maintenance.** Remove instructions the model already follows by default and references to obsolete files or workflows.
- **Repository-relative paths.** Reference tracked files with repository-relative paths, keeping absolute machine paths and `file://` URIs out of `.agents/` documents.
- **Agent-agnostic instructions.** Write instructions to work across any coding agent platform, naming abstract capabilities (such as delegating a subagent or writing a session artifact) instead of platform-specific tool names.

## Vendor skills

Treat skills listed in `skills-lock.json` as read-only until the user asks to modify them or confirms detaching them by removing their entry from `skills-lock.json` first.

## Repository-agnostic skills

Write skills to work unchanged in any repository using standard root hub docs, `.github/` templates, and `.scratch/`. Keep project-specific paths, workspace names, and toolchain commands in root docs, `AGENTS.md`, or optional scoped rules.

- **Skill boundary.** Keep human-first repository docs as the single source of truth for repository-specific policies. Author workflow skills for portable agent orchestration and methodology skills for general engineering craft.
- **Allowed direct references.** Link only standard root hub docs (`README.md`, `ARCHITECTURE.md`, `CODING_STANDARDS.md`, `CONTRIBUTING.md`, `GLOSSARY.md`, `REVIEW.md`, `TESTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`), `.github/` templates and workflows, `.agents/` configuration, skill-local `references/` and `scripts/`, and `.scratch/`. Leave nested `docs/` subpaths exclusively to `writing-docs` and `writing-for-agents`.
- **Required doc navigation line.** Open every doc-reading skill with a plain line naming only its strictly required root docs, for example `Read \`CONTRIBUTING.md\` and \`REVIEW.md\` before acting.`.
- **Runtime discovery over hardcoded layout.** Discover directory layouts, internal package names, concrete artifact filenames, and task script names from root docs, project manifests, and `git` at runtime. Use illustrative prose examples only when every operational step adapts to the active repository.
