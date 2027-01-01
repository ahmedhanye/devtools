# Monorepo architecture

Workspace composition, dependency boundaries, and direct TypeScript source exports across the DevTools Bun monorepo.

## Workspace composition

See [README.md](../../README.md#workspaces) for workspace packages. Outside workspace packages:

- `scripts/`: verification, coverage, secret scanning, and workflow helper scripts.
- `.github/`: CI, release, and issue/PR templates.
- Engineering Docs live in root `*.md` and `docs/**` for contributors; Product Docs live in `site/content/docs/**` for users.

## Component interaction model

```mermaid
graph TD
  CLI["apps/cli<br/>(CLI and Daemon)"] --> API["apps/api<br/>(Effect HTTP API)"]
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

All packages and apps also depend on `packages/core` (browser-safe schemas and errors) and, for Node/Bun hosts, `@devtools/core/node` (`packages/core/src/node/`, providing config providers, centralized host-env lookups, stderr observability helpers, signals, and workspace discovery).

## Dependency boundaries

Workspace imports are enforced by `bun run boundaries` (`turbo boundaries`) and `linker = "isolated"` in [`bunfig.toml`](../../bunfig.toml). Intra-package zones are enforced by `bunx fallow architecture` via [`.fallowrc.json`](../../.fallowrc.json):

1. **Unidirectional package hierarchy.** `packages/*` never import from `apps/*` or `site/`.
2. **Browser-safe vs. Node/Bun subpaths.** `@devtools/core` (`.`) and `@devtools/lighthouse/schemas` avoid Node/Bun APIs so `apps/frontend` imports only pure Effect v4 schemas. Oxlint (`.oxlintrc.json`, `apps/frontend/.oxlintrc.json`) and Fallow (`bannedDependencies` in `.fallowrc.json`) restrict both `apps/frontend` and `@devtools/core` root (`packages/core/src/**` excluding `src/node/**`) to the 8 stable schema subpaths, blocking runtime subpaths and `@effect/*` transitively.
3. **Composition-root database ownership.** Only `apps/cli/src/app/**`, `apps/cli/src/daemon/**`, and `apps/api/src/app/**` own `@devtools/db` `ManagedDatabase` / Effect `Scope` lifecycles. API routes consume `LighthouseStore`, and Lighthouse CLI commands receive stores via `openStore` rather than `DatabaseService` directly.
4. **Isolated sibling apps.** `apps/api` and `apps/frontend` never cross-import source files. `apps/cli` mounts `@devtools/api` in-process and serves pre-built `apps/frontend/out` static assets.
5. **Internal workspace layering.** `packages/lighthouse` separates `contracts/`, `domain/`, `application/`, `config/`, and `infra/` behind subpath exports. `apps/api` and `apps/cli` isolate vertical slices behind `index.ts` barrels; `apps/frontend` enforces FSD v2.1 via `bun run lint:fsd`.

## Direct source exports

Internal packages export TypeScript source directly via `package.json` `exports` with `moduleResolution: "bundler"` ([`tsconfig.base.json`](../../tsconfig.base.json)); see [Monorepo package standards](../coding-standards/packages.md) for authoring rules and [CLI and Daemon architecture](cli-and-daemon.md) for Daemon hosting.
