# Monorepo package standards

Authoring rules, direct source exports, configuration seams, and workspace setup conventions for shared domain packages under `packages/*`.

## Headless domain isolation

For workspace dependency topology and enforced `.fallowrc.json` zones, see [Monorepo architecture](../architecture/monorepo.md#dependency-boundaries). When authoring inside `packages/*`:

- **Framework independence.** Keep packages free of React, Next.js, and Hono.
- **No internal process orchestration.** Packages are programmatic libraries, not process supervisors. Leave job concurrency and supervision to `apps/api` and `apps/cli` per [ADR 0005](../adr/0005-in-process-lighthouse-execution.md).
- **Direct source exports.** Declare direct TypeScript entrypoints in `package.json` `exports` pointing to `./src/*.ts` rather than `dist/`, with `"sideEffects": false` on pure packages. Consuming workspaces import only public subpath exports, never internal `src/` paths.

## Configuration seams

> [!IMPORTANT]
> Oxlint denies `node/no-process-env` across `packages/**/src/**`, allowing `process.env` reads exclusively in the designated config modules exempted in [`.oxlintrc.json`](../../.oxlintrc.json).

Centralize environment resolution into one configuration module per package and accept an injectable `options.env` configuration seam:

```ts
export interface ResolveConfigOptions {
  env?: EnvMap;
  cwd?: () => string;
  isStandalone?: boolean;
}
```

See `packages/db/src/config.ts`, `packages/browser/src/config.ts`, and `packages/lighthouse/src/config/artifacts-config.ts` for canonical implementations.

## Workspace setup

When adding or removing a workspace under `apps/*` or `packages/*`:

1. **Review boundaries.** Update `.coderabbit.yaml` (`reviews.path_instructions`) if the workspace adds domain-specific review contracts.
2. **Architecture zones.** Update [`.fallowrc.json`](../../.fallowrc.json) import rules if the workspace adds or changes dependency layers.
3. **TypeScript config.** Extend `../../tsconfig.base.json` in the workspace `tsconfig.json` and link sibling packages via `"workspace:*"`.

## Telemetry suppression

When adding or upgrading any CLI, tool, or dependency:

1. Check whether the tool collects telemetry, crash reports, or analytics.
2. Disable telemetry in native config files where supported (such as `core.disableTelemetry` in Storybook).
3. Add package kill-switch environment variables to `.env.example` and `.github/workflows/*.yml`, alongside `DO_NOT_TRACK=1`.
