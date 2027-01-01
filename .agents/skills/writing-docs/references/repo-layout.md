# Engineering Docs repository layout

Portable hub-and-spoke blueprint for organizing Engineering Docs in a new or restructured repository.

## Standard root hubs

Create root hubs only for areas that exist in the repository:

| Root file             | Owns                                                                                               |
| :-------------------- | :------------------------------------------------------------------------------------------------- |
| `README.md`           | Project overview, workspace map, quick start, and links to root Engineering Docs.                  |
| `ARCHITECTURE.md`     | System topology, subsystem boundaries, component lifecycles, and ADR index.                        |
| `CODING_STANDARDS.md` | Language rules, package boundaries, API/CLI/UI conventions, and comment standards.                 |
| `TESTING.md`          | Test levels, test seams, fixtures, coverage gates, and test anti-patterns.                         |
| `REVIEW.md`           | Verification commands, Git hooks, failure rules, and baseline triage.                              |
| `CONTRIBUTING.md`     | Human contributor guide: local setup, workflow, branches, worktrees, and AI-assisted contributing. |
| `GLOSSARY.md`         | Canonical domain terms, avoided synonyms, and flagged ambiguities.                                 |
| `SECURITY.md`         | Vulnerability reporting policy and supported release lines.                                        |
| `CODE_OF_CONDUCT.md`  | Community participation and conduct expectations.                                                  |

## Nested `docs/` and workspace READMEs

- **Topic folders under `docs/`.** Place deep guides in `docs/architecture/`, `docs/coding-standards/`, `docs/testing/`, and `docs/adr/`.
- **Workspace READMEs.** Place workspace-specific setup, scripts, and authoring details in `<workspace>/README.md` and link it from root `README.md`.

## Bootstrapping rules

1. **Start thin.** Keep each root file as a short overview, a front-loaded `Read when` routing table, and minimal cross-cutting invariants.
2. **Split on growth.** Move details into `docs/<topic>/<guide>.md` when workflows diverge or a guide passes ~150 lines or ~8 KB of dense prose. Break dense wall-of-text bullets into scannable bullets or tables.
3. **Link every leaf.** Ensure every file under `docs/` is reachable from a root hub or parent guide so zero orphan documents exist.
