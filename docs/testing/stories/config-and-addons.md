# Storybook configuration and addons

Configuration reference for `.storybook/`, installed Storybook addons, Tailwind v4 theming, component manifests, and static lint integration in `apps/frontend`.

## Configuration files and folder layout

All Storybook configuration, runtime patches, and Storybook-only utilities (`StoryQueryProvider`, decorators, test helpers) MUST live under `apps/frontend/.storybook/` rather than `apps/frontend/src/`. Stories import shared Storybook helpers via the `#storybook/*` path alias (`tsconfig.json` + `.storybook/main.ts`), and Oxlint's `no-restricted-imports` rule blocks `#storybook/*` imports from production `src/` modules.

| Path                                                                                                                          | Responsibility                                                                                                                                                                                                                      |
| :---------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`apps/frontend/.storybook/main.ts`](../../../apps/frontend/.storybook/main.ts)                                               | Registers addons, `@storybook/nextjs-vite`, `#storybook/*` Vite alias, `features.componentsManifest: true`, and disables telemetry and onboarding checklists.                                                                       |
| [`apps/frontend/.storybook/preview.ts`](../../../apps/frontend/.storybook/preview.ts)                                         | Loads `globals.css`, `./patches/next-layout-router`, `withThemeByClassName` (`html.dark`), `INITIAL_VIEWPORTS`, sorted/expanded `controls`, `docs.toc`, global `tags: ["autodocs"]`, FSD `storySort`, and strict `a11y` parameters. |
| [`apps/frontend/.storybook/manager.ts`](../../../apps/frontend/.storybook/manager.ts)                                         | Sets custom `DevTools UI` manager branding via `storybook/manager-api` and `storybook/theming`.                                                                                                                                     |
| [`apps/frontend/.storybook/vitest.setup.ts`](../../../apps/frontend/.storybook/vitest.setup.ts)                               | Registers `@storybook/addon-a11y/preview` and `./preview` via `setProjectAnnotations` for standalone Vitest runs.                                                                                                                   |
| [`apps/frontend/.storybook/patches/next-layout-router.ts`](../../../apps/frontend/.storybook/patches/next-layout-router.ts)   | Patches `LayoutRouterContext.Provider` for Next.js 16.4+ compatibility in Storybook.                                                                                                                                                |
| [`apps/frontend/.storybook/utils/story-query-provider.tsx`](../../../apps/frontend/.storybook/utils/story-query-provider.tsx) | Provides an isolated per-story `QueryClient` and `StrictMode`-safe `globalThis.fetch` stubbing (covered by `story-query-provider.unit.test.ts`).                                                                                    |

## Installed addons and core built-ins

Storybook core provides Controls, Actions (`fn()`), Viewport (`INITIAL_VIEWPORTS`), Backgrounds, Measure, Outline, Highlight, and Interactions (`storybook/test`). Additional addons registered in `main.ts`:

- **`@storybook/addon-docs`**: Generates Autodocs pages with `toc: true` and TypeScript prop tables.
- **`@storybook/addon-themes`**: Configures `withThemeByClassName` toggling `""` (light) and `"dark"` on `html` to match `@custom-variant dark (&:is(.dark *));` in `apps/frontend/src/app/globals.css`.
- **`@storybook/addon-a11y`**: Adds the Accessibility panel, color-vision deficiency simulator, and Vitest `axe-core` assertions.
- **`@storybook/addon-vitest`**: Integrates the Storybook sidebar Test Widget with Vitest Chromium browser mode.
- **`storybook-addon-pseudo-states`**: Forces `:hover`, `:focus`, `:focus-visible`, and `:active` states in the Storybook toolbar and via `parameters.pseudo`.

## Component manifests and static linting

- **Static component manifests.** `features.componentsManifest: true` emits `storybook-static/manifests/components.json` during `build-storybook` (and serves `/manifests/components.html` in `storybook dev`) for machine-readable prop and story inspection. Storybook 10 only emits `manifests/docs.json` when standalone `.mdx` doc files exist, so it is not emitted while this repository uses CSF `autodocs`.
- **Oxlint JS plugins.** [`apps/frontend/.oxlintrc.json`](../../../apps/frontend/.oxlintrc.json) runs `eslint-plugin-storybook` and `eslint-plugin-testing-library` on `src/**/*.stories.{ts,tsx}` alongside native `no-restricted-imports` (banning `@storybook/react`, `@testing-library/*`, and `vitest`) and `no-restricted-properties` (banning `*ByTestId`), plus `storybook/no-uninstalled-addons` on `.storybook/main.ts`.
- **Fallow and diff coverage.** `.fallowrc.json` and `scripts/verify-diff-coverage/verify-diff-coverage.ts` exempt `*.stories.*` and `.storybook/**` from duplication and diff-coverage gates while `.storybook/utils/story-query-provider.unit.test.ts` keeps Storybook utilities unit-tested.
