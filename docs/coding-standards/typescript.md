# TypeScript coding standards

Compiler baselines, type hygiene, Effect v4 Schema boundary validation, and error conventions across all workspaces.

## Compiler baselines

All workspaces inherit [`tsconfig.base.json`](../../tsconfig.base.json):

- **Strict checks.** `noUncheckedIndexedAccess` types indexed accesses as `T | undefined`, requiring guards. `noUncheckedSideEffectImports` catches missing side-effect imports. `verbatimModuleSyntax` enforces type-only imports.
- **Exact optional properties.** `exactOptionalPropertyTypes: true` is enabled in `apps/api`, `apps/cli`, `packages/core`, `packages/db`, `packages/browser`, `packages/lighthouse`, and `scripts/`; include `| undefined` on optional properties when callers forward `T | undefined` values or conditionally spread them.
- **Erasable syntax.** `erasableSyntaxOnly` is enabled globally and overridden to `false` only in `apps/api`, `apps/cli`, and `packages/lighthouse` (due to transitive `lighthouse` `.ts` source).

## Type hygiene and imports

- **Type-only imports.** Use `import type { ... }` for types, interfaces, and aliases.
- **No `any` or unsafe assertions.** Avoid unsafe narrowing `as` assertions in production code ([`.oxlintrc.json`](../../.oxlintrc.json)). Narrow `unknown` with type guards, discriminated unions, or `Schema.is` / `Schema.decodeUnknownResult`.
- **Annotations.** Infer locals; annotate exported functions, methods, and public entrypoints explicitly.

## Public entrypoints and `index.ts` rules

- **Boundary-only `index.ts`.** Create `index.ts` only at `package.json` `exports` entrypoints, enforced module/slice boundaries, and standalone frontend UI component folders ([Frontend standards](frontend.md#fsd-v21-layer-and-slice-rules)). Never add ad-hoc internal barrels.
- **Named re-exports only.** Keep `index.ts` to explicit `export { ... }` and `export type { ... }` statements with zero runtime logic and zero wildcard exports (`export *` / `export type *`).
- **Enforcement.** Oxlint (`oxc/no-barrel-file` and `devtools/no-internal-barrel-reexport` from [`scripts/oxlint-plugins/devtools-hygiene.mjs`](../../scripts/oxlint-plugins/devtools-hygiene.mjs)), Fallow ([`.fallowrc.json`](../../.fallowrc.json)), Steiger, and `turbo boundaries`.

## Schema-first domain contracts (Effect v4 Schema)

Validate boundary data (HTTP, CLI, env config, DB rows, IPC) with `effect/Schema` and derive types via `typeof ...Schema.Type`. Keep browser-safe schemas pure using `Schema.optionalKey`, `Schema.decodeTo`, and `SchemaGetter.transform` instead of `effect/Effect`:

```ts
export const ExampleConfigSchema = RawExampleConfigSchema.pipe(
  Schema.decodeTo(DecodedExampleConfigSchema, {
    decode: SchemaGetter.transform((raw) => ({
      host: raw.host ?? "127.0.0.1",
      port: raw.port ?? 4000,
      ...(raw.staticDir !== undefined ? { staticDir: raw.staticDir } : {}),
    })),
    encode: SchemaGetter.passthrough(),
  }),
);

export type ExampleConfig = typeof ExampleConfigSchema.Type;
```

- Decode with `STRICT_DECODE_OPTIONS` from `@devtools/core` (`{ onExcessProperty: "error", errors: "all" }`).
- Use `Schema.Finite` or `Schema.Int` instead of `Schema.Number`, `IsoDateTimeStringSchema` for RFC 3339 UTC datetimes, and `Schema.optionalKey` to reject explicit `undefined`.
- In `apps/frontend` and `@devtools/core` root (`.`, excluding `packages/core/src/node/**`), import only the 8 stable schema subpaths: `effect/Schema`, `effect/SchemaIssue`, `effect/SchemaAST`, `effect/SchemaGetter`, `effect/SchemaTransformation`, `effect/SchemaParser`, `effect/StandardSchema`, `effect/JsonSchema`.
- Live examples: `packages/core/src/config.ts`, `packages/core/src/schema.ts`, `packages/lighthouse/src/contracts/schemas.ts`.

## Lint exemptions

Root Oxlint ([`.oxlintrc.json`](../../.oxlintrc.json)), Effect lint ([`.oxlintrc.effect.json`](../../.oxlintrc.effect.json)), and [`fallow-rule-pack.json`](../../fallow-rule-pack.json) maintain scoped exemptions:

| File                                                  | Exempted rule(s)                                           | Rationale                                                   |
| :---------------------------------------------------- | :--------------------------------------------------------- | :---------------------------------------------------------- |
| `packages/core/src/node/host-env.ts`                  | `node:os` (`no-restricted-imports`, `node-builtin-import`) | Centralized host-environment adapter for OS lookups.        |
| `packages/core/src/node/signals.ts`                   | `no-console`, `unicorn/no-process-exit`, `global-console`  | Native console output port and host signal exit wrapper.    |
| `packages/lighthouse/src/infra/runtime/virtual-fs.ts` | `node:fs`, `node-builtin-import`                           | Synchronous `fs` facade required by Lighthouse internals.   |
| `apps/api/src/app/server-cli.ts`                      | `node/no-process-env`, `unicorn/no-process-exit`           | Standalone API CLI host boundary.                           |
| `apps/cli/src/app/main.ts`                            | `node/no-process-env`, `unicorn/no-process-exit`           | Standalone CLI host boundary.                               |
| `apps/frontend/src/app/layout.next.tsx`               | `react/no-danger` / `react-doctor/nextjs-no-native-script` | Synchronous boot script preventing flash of unstyled theme. |
| `site/src/components/mermaid.tsx`                     | `react/no-danger`, `react-doctor/no-danger`                | Renders sanitized Mermaid SVG (`securityLevel="strict"`).   |

## Error handling and causes

Throw `Error` or domain `Schema.TaggedError` subclasses (`RuntimeConfigError`, `DatabaseCompatibilityError`, `BrowserNotFoundError`, `WorkerExecutionError`, `AuditCancelledError`) preserving `instanceof`, `_tag`, `.code`, `.exitCode`, and `{ cause: error }`. Never throw strings, numbers, or plain objects.
