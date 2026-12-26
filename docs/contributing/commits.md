# Commits

Conventional Commit conventions, release safety, and staging rules for coherent logical commits. Syntax, length caps, flat scopes, and `#123` bans are enforced by [`commitlint.config.mjs`](../../commitlint.config.mjs).

```text
<type>[optional (<scope>)][optional !]: <imperative description>
```

## Commit types

| Type             | Triggers release | Use for                                                                                 |
| :--------------- | :--------------- | :-------------------------------------------------------------------------------------- |
| `feat`           | Minor (`0.X.0`)  | New **user-facing runtime** capability. Not internal scaffolding.                       |
| `fix`            | Patch (`0.0.X`)  | **User-facing runtime** bug fix or security dependency patch (`fix(deps)`).             |
| `perf`, `revert` | Patch (`0.0.X`)  | Runtime performance improvement or revert of a previous runtime commit.                 |
| `ci`             | No               | Workflows, composite actions, Dependabot, `.coderabbit.yaml` (prefer over `chore(ci)`). |
| `chore`, `build` | No               | Maintenance, routine `chore(deps)` bumps, scripts, config, or build changes.            |
| `docs`, `style`  | No               | Docs, ADRs, glossaries, `.agents/`, formatting, or cosmetic edits.                      |
| `refactor`       | No               | Internal restructuring with no bug fix or new feature.                                  |
| `test`           | No               | Standalone test work only (missing coverage, flaky fixes, test helper refactors).       |

## Canonical scopes and release safety

- **Workspace scopes.** Use `api`, `cli`, `frontend`, `browser`, `core`, `db`, `lighthouse`, `site`, `deps`, `scripts`, or `agents` (avoid `ui`, `web`, or `lh`). Omit scope for cross-cutting or root work.
- **Release safety (`exclude-paths`).** Release Please skips a commit only when every file falls under `.agents`, `.github`, `docs`, `scripts`, or `site`. Starting with `0.1.1+`, reserve `feat:`, `fix:`, `perf:`, and `revert:` strictly for **user-facing runtime changes**, especially when touching `package.json` or `bun.lock`.

## Clean commit subjects

- **PR title length cap.** Local commits cap at **72 chars**. PR titles must leave room for ` (#NNN)` on `main` (`72 - (" (#NNN)").length`: **65** through `#999`, **64** for `#1000` to `#9999`, **63** for `#10000` to `#99999`). `dependabot[bot]` is exempt from the length cap only.
- **Breaking changes.** Mark breaking runtime changes with `!:` directly in the header or PR title (e.g., `feat(cli)!: remove legacy --output flag`), not only in body footers. See [Releases and distribution](releases.md#release-please-version-triggers) for `"bump-minor-pre-major"` behavior.

## Coherent logical commits

- **Bundle code with matching tests.** Stage production code, its tests, contract updates, and coupled lockfile/manifest changes together so every commit stays buildable and revertible.
- **Split unrelated work by path.** Keep unrelated refactors, bug fixes, deps, or docs in separate commits; never stage blindly with `git add .` or `git commit -a`.
- **Omit self-explanatory bodies.** Add a 1 to 3 sentence body (wrapped ~72 chars; max 100 without URLs) only when the why or trade-off is not obvious from the header or diff.
