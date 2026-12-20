# JSDoc and TSDoc standards

Conventions for tiered TSDoc blocks, Oxlint directives, and tracked `TODO` markers across the monorepo.

## Tiered documentation boundaries

| Tier                                                   | Scope                                                                               | Policy                                     | Requirements                                                                                                       |
| :----------------------------------------------------- | :---------------------------------------------------------------------------------- | :----------------------------------------- | :----------------------------------------------------------------------------------------------------------------- |
| **Tier 1: Public package contracts**                   | `packages/*/src/**` (exported functions, classes, interfaces, schemas)              | **Mandatory**                              | Active-voice summary on line 1, typeless `@param`, `@returns`, `@throws`, `@remarks` for architectural context.    |
| **Tier 2: Programmatic application seams and scripts** | `apps/cli/src/**`, `apps/api/src/**`, `scripts/**/*.ts` (exports)                   | **Mandatory on exports**                   | Active-voice summary, `@param` and `@returns` on non-trivial interfaces, `@throws` where applicable.               |
| **Tier 3: Frontend FSD public slices and utilities**   | `apps/frontend/src/shared/lib/**`, exported slice APIs (`index.ts`)                 | **Mandatory on hooks/utils; opt-in on UI** | Document lifecycle guarantees, hydration safety, and hook parameters; presentational components do not need TSDoc. |
| **Tier 4: Internal helpers, pages, and tests**         | Unexported functions, `apps/frontend/src/{app,pages}/**`, `site/**`, `**/*.test.ts` | **Opt-in for non-obvious logic**           | Any JSDoc block written anywhere must still satisfy valid tag syntax.                                              |

## TSDoc structure and tag rules

```ts
/**
 * Resolves the Chromium executable path using the Browser Resolution Waterfall.
 *
 * @remarks
 * Evaluates explicit overrides, the Managed Browser Cache, then system probes.
 *
 * @param options - Configuration options and injectable probe seams.
 * @returns Resolved executable path, version metadata, and source tier.
 * @throws {@link BrowserNotFoundError} When no compatible browser is found.
 */
```

See `packages/browser/src/waterfall.ts` and `packages/db/src/config.ts` for full examples including `@example` blocks.

- **First-line summary.** Write one concise active-voice sentence on line 1 for IDE hover tooltips.
- **Deep context in `@remarks`.** Move concurrency notes, ordering rules, and rationale into `@remarks`.
- **No duplicate types in `@param`.** Omit `{string}` or `{number}` type braces; separate name and description with a hyphen (`@param channel - Target browser release channel.`).
- **Explicit `@throws`.** Document custom error subclasses callers handle using `{@link ErrorClass}`.

## Inline comment standards

- **Actionable directives.** Never use `@ts-ignore` or `@ts-nocheck`. Pair `@ts-expect-error` with an explanation (10+ characters per [`.oxlintrc.json`](../../.oxlintrc.json)), and include the exact rule name and rationale on any `oxlint-disable-next-line` directive:
  ```ts
  // oxlint-disable-next-line no-await-in-loop -- sequential waterfall probe order required
  ```
- **Fake test secrets.** Annotate intentional fake credentials strictly with `// gitleaks:allow` (or `# gitleaks:allow` in `#`-comment files), or list historical fixture paths in [`.gitleaks.toml`](../../.gitleaks.toml).
- **Tracked `TODO` / `FIXME`.** Scope every marker to a tracking issue (`// TODO(#123): ...`). When a workaround or hack cannot be fixed in scope, open a tracking issue and replace any excuse comment with a tracked `TODO(#issue)` marker.
