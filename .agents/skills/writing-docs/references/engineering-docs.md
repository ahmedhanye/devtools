# Engineering Docs authoring guide

Rules for contributor-facing **Engineering Docs** across `docs/**`, package and app READMEs, and root `*.md` files (`README.md`, `ARCHITECTURE.md`, `CODE_OF_CONDUCT.md`, `CODING_STANDARDS.md`, `CONTRIBUTING.md`, `GLOSSARY.md`, `REVIEW.md`, `SECURITY.md`, and `TESTING.md`).

Apply [`/unslop`](../../unslop/SKILL.md) to all Engineering Docs prose (sentence-case headings, no em dashes or en dashes, plain active voice). For Architecture Decision Records (`docs/adr/`) and the domain glossary (`GLOSSARY.md`), read and follow [`domain-modeling`](../../domain-modeling/SKILL.md) and obtain explicit maintainer confirmation before authoring or editing any ADR.

## Contributor prose and ownership

- **Write human-first engineering prose.** Author root `*.md`, `docs/**`, and READMEs uniformly so humans and coding agents follow the exact same procedures. Omit agent-harness mechanics (`subagent`, `coordinator`, `prompt`, `token`, `turn`, "run in another session", `.scratch/`) and agent execution-control directives (`halt`, `stop and report`, `mark the task blocked/complete`, `ask the user for confirmation`) from project documentation; state the engineering requirement in docs and keep orchestration rules in `.agents/`. Ordinary technical terms (such as `daemon stop` or `coverage report`) remain unaffected.
- **Maintain clear folder ownership.** Keep Engineering Docs focused on repository-specific contracts, exceptions, and adopted third-party tool workflows rather than general textbook explanations:
  - Architecture docs own topology, data flow, and lifecycles (_how it works_).
  - Coding standards own authoring rules and checklists (_how to write it_).
  - Testing and contributing docs own verification and workflow procedures.
- **Point to code and live configs instead of copying them.** Reference repository-relative paths (`path/to/file.ext#L10-L25`) and exported symbol names (`ClassName.method`) instead of pasting full files or functions. Link directly to live config files and scripts for compiler flags, linter rules, or exemption lists instead of duplicating them in prose. Keep inline snippets to short 5 to 12 line syntax or pattern skeletons.

## Structure and hub hygiene

- **Keep root indexes thin.** Root `*.md` files act as hub-and-spoke maps: a short overview, core invariants, and a `When to read` routing table pointing to topic guides under `docs/**` so readers open only the single file they need.
- **Front-load answers and keep bullets scannable.** Place decision tables, commands, and hard constraints before background rationale. Break multi-sentence walls of text into short, single-idea bullets or compact tables.
- **Co-locate and split cleanly.** Group a contract's definition, rules, and edge cases under one concrete, searchable heading (for example, `## Loopback security boundary` instead of `## Security`). Split a guide only when it serves distinct workflows or grows dense past ~150 lines; place shared rules in a parent guide and branch-specific procedures in sibling files under a matching subfolder.
- **Leave zero orphan documents.** Every file under `docs/**` must be reachable via local links from a root `*.md` hub or parent guide. When creating, renaming, splitting, merging, or deleting any file, update every incoming link and `#heading` anchor across root `*.md`, `docs/**`, and package or app READMEs.
