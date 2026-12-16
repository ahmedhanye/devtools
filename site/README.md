# DevTools Product Docs site (`@devtools/site`)

Fumadocs and Next.js static site hosting DevTools public Product Docs under `site/content/docs/`.

## Audience and content boundary

Write Product Docs for developers installing, configuring, and running DevTools. Keep monorepo workspace layouts, internal module paths, Architecture Decision Records, coding standards, and internal test suites out of `site/content/docs/`. When a reader needs contributor details, link outward to [`CONTRIBUTING.md`](../CONTRIBUTING.md).

## Content layout and frontmatter

Author pages as `.mdx` files under `site/content/docs/`. The loader in [`source.ts`](src/lib/source.ts) serves all pages under the `/docs` base URL and enables `statusBadgesPlugin` alongside dynamic Lucide icon lookup.

| Frontmatter field | Purpose                                             | Notes                                                                |
| :---------------- | :-------------------------------------------------- | :------------------------------------------------------------------- |
| `title`           | Page heading and navigation label                   | Required on every `.mdx` page.                                       |
| `description`     | Page subtitle, SEO metadata, and `llms.txt` summary | Keep to one concise sentence.                                        |
| `icon`            | Sidebar icon from `lucide-react`                    | Resolved dynamically by [`source.ts`](src/lib/source.ts).            |
| `status`          | Optional status badge (`new`, `beta`, `deprecated`) | Styled via `statusBadgesPlugin` in [`source.ts`](src/lib/source.ts). |

## Registered MDX components and plugins

Match the components registered in [`page.tsx`](src/app/docs/[[...slug]]/page.tsx) and the remark plugins configured in [`source.config.ts`](source.config.ts):

| Component or plugin            | Import or config source                                                                | Use for                                                  |
| :----------------------------- | :------------------------------------------------------------------------------------- | :------------------------------------------------------- |
| `Callout`                      | `fumadocs-ui/components/callout`                                                       | Prerequisites, caveats, and contributor links.           |
| `Tabs`, `Tab`                  | `fumadocs-ui/components/tabs`                                                          | OS or shell variants such as macOS and Linux.            |
| `Cards`, `Card`                | `fumadocs-ui/components/card`                                                          | Section landing links and next-step grids.               |
| `Steps`, `Step`                | `fumadocs-ui/components/steps`                                                         | Ordered multi-step procedures.                           |
| `Files`, `Folder`, `File`      | `fumadocs-ui/components/files`                                                         | User-facing output or cache directory layouts.           |
| `Accordions`, `Accordion`      | `fumadocs-ui/components/accordion`                                                     | Troubleshooting Q&A entries.                             |
| `TypeTable`                    | `fumadocs-ui/components/type-table`                                                    | Structured option and schema tables.                     |
| `Mermaid` / `remarkMdxMermaid` | [`mermaid.tsx`](src/components/mermaid.tsx) and [`source.config.ts`](source.config.ts) | Flowcharts and sequence diagrams.                        |
| `remarkNpm`                    | [`source.config.ts`](source.config.ts)                                                 | Package-manager command blocks with persisted tab state. |

## Navigation, links, and `llms.txt`

- **Sync navigation manifests.** Update `site/content/docs/meta.json` and nested folder manifests such as [`features/lighthouse/meta.json`](content/docs/features/lighthouse/meta.json) whenever adding, renaming, moving, or deleting a page so every file is listed and no entry points to a missing page.
- **Use `/docs/...` internal links.** Link between pages with `/docs/...` routes and `#heading` anchors. [`docs-llms.ts`](src/lib/docs-llms.ts) rewrites `/docs/...` links into absolute site URLs when generating `llms.txt` and `llms-full.txt`.

## Authoring rules

- **Organize around user journeys.** Structure pages by task progression: overview, installation, quickstart, updating, feature guides, troubleshooting, and reference. End setup and workflow pages with direct next-step links.
- **Keep every command runnable.** Include all prerequisites, shell `PATH` activation (such as `export PATH=...`), and a verification command right where a first-time user runs it. Document OS or architecture caveats and recovery steps for common failures.
- **Structure reference data in tables.** Put CLI commands, flags, defaults, environment variables, config keys, and exit codes in Markdown tables.
- **Maintain fence and path hygiene.** Verify every code fence closes cleanly and keep local machine paths out of tracked files.

## Development and verification

| Command                                             | Purpose                                                                                                       |
| :-------------------------------------------------- | :------------------------------------------------------------------------------------------------------------ |
| `bun run dev:site`                                  | Start the local Fumadocs dev server on port `3001`.                                                           |
| `bun run lint:docs`                                 | Validate MDX code fences, `/docs/...` links, `#heading` anchors, machine paths, and `meta.json` completeness. |
| `bun run format:check`                              | Verify Markdown and MDX formatting.                                                                           |
| `bunx turbo run build test --filter=@devtools/site` | Build the static export and run the `@devtools/site` test suite.                                              |
