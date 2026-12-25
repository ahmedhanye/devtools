# Frontend application standards and FSD v2.1

Authoring rules for Feature-Sliced Design (FSD) v2.1 slices, React 19 patterns, and browser boundaries in `apps/frontend`. For layer topology and static export delivery, see [Frontend application architecture](../architecture/frontend.md); for Storybook authoring and testing, see [Storybook component testing](../testing/stories.md).

## FSD v2.1 layer and slice rules

`apps/frontend` adopts [Feature-Sliced Design v2.1](https://feature-sliced.design/) (omitting `widgets`), enforced via [`.fallowrc.json`](../../.fallowrc.json) and `bun run lint:fsd`. Apply these repository-specific rules:

- **Slice groups without barrels.** Domain folders such as `src/pages/lighthouse/{history,compare,run}/` and `src/features/lighthouse/{trigger-audit,inspect-run,active-audit-job}/` act as namespaces only: keep no group-level `index.ts`, no shared files directly in the group folder, and no imports between sibling slices.
- **Pages-first extraction rule.** Start page UI, hooks, and fetching in `apps/frontend/src/pages/<page>/`, extracting to `features/` or `entities/` only when reused across distinct pages or the app shell.
- **TanStack Query placement.** Put shared `queryOptions` factories and API clients in `entities/<entity>/api/` (such as `lighthouseQueries`) for shared invalidation; keep page-exclusive queries in `pages/<slice>/api/`.
- **Barrel layout.** `shared/ui/index.ts` exports from component-folder barrels (`./shadcn/<component>`, `./blocks/<block>`) without an aggregate `shared/ui/shadcn/index.ts` or `shared/ui/blocks/index.ts` barrel, while `shared/lib/index.ts` imports concrete helper files directly without nested subfolder `index.ts` barrels. Standalone component folders (`shared/ui/shadcn/<component>/`, `shared/ui/blocks/<component>/`, and `app/layouts/<layout>/`) expose their public component through a folder-root `index.ts`.
- **Thin App Router adapters.** Keep `apps/frontend/src/app/` (`page.next.tsx`, `layout.next.tsx`) thin, delegating immediately to `src/pages/`. `app/providers/` holds runtime context providers and `app/layouts/` holds app-wide layout chrome (`AppShell`). Never add dynamic `[id]` segments under static export ([ADR 0007](../adr/0007-static-export-query-param-routing.md)).
- **Strict `ui/` purity and naming.** Keep `ui/*.tsx` presentational: hooks in `ui/*.tsx` are restricted to local visual interaction state (such as chart or dialog toggles) and shared hydration or presentation hooks (`useIsMounted()`, `useTheme()`), while data-fetching and controller hooks live in `model/` (with `*.unit.test.ts`) and transport/query factories live in `api/`. Unexported helpers inside `*.tsx` are restricted to JSX sub-renderers only; extract pure branching, formatting, and state-derivation helpers into slice `model/`, `app/layouts/<layout>/`, or co-located `.ts` modules under `shared/ui/{shadcn,blocks}/<name>/` with `*.unit.test.ts`. Name files in lowercase `kebab-case` using domain nouns (`service-status-card.tsx`), never generic role names (`component.tsx`, `types.ts`, `utils.ts`).

### `ui/` segment layout and 1:1 Storybook colocation

Every UI `.tsx` file exports one React component and pairs 1:1 with a `*.stories.tsx` file per [Storybook component testing](../testing/stories.md). Slice `ui/` directories omit `ui/index.ts` because exports live in the slice root `index.ts`.

| Location                            | Allowed files in `ui/` (or folder root)                                                        | Internal sub-sections                                                                                                  |
| :---------------------------------- | :--------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------- |
| `app/layouts/<layout>/`             | `<layout>.tsx`, `<layout>.stories.tsx`, optional `<layout>-*.ts`, `*.unit.test.ts`, `index.ts` | JSX sub-renderers inside `<layout>.tsx`; pure branching/navigation helpers in co-located `.ts` with `*.unit.test.ts`   |
| `pages/<slice>/ui/`                 | `page.tsx` and `page.stories.tsx`                                                              | JSX sub-renderers inside `page.tsx`; pure logic and hooks in `pages/<slice>/model/` with `*.unit.test.ts`              |
| `features/<slice>/ui/`              | `<feature>.tsx` and `<feature>.stories.tsx`                                                    | JSX sub-renderers inside `<feature>.tsx`; pure logic and hooks in `features/<slice>/model/` with `*.unit.test.ts`      |
| `entities/<slice>/ui/`              | Publicly exported `<component>.tsx` and `<component>.stories.tsx`                              | JSX sub-renderers inside the owning component; pure logic and hooks in `entities/<slice>/model/` with `*.unit.test.ts` |
| `shared/ui/{shadcn,blocks}/<name>/` | `<name>.tsx`, `<name>.stories.tsx`, optional `<name>.variants.ts`, `*-helpers.ts`, `index.ts`  | JSX sub-renderers inside `<name>.tsx`; pure helpers and non-JSX hooks in co-located `.ts` with `*.unit.test.ts`        |

## React 19 and design system

Lint rules for shadcn, design tokens, and React performance are enforced by [`apps/frontend/.oxlintrc.json`](../../apps/frontend/.oxlintrc.json) and root [`.oxlintrc.json`](../../.oxlintrc.json).

- **Modern React 19 APIs.** Pass `ref` directly in component props (no `React.forwardRef`). Render `<Context value={val}>` without `.Provider` and read contexts with `use(Context)`.
- **Semantic theme tokens.** Use design tokens (`bg-primary`, `bg-success-subtle`, `text-muted-foreground`, `border-border`) instead of raw Tailwind palette classes (`bg-blue-500`), inline `style` props, or arbitrary bracket values (`w-[360px]`). Prefer CVA variants or static lookup records over dynamic template-string classes.
- **Layout-only `className`.** Consumers pass `className` only for layout and spacing; internal colors, typography, padding, and borders live inside the component. When a shadcn component needs a new visual treatment, add an explicit prop or CVA variant in `src/shared/ui/shadcn/` rather than bypassing `shadcn/no-restyle` or duplicating it in `shared/ui/blocks/`.
- **Tailwind v4 data-attribute selectors.** `apps/frontend/src/app/globals.css` imports `shadcn/tailwind.css` for shadcn `@custom-variant` rules (`data-open`, `data-closed`, `data-selected`, `data-horizontal`, `data-vertical`). For `group-data-*` or custom value-bearing attributes, use explicit value matchers (`data-[orientation=horizontal]:`) instead of bare presence matchers (`data-horizontal:`).
- **Explicit variants and headless components.** Prefer CVA variants or dedicated variant components over conflicting boolean flags (`isSuccess`, `isPending`). Use `@base-ui/react` with the `render` prop pattern rather than Radix `asChild`.

## Browser boundaries and async lifecycles

- **Tear-free client hydration.** Guard client-only UI with `useIsMounted()`. Read URL query parameters with `useNativeSearchParams()` and mutate same-route query parameters with `updateNativeSearchParams()` from `@/shared/lib` to avoid hydration mismatches, top-level Suspense requirements, and stale same-route state.
- **Relative API transport.** Issue browser fetches, `EventSource` SSE streams, and report `<iframe>` URLs against relative `/api/*` paths so static exports work under any Daemon port.
- **Browser global guards.** Guard `window`, `document`, `localStorage`, and `sessionStorage` with `typeof window !== "undefined"` and server-safe fallbacks.
- **Scoped abort controllers.** Create an `AbortController` per polling or fetch request and abort in-flight work on unmount or dependency changes. Wrap DOM event handlers (`() => handleClick()`) so DOM events never leak into `AbortSignal` or parameter slots.
