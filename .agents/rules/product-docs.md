---
trigger: glob
globs: "site/content/docs/**, apps/cli/src/commands/**, apps/api/src/modules/**, apps/frontend/src/pages/**, packages/browser/src/**, packages/core/src/config.ts, packages/lighthouse/src/config/**, scripts/install/**"
description: "Keep DevTools Product Docs under site/content/docs/ synced when user-facing behavior or site pages change."
---

# Product Docs sync rule

Update affected Product Docs under `site/content/docs/` in the same change whenever user-facing behavior changes, unless docs are explicitly deferred. Internal Engineering Docs edits alone do not trigger Product Docs updates.

Read [site/README.md](../../site/README.md) before editing `site/content/docs/` for Fumadocs frontmatter, Lucide icons, MDX components, `meta.json` manifests, `/docs/...` link rules, `llms.txt` behavior, and end-user boundaries.

## Source-to-page sync map

| Changed source                                                                          | Product Docs pages to check                                                                                                              |
| :-------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/install/install.sh`                                                            | `site/content/docs/installation.mdx`                                                                                                     |
| `apps/cli/src/commands/update/**`                                                       | `site/content/docs/updating.mdx`, `site/content/docs/reference/cli.mdx`                                                                  |
| `apps/cli/src/commands/browser/**`, `packages/browser/src/**`                           | `site/content/docs/guides/browser-management.mdx`, `site/content/docs/guides/troubleshooting.mdx`, `site/content/docs/reference/cli.mdx` |
| `apps/cli/src/commands/lighthouse/**`, `packages/lighthouse/src/config/**`              | `site/content/docs/features/lighthouse/*.mdx`, `site/content/docs/guides/output-formats.mdx`, `site/content/docs/reference/cli.mdx`      |
| `apps/cli/src/commands/web/**`, `apps/frontend/src/pages/**`, `apps/api/src/modules/**` | `site/content/docs/features/web-dashboard.mdx`, `site/content/docs/quickstart.mdx`, `site/content/docs/reference/cli.mdx`                |
| `packages/core/src/config.ts`                                                           | `site/content/docs/reference/configuration.mdx`, `site/content/docs/installation.mdx`                                                    |

## Verification

Run after any `site/content/docs/**` change:

```bash
bun run lint:docs && bun run format:check && bunx turbo run build test --filter=@devtools/site
```
