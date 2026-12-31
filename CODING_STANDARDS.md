# DevTools coding standards

Routing index for engineering baselines and authoring rules across the DevTools monorepo.

## Standards directory

| Guide                                                                  | Read when                                                                                     |
| :--------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------- |
| [TypeScript standards](docs/coding-standards/typescript.md)            | Writing types, Effect v4 schemas, `index.ts` exports, imports, or error classes.              |
| [Monorepo package standards](docs/coding-standards/packages.md)        | Editing `packages/*`, direct exports, `options.env` config seams, or telemetry suppression.   |
| [CLI tool standards](docs/coding-standards/cli.md)                     | Building commands, flags, streams, programmatic seams, or signals in `apps/cli`.              |
| [HTTP API standards](docs/coding-standards/api.md)                     | Authoring Effect HTTP routes, factories, schema validation, or error envelopes in `apps/api`. |
| [Frontend standards](docs/coding-standards/frontend.md)                | Authoring FSD v2.1 slices, React 19 components, tokens, or browser hooks in `apps/frontend`.  |
| [Code comments and directives](docs/coding-standards/code-comments.md) | Linter suppressions, `gitleaks:allow` fake test secrets, or `TODO(#issue)` markers.           |
| [Testing standards](TESTING.md)                                        | Writing or reviewing unit, integration, E2E, or Storybook tests.                              |

## Cross-cutting invariants

- **Strict TypeScript.** Workspaces inherit [`tsconfig.base.json`](tsconfig.base.json) (including `noUncheckedIndexedAccess`, `noUncheckedSideEffectImports`, `verbatimModuleSyntax`); `scripts/` and backend/CLI workspaces also enable `exactOptionalPropertyTypes`.
- **Effect & Hygiene Linting.** Root `oxlint` runs type-aware checks, `scripts/oxlint-plugins/devtools-hygiene.mjs`, and React/design rules (`apps/frontend/.oxlintrc.json`, `site/.oxlintrc.json`); backend/CLI runtimes additionally run `bun run lint:effect` ([`.oxlintrc.effect.json`](.oxlintrc.effect.json)).
- **Schema-first boundaries.** Validate external data with `effect/Schema` and `STRICT_DECODE_OPTIONS`, deriving types via `typeof Schema.Type`.
- **Headless package isolation.** `packages/*` never import from `apps/*` or `site/` and export direct TypeScript source via `package.json` `exports`.
- **Behavioral hermetic tests.** Test observable behavior, contracts, and failure states using isolated resources (`port: 0`, `:memory:`).
