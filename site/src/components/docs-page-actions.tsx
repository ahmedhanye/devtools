"use client";

import { useCopyButton } from "fumadocs-ui/utils/use-copy-button";
import { Check, Copy, ExternalLink } from "lucide-react";

export interface DocsPageActionsProps {
  readonly markdown: string;
  readonly githubUrl: string;
}

/**
 * Static-export-safe page action bar for copying pre-processed Markdown or opening the source file on GitHub.
 */
export function DocsPageActions({ markdown, githubUrl }: DocsPageActionsProps) {
  const [checked, onCopy] = useCopyButton(async () => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(markdown);
    }
  });

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-fd-border pb-4">
      <button
        type="button"
        onClick={onCopy}
        aria-label="Copy page as Markdown"
        className="inline-flex items-center gap-1.5 rounded-md border border-fd-border bg-fd-secondary/60 px-2.5 py-1.5 text-xs font-medium text-fd-secondary-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
      >
        {checked ? (
          <Check className="size-3.5 text-fd-primary" aria-hidden="true" />
        ) : (
          <Copy className="size-3.5" aria-hidden="true" />
        )}
        <span>{checked ? "Copied" : "Copy Markdown"}</span>
      </button>
      <a
        href={githubUrl}
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex items-center gap-1.5 rounded-md border border-fd-border bg-fd-background px-2.5 py-1.5 text-xs font-medium text-fd-muted-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
      >
        <ExternalLink className="size-3.5" aria-hidden="true" />
        <span>View on GitHub</span>
      </a>
    </div>
  );
}
