# Testing and accessibility

Architecture and authoring rules for running Portable Stories in headless Chromium via Vitest and enforcing WCAG 2.1/2.2 AA accessibility with `@storybook/addon-a11y`.

## Multi-project Vitest runner

[`apps/frontend/vitest.config.ts`](../../../apps/frontend/vitest.config.ts) splits frontend tests into three Vitest projects with unified `@vitest/coverage-v8` LCOV reporting:

| Project          | Runner environment                               | Scope                                                                            |
| :--------------- | :----------------------------------------------- | :------------------------------------------------------------------------------- |
| `unit`           | `happy-dom`                                      | Hook and library unit tests (`src/**/*.{test,spec}.ts`)                          |
| `storybook`      | `@vitest/browser-playwright` (headless Chromium) | All `*.stories.tsx` files in light mode                                          |
| `storybook-dark` | `@vitest/browser-playwright` (headless Chromium) | All `*.stories.tsx` files with `initialGlobals: { theme: "dark" }` (`html.dark`) |

Next.js module mocks (`next/navigation`, `next/link`, `next/headers`, `next/router`, `next/cache`) are provided automatically by `@storybook/nextjs-vite` without manual `vi.mock()` calls or `resolve.alias` entries.

## Writing `play()` interaction tests

Stateful interactive components (`Dialog`, `Sheet`, `Popover`, `Tooltip`, `DropdownMenu`, `Select`, `AppShell`, forms, interactive callbacks) require an async `play()` function; stateless primitives require only visual render stories.

- **Query by accessible role.** Use `getByRole()`, `findByRole()`, or `getByLabelText()` via `within(canvasElement)`. Never use `*ByTestId`, Tailwind classes, or DOM tag queries.
- **Query portaled overlays on `body`.** For portaled `@base-ui/react` overlays (`Dialog`, `Sheet`, `Popover`, `Tooltip`, `DropdownMenu`, `Select`), query `within(canvasElement.ownerDocument.body)`.
- **Await interactions and transitions.** Await every `userEvent.*` call and `storybook/test` assertion. Wrap `toBeVisible()` checks on opening portals and post-close absence checks in `await waitFor(async () => { ... })` so CSS transitions settle in Chromium.
- **Assert callbacks with spies.** Pass `fn()` from `storybook/test` in `args` and assert `await expect(args.onAction).toHaveBeenCalledWith(...)`.
- **Reset persistent browser state.** Clear `localStorage`, `sessionStorage`, `window.location.search`, or cookies (such as `"sidebar_state"`) in story setup/cleanup so runs remain hermetic.

## Automated WCAG AA auditing

`@storybook/addon-a11y` runs `axe-core` automatically in an `afterEach` hook after rendering and after `play()` finishes, with `parameters.a11y.test: "error"` and WCAG 2.1/2.2 AA tags (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`).

- **Audit `document.body` (default).** Keep the default `context` so portaled `@base-ui/react` overlays are included in `axe-core` scans.
- **Keep open-state stories for overlays.** Because `axe-core` runs after `play()` completes, any overlay story that closes itself with `{Escape}` only audits the closed trigger. Include a dedicated `Open` (or unclosed) story on every interactive overlay (`Dialog`, `Sheet`, `Popover`, `Tooltip`, `DropdownMenu`, `Select`) so the open portaled DOM is audited in both light and dark modes.
- **Zero-waiver policy.** Fix contrast, label, and ARIA defects in the underlying components or story fixtures rather than disabling `a11y` rules.
