// fallow-ignore-file security-sink -- SVG is produced with securityLevel="strict" and sanitized via sanitizeMermaidSvg
"use client";

import { useTheme } from "next-themes";
import React, { useEffect, useId, useMemo, useRef, useState } from "react";

import { getMermaidThemeConfig, sanitizeMermaidSvg } from "../lib/mermaid";

export interface MermaidProps {
  chart: string;
  title?: string;
  description?: string;
  className?: string;
  /** Pre-rendered SVG markup for SSR or testing seam */
  initialSvg?: string;
}

function resolveMermaidMeta(
  rawId: string,
  title?: string,
  description?: string,
) {
  const descId = `mermaid_desc_${rawId}`;
  return {
    uniqueId: `mermaid_${rawId}`,
    descId,
    ariaLabel:
      title !== undefined && title.length > 0 ? title : "Diagram visualization",
    ariaDescribedBy:
      description !== undefined && description.length > 0 ? descId : undefined,
  };
}

async function renderMermaidSvg(
  renderId: string,
  chart: string,
  resolvedTheme: string | undefined,
): Promise<string> {
  const mermaidModule = (await import("mermaid")).default;
  const config = getMermaidThemeConfig(resolvedTheme);
  mermaidModule.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    ...config,
  });
  const { svg } = await mermaidModule.render(renderId, chart.trim());
  return svg;
}

function useMermaidSvg(
  chart: string,
  uniqueId: string,
  resolvedTheme: string | undefined,
  initialSvg: string | undefined,
): { readonly svgContent: string | null; readonly hasError: boolean } {
  const [svgContent, setSvgContent] = useState<string | null>(
    initialSvg ?? null,
  );
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || chart.length === 0) return undefined;
    let isMounted = true;
    void renderMermaidSvg(`${uniqueId}_${Date.now()}`, chart, resolvedTheme)
      .then((svg) => {
        if (!isMounted) return undefined;
        setSvgContent(svg);
        setHasError(false);
        return undefined;
      })
      .catch(() => {
        if (isMounted) setHasError(true);
      });
    return () => {
      isMounted = false;
    };
  }, [chart, resolvedTheme, uniqueId]);

  return { svgContent, hasError };
}

export function Mermaid({
  chart,
  title,
  description,
  className = "",
  initialSvg,
}: MermaidProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const rawId = useId().replace(/:/g, "_");
  const { uniqueId, descId, ariaLabel, ariaDescribedBy } = resolveMermaidMeta(
    rawId,
    title,
    description,
  );
  const { resolvedTheme } = useTheme();
  const { svgContent, hasError } = useMermaidSvg(
    chart,
    uniqueId,
    resolvedTheme,
    initialSvg,
  );

  const innerHtml = useMemo(
    () =>
      svgContent !== null && svgContent.length > 0
        ? { __html: sanitizeMermaidSvg(svgContent) }
        : undefined,
    [svgContent],
  );

  return (
    <figure
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      className={`my-6 w-full overflow-x-auto rounded-lg border border-fd-border bg-fd-card/50 p-4 transition-colors ${className}`}
    >
      {title !== undefined && title.length > 0 ? (
        <figcaption className="mb-3 text-center text-sm font-medium text-fd-foreground">
          {title}
        </figcaption>
      ) : null}

      {hasError ? (
        <div className="rounded border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-400">
          <p className="font-semibold">Unable to render diagram</p>
          <pre className="mt-1 overflow-x-auto whitespace-pre font-mono">
            {chart}
          </pre>
        </div>
      ) : svgContent !== null && svgContent.length > 0 ? (
        <div
          ref={containerRef}
          className="flex w-full justify-center [&>svg]:h-auto [&>svg]:max-w-full"
          dangerouslySetInnerHTML={innerHtml}
        />
      ) : (
        <div
          ref={containerRef}
          className="flex min-h-[60px] w-full items-center justify-center text-xs text-fd-muted-foreground"
        >
          <span className="sr-only">Loading diagram</span>
          <pre className="hidden font-mono text-xs">{chart}</pre>
        </div>
      )}

      {description !== undefined && description.length > 0 ? (
        <p id={descId} className="sr-only">
          {description}
        </p>
      ) : null}
    </figure>
  );
}
