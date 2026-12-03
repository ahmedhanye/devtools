# Storybook component testing

Canonical hub for authoring CSF3 stories, running Chromium Vitest story tests, automating WCAG 2.1/2.2 AA accessibility checks, and configuring Storybook in `apps/frontend`.

## Core invariants

- **Zero UI component `.test.tsx` files.** Presentational components across `apps/frontend/src/{app/layouts,pages,features,entities,shared}/` are tested exclusively through co-located `*.stories.tsx` files.
- **1:1 component-to-story colocation.** Every UI `.tsx` component exports one React component and pairs 1:1 with a sibling `*.stories.tsx` file.
- **Named `const meta` with `satisfies`.** Every story file imports `Meta` and `StoryObj` from `@storybook/nextjs-vite`, declares `const meta = { ... } satisfies Meta<typeof Component>;`, exports `default meta;`, and types stories as `type Story = StoryObj<typeof meta>;`.
- **Browser-instrumented test utilities.** Import `expect`, `fn`, `userEvent`, `waitFor`, and `within` exclusively from `storybook/test` (never `@testing-library/*` or `vitest`).
- **Automated accessibility gating.** `@storybook/addon-a11y` runs automated `axe-core` WCAG 2.1/2.2 AA checks in headless Chromium across both light and dark (`html.dark`) themes with `parameters.a11y.test: "error"`.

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

## Story guides

| Guide                                                    | Read when                                                                                             |
| :------------------------------------------------------- | :---------------------------------------------------------------------------------------------------- |
| [Story authoring](stories/authoring.md)                  | Writing CSF3 stories, FSD `title` hierarchies, visual states, tags, or `StoryQueryProvider` wrappers. |
| [Testing and accessibility](stories/testing-and-a11y.md) | Writing `play()` interaction tests, auditing portaled overlays, or running Vitest Chromium suites.    |
| [Configuration and addons](stories/config-and-addons.md) | Updating `.storybook/`, installed addons, Tailwind v4 theming, component manifests, or Oxlint rules.  |
