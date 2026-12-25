# Monorepo architecture

Workspace composition, dependency boundaries, and direct TypeScript source exports across the DevTools Bun monorepo.

## Workspace composition

See [README.md](../../README.md#workspaces) for the workspace package map. Outside workspace packages:

- `scripts/` holds repository verification, coverage, secret scanning, and workflow helper scripts.
- `.github/` holds CI, release, and issue/PR templates.
- Engineering Docs live in root `*.md` and `docs/**` for contributors; Product Docs live in `site/content/docs/**` for DevTools users and never duplicate contributor internals.

## Component interaction model

```mermaid
graph TD
  CLI["apps/cli<br/>(CLI and Daemon)"] --> API["apps/api<br/>(Hono HTTP API)"]
  CLI --> Browser["packages/browser<br/>(Chromium Waterfall)"]
  CLI --> Lighthouse["packages/lighthouse<br/>(Audit Engine and Store)"]
  CLI --> DB["packages/db<br/>(SQLite Handle)"]
  API --> Lighthouse
  API --> DB
  Frontend["apps/frontend<br/>(Static Next.js UI)"] -.->|Consumes /api/*| CLI
  Frontend --> Schemas["packages/lighthouse/schemas<br/>and packages/core"]
  Lighthouse --> Browser
  Lighthouse --> DB
```

All packages and apps also depend on `packages/core` (browser-safe platform schemas and errors) and, for Node/Bun hosts, `@devtools/core/node` (`packages/core/src/node/`, providing teardown, signals, and workspace discovery).

## Dependency boundaries

Workspace-level imports are enforced by `bun run boundaries` (`turbo boundaries`) and `linker = "isolated"` in [`bunfig.toml`](../../bunfig.toml). Intra-package module zones are enforced by `bun run fallow:arch` via [`.fallowrc.json`](../../.fallowrc.json):

1. **Unidirectional package hierarchy.** Headless packages (`packages/*`) never import from `apps/*` or `site/`.
2. **Browser-safe vs. Node/Bun subpaths.** `@devtools/core` (`.`) and `@devtools/lighthouse/schemas` use zero Node/Bun APIs so `apps/frontend` imports only pure Effect v4 schemas (`effect/Schema` and its stable schema subpaths) and types. Oxlint (`apps/frontend/.oxlintrc.json`) and Fallow (`bannedDependencies` in `.fallowrc.json`) block `effect`, `effect/schema`, `effect/Result`, runtime subpaths, and `@effect/*` in `apps/frontend`.
3. **Composition-root database ownership.** Only `apps/cli/src/app/**`, `apps/cli/src/daemon/**`, and `apps/api/src/app/**` own `@devtools/db` `ManagedDatabase` / Effect `Scope` lifecycles. API route modules consume `LighthouseStore` instances, and Lighthouse CLI command slices receive stores through `openStore` rather than consuming `DatabaseService` handles directly.
4. **Isolated sibling apps.** `apps/api` and `apps/frontend` never cross-import source files. `apps/cli` mounts `@devtools/api` in-process and serves pre-built `apps/frontend/out` static assets.
5. **Internal workspace layering.** `packages/lighthouse` separates `contracts/`, `domain/`, `application/`, `config/`, and `infra/` behind subpath exports. `apps/api` and `apps/cli` isolate vertical slices behind `index.ts` barrels, while `apps/frontend` enforces FSD v2.1 via `bun run lint:fsd`.

## Buildless development and direct source exports

Internal packages declare direct TypeScript source exports (`./src/*.ts`) in `package.json` `exports` with `"sideEffects": false` on pure packages. Combined with `moduleResolution: "bundler"` in [`tsconfig.base.json`](../../tsconfig.base.json), workspaces resolve TypeScript source directly with no intermediate build step.

For CLI command orchestration and Daemon lifecycles, see [CLI and Daemon architecture](cli-and-daemon.md).
