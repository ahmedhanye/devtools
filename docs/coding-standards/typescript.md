# TypeScript coding standards

Repository-wide TypeScript compiler baselines, type hygiene, Zod boundary validation, and error conventions across all workspaces.

## Compiler baselines

All workspaces inherit strict settings from [`tsconfig.base.json`](../../tsconfig.base.json):

- **Strict checks.** `noUncheckedIndexedAccess` evaluates indexed accesses (`arr[i]`, `record[key]`) as `T | undefined`, requiring explicit guards. `verbatimModuleSyntax` enforces type-only imports.
- **Erasable syntax.** `erasableSyntaxOnly` is enabled globally and overridden to `false` only in `apps/api`, `apps/cli`, and `packages/lighthouse`.

## Type hygiene and imports

- **Type-only imports.** Always write `import type { ... }` for types, interfaces, and type aliases.
- **Ban `any` and unsafe assertions.** Never use `any`, and avoid unsafe narrowing `as` assertions in production source (enforced by [`.oxlintrc.json`](../../.oxlintrc.json)). Narrow `unknown` inputs with type guards, discriminated unions, or Zod schemas.
- **Inference vs. explicit annotations.** Infer local variables and internal helpers; annotate exported functions, class methods, and public entrypoints explicitly to lock down public contracts.

## Public entrypoints and `index.ts` rules

- **Boundary-only `index.ts` files.** Create `index.ts` files only at `package.json` `exports` entrypoints, mechanically enforced module or slice boundaries, and standalone frontend UI component folders per [Frontend application standards](frontend.md#fsd-v21-layer-and-slice-rules). Never add ad-hoc convenience barrels for internal folders.
- **Pure declarative named re-exports.** Keep every `index.ts` strictly to explicit named `export { ... }` and `export type { ... }` statements with zero runtime logic and zero wildcard re-exports (`export *` / `export type *`).
- **Automated enforcement.** Oxlint (`oxc/no-barrel-file`), Fallow ([`.fallowrc.json`](../../.fallowrc.json)), Steiger, and `turbo boundaries` enforce barrel and boundary rules.

## Schema-first domain contracts (Zod)

Validate data crossing system boundaries (HTTP payloads, CLI flags, environment config, database rows, IPC messages) with Zod and derive types with `z.infer`:

```ts
export const ExampleConfigSchema = z
  .object({
    port: z.number().int().min(0).max(65535).default(4000),
    host: z.string().min(1).default("127.0.0.1"),
  })
  .strict();

export type ExampleConfig = z.infer<typeof ExampleConfigSchema>;
```

Use `.strict()` on boundary objects when unexpected keys must fail validation. See `packages/core/src/config.ts` and `packages/lighthouse/src/contracts/schemas.ts` for live schemas.

## Error handling and causes

- **Native `Error` subclasses with `cause`.** Throw `Error` or domain subclasses (`BrowserNotFoundError`, `InvalidPortError`, `WorkerExecutionError`), attaching lower-level exceptions via `{ cause: error }`.
- **No non-Error throws.** Never throw strings, numbers, or plain objects.
