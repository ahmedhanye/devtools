# TypeScript coding standards

Compiler baselines, type hygiene, Effect v4 Schema boundary validation, and error conventions across all workspaces.

## Compiler baselines

All workspaces inherit [`tsconfig.base.json`](../../tsconfig.base.json):

- **Strict checks.** `noUncheckedIndexedAccess` types indexed accesses as `T | undefined`, requiring guards. `verbatimModuleSyntax` enforces type-only imports.
- **Exact optional properties.** `exactOptionalPropertyTypes: true` is enabled in `apps/api`, `apps/cli`, `packages/core`, `packages/db`, `packages/browser`, and `packages/lighthouse`; include `| undefined` on optional properties when callers forward `T | undefined` values or conditionally spread them.
- **Erasable syntax.** `erasableSyntaxOnly` is enabled globally and overridden to `false` only in `apps/api`, `apps/cli`, and `packages/lighthouse`.

## Type hygiene and imports

- **Type-only imports.** Use `import type { ... }` for types, interfaces, and aliases.
- **No `any` or unsafe assertions.** Avoid unsafe narrowing `as` assertions in production code ([`.oxlintrc.json`](../../.oxlintrc.json)). Narrow `unknown` with type guards, discriminated unions, or `Schema.is` / `Schema.decodeUnknownResult`.
- **Annotations.** Infer locals; annotate exported functions, methods, and public entrypoints explicitly.

## Public entrypoints and `index.ts` rules

- **Boundary-only `index.ts`.** Create `index.ts` only at `package.json` `exports` entrypoints, enforced module/slice boundaries, and standalone frontend UI component folders ([Frontend standards](frontend.md#fsd-v21-layer-and-slice-rules)). Never add ad-hoc internal barrels.
- **Named re-exports only.** Keep `index.ts` to explicit `export { ... }` and `export type { ... }` statements with zero runtime logic and zero wildcard exports (`export *` / `export type *`).
- **Enforcement.** Oxlint (`oxc/no-barrel-file`), Fallow ([`.fallowrc.json`](../../.fallowrc.json)), Steiger, and `turbo boundaries`.

## Schema-first domain contracts (Effect v4 Schema)

Validate boundary data (HTTP, CLI, env config, DB rows, IPC) with `effect/Schema` and derive types via `typeof ...Schema.Type`:

```ts
export const ExampleConfigSchema = Schema.Struct({
  port: Schema.Int.pipe(
    Schema.check(Schema.isBetween({ minimum: 0, maximum: 65535 })),
    Schema.withDecodingDefaultKey(Effect.succeed(4000)),
  ),
  host: Schema.Trim.pipe(
    Schema.check(Schema.isMinLength(1)),
    Schema.withDecodingDefaultKey(Effect.succeed("127.0.0.1")),
  ),
  staticDir: Schema.optionalKey(
    Schema.Trim.pipe(Schema.check(Schema.isMinLength(1))),
  ),
});

export type ExampleConfig = typeof ExampleConfigSchema.Type;
```

- Decode with `STRICT_DECODE_OPTIONS` from `@devtools/core` (`{ onExcessProperty: "error", errors: "all" }`).
- Use `Schema.Finite` or `Schema.Int` instead of `Schema.Number`, `IsoDateTimeStringSchema` for RFC 3339 UTC datetimes, and `Schema.optionalKey` to reject explicit `undefined`.
- In `apps/frontend` and `@devtools/core` root (`.`, excluding `packages/core/src/node/**`), import only the 8 stable schema subpaths: `effect/Schema`, `effect/SchemaIssue`, `effect/SchemaAST`, `effect/SchemaGetter`, `effect/SchemaTransformation`, `effect/SchemaParser`, `effect/StandardSchema`, `effect/JsonSchema`.
- Live examples: `packages/core/src/config.ts`, `packages/core/src/schema.ts`, `packages/lighthouse/src/contracts/schemas.ts`.

## Error handling and causes

Throw `Error` or domain `Schema.TaggedError` subclasses (`RuntimeConfigError`, `DatabaseCompatibilityError`, `BrowserNotFoundError`, `WorkerExecutionError`, `AuditCancelledError`) preserving `instanceof`, `_tag`, `.code`, `.exitCode`, and `{ cause: error }`. Never throw strings, numbers, or plain objects.
