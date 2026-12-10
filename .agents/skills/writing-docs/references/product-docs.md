# Product Docs authoring guide

Repository-agnostic guide for writing, structuring, and maintaining end-user **Product Docs** (user-facing documentation sites, installation guides, quickstarts, feature guides, and CLI or configuration references).

## 1. Discover the active docs site at runtime

Before writing or editing Product Docs, inspect the repository's manifests, site configuration, and existing sibling pages to determine:

- **Content directory and file format:** Locate where user-facing pages live and whether they use MDX or Markdown.
- **Frontmatter schema:** Check existing pages for required fields (such as `title`, `description`, or `icon`).
- **UI components and formatting conventions:** Inspect the docs framework components already used in sibling pages (such as callouts, tabs, cards, or code groups) and match their exact syntax.
- **Navigation manifest and link base path:** Locate the navigation config or `meta.json` files and verify how page slugs and internal route links map to files on disk.
- **Validation and build commands:** Discover the docs linter, formatter, site build, and smoke-test commands from project manifests.

## 2. Write for end users and external coding agents

- **Focus on operating the product.** Document how users and external agents install, configure, run, troubleshoot, and integrate the product.
- **Separate product usage from contributor internals.** Keep monorepo workspace layouts, internal module paths, ADRs, coding standards, and internal test suites out of Product Docs. When contributors need internal details, link outward to the repository's contributor hub instead of mixing contributor procedures into user guides.

## 3. Structure around user journeys

- **Organize by task progression.** Group pages into clear journeys: overview, installation, quickstart, updating, feature guides, troubleshooting, and reference.
- **Provide clear next steps.** End setup and workflow pages with direct links to the next logical guide or reference page.
- **Keep reference pages complete and scannable.** Use tables for commands, flags, defaults, environment variables, config keys, and exit codes.

## 4. Make every command runnable and complete

- **Include every prerequisite in the flow.** When an install or setup step modifies shell profiles, writes to a user bin directory, or relies on an external runtime (such as a browser or system dependency), show the exact session activation command (for example, `export PATH=...`), shell reload step, and verification command right where a first-time user runs it.
- **Verify every claim against live code.** Cross-check every CLI command, flag name, default value, environment variable, configuration schema key, storage path, and output format against live source code and CLI `--help` output.
- **Show clear recovery paths.** Include concrete platform caveats (OS/architecture differences, permission or quarantine prompts) and actionable troubleshooting steps for common failure modes.

## 5. Keep navigation, links, and formatting synchronized

- **Sync navigation manifests.** Whenever you add, rename, move, or delete a page, update the directory's navigation manifest so every page is listed and no entry points to a missing file.
- **Verify links, anchors, and fences.** Confirm every internal page link and `#heading` anchor resolves to a real page and heading, code fences are balanced, and zero local machine paths leak into tracked pages.
- **Run site verification.** Run the repository's docs linter, formatter, and docs site build or smoke checks before finishing.
