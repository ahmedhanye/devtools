# Storybook component testing

Standards for CSF Factories stories, `play()` interaction tests, Chromium Vitest story suites, WCAG 2.1/2.2 AA accessibility checks, and Chromatic snapshots in `apps/frontend`.

## Core invariants

- **Zero UI `.test.tsx` files.** Test presentational JSX components via co-located `*.stories.tsx` files (`1:1` per component, enforced by `bun run verify:story-pairing`). Pure helpers and non-JSX hooks extracted per [FSD layer and slice rules](../coding-standards/frontend.md#fsd-v21-layer-and-slice-rules) use `*.unit.test.ts` ([Unit testing](unit-tests.md)).
- **CSF Factories.** Import `preview` from `#storybook/preview`, define `const meta = preview.meta({ ... });`, and create stories via `export const Default = meta.story({ ... });`. Register addons inside `definePreview({ addons: [...] })` in [`apps/frontend/.storybook/preview.ts`](../../apps/frontend/.storybook/preview.ts).
- **Test utilities.** Import `expect`, `fn`, `userEvent`, `waitFor`, and `within` exclusively from `storybook/test` ([`apps/frontend/.oxlintrc.json`](../../apps/frontend/.oxlintrc.json)).
- **Accessibility gating.** `@storybook/addon-a11y` runs `axe-core` (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`) in light and dark (`html.dark`) modes with `parameters.a11y.test: "error"`.

## Test decision matrix

| Behavior under test                                       | Pattern                                                            | Rule                                                                                                  |
| :-------------------------------------------------------- | :----------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- |
| Pure branching, formatting, or state-derivation helpers   | Co-located `*.unit.test.ts` (zero JSX)                             | Extract to `model/`, `app/layouts/<layout>/`, or `shared/ui/{shadcn,blocks}/<name>/*.ts`.             |
| Non-JSX React hooks and thrown context guards             | `renderHook` in `*.unit.test.ts`                                   | Never build fake `<ErrorBoundary>` stories only to assert thrown hook errors.                         |
| Distinct visual states, tokens, layouts, and overlays     | Render-only `*.stories.tsx`                                        | Omit `play()` when a story only renders static markup or asserts static text.                         |
| Browser interactions, focus, keyboard, and async flows    | `*.stories.tsx` with `play()` + `step()`                           | Add `chromatic: { disableSnapshot: true }` when the post-`play()` screen duplicates a visual state.   |
| Responsive layout baselines (desktop and mobile)          | `parameters.chromatic.modes` from `#storybook/modes`               | Apply to shell, navigation, and page layout suites only.                                              |
| CSS pseudo-states (`:hover`, `:focus-visible`, `:active`) | `parameters.pseudo` with explicit element/slot selectors (desktop) | Avoid boolean `focusVisible: true` on `:has(:is(:focus-visible))` or `hover: true` on `in-[*:hover]`. |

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
| Run one story file during iteration             | `CI=true bun --filter @devtools/frontend test:e2e src/shared/ui/shadcn/button/button.stories.tsx` |

## CSF Factories authoring and FSD hierarchy

Use explicit `title` strings matching the FSD layer (sorted by `storySorts` in [`apps/frontend/.storybook/main.ts`](../../apps/frontend/.storybook/main.ts)):

| FSD location                   | Co-located story file     | Canonical `title` pattern      | `layout` parameter   |
| :----------------------------- | :------------------------ | :----------------------------- | :------------------- |
| `app/layouts/<layout>/`        | `<layout>.stories.tsx`    | `App/Layouts/<Layout>`         | `"fullscreen"`       |
| `pages/<group>/<slice>/ui/`    | `page.stories.tsx`        | `Pages/<Group>/<PageName>`     | `"fullscreen"`       |
| `features/<group>/<slice>/ui/` | `<feature>.stories.tsx`   | `Features/<Group>/<Component>` | `"padded"` (default) |
| `entities/<slice>/ui/`         | `<component>.stories.tsx` | `Entities/<Slice>/<Component>` | `"padded"` (default) |
| `shared/ui/blocks/<name>/`     | `<name>.stories.tsx`      | `Shared/Blocks/<Component>`    | `"padded"` (default) |
| `shared/ui/shadcn/<name>/`     | `<name>.stories.tsx`      | `Shared/Shadcn/<Component>`    | `"padded"` (default) |

- **Naming.** Use exported page component names (`Pages/Dashboard/DashboardPage`, not `Page`). Export `Default` first; name states by condition (`Loading`, `Empty`, `ErrorWithRetry`, `Disabled`) and interactions by intent (`InteractiveOpenAndClose`, `SubmitValidationError`). Supply baseline `args` on `meta` for custom `render` functions and declare `subcomponents` on compound components.
- **Visual coverage.** Include default, empty, error, loading (`data-slot="skeleton"`), size/variant, disabled, and overflow states as applicable. Wrap truncation checks in `max-w-xs border border-border p-4`.
- **Tags and snapshots.** `preview.ts` sets `tags: ["autodocs"]` globally; omit redundant per-file tags. Use `parameters: { chromatic: { disableSnapshot: true } }` to skip duplicate interaction snapshots (because `!dev` hides sidebar entries only); use `"!autodocs"` or `"!dev"` only to hide noisy or internal stories. Split coverage-only `play()` clicks (such as dismissing alerts, clicking retry/remove actions, or mutating view state purely for branch coverage) into a separate story with `parameters: { chromatic: { disableSnapshot: true } }` so they do not alter a visual baseline snapshot.
- **Pseudo-states under Tailwind v4.** `storybook-addon-pseudo-states` rewrites `:has(:is(:focus-visible))` to `:has(:is(*))` and `in-[a:hover,button:hover]:*` broadly. Use explicit element/slot selectors (`rootSelector: "body"` for portals) and scope hover stories to desktop (`@media (hover: hover)`).
- **TanStack Query and `fetch`.** Wrap query components in `StoryQueryProvider` (`#storybook/utils/story-query-provider`). Because it patches `globalThis.fetch` while mounted, set `parameters: { docs: { story: { inline: false } } }` or tag secondary variants `"!autodocs"` when sibling stories need conflicting responses. Keep Storybook-only helpers in `apps/frontend/.storybook/`.

## Interaction tests (`play()`) and accessibility

[`apps/frontend/vitest.config.ts`](../../apps/frontend/vitest.config.ts) defines `unit` (`happy-dom`), `storybook` (light), and `storybook-dark` (`html.dark`). When `VITEST_STORYBOOK` is truthy (not `"0"` or `"false"`), `storybook-dark` is omitted to avoid duplicate `storybook:<configDir>` project names in the Storybook UI runner; CLI runs keep both. `@storybook/nextjs-vite` provides Next.js mocks automatically.

- **Query by role.** Use `getByRole()`, `findByRole()`, or `getByLabelText()` inside `within(canvasElement)` (never `*ByTestId` or CSS classes). Query portaled `@base-ui/react` overlays (`Dialog`, `Sheet`, `Popover`, `Tooltip`, `DropdownMenu`, `Select`) via `within(canvasElement.ownerDocument.body)`.
- **Await transitions and spies.** Group phases with `await step(...)`, await every `userEvent.*` call and assertion, and wrap portal checks in `await waitFor(...)`. Pass `fn()` in `args` and exercise `{Enter}`, `{Escape}`, and `userEvent.tab()`.
- **Import order.** Place `storybook/test` imports after other imports so `storybook/await-interactions` stays active (`eslint-plugin-storybook` quirk).
- **Browser state hygiene.** Clear `localStorage`, `sessionStorage`, or cookies in cleanup. Mutate story-owned query params with `window.history.replaceState` (never `window.location.search`) and restore afterward.
- **Open-state overlays and zero-waiver a11y.** Include a dedicated unclosed `Open` story for each interactive overlay so portaled DOM is audited in light and dark modes. Avoid `parameters.themes.themeOverride: "light"` unless a sibling story audits dark mode. Fix defects instead of disabling `a11y` rules.

## Configuration and lint gates

Theme sync and config files (`preview-theme.tsx`, `preview-head.html`, `manager.ts`, `shell-theme.ts`, `docs-container.tsx`, `modes.ts`, `storybook.css`) live in `apps/frontend/.storybook/` ([`main.ts`](../../apps/frontend/.storybook/main.ts)).

- **Manifests and stats.** Always run `build-storybook` (not `storybook`, which launches the dev server and rejects build flags) for static output. `features.componentsManifest: true` emits `storybook-static/manifests/components.json`; `build-storybook --stats-json` emits `storybook-static/preview-stats.json`.
- **Offline webfonts.** `preview.ts` imports `@fontsource-variable/geist`, `@fontsource-variable/geist-mono`, and `@fontsource-variable/jetbrains-mono` bound in `storybook.css`.
- **Lint and coverage exemptions.** [`apps/frontend/.oxlintrc.json`](../../apps/frontend/.oxlintrc.json) enables `eslint-plugin-storybook` (omitting CSF3-only `storybook/meta-satisfies-type`) and `eslint-plugin-testing-library`, while root [`.oxlintrc.json`](../../.oxlintrc.json) enforces `devtools/no-prohibited-test-selector` and `devtools/no-unit-test-runtime`. [`apps/frontend/.fallowrc.json`](../../apps/frontend/.fallowrc.json) scopes mutation runs to `runnerProjects: ["unit"]`. See [`.fallowrc.json`](../../.fallowrc.json), [`apps/frontend/vitest.config.ts`](../../apps/frontend/vitest.config.ts), and [`verify-diff-coverage.ts`](../../scripts/verify-diff-coverage/verify-diff-coverage.ts) for `*.stories.tsx` and `.storybook/**` coverage exemptions (`.storybook/**/*.unit.test.ts` still executes in the `unit` project).
