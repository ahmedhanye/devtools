import { loader } from "fumadocs-core/source";
import { statusBadgesPlugin } from "fumadocs-core/source/plugins/status-badges";
import { defineDocs } from "fumadocs-mdx/macro";
import { icons } from "lucide-react";
import { createElement, type ReactElement } from "react";

const docs = defineDocs({
  dir: "content/docs",
  docs: {
    postprocess: {
      includeProcessedMarkdown: true,
    },
  },
});

const iconRegistry = new Map(Object.entries(icons));

/** Resolves a Lucide icon element by name for documentation navigation entries. */
export function resolveDocsIcon(icon?: string): ReactElement | undefined {
  if (icon === undefined || icon.length === 0) return undefined;
  const Comp = iconRegistry.get(icon);
  if (!Comp) return undefined;
  return createElement(Comp, { className: "size-4 text-fd-primary" });
}

/** Renders a styled badge element for documentation page status annotations. */
export function renderDocsStatusBadge(status: string): ReactElement {
  const variants: Record<string, string> = {
    new: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
    beta: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
    deprecated:
      "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20",
  };
  return createElement(
    "span",
    {
      className: `text-[10px] uppercase font-semibold px-1.5 py-0.5 rounded border ${variants[status] ?? "bg-fd-muted text-fd-muted-foreground border-fd-border"}`,
    },
    status,
  );
}

export const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
  plugins: [
    statusBadgesPlugin({
      renderBadge: renderDocsStatusBadge,
    }),
  ],
  icon: resolveDocsIcon,
});

/**
 * Resolves a documentation page from catch-all route segments, falling back to `/docs` for the root index.
 */
export function resolveDocPage(
  slug?: string[],
): ReturnType<typeof source.getPage> {
  return slug === undefined || slug.length === 0
    ? (source.getPage([]) ?? source.getPageByUrl("/docs"))
    : source.getPage(slug);
}
