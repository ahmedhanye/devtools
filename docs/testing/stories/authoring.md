# Story authoring

Standards for CSF3 structure, Feature-Sliced Design (FSD) sidebar hierarchy, visual state coverage, and deterministic isolation in `apps/frontend`.

## CSF3 template and colocation

Standalone component folders (`shared/ui/shadcn/<component>/`, `shared/ui/blocks/<component>/`, and `app/layouts/<layout>/`) colocate `<component>.tsx`, `<component>.stories.tsx`, and `index.ts`. Slice `ui/` directories (`pages/`, `features/`, `entities/`) omit `ui/index.ts` and export through their slice root `index.ts`.

```tsx
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Button } from "./button";

const meta = {
  title: "Shared/Shadcn/Button",
  component: Button,
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;
```

When a component has required props and stories use custom `render` functions, supply baseline `args` on `meta` so `StoryObj<typeof meta>` typechecks cleanly.

## FSD sidebar hierarchy and layout

Use explicit `title` strings matching the FSD layer rather than file-path auto-titles. `.storybook/preview.ts` sorts roots in `App`, `Pages`, `Features`, `Entities`, `Shared` order (`Blocks`, `Shadcn` under `Shared`).

| FSD location                   | Canonical `title` pattern      | `layout` parameter   |
| :----------------------------- | :----------------------------- | :------------------- |
| `app/layouts/<layout>/`        | `App/Layouts/<Layout>`         | `"fullscreen"`       |
| `pages/<group>/<slice>/ui/`    | `Pages/<Group>/<PageName>`     | `"fullscreen"`       |
| `features/<group>/<slice>/ui/` | `Features/<Group>/<Component>` | `"padded"` (default) |
| `entities/<slice>/ui/`         | `Entities/<Slice>/<Component>` | `"padded"` (default) |
| `shared/ui/blocks/<name>/`     | `Shared/Blocks/<Component>`    | `"padded"` (default) |
| `shared/ui/shadcn/<name>/`     | `Shared/Shadcn/<Component>`    | `"padded"` (default) |

## Visual states, tags, and decorators

- **Export `Default` first.** Name state variants by condition (`Loading`, `Empty`, `ErrorWithRetry`, `Disabled`) and interaction stories by user intent (`InteractiveOpenAndClose`, `SubmitValidationError`).
- **Cover required visual states.** Every component story file covers default, empty, invalid/error, loading (including loading skeletons with `data-slot="skeleton"`), and conditional states where applicable, plus visual variants, size variants, disabled states, and text overflow.
- **Global `autodocs` tag.** `.storybook/preview.ts` sets `tags: ["autodocs"]` globally; omit redundant per-file `tags: ["autodocs"]`. Use `"!autodocs"` or `"!dev"` to hide pure edge-case coverage stories from docs or the sidebar while keeping them in Vitest.
- **Keep stories deterministic and focused.** Never inject component-owned UI controls inside story wrappers. Wrap layout-sensitive components in a narrow container decorator (`max-w-xs border border-border p-4`) when testing truncation or wrapping.
- **Shared QueryClient and `fetch` stubbing.** Wrap TanStack Query components in `StoryQueryProvider` from `#storybook/utils/story-query-provider` (`apps/frontend/.storybook/utils/story-query-provider.tsx`) instead of duplicating `QueryClient` and `globalThis.fetch` boilerplate. Because `StoryQueryProvider` patches `globalThis.fetch` while mounted, concurrent inline stories on one Autodocs page with different handlers can overwrite each other or leave a stale stub on out-of-order unmount; set `parameters: { docs: { story: { inline: false } } }` or tag secondary variants `"!autodocs"` when stories in the same file need conflicting fetch responses. Keep all Storybook-only utilities under `apps/frontend/.storybook/`, never inside `apps/frontend/src/`.
