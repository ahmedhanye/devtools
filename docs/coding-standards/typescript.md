# TypeScript coding standards

Repository-wide TypeScript compiler baselines, type hygiene, Effect v4 Schema boundary validation, and error conventions across all workspaces.

## Compiler baselines

All workspaces inherit strict settings from [`tsconfig.base.json`](../../tsconfig.base.json):

- **Strict checks.** `noUncheckedIndexedAccess` evaluates indexed accesses (`arr[i]`, `record[key]`) as `T | undefined`, requiring explicit guards. `verbatimModuleSyntax` enforces type-only imports.
- **Erasable syntax.** `erasableSyntaxOnly` is enabled globally and overridden to `false` only in `apps/api`, `apps/cli`, and `packages/lighthouse`.

## Type hygiene and imports

- **Type-only imports.** Always write `import type { ... }` for types, interfaces, and type aliases.
- **Ban `any` and unsafe assertions.** Never use `any`, and avoid unsafe narrowing `as` assertions in production source (enforced by [`.oxlintrc.json`](../../.oxlintrc.json)). Narrow `unknown` inputs with type guards, discriminated unions, or Effect v4 schemas (`Schema.is`, `Schema.decodeUnknownResult`).
- **Inference vs. explicit annotations.** Infer local variables and internal helpers; annotate exported functions, class methods, and public entrypoints explicitly to lock down public contracts.

## Public entrypoints and `index.ts` rules

- **Boundary-only `index.ts` files.** Create `index.ts` files only at `package.json` `exports` entrypoints, mechanically enforced module or slice boundaries, and standalone frontend UI component folders per [Frontend application standards](frontend.md#fsd-v21-layer-and-slice-rules). Never add ad-hoc convenience barrels for internal folders.
- **Pure declarative named re-exports.** Keep every `index.ts` strictly to explicit named `export { ... }` and `export type { ... }` statements with zero runtime logic and zero wildcard re-exports (`export *` / `export type *`).
- **Automated enforcement.** Oxlint (`oxc/no-barrel-file`), Fallow ([`.fallowrc.json`](../../.fallowrc.json)), Steiger, and `turbo boundaries` enforce barrel and boundary rules.

## Schema-first domain contracts (Effect v4 Schema)

Validate data crossing system boundaries (HTTP payloads, CLI flags, environment config, database rows, IPC messages) with `effect/Schema` and derive types with `typeof ...Schema.Type`:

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

Always decode with `STRICT_DECODE_OPTIONS` from `@devtools/core` (`{ onExcessProperty: "error", errors: "all" }`) so unexpected keys fail validation. Use `Schema.Finite` or `Schema.Int` instead of `Schema.Number` (which accepts `NaN` and `Infinity`), `IsoDateTimeStringSchema` for RFC 3339 UTC datetime strings, and `Schema.optionalKey` so explicit `undefined` values are rejected. In `apps/frontend`, import only the 8 stable schema subpaths (`effect/Schema`, `effect/SchemaIssue`, `effect/SchemaAST`, `effect/SchemaGetter`, `effect/SchemaTransformation`, `effect/SchemaParser`, `effect/StandardSchema`, `effect/JsonSchema`). See `packages/core/src/config.ts`, `packages/core/src/schema.ts`, and `packages/lighthouse/src/contracts/schemas.ts` for live schemas.

## Error handling and causes

- **Native `Error` subclasses with `cause`.** Throw `Error` or domain subclasses (`BrowserNotFoundError`, `InvalidPortError`, `WorkerExecutionError`), attaching lower-level exceptions via `{ cause: error }`.
- **No non-Error throws.** Never throw strings, numbers, or plain objects.
