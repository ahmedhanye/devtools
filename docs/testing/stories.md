# Storybook component testing

Standards for authoring CSF3 stories, writing `play()` interaction tests, running Chromium Vitest story suites, and automating WCAG 2.1/2.2 AA accessibility checks in `apps/frontend`.

## Core invariants

- **Zero UI `.test.tsx` files.** Presentational components across `apps/frontend/src/{app/layouts,pages,features,entities,shared}/` are tested exclusively through co-located `*.stories.tsx` files (`1:1` with each exported component).
- **Named `const meta` with `satisfies`.** Import `Meta` and `StoryObj` from `@storybook/nextjs-vite`, declare `const meta = { ... } satisfies Meta<typeof Component>;`, export `default meta;`, and type stories as `type Story = StoryObj<typeof meta>;`.
- **Browser-instrumented test utilities.** Import `expect`, `fn`, `userEvent`, `waitFor`, and `within` exclusively from `storybook/test` (enforced by [`apps/frontend/.oxlintrc.json`](../../apps/frontend/.oxlintrc.json)).
- **Automated accessibility gating.** `@storybook/addon-a11y` runs `axe-core` WCAG 2.1/2.2 AA checks in headless Chromium across both light and dark (`html.dark`) themes with `parameters.a11y.test: "error"`.

## Test and build commands

| Goal                                            | Command                                                                                           |
| :---------------------------------------------- | :------------------------------------------------------------------------------------------------ |
| Launch Storybook dev server                     | `bun --filter @devtools/frontend storybook`                                                       |
| Build static Storybook bundle                   | `bun --filter @devtools/frontend build-storybook`                                                 |
| Run all frontend unit and story tests           | `CI=true bun --filter @devtools/frontend test`                                                    |
| Run Portable Stories in Chromium (light only)   | `CI=true bun --filter @devtools/frontend test:storybook`                                          |
| Run changed Portable Stories (light only)       | `CI=true bun --filter @devtools/frontend test:storybook:changed`                                  |
| Run dark-mode automated accessibility checks    | `CI=true bun --filter @devtools/frontend test:a11y:dark`                                          |
| Run Portable Stories in Chromium (light + dark) | `CI=true bun --filter @devtools/frontend test:e2e`                                                |
| Run hook and library unit tests (`happy-dom`)   | `CI=true bun --filter @devtools/frontend test:unit`                                               |
| Run a single story file during iteration        | `CI=true bun --filter @devtools/frontend test:e2e src/shared/ui/shadcn/button/button.stories.tsx` |

## CSF3 authoring and FSD hierarchy

Use explicit `title` strings matching the FSD layer rather than file-path auto-titles (sorted by `App`, `Pages`, `Features`, `Entities`, `Shared` via `storySorts` in [`apps/frontend/.storybook/main.ts`](../../apps/frontend/.storybook/main.ts)):

| FSD location                   | Canonical `title` pattern      | `layout` parameter   |
| :----------------------------- | :----------------------------- | :------------------- |
| `app/layouts/<layout>/`        | `App/Layouts/<Layout>`         | `"fullscreen"`       |
| `pages/<group>/<slice>/ui/`    | `Pages/<Group>/<PageName>`     | `"fullscreen"`       |
| `features/<group>/<slice>/ui/` | `Features/<Group>/<Component>` | `"padded"` (default) |
| `entities/<slice>/ui/`         | `Entities/<Slice>/<Component>` | `"padded"` (default) |
| `shared/ui/blocks/<name>/`     | `Shared/Blocks/<Component>`    | `"padded"` (default) |
| `shared/ui/shadcn/<name>/`     | `Shared/Shadcn/<Component>`    | `"padded"` (default) |

- **Export `Default` first.** Name state variants by condition (`Loading`, `Empty`, `ErrorWithRetry`, `Disabled`) and interaction stories by user intent (`InteractiveOpenAndClose`, `SubmitValidationError`). Supply baseline `args` on `meta` when using custom `render` functions so `StoryObj<typeof meta>` typechecks.
- **Cover required visual states.** Include default, empty, error, loading (`data-slot="skeleton"`), size/variant, disabled, and overflow states where applicable. Wrap layout-sensitive components in `max-w-xs border border-border p-4` when testing truncation.
- **Global `autodocs` tag.** `preview.ts` sets `tags: ["autodocs"]` globally; omit redundant per-file `autodocs` tags and use `"!autodocs"` or `"!dev"` to hide pure edge-case stories.
- **Shared QueryClient and `fetch` stubbing.** Wrap TanStack Query components in `StoryQueryProvider` (`#storybook/utils/story-query-provider`). Because `StoryQueryProvider` patches `globalThis.fetch` while mounted, set `parameters: { docs: { story: { inline: false } } }` or tag secondary variants `"!autodocs"` when stories in the same file need conflicting fetch responses. Keep all Storybook-only helpers under `apps/frontend/.storybook/`.

## Interaction tests (`play()`) and accessibility

[`apps/frontend/vitest.config.ts`](../../apps/frontend/vitest.config.ts) runs `unit` (`happy-dom`), `storybook` (Chromium light), and `storybook-dark` (Chromium `html.dark`) projects. When `VITEST_STORYBOOK` is truthy (any non-empty value except `"0"` or case-insensitive `"false"`), matching `@storybook/addon-vitest`'s Storybook UI runner check, `storybook-dark` is omitted so both Storybook projects do not receive the same `storybook:<configDir>` name; CLI runs keep both projects. Next.js module mocks are provided automatically by `@storybook/nextjs-vite`.

- **Query by accessible role.** Use `getByRole()`, `findByRole()`, or `getByLabelText()` via `within(canvasElement)` (never `*ByTestId` or CSS classes). For portaled `@base-ui/react` overlays (`Dialog`, `Sheet`, `Popover`, `Tooltip`, `DropdownMenu`, `Select`), query `within(canvasElement.ownerDocument.body)`.
- **Await transitions and assert spies.** Await every `userEvent.*` call and assertion, wrapping portal visibility checks in `await waitFor(async () => { ... })`. Pass `fn()` from `storybook/test` in `args` and exercise `{Enter}`, `{Escape}`, and `userEvent.tab()`.
- **Reset persistent browser state.** Clear `localStorage`, `sessionStorage`, or cookies in story cleanup. Update story-owned URL query parameters with `window.history.replaceState` (never assign `window.location.search`) and restore the original URL afterward.
- **Open-state overlay stories and zero-waiver a11y.** `axe-core` runs after `play()` completes against `document.body` (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`). Include a dedicated `Open` (unclosed) story for every interactive overlay so open portaled DOM is audited in both light and dark modes, and avoid pinning `parameters.themes.themeOverride: "light"` unless a separate story audits dark mode. Fix contrast, label, and ARIA defects instead of disabling `a11y` rules.

## Configuration and lint gates

Storybook configuration and theme sync (`preview-theme.tsx`, `preview-head.html`, `manager.ts`, `shell-theme.ts`, `docs-container.tsx`) live under `apps/frontend/.storybook/` (registered in [`apps/frontend/.storybook/main.ts`](../../apps/frontend/.storybook/main.ts)).

- **Static component manifests and build stats.** `features.componentsManifest: true` emits `storybook-static/manifests/components.json`, and `build-storybook` passes `--stats-json` to emit `storybook-static/preview-stats.json`.
- **Static lint and coverage exemptions.** [`apps/frontend/.oxlintrc.json`](../../apps/frontend/.oxlintrc.json) runs `eslint-plugin-storybook` and `eslint-plugin-testing-library`. See [`.fallowrc.json`](../../.fallowrc.json) and [`verify-diff-coverage.ts`](../../scripts/verify-diff-coverage/verify-diff-coverage.ts) for `*.stories.tsx` and `.storybook/**` exemptions (`.storybook/**/*.unit.test.ts` keeps Storybook utilities unit-tested).
