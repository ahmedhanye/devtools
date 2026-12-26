# Monorepo package standards

Authoring rules, direct source exports, configuration seams, and workspace setup conventions for shared packages under `packages/*`.

## Headless domain isolation

See [Dependency boundaries](../architecture/monorepo.md#dependency-boundaries) for workspace topology and `.fallowrc.json` zones. Inside `packages/*`:

- **Framework-free.** Omit React, Next.js, and Hono.
- **No process orchestration.** Keep packages as programmatic libraries; leave concurrency and supervision to `apps/api` and `apps/cli` ([ADR 0005](../adr/0005-in-process-lighthouse-execution.md)).
- **Direct source exports.** Point `package.json` `exports` to `./src/*.ts` (not `dist/`) with `"sideEffects": false` on pure packages. Consumers import only public subpaths, never internal `src/` paths.

## Configuration seams

> [!IMPORTANT]
> Oxlint denies `node/no-process-env` across `packages/**/src/**`, allowing `process.env` reads only in the config modules exempted in [`.oxlintrc.json`](../../.oxlintrc.json).

Centralize environment reads in one config module per package with an injectable `options.env` seam:

```ts
export interface ResolveConfigOptions {
  env?: EnvMap;
  cwd?: () => string;
  isStandalone?: boolean;
}
```

Live examples: `packages/db/src/config.ts`, `packages/browser/src/config.ts`, `packages/lighthouse/src/config/artifacts-config.ts`.

## Workspace setup

When adding or removing a workspace under `apps/*` or `packages/*`:

1. Update `.coderabbit.yaml` (`reviews.path_instructions`) if domain review contracts change.
2. Update [`.fallowrc.json`](../../.fallowrc.json) if dependency layers change.
3. Extend `../../tsconfig.base.json` in `tsconfig.json` and link sibling packages via `"workspace:*"`.

## Telemetry suppression

When adding or upgrading any CLI, tool, or dependency:

1. Check whether it collects telemetry, crash reports, or analytics.
2. Disable telemetry in native config files where supported (such as Storybook `core.disableTelemetry`).
3. Add kill-switch env vars to `.env.example` and `.github/workflows/*.yml`, alongside `DO_NOT_TRACK=1`.
