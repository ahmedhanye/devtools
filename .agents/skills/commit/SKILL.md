---
name: commit
description: Stage and commit changes following repository conventions. Use when explicitly asked to stage or commit changes.
---

Inspect all staged, unstaged, and untracked changes in parallel, and commit them sequentially as coherent logical units without asking for confirmation. Never bypass git hooks (`--no-verify`) or revert user changes to pass a check.

Header format (enforced by [`commitlint.config.mjs`](../../../commitlint.config.mjs)): `<type>[optional (<scope>)][optional !]: <imperative description>`

| Type             | Release bump    | Use for                                                                           |
| :--------------- | :-------------- | :-------------------------------------------------------------------------------- |
| `feat`           | Minor (`0.X.0`) | New **user-facing runtime** capability (not internal scaffolding).                |
| `fix`            | Patch (`0.0.X`) | **User-facing runtime** bug fix or security patch (`fix(deps)`).                  |
| `perf`, `revert` | Patch (`0.0.X`) | Runtime performance improvement or revert of a previous runtime commit.           |
| `ci`             | No              | Workflows, composite actions, Dependabot, `.coderabbit.yaml` (not `chore(ci)`).   |
| `chore`, `build` | No              | Maintenance, routine `chore(deps)` bumps, scripts, config, or build changes.      |
| `docs`, `style`  | No              | Docs, ADRs, glossaries, `.agents/`, formatting, or cosmetic edits.                |
| `refactor`       | No              | Internal restructuring with no bug fix or new feature.                            |
| `test`           | No              | Standalone test work only (missing coverage, flaky fixes, test helper refactors). |

- **Scopes.** Use `api`, `cli`, `frontend`, `browser`, `core`, `db`, `lighthouse`, `site`, `deps`, `scripts`, or `agents` (avoid `ui`, `web`, `lh`). Omit scope for cross-cutting or root work.
- **Release safety.** Release Please skips a commit only when every file falls under `.agents`, `.github`, `docs`, `scripts`, or `site`. Reserve `feat:`, `fix:`, `perf:`, and `revert:` strictly for user-facing runtime changes, especially when touching `package.json` or `bun.lock`.
- **Length caps.** Local commits cap at **72 chars**. PR titles must leave room for ` (#NNN)` on `main` (`65` chars through `#999`, `64` for `#1000-#9999`, `63` for `#10000-#99999`); `dependabot[bot]` is exempt from length only.
- **Breaking changes.** Put `!:` in the header or PR title (e.g., `feat(cli)!: remove legacy --output flag`), not only in body footers; see [releases](../../../docs/architecture/releases.md#release-please-version-triggers) for `"bump-minor-pre-major"` behavior.
- **Coherent units.** Stage production code, matching tests, contract updates, and coupled manifest/lockfile changes together. Split unrelated work by path; never run `git add .` or `git commit -a`.
- **Commit bodies.** Add a 1 to 3 sentence body (wrapped ~72 chars; max 100 without URLs) only when the why or trade-off is not obvious from the header or diff.
