# Testing and accessibility

Architecture and authoring rules for running Portable Stories in headless Chromium via Vitest and running automated WCAG 2.1/2.2 AA accessibility checks with `@storybook/addon-a11y`.

## Multi-project Vitest runner

[`apps/frontend/vitest.config.ts`](../../../apps/frontend/vitest.config.ts) splits frontend tests into three Vitest projects with unified `@vitest/coverage-v8` LCOV reporting:

| Project          | Runner environment                               | Scope                                                                                                         |
| :--------------- | :----------------------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| `unit`           | `happy-dom`                                      | Hook, library, and Storybook utility unit tests (`src/**/*.{test,spec}.ts`, `.storybook/**/*.{test,spec}.ts`) |
| `storybook`      | `@vitest/browser-playwright` (headless Chromium) | All `*.stories.tsx` files in light mode                                                                       |
| `storybook-dark` | `@vitest/browser-playwright` (headless Chromium) | All `*.stories.tsx` files with `initialGlobals: { theme: "dark" }` (`html.dark`)                              |

Next.js module mocks (`next/navigation`, `next/link`, `next/headers`, `next/router`, `next/cache`) are provided automatically by `@storybook/nextjs-vite` without manual `vi.mock()` calls or `resolve.alias` entries.

A story setting `parameters.themes.themeOverride: "light"` stays light in `storybook-dark` because `resolvePreviewTheme` prioritizes `themeOverride` over `globals.theme`. Avoid pinning `themeOverride: "light"` unless a separate story audits the component in dark mode.

In CI, `.github/workflows/regression-testing.yml` runs a dedicated `test-frontend` job with a cached Playwright Chromium headless shell executing `test:coverage` (`unit` + `storybook`) and `test:a11y:dark` (`storybook-dark`).

## Writing `play()` interaction tests

Stateful interactive components (`Dialog`, `Sheet`, `Popover`, `Tooltip`, `DropdownMenu`, `Select`, `AppShell`, forms, interactive callbacks) require an async `play()` function; stateless primitives require only visual render stories.

- **Query by accessible role.** Use `getByRole()`, `findByRole()`, or `getByLabelText()` via `within(canvasElement)`. Never use `*ByTestId`, Tailwind classes, or DOM tag queries.
- **Query portaled overlays on `body`.** For portaled `@base-ui/react` overlays (`Dialog`, `Sheet`, `Popover`, `Tooltip`, `DropdownMenu`, `Select`), query `within(canvasElement.ownerDocument.body)`.
- **Await interactions and transitions.** Await every `userEvent.*` call and `storybook/test` assertion. Wrap `toBeVisible()` checks on opening portals and post-close absence checks in `await waitFor(async () => { ... })` so CSS transitions settle in Chromium.
- **Assert callbacks with spies.** Pass `fn()` from `storybook/test` in `args` and assert `await expect(args.onAction).toHaveBeenCalledWith(...)`.
- **Exercise keyboard controls.** Test `{Enter}`, `{Escape}`, and `userEvent.tab()` on interactive overlays, comboboxes, menus, and form controls.
- **Reset persistent browser state.** Clear `localStorage`, `sessionStorage`, or cookies (such as `"sidebar_state"`) in story setup/cleanup so runs remain hermetic. For story-owned URL query parameters, update them with `window.history.replaceState` (never assign to `window.location.search`, which navigates the browser) and restore the original URL during cleanup while preserving test-runner parameters.

## Automated WCAG AA auditing

`@storybook/addon-a11y` runs automated `axe-core` checks in an `afterEach` hook after rendering and after `play()` finishes, with `parameters.a11y.test: "error"` and WCAG 2.1/2.2 AA rule tags (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`). Passing `axe-core` catches automated rule violations rather than proving full WCAG AA compliance on its own.

- **Audit `document.body` (default).** Keep the default `context` so portaled `@base-ui/react` overlays are included in `axe-core` scans.
- **Keep open-state stories for overlays.** Because `axe-core` runs after `play()` completes, any overlay story that closes itself with `{Escape}` only audits the closed trigger. Include a dedicated `Open` (or unclosed) story on every interactive overlay (`Dialog`, `Sheet`, `Popover`, `Tooltip`, `DropdownMenu`, `Select`) so the open portaled DOM is audited in both light and dark modes.
- **Zero-waiver policy.** Fix contrast, label, and ARIA defects in the underlying components or story fixtures rather than disabling `a11y` rules.
