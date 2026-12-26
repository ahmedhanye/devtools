# CLI tool standards and ergonomics

Authoring conventions for `apps/cli` following [CLIG](https://clig.dev/). For module layout, programmatic seams, Daemon hosting, and binary compilation, see [CLI and Daemon architecture](../architecture/cli-and-daemon.md).

## Output streams and formatting

- **Separate `stdout` and `stderr`.** Write data, tables, and JSON to `stdout`; write logs, progress, spinners, and errors to `stderr` (`devtools browser status --json | jq .`).
- **Machine-readable `--json`.** Support `--json` on every query or status command, emitting valid JSON to `stdout` with banners, prompts, and ANSI styling suppressed.
- **Color and TTY discipline.** Use `apps/cli/src/shared/terminal/colors.ts`: disable ANSI when `NO_COLOR` is non-empty, honor `FORCE_COLOR` (unless `"0"` or `"false"`) on non-TTY streams, otherwise enable color only on TTYs when `TERM !== "dumb"`. Pass `colors: false` when unconditional suppression is required.

## Flag conventions

- **Kebab-case options.** Use lowercase `kebab-case` (`--chrome-path`, `--static-dir`, `--fail-under`). Reserve positional arguments for primary nouns (`devtools lighthouse [url]`).
- **Standard short flags.** Reserve `-h` (`--help`) and `-V` (`--version`). Add short flags sparingly (`-p` `--port`, `-H` `--host`, `-s` `--static-dir`).
- **Positive boolean polarity.** Prefer positive flags (`--open`, `--headless`) defaulting to `false`; add `--no-*` only to override true defaults.

## Actionable error messages

Format CLI failures with three parts:

```text
Error: Chrome for Testing executable not found.
Cause: No compatible Chromium browser detected in ~/.devtools/browsers/ or system PATH.
Remediation: Run 'devtools browser install' to download and configure Chrome for Testing.
```

Exit `0` on success or clean signal shutdown, and non-zero (`1`, or `130` / `143` on signal interrupt) on failure.

## Performance and programmatic CLI seams

- **Fast `--help` cold start (`< 100ms`).** Register command metadata synchronously in `apps/cli/src/app/program.ts` and dynamically import heavy packages (`@devtools/db`, `@devtools/lighthouse`, `@devtools/browser`, daemon modules) inside action handlers or lazy loaders so `--help`, `--version`, and `browser status` load zero SQLite modules.
- **Testable seams.** Use Commander `.exitOverride()` in programmatic runners and accept optional `options.env?: EnvMap` and `deps` parameters instead of reading ambient `process.env`. See [Programmatic CLI seams](../architecture/cli-and-daemon.md#programmatic-cli-seams).

## Daemon and signal ergonomics

- Support `--port 0` on local service commands for ephemeral ports.
- Handle `SIGINT` and `SIGTERM` exclusively through `createTeardown()` and `attachHostSignals` from `@devtools/core/node` ([Scoped LIFO teardown](../architecture/cli-and-daemon.md#scoped-lifo-teardown)).
- Dispose the composition-root `ManagedDatabase` once in `apps/cli/src/app/main.ts` (`postAction` in standalone `createProgram()` callers, or `web` teardown when a daemon borrows the service), never inside Lighthouse subcommands. Suppress `exit(1)` on `ExitPromptError` or `signal.aborted` so `main.ts` exits `130`.
