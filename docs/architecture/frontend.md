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
  Build --> Out["apps/frontend/out"]
  Out --> Daemon["apps/cli Daemon<br/>(serves /* alongside /api/*)"]
```

| Layer       | Responsibility                                                                                                                                                          | Public boundary             |
| :---------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------- |
| `app/`      | Thin App Router adapters (`page.next.tsx`, `layout.next.tsx`), runtime providers (`app/providers/`), and app-wide layout chrome (`app/layouts/app-shell/`).             | Next.js `pageExtensions`    |
| `pages/`    | Full-page compositions, page-scoped state, and query orchestration (e.g., `pages/lighthouse/{history,compare,run}`).                                                    | `pages/<slice>/index.ts`    |
| `features/` | Reusable user interactions shared across distinct pages or app layouts (e.g., `features/lighthouse/*`).                                                                 | `features/<slice>/index.ts` |
| `entities/` | Reusable domain API clients, TanStack Query factories (`lighthouseQueries`), formatting models, and views (e.g., `entities/lighthouse-run`).                            | `entities/<slice>/index.ts` |
| `shared/`   | Pure presentational UI (`shadcn/`, `blocks/` with zero business logic or upper-layer imports), fetch client, semantic theme tokens, and reactive query-param hydration. | `shared/<segment>/index.ts` |

## Static export and Daemon delivery

`apps/frontend/next.config.ts` sets `output: "export"` and `pageExtensions: ["next.tsx", "next.ts"]`:

- `bun --filter @devtools/frontend build` outputs static HTML, CSS, and client JS to `apps/frontend/out` (caching incrementally in `.next/`).
- `startDaemon` (`apps/cli/src/daemon/daemon.ts`) serves `apps/frontend/out` as the default workspace static asset directory on `/*` and mounts `@devtools/api` on `/api/*`; see [Request multiplexing and port resolution](cli-and-daemon.md#request-multiplexing-and-port-resolution) for the static asset resolution order.
- Entity routes use flat static paths with query parameters (`?id=`, `?job=`, `?tab=`, `?runs=`, `?baseline=`) instead of dynamic `[id]` segments ([ADR 0007](../adr/0007-static-export-query-param-routing.md)).
- Browser fetches, SSE `EventSource`, and `<iframe sandbox="allow-scripts allow-popups allow-downloads">` report URLs use relative `/api/*` paths. `apps/frontend` imports only `@devtools/core` and `@devtools/lighthouse/schemas` ([Dependency boundaries](monorepo.md#dependency-boundaries)).

## Theme system and flash-free boot

Supports **Light**, **Dark**, and **System** modes (default: **System**):

- **OKLCH tokens.** `apps/frontend/src/app/globals.css` defines `:root` (`color-scheme: light`) and `.dark` (`color-scheme: dark`) `oklch(...)` values, including semantic status tokens (`--success*`, `--warning*`, `--info*`, `--destructive-subtle*`).
- **External store.** `apps/frontend/src/shared/lib/theme/` wraps `createLocalStorageStore` via `useSyncExternalStore` (`useTheme()`, `setThemeMode()`, `THEME_STORAGE_KEY`, `THEME_INIT_SCRIPT`), syncing mode changes, cross-tab `storage` events, and `matchMedia("(prefers-color-scheme: dark)")` with guarded `localStorage`.
- **Synchronous `<head>` boot.** Because Next.js `beforeInteractive` scripts run after first paint under `output: "export"`, `apps/frontend/src/app/layout.next.tsx` renders `<head><script>{THEME_INIT_SCRIPT}</script></head>` as a plain string child to apply `.dark` and `colorScheme` before first paint.
- **Header switcher.** `apps/frontend/src/features/theme-switcher/` renders a `DropdownMenuRadioGroup` in `AppShell` with CSS-toggled `Sun` and `Moon` icons.

For authoring rules, see [Frontend standards](../coding-standards/frontend.md); for stories and a11y testing, see [Storybook component testing](../testing/stories.md).
