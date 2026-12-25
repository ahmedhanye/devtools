# Storybook component testing

Standards for authoring CSF Factories stories, writing `play()` interaction tests, running Chromium Vitest story suites, and automating WCAG 2.1/2.2 AA accessibility checks and Chromatic snapshot hygiene in `apps/frontend`.

## Core invariants

- **Zero UI `.test.tsx` files.** Presentational JSX components across `apps/frontend/src/{app/layouts,pages,features,entities,shared}/` are tested exclusively through co-located `*.stories.tsx` files (`1:1` with each exported component). Pure branching helpers and non-JSX hooks extracted to `.ts` modules use `*.unit.test.ts` per [Unit testing](unit-tests.md).
- **CSF Factories authoring.** Import `preview` from `#storybook/preview`, declare `const meta = preview.meta({ ... });`, and define stories with `export const Default = meta.story({ ... });`. Addons are registered explicitly inside `definePreview({ addons: [...] })` in [`apps/frontend/.storybook/preview.ts`](../../apps/frontend/.storybook/preview.ts) because CSF Factories drop auto-imported addon `previewAnnotations`.
- **Browser-instrumented test utilities.** Import `expect`, `fn`, `userEvent`, `waitFor`, and `within` exclusively from `storybook/test` (enforced by [`apps/frontend/.oxlintrc.json`](../../apps/frontend/.oxlintrc.json)).
- **Automated accessibility gating.** `@storybook/addon-a11y` runs `axe-core` WCAG 2.1/2.2 AA checks in headless Chromium across both light and dark (`html.dark`) themes with `parameters.a11y.test: "error"`.

## Test decision matrix

Choose the test boundary by what is under test rather than by file location:

| Behavior under test                                       | Test location / pattern                                            | Rule                                                                                                      |
| :-------------------------------------------------------- | :----------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------- |
| Pure branching, formatting, or state-derivation helpers   | Co-located `*.unit.test.ts` (zero JSX)                             | Extract from `*.tsx` into `model/`, `app/layouts/<layout>/`, or `shared/ui/{shadcn,blocks}/<name>/*.ts`.  |
| Non-JSX React hooks and thrown context guards             | `renderHook` in `*.unit.test.ts`                                   | Never build fake `<ErrorBoundary>` stories solely to assert thrown hook errors.                           |
| Distinct visual states, tokens, layouts, and overlays     | Render-only `*.stories.tsx` (no static-assert-only `play()`)       | Omit `play()` when a story only renders static markup or asserts static text.                             |
| Browser interactions, focus, keyboard, and async flows    | `*.stories.tsx` with `play()` + `step()`                           | Add `chromatic: { disableSnapshot: true }` when the post-`play()` screen duplicates a visual state.       |
| Responsive layout baselines across desktop and mobile     | `parameters.chromatic.modes` from `#storybook/modes`               | Apply targeted mobile/desktop modes to shell, navigation, and page layout suites only.                    |
| CSS pseudo-states (`:hover`, `:focus-visible`, `:active`) | `parameters.pseudo` with explicit element/slot selectors (desktop) | Never use boolean `focusVisible: true` on `:has(:is(:focus-visible))` or `hover: true` on `in-[*:hover]`. |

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

## CSF Factories authoring and FSD hierarchy

Use explicit `title` strings matching the FSD layer rather than file-path auto-titles (sorted by `App`, `Pages`, `Features`, `Entities`, `Shared` via `storySorts` in [`apps/frontend/.storybook/main.ts`](../../apps/frontend/.storybook/main.ts)):

| FSD location                   | Canonical `title` pattern      | `layout` parameter   |
| :----------------------------- | :----------------------------- | :------------------- |
| `app/layouts/<layout>/`        | `App/Layouts/<Layout>`         | `"fullscreen"`       |
| `pages/<group>/<slice>/ui/`    | `Pages/<Group>/<PageName>`     | `"fullscreen"`       |
| `features/<group>/<slice>/ui/` | `Features/<Group>/<Component>` | `"padded"` (default) |
| `entities/<slice>/ui/`         | `Entities/<Slice>/<Component>` | `"padded"` (default) |
| `shared/ui/blocks/<name>/`     | `Shared/Blocks/<Component>`    | `"padded"` (default) |
| `shared/ui/shadcn/<name>/`     | `Shared/Shadcn/<Component>`    | `"padded"` (default) |

- **Pages naming.** Use the exported page component name in titles (for example, `Pages/Dashboard/DashboardPage`, not `Pages/Dashboard/Page`).
- **Export `Default` first.** Name state variants by condition (`Loading`, `Empty`, `ErrorWithRetry`, `Disabled`) and interaction stories by user intent (`InteractiveOpenAndClose`, `SubmitValidationError`). Supply baseline `args` on `meta` when using custom `render` functions and declare `subcomponents` on compound components.
- **Cover required visual states.** Include default, empty, error, loading (`data-slot="skeleton"`), size/variant, disabled, and overflow states where applicable. Wrap layout-sensitive components in `max-w-xs border border-border p-4` when testing truncation.
- **Global `autodocs` tag and Chromatic snapshot hygiene.** `preview.ts` sets `tags: ["autodocs"]` globally; omit redundant per-file `autodocs` tags. Use `parameters: { chromatic: { disableSnapshot: true } }` to skip duplicate-end-state interaction snapshots (because `!dev` hides stories from the sidebar only), and use `"!autodocs"` or `"!dev"` strictly to hide noisy or internal stories from Docs/Sidebar.
- **Pseudo-states under Tailwind v4.** `storybook-addon-pseudo-states` rewrites Tailwind v4 ancestor selectors in a way that turns `:has(:is(:focus-visible))` into `:has(:is(*))` and `in-[a:hover,button:hover]:*` into matching every anchor/button under the root. Always pass explicit element or slot selectors (and `rootSelector: "body"` for portaled popups), and scope hover pseudo-state stories to desktop viewports (`@media (hover: hover)`).
- **Shared QueryClient and `fetch` stubbing.** Wrap TanStack Query components in `StoryQueryProvider` (`#storybook/utils/story-query-provider`). Because `StoryQueryProvider` patches `globalThis.fetch` while mounted, set `parameters: { docs: { story: { inline: false } } }` or tag secondary variants `"!autodocs"` when stories in the same file need conflicting fetch responses. Keep all Storybook-only helpers under `apps/frontend/.storybook/`.

## Interaction tests (`play()`) and accessibility

[`apps/frontend/vitest.config.ts`](../../apps/frontend/vitest.config.ts) runs `unit` (`happy-dom`), `storybook` (Chromium light), and `storybook-dark` (Chromium `html.dark`) projects. When `VITEST_STORYBOOK` is truthy (any non-empty value except `"0"` or case-insensitive `"false"`), matching `@storybook/addon-vitest`'s Storybook UI runner check, `storybook-dark` is omitted so both Storybook projects do not receive the same `storybook:<configDir>` name; CLI runs keep both projects. Next.js module mocks are provided automatically by `@storybook/nextjs-vite`.

- **Query by accessible role.** Use `getByRole()`, `findByRole()`, or `getByLabelText()` via `within(canvasElement)` (never `*ByTestId` or CSS classes). For portaled `@base-ui/react` overlays (`Dialog`, `Sheet`, `Popover`, `Tooltip`, `DropdownMenu`, `Select`), query `within(canvasElement.ownerDocument.body)`.
- **Await transitions and assert spies.** Organize multi-phase interactions with `await step("...", async () => { ... })`, await every `userEvent.*` call and assertion, and wrap portal visibility checks in `await waitFor(async () => { ... })`. Pass `fn()` from `storybook/test` in `args` and exercise `{Enter}`, `{Escape}`, and `userEvent.tab()`. Avoid static-assertion-only `play()` functions on pure render stories.
- **Keep imports ordered for `storybook/await-interactions`.** Due to an upstream `eslint-plugin-storybook` quirk, place `storybook/test` imports after other imports so `await-interactions` stays active across the file.
- **Reset persistent browser state.** Clear `localStorage`, `sessionStorage`, or cookies in story cleanup. Update story-owned URL query parameters with `window.history.replaceState` (never assign `window.location.search`) and restore the original URL afterward.
- **Open-state overlay stories and zero-waiver a11y.** `axe-core` runs after `play()` completes against `document.body` (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`). Include a dedicated `Open` (unclosed) story for every interactive overlay so open portaled DOM is audited in both light and dark modes, and avoid pinning `parameters.themes.themeOverride: "light"` unless a separate story audits dark mode. Fix contrast, label, and ARIA defects instead of disabling `a11y` rules.

## Configuration and lint gates

Storybook configuration and theme sync (`preview-theme.tsx`, `preview-head.html`, `manager.ts`, `shell-theme.ts`, `docs-container.tsx`, `modes.ts`, `storybook.css`) live under `apps/frontend/.storybook/` (registered in [`apps/frontend/.storybook/main.ts`](../../apps/frontend/.storybook/main.ts)).

- **Static component manifests and build stats.** `features.componentsManifest: true` emits `storybook-static/manifests/components.json`, and `build-storybook` passes `--stats-json` to emit `storybook-static/preview-stats.json`.
- **Offline-safe webfonts.** `apps/frontend/.storybook/preview.ts` imports `@fontsource-variable/geist`, `@fontsource-variable/geist-mono`, and `@fontsource-variable/jetbrains-mono` and binds their CSS variables in `storybook.css` so builds never fetch Google Fonts over the network.
- **Static lint and coverage exemptions.** [`apps/frontend/.oxlintrc.json`](../../apps/frontend/.oxlintrc.json) runs `eslint-plugin-storybook` (omitting CSF3-only `storybook/meta-satisfies-type`) and `eslint-plugin-testing-library`. See [`.fallowrc.json`](../../.fallowrc.json) and [`verify-diff-coverage.ts`](../../scripts/verify-diff-coverage/verify-diff-coverage.ts) for `*.stories.tsx` and `.storybook/**` exemptions (`.storybook/**/*.unit.test.ts` keeps Storybook utilities unit-tested).
