## Context

- **Selective doc routing.** Use root hub indexes (`ARCHITECTURE.md`, `CODING_STANDARDS.md`, `TESTING.md`, `REVIEW.md`, `CONTRIBUTING.md`) to open only the topic guide(s) or sections matching the active task. Never preload unrelated hubs or linked guides.
- **Vocabulary and ADRs.** Open `GLOSSARY.md` only when naming or updating domain terms, and open only the `docs/adr/` files covering the active area (indexed in `ARCHITECTURE.md`).
- **Effect v4 docs.** Read installed package docs under `packages/core/node_modules/effect/` (`AGENTS.md`, `ai-docs/`, `src/`).
- **Verify premises.** Treat unverified claims and proposed approaches as hypotheses. Check them against live code and docs (or delegate checks when using workers), flag flawed premises or simpler alternatives directly, and proceed when reasoning holds.

## Execution boundaries

- **Non-interactive CLIs.** Pass non-interactive flags (`--yes`, `-y`, `--no-interactive`, `--short`), check `--help` before using `--json` (`gh pr view` needs explicit `--json` on `gh 2.46.0`; `gh pr edit` has no `--json` option, so patch PR metadata via `just pr update`), set `PAGER=cat` (or `git --no-pager`), and avoid TTY waits.
- **Timeouts and async probes.** Wrap inline scripts, server probes, and network CLIs in timeouts with env vars before `timeout` (`PAGER=cat timeout 20s <cmd>`, `curl --max-time`). Use `fetch` or async spawns instead of sync subprocesses against an in-process server.
- **Search and log hygiene.** Exclude `*.map` or pass `--max-columns` when searching dependency dirs. Do not re-read unchanged files, filter verbose output, and read saved logs instead of re-running truncated commands.
- **Path portability.** Use repo-relative paths in tracked files, docs, commits, and symbol refs. Reserve absolute machine paths and `file://` URIs for chat, session artifacts, and `.scratch/` notes.
- **Temp files.** Write to `.scratch/` only when designated. Keep ad-hoc scripts in the session scratch directory or inline with no untracked repo files.
- **Orchestration rules.** Read `.agents/rules/orchestration.md` before running skills or delegating workers if your runtime does not auto-load `.agents/rules/`.
- **Secrets.** Never commit credentials. Keep runtime secrets in gitignored `.env` files, and annotate fake test fixtures per `CODING_STANDARDS.md`.
- **Git and GitHub writes.** Keep `git` and `gh` read-only during ordinary code or doc work unless explicitly requested or authorized by an invoked workflow. Ask before destructive or protection-altering actions (`git reset --hard`, `git push --force`, branch deletion, ruleset edits).
- **Package manager.** Use `bun` and `bunx`. Run workspace probes via `bun --cwd <workspace> -e ...` (not root `bun -e`) and search isolated deps under `node_modules/.bun/`.
- **Verification gate.** Run canonical verification per `REVIEW.md` to exit `0` before reporting code, config, or workflow changes complete; report non-zero exits as blocked.
