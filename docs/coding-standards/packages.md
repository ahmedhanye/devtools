# Monorepo package standards

Authoring rules, direct source exports, configuration seams, and workspace setup conventions for shared packages under `packages/*`.

## Headless domain isolation

See [Dependency boundaries](../architecture/monorepo.md#dependency-boundaries) for workspace topology and `.fallowrc.json` zones. Inside `packages/*`:

- **Framework-free.** Omit React, Next.js, and HTTP server frameworks (`effect/http`, `@effect/platform-bun` HTTP server APIs such as `BunHttpServer`). Packages may use `@effect/platform-bun` filesystem, path, and service layers (`BunFileSystem`, `BunPath`, `BunServices`).
- **No process orchestration.** Keep packages as programmatic libraries; leave concurrency and supervision to `apps/api` and `apps/cli` ([ADR 0005](../adr/0005-in-process-lighthouse-execution.md)).
- **Direct source exports.** Point `package.json` `exports` to `./src/*.ts` (not `dist/`) with `"sideEffects": false` on pure packages. Consumers import only public subpaths, never internal `src/` paths.

## Configuration seams

> [!IMPORTANT]
> Oxlint denies `node/no-process-env` across `packages/**/src/**` with zero config-file exemptions. Never call ambient `ConfigProvider.fromEnv()`; always pass an explicit `env` map through `@devtools/core/node`.

Build configuration providers with `createEnvConfigProvider(env)` (`ConfigProvider.fromEnvRecord(env, { preserveEmptyStrings: true })`) or read optional trimmed strings via `readOptionalEnvStrings(env, keys)` from `packages/core/src/node/config.ts`:

```ts
export interface ResolveConfigOptions {
  env?: EnvMap | undefined;
  cwd?: (() => string) | undefined;
  isStandalone?: boolean | undefined;
}
```

- **Server settings fail on blanks.** `loadRuntimeConfig` fails with `RuntimeConfigError` when `HOST`, `PORT`, or `DEVTOOLS_STATIC_DIR` is `""` or whitespace-only, while allowing port `0` (`apps/api/src/app/server.ts` validates host/port via `RuntimeConfigSchema` directly).
- **Path and discovery fallbacks.** DB, browser, and Lighthouse config modules treat empty or whitespace-only path/discovery values as unset fallbacks via `normalizeOptionalEnvString`.
- **Composition-root forwarding.** Host CLI entrypoints (`apps/api/src/app/server-cli.ts`, `runCli`, `executeCliMain`) pass `env ?? process.env` explicitly into package entrypoints; programmatic callers (`createAppEffect`, `startServer`, `runCliEffect`) default omitted `env` to `{}` because packages never read `process.env` implicitly.
- **Host-OS and crypto boundaries.** Import host OS lookups from `@devtools/core/node` (`packages/core/src/node/host-env.ts`) instead of `node:os`, and use `effect/crypto` (`SecureRandom`, `Digest`) instead of `node:crypto` (enforced by [`fallow-rule-pack.json`](../../fallow-rule-pack.json) and [`.oxlintrc.effect.json`](../../.oxlintrc.effect.json)).
- **Live examples.** `packages/core/src/node/config.ts`, `packages/db/src/config.ts`, `packages/browser/src/config.ts`, `packages/lighthouse/src/config/artifacts-config.ts`.

## Effect interruption and teardown checklist

- [ ] Propagate `AbortSignal` and Effect fiber interruption through async boundaries (browser launches, Lighthouse runs, HTTP calls, and child processes).
- [ ] Acquire and release resources (`ManagedDatabase`, browser instances, temp directories, listeners) with `Effect.acquireRelease` or `Scope` finalizers so teardown runs on success, failure, and interruption.
- [ ] Keep single resource ownership across module seams so handles close once and never leak on rejected promises or skipped callbacks.
- [ ] Flush buffered state or snapshots in `Scope` finalizers or outside raw signal handlers (set a flag in `SIGINT`/`SIGTERM` handlers instead of calling async or stdout I/O directly inside the callback).
- [ ] Cover mid-flight abort, signal shutdown, and scope-close cleanup with regression tests asserting resources close cleanly with zero post-cancel writes.

## Observability conventions

Backend Effect runtimes stay silent by default so CLI `--json` and `--agent` stdout output and human stderr output stay clean:

| Variable              | Default    | Allowed values                                                    |
| :-------------------- | :--------- | :---------------------------------------------------------------- |
| `DEVTOOLS_LOG_LEVEL`  | `"None"`   | `All`, `Fatal`, `Error`, `Warn`, `Info`, `Debug`, `Trace`, `None` |
| `DEVTOOLS_LOG_FORMAT` | `"pretty"` | `pretty`, `json`, `logfmt`                                        |

- Route opt-in logs strictly to stderr via `createObservabilityLayer(config)` or `createObservabilityLayerFromEnv(env?)` (`packages/core/src/node/observability.ts`), which defaults to silent mode when `env` is omitted, sets `Logger.LogToStderr` to `true`, and binds JSON/logfmt formatters with `Logger.withConsoleError`.
- Backend runtime adapters mount `createObservabilityLayerFromEnv(env)` directly, `apps/api` wires `createObservabilityLayer(resolveObservabilityConfig(hostEnv))` in `createAppEffect`, and `apps/cli` forwards `--log-level` into `DEVTOOLS_LOG_LEVEL` on its explicit env map and mounts `createObservabilityLayer` around command execution.
- Format `effect/Tracer` span names with `formatSpanName` under canonical namespaces (`devtools.browser.*`, `devtools.lighthouse.*`, `devtools.db.*`) and keep span attributes bounded-cardinality (`packages/db/src/client.ts` uses `formatSpanName("db", ...)`; legacy `db.*` spans remain in `config.ts`, `daemon-pid.ts`, `migrator.ts`, and `inspector.ts`).

## Workspace setup

When adding or removing a workspace under `apps/*` or `packages/*`:

1. Update `.coderabbit.yaml` (`reviews.path_instructions`) if domain review contracts change.
2. Update [`.fallowrc.json`](../../.fallowrc.json) if dependency layers change.
3. Extend `../../tsconfig.base.json` in `tsconfig.json` and link sibling packages via `"workspace:*"`.

## Telemetry suppression

When adding or upgrading any CLI, tool, or dependency:

1. Check whether it collects telemetry, crash reports, or analytics.
2. Disable telemetry in native config files where supported (such as Storybook `core.disableTelemetry`).
3. Add kill-switch env vars to `.env.example` and [`.github/actions/setup-bun/action.yml`](../../.github/actions/setup-bun/action.yml) (plus any standalone workflow that bypasses `setup-bun`), alongside `DO_NOT_TRACK=1`.
