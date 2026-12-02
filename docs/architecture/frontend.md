# Frontend application architecture

Feature-Sliced Design (FSD) v2.1 topology, Next.js App Router static export, and Daemon asset delivery for `apps/frontend`.

## Layer topology and delivery flow

```mermaid
flowchart LR
  subgraph FSD ["apps/frontend/src (FSD v2.1 top-down)"]
    App["app/<br/>(App Router boundary adapters)"] --> Pages["pages/<br/>(Page compositions)"]
    Pages --> Features["features/<br/>(On demand)"]
    Features --> Entities["entities/<br/>(On demand)"]
    Entities --> Shared["shared/<br/>(UI, lib, api, tokens)"]
  end

  App --> Build["next build<br/>(output: export)"]
  Build --> Dist["apps/frontend/dist"]
  Dist --> Daemon["apps/cli Daemon<br/>(serves /* alongside /api/*)"]
```

| Layer       | Responsibility                                                                                                                                                                      | Public boundary             |
| :---------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------- |
| `app/`      | Thin App Router boundary adapters (`page.next.tsx`, `layout.next.tsx`), runtime context providers (`app/providers/`), and app-wide layout chrome (`app/layouts/app-shell/`).        | Next.js `pageExtensions`    |
| `pages/`    | Full-page compositions, page-scoped state, and query orchestration (supports domain slice groups such as `pages/lighthouse/{history,compare,run}`).                                 | `pages/<slice>/index.ts`    |
| `features/` | Reusable user interactions carrying business value, extracted when shared across distinct pages or app layouts (supports groups like `features/lighthouse/*`).                      | `features/<slice>/index.ts` |
| `entities/` | Reusable domain API clients, TanStack Query factories (`lighthouseQueries`), formatting models, and domain views (such as `entities/lighthouse-run`).                               | `entities/<slice>/index.ts` |
| `shared/`   | Reusable pure presentational UI (`shadcn/` and `blocks/` with zero business logic or upper-layer imports), fetch client, semantic theme tokens, and reactive query-param hydration. | `shared/<segment>/index.ts` |

## Static export and Daemon delivery

`apps/frontend/next.config.ts` sets `output: "export"`, `distDir: "dist"`, and `pageExtensions: ["next.tsx", "next.ts"]`:

- `bun --filter @devtools/frontend build` compiles static HTML, CSS, and client JS bundles into `apps/frontend/dist`.
- `startDaemon` (`apps/cli/src/daemon/daemon.ts`) serves these static files on `/*` while mounting `@devtools/api` on `/api/*`, avoiding a separate production Next.js server process.
- Runtime entity views route through flat static paths paired with query parameters (`?id=`, `?job=`, `?tab=`, `?runs=`, `?baseline=`) instead of dynamic `[id]` segments, per [ADR 0007](../adr/0007-static-export-query-param-routing.md).
- Frontend requests use relative `/api/*` paths (including SSE `EventSource` and `<iframe sandbox="allow-scripts allow-popups allow-downloads">` report views), and `apps/frontend` imports only browser-safe workspace packages (`@devtools/core` and `@devtools/lighthouse/schemas`), enforced by `.fallowrc.json`.

## Theme system and flash-free static export

`apps/frontend` supports **Light**, **Dark**, and **System** appearance modes (defaulting to **System**):

- **OKLCH design tokens (`apps/frontend/src/app/globals.css`):** `:root` (`color-scheme: light`) and `.dark` (`color-scheme: dark`) define full `oklch(...)` values adopting shadcn `base-nova` / `neutral` (`preset b0`) surfaces, monochrome `--primary` / `--sidebar-primary`, elevated dark cards/popovers, translucent dark borders/inputs, colorful `--chart-1..5`, and WCAG AA contrast-verified semantic status tokens (`--success*`, `--warning*`, `--info*`, `--destructive-subtle*`).
- **In-repo `useSyncExternalStore` theme store (`apps/frontend/src/shared/lib/theme/`):** Composes `createLocalStorageStore` (`apps/frontend/src/shared/lib/local-storage/`) and exports `useTheme()`, `setThemeMode()`, `THEME_STORAGE_KEY`, and `THEME_INIT_SCRIPT` via `@/shared/lib`. Subscribes to local mode changes, cross-tab `storage` events, and live `matchMedia("(prefers-color-scheme: dark)")` updates while guarding `localStorage` access with `try/catch`.
- **Synchronous `<head>` boot (`apps/frontend/src/app/layout.next.tsx`):** Next.js 16 App Router's `next/script` `beforeInteractive` defers inline scripts onto `self.__next_s`, which runs after first paint under `output: "export"`. Instead, the root Server Component layout renders `<html lang="en" suppressHydrationWarning>` and `<head><script>{THEME_INIT_SCRIPT}</script></head>` as a plain string child (avoiding `dangerouslySetInnerHTML` and React 19 client `<script>` warnings) so `.dark` and `document.documentElement.style.colorScheme` are applied synchronously before first paint.
- **Header switcher (`apps/frontend/src/features/theme-switcher/`):** Renders a compact `DropdownMenuRadioGroup` (`Light`, `Dark`, `System`) in `AppShell` next to `ActiveAuditJobIndicator`, using CSS-toggled `Sun` (`dark:hidden`) and `Moon` (`hidden dark:block`) trigger icons for frame-0 parity.

For FSD authoring rules, React 19 standards, and tear-free client hydration hooks, see [Frontend standards](../coding-standards/frontend.md); for Storybook portable stories and accessibility testing, see [Storybook component testing](../testing/stories.md).
