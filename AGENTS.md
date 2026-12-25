## Context

- **Documentation.** Read the relevant guide and its linked guides before acting: `TESTING.md` for tests, `CODING_STANDARDS.md` for code and APIs, `REVIEW.md` for verification and diffs, `ARCHITECTURE.md` for system design, and `CONTRIBUTING.md` for git, issue, and PR workflows.
- **Domain vocabulary and ADRs.** Check `GLOSSARY.md` for canonical naming and `docs/adr/` (indexed in `ARCHITECTURE.md`) for settled architectural decisions.
- **Effect v4 docs.** Read the installed package docs under `packages/core/node_modules/effect/` (`AGENTS.md`, `ai-docs/`, `src/`).
- **Verify premises.** Treat unverified claims and proposed approaches as working hypotheses. Check them against code and docs (or delegate code checks when an active workflow uses workers), call out flawed premises or simpler alternatives directly, and proceed when reasoning holds.

## Execution boundaries

- **Non-interactive CLIs.** Pass non-interactive flags (`--yes`, `-y`, `--no-interactive`, `--short`), use `--json` only when supported by the command's `--help` (`gh pr view` and `gh pr edit` require explicit `--json` or `just pr update` on `gh 2.46.0`), set `PAGER=cat` (or `git --no-pager <subcmd>`), and avoid TTY waits.
- **Timeouts and async probes.** Wrap inline scripts, server probes, and network CLIs in explicit timeouts, placing env vars before `timeout` (`PAGER=cat timeout 20s <cmd>`, `curl --max-time`). Use `fetch` or async child spawns instead of sync child processes against an in-process server on the same event loop.
- **Search and log hygiene.** Pass `--max-columns` or exclude `*.map` when searching dependency dirs. Avoid re-reading unchanged files, filter verbose command output, and read saved log files instead of re-running commands when output is truncated.
- **Path portability.** Use repo-relative paths in tracked files, docs, commits, and symbol refs. Reserve absolute machine paths and `file://` URIs for chat, session artifacts, and `.scratch/` notes.
- **Temp files.** Write to `.scratch/` only when designated. Keep ad-hoc scripts in the session scratch directory or inline without leaving untracked repo files.
- **Orchestration rules.** Read `.agents/rules/orchestration.md` before running skills or delegating workers if your runtime does not auto-load `.agents/rules/`.
- **Secrets.** Never commit credentials. Store runtime secrets in gitignored `.env` files, and use scanner ignore directives per `CODING_STANDARDS.md` on fake test fixtures.
- **Git and GitHub writes.** Keep `git` and `gh` read-only during ordinary code or doc work. Require an explicit request, an invoked workflow that authorizes them, or confirmation before writes, and ask before destructive or protection-altering actions (`git reset --hard`, `git push --force`, branch deletion, ruleset edits).
- **Package manager.** Use `bun` and `bunx` for installs and scripts. Run workspace-scoped probes via `bun --cwd <workspace> -e ...` (or from the workspace directory) rather than root `bun -e`, and search isolated deps under `node_modules/.bun/`.
- **Verification gate.** Run canonical verification per `REVIEW.md` to exit `0` before reporting any code, config, or workflow change complete; report any non-zero exit as blocked.
