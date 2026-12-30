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

- **Fast `--help` cold start (`< 100ms`).** Keep `effect/cli` private inside `apps/cli/src/app/program.ts` and dynamically import heavy packages (`@devtools/db`, `@devtools/lighthouse`, `@devtools/browser`, daemon modules) inside command handlers or lazy loaders so `--help`, `--version`, `--completions`, and `browser status` load zero SQLite modules.
- **Testable seams.** Return numeric exit codes (or outcome objects containing `exitCode`, as in `runWebCommand` and `runUpdateCommand`) from command handlers and numeric exit codes from `runCli`/`runCliEffect` instead of calling `process.exit` or accepting `exit` callbacks. `createLighthouseCliContext` returns a resolved context object. Accept optional `options.env?: EnvMap` and `deps` parameters instead of reading ambient `process.env`; test `runCliEffect` with `Stdio.layerTest`, `Terminal.make`, and `TestConsole.layer`. See [Programmatic CLI seams](../architecture/cli-and-daemon.md#programmatic-cli-seams).

## Daemon and signal ergonomics

- Support `--port 0` on local service commands for ephemeral ports.
- Manage scoped LIFO cleanup with `effect/Scope` and isolate `SIGINT`/`SIGTERM` (`attachHostSignals`) and second-signal force exit inside `apps/cli/src/app/main.ts` ([Scoped LIFO teardown](../architecture/cli-and-daemon.md#scoped-lifo-teardown)).
- Dispose the composition-root `ManagedDatabase` once, never inside Lighthouse subcommands. For short-lived commands, `apps/cli/src/app/main.ts` runs `closeStore` in its `Scope` finalizer after completion. Once `devtools web` starts the daemon, ownership transfers: `apps/cli/src/app/main.ts` skips `closeStore` and the `web` command disposes the borrowed database in its own `Scope` after stopping the daemon.
- Return `0` on clean `devtools web` signal shutdown (`1` if teardown fails). Map `Terminal.QuitError`, prompt cancellation, and interrupted short-lived commands to exit code `130` (`143` for `SIGTERM`).
