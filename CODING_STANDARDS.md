# DevTools coding standards

Engineering baselines and authoring rules across the DevTools monorepo.

## Core engineering invariants

1. **Strict TypeScript baselines.** Workspaces inherit strict compiler checks from [`tsconfig.base.json`](tsconfig.base.json). Guard indexed accesses and ban `any` and unsafe narrowing assertions.
2. **Schema-first boundary contracts.** Validate data crossing process, network, CLI, filesystem, or database boundaries with Effect v4 schemas (`effect/Schema`) and `STRICT_DECODE_OPTIONS`, deriving types via `typeof Schema.Type`.
3. **Headless package isolation.** Internal packages (`packages/*`) never import from `apps/*` or `site/` and expose direct TypeScript source exports via `package.json` `exports`.
4. **Configuration seam discipline.** Centralize `process.env` reads in package `config.ts` modules with injectable `options.env` seams, and expose seams for runtime environment branches (`isTTY`, `process.getuid`, platform) to satisfy 100% diff coverage.
5. **Ergonomic CLI tools.** Follow [CLIG](https://clig.dev/): send data to `stdout`, send logs to `stderr`, support `--json` on query commands, honor `NO_COLOR`, and emit actionable remediation errors.
6. **Hono API standards.** Serve `/api/*` endpoints through `createApp()`, validate inputs with Effect v4 schemas, and return `ApiErrorResponseSchema` envelopes on non-2xx responses.
7. **Feature-Sliced Design v2.1.** Structure `apps/frontend` top-down (`app`, `pages`, `features`, `entities`, `shared`), follow the pages-first extraction rule, use React 19 native `ref` props, and use semantic theme tokens.
8. **Behavioral runtime testing.** Assert observable runtime behavior, schema contracts, and failure states using hermetic resources (`port: 0`, `:memory:`).
9. **Tiered TSDoc and tracked directives.** Document public package exports and application seams with active-voice summaries, `@remarks`, typeless `@param`, and `@throws`. Track deferred workarounds with `TODO(#issue)` markers.

## Standards directory

| Guide                                                           | Read when                                                                                        |
| :-------------------------------------------------------------- | :----------------------------------------------------------------------------------------------- |
| [TypeScript standards](docs/coding-standards/typescript.md)     | Writing TypeScript types, Effect schemas, imports, or error classes.                             |
| [Monorepo package standards](docs/coding-standards/packages.md) | Creating or editing `packages/*`, direct exports, configuration seams, or telemetry suppression. |
| [CLI tool standards](docs/coding-standards/cli.md)              | Building CLI commands, flags, streams, programmatic CLI seams, or signal teardown in `apps/cli`. |
| [HTTP API standards](docs/coding-standards/api.md)              | Authoring Hono routes, factories, Effect Schema validation, or error envelopes in `apps/api`.    |
| [Frontend standards](docs/coding-standards/frontend.md)         | Authoring FSD slices, React 19 components, design tokens, or browser hooks in `apps/frontend`.   |
| [JSDoc and TSDoc standards](docs/coding-standards/jsdoc.md)     | Writing TSDoc blocks, inline comments, linter directives, or `TODO` markers.                     |
| [Testing standards](TESTING.md)                                 | Writing or reviewing unit, integration, E2E, or Storybook tests.                                 |

## Related references

- [System architecture](ARCHITECTURE.md) and [Architecture decision records](ARCHITECTURE.md#architecture-decision-records)
- [Contributing guide](CONTRIBUTING.md)
- [Domain glossary](GLOSSARY.md)
