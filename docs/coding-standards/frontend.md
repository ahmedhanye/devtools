# Frontend application standards and FSD v2.1

Authoring rules for Feature-Sliced Design (FSD) v2.1 slices, React 19 patterns, and browser boundaries in `apps/frontend`. For topology and static export delivery, see [Frontend application architecture](../architecture/frontend.md); for Storybook testing, see [Storybook component testing](../testing/stories.md).

## FSD v2.1 layer and slice rules

`apps/frontend` uses [Feature-Sliced Design v2.1](https://feature-sliced.design/) without `widgets`, enforced by [`.fallowrc.json`](../../.fallowrc.json) and `bun run lint:fsd`:

- **Slice groups without barrels.** Domain folders (`src/pages/lighthouse/{history,compare,run}/`, `src/features/lighthouse/{trigger-audit,inspect-run,active-audit-job}/`) are namespaces only: no group `index.ts`, no shared files directly inside the group folder, and no cross-imports between siblings.
- **Pages-first extraction.** Start UI, hooks, and fetching in `src/pages/<page>/`. Extract to `features/` or `entities/` only when reused across distinct pages or the app shell.
- **TanStack Query placement.** Place shared `queryOptions` factories and API clients in `entities/<entity>/api/` (e.g., `lighthouseQueries`); keep page-exclusive queries in `pages/<slice>/api/`.
- **Barrel layout.** `shared/ui/index.ts` re-exports from component-folder barrels (`./shadcn/<component>`, `./blocks/<block>`) with no aggregate `shadcn/index.ts` or `blocks/index.ts`. `shared/lib/index.ts` imports concrete helper files directly with no nested subfolder barrels. Standalone folders (`shared/ui/{shadcn,blocks}/<name>/`, `app/layouts/<layout>/`) expose their component via a folder-root `index.ts`.
- **Thin App Router adapters.** Keep `apps/frontend/src/app/` (`page.next.tsx`, `layout.next.tsx`) thin, delegating straight to `src/pages/`. Never add dynamic `[id]` segments ([ADR 0007](../adr/0007-static-export-query-param-routing.md)).
- **`ui/` purity and naming.**
  - Restrict hooks in `ui/*.tsx` to local visual state (chart/dialog toggles) and shared hydration/presentation hooks (`useIsMounted()`, `useTheme()`).
  - Put data-fetching and controller hooks in `model/` (with `*.unit.test.ts`) and transport/query factories in `api/`.
  - Keep unexported helpers in `*.tsx` to JSX sub-renderers only. Extract pure branching, formatting, and state derivation into `model/`, `app/layouts/<layout>/`, or co-located `.ts` modules under `shared/ui/{shadcn,blocks}/<name>/` with `*.unit.test.ts`.
  - Name files in lowercase `kebab-case` domain nouns (`service-status-card.tsx`), not generic roles (`component.tsx`, `types.ts`, `utils.ts`).

### `ui/` segment layout

Each UI `.tsx` exports one component. Slice `ui/` folders omit `ui/index.ts` (exports live in slice root `index.ts`). Colocated `*.stories.tsx` files are also allowed in `ui/` (and folder roots); see [Storybook component testing](../testing/stories.md) for colocation and testing rules.

| Location                            | Allowed files in `ui/` (or folder root; plus colocated `*.stories.tsx`)                   | Internal sub-sections                                                                                                  |
| :---------------------------------- | :---------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------- |
| `app/layouts/<layout>/`             | `<layout>.tsx`, optional `<layout>-*.ts`, `*.unit.test.ts`, `index.ts`                    | JSX sub-renderers inside `<layout>.tsx`; pure branching/navigation helpers in co-located `.ts` with `*.unit.test.ts`   |
| `pages/<slice>/ui/`                 | `page.tsx`                                                                                | JSX sub-renderers inside `page.tsx`; pure logic and hooks in `pages/<slice>/model/` with `*.unit.test.ts`              |
| `features/<slice>/ui/`              | `<feature>.tsx`                                                                           | JSX sub-renderers inside `<feature>.tsx`; pure logic and hooks in `features/<slice>/model/` with `*.unit.test.ts`      |
| `entities/<slice>/ui/`              | Publicly exported `<component>.tsx`                                                       | JSX sub-renderers inside the owning component; pure logic and hooks in `entities/<slice>/model/` with `*.unit.test.ts` |
| `shared/ui/{shadcn,blocks}/<name>/` | `<name>.tsx`, optional `<name>.variants.ts`, `*-helpers.ts`, `*.unit.test.ts`, `index.ts` | JSX sub-renderers inside `<name>.tsx`; pure helpers and non-JSX hooks in co-located `.ts` with `*.unit.test.ts`        |

## React 19 and design system

Shadcn, token, React Compiler, and design rules are enforced by [`apps/frontend/.oxlintrc.json`](../../apps/frontend/.oxlintrc.json), [`site/.oxlintrc.json`](../../site/.oxlintrc.json) (both running `oxlint-plugin-react-doctor`), and root [`.oxlintrc.json`](../../.oxlintrc.json). Both `apps/frontend/next.config.ts` and `site/next.config.mjs` enable `reactCompiler: true` and `reactStrictMode: true` (`react-perf/jsx-no-new-{object,array}-as-prop` are disabled accordingly).

- **React 19 APIs.** Accept `ref` as a regular prop (no `React.forwardRef`). Render `<Context value={val}>` (no `.Provider`) and read with `use(Context)`.
- **Semantic theme tokens.** Use tokens (`bg-primary`, `bg-success-subtle`, `text-muted-foreground`, `border-border`) instead of raw palette classes (`bg-blue-500`), inline `style` props, or arbitrary bracket values (`w-[360px]`). Prefer CVA variants or static lookup records over dynamic class strings.
- **Layout-only `className`.** Consumers pass `className` for layout and spacing only. For new shadcn visual treatments, add a prop or CVA variant in `src/shared/ui/shadcn/` rather than bypassing `shadcn/no-restyle` or duplicating in `shared/ui/blocks/`.
- **Tailwind v4 data-attribute selectors.** `globals.css` imports `shadcn/tailwind.css` for shadcn `@custom-variant` rules (`data-open`, `data-closed`, `data-selected`, `data-horizontal`, `data-vertical`). For `group-data-*` or custom value-bearing attributes, use explicit matchers (`data-[orientation=horizontal]:`).
- **Explicit variants and `@base-ui/react`.** Prefer CVA variants over conflicting boolean flags (`isSuccess`, `isPending`). Use `render` props rather than Radix `asChild`.

## Browser boundaries and async lifecycles

- **Tear-free hydration.** Guard client-only UI with `useIsMounted()`. Use `useNativeSearchParams()` and `updateNativeSearchParams()` from `@/shared/lib` for query parameters.
- **Relative API transport.** Use relative `/api/*` paths for fetches, `EventSource`, and report `<iframe>` URLs.
- **Browser global guards.** Guard `window`, `document`, `localStorage`, and `sessionStorage` with `typeof window !== "undefined"`.
- **Scoped abort controllers.** Create an `AbortController` per request/poll and abort on unmount or dependency changes. Wrap DOM event handlers (`() => handleClick()`) so events never leak into `AbortSignal` parameters.
