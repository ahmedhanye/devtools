## Context

- **Documentation.** Read the relevant guide and its linked guides before acting: `TESTING.md` for tests, `CODING_STANDARDS.md` for code and APIs, `REVIEW.md` for verification and diffs, `ARCHITECTURE.md` for system design, and `CONTRIBUTING.md` for git, issue, and PR workflows.
- **Domain vocabulary and ADRs.** Check `GLOSSARY.md` for canonical naming and `docs/adr/` (indexed in `ARCHITECTURE.md`) for settled architectural decisions.
- **Verify premises.** Treat unverified claims and proposed approaches as working hypotheses. Check them against code and docs, call out flawed premises or simpler alternatives directly, and proceed when reasoning holds.

## Execution boundaries

- **Non-interactive CLIs.** Pass non-interactive flags (`--yes`, `-y`, `--no-interactive`, `--short`, `--json`), set `PAGER=cat` or `--no-pager`, and avoid TTY waits.
- **Timeouts and async probes.** Wrap inline scripts, server probes, and network CLIs in explicit timeouts (`timeout 20s`, `curl --max-time`). Use `fetch` or async child spawns instead of sync child processes against an in-process server on the same event loop.
- **Search and log hygiene.** Pass `--max-columns` or exclude `*.map` when searching dependency dirs. Read saved log files instead of re-running commands when output is truncated.
- **Path portability.** Use repo-relative paths in tracked files, docs, commits, and symbol refs. Reserve absolute machine paths and `file://` URIs for chat, session artifacts, and `.scratch/` notes.
- **Temp files.** Write to `.scratch/` only when designated. Keep ad-hoc scripts in the session scratch directory or inline without leaving untracked repo files.
- **Read-only mode handoffs.** Exit read-only planning mode upfront with a scoped handoff when a workflow needs write-capable subagents, `.scratch/` outputs, or session artifacts while keeping tracked files untouched. Delegate subagent work instead of running it inline.
- **Subagent delegation.** Dispatch write-capable subagents whenever a subagent must write a file, have them return only exact written file path(s) with status recorded in the file header, and re-dispatch rather than accepting an inline dump if a write fails.
- **Subagent-only files.** Pass subagent playbooks and subagent-only references by path without reading them in the coordinator; read them only when executing inline as a fallback.
- **Secrets.** Never commit credentials. Store runtime secrets in gitignored `.env` files, and use scanner ignore directives per `CODING_STANDARDS.md` on fake test fixtures.
- **Git and GitHub writes.** Keep `git` and `gh` read-only during ordinary code or doc work. Require an explicit request, an invoked workflow skill (`commit`, `push`, `pull-request`, `pr-loop`, `guided-ship`), or confirmation before writes, and ask before destructive or protection-altering actions (`git reset --hard`, `git push --force`, branch deletion, ruleset edits).
- **No remote polling.** After pushing, opening or updating PRs, or replying to reviews, finish any remaining workflow steps and end your turn. Only `pr-loop` and `guided-ship` authorize bounded polling; never schedule ad-hoc timers, `--watch` flags, or polling loops.
- **Package manager.** Use `bun` and `bunx` for installs and scripts. Run workspace-scoped probes from the target workspace directory and search isolated deps under `node_modules/.bun/`.
- **Verification gate.** Run canonical verification per `REVIEW.md` to exit `0` before reporting any code, config, or workflow change complete. Report any non-zero exit as blocked.
