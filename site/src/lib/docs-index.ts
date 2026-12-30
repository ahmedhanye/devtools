import fs from "node:fs";
import path from "node:path";

import type { StructuredData } from "fumadocs-core/mdx-plugins";
import type { Page } from "fumadocs-core/source";

export function parseMarkdownMetadata(raw: string): {
  title: string;
  description?: string;
  content: string;
} {
  const emptyMatch = /^---\r?\n---\r?\n([\s\S]*)$/.exec(raw);
  if (emptyMatch?.[1] !== undefined) {
    return {
      title: "DevTools Documentation",
      description: undefined,
      content: emptyMatch[1].trim(),
    };
  }

  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(raw);
  if (match?.[2] === undefined) {
    return {
      title: "DevTools Documentation",
      description: undefined,
      content: raw.trim(),
    };
  }

  const frontmatterStr = match[1] ?? "";
  const bodyContent = match[2].trim();

  let title: string | undefined;
  let description: string | undefined;

  const titleMatch = /^title:\s*(.+)$/m.exec(frontmatterStr);
  if (titleMatch?.[1] !== undefined && titleMatch[1].length > 0) {
    title = titleMatch[1].trim().replace(/^['"]|['"]$/g, "");
  }

  const descMatch = /^description:\s*(.+)$/m.exec(frontmatterStr);
  if (descMatch?.[1] !== undefined && descMatch[1].length > 0) {
    description = descMatch[1].trim().replace(/^['"]|['"]$/g, "");
  }

  return {
    title:
      title !== undefined && title.length > 0
        ? title
        : "DevTools Documentation",
    description,
    content: bodyContent,
  };
}

function readConfinedDocFile(
  candidatePath: string,
  docsRoot: string,
): string | null {
  try {
    const canonicalRoot = fs.realpathSync(docsRoot);
    const canonicalTarget = fs.realpathSync(candidatePath);
    if (
      canonicalTarget !== canonicalRoot &&
      !canonicalTarget.startsWith(`${canonicalRoot}${path.sep}`)
    ) {
      return null;
    }
    if (!fs.statSync(canonicalTarget).isFile()) {
      return null;
    }
    // fallow-ignore-next-line security-sink -- canonical realpath is confined within canonical docsRoot
    return fs.readFileSync(canonicalTarget, "utf-8");
  } catch {
    return null;
  }
}

function isStructuredData(value: unknown): value is StructuredData {
  return (
    typeof value === "object" &&
    value !== null &&
    "headings" in value &&
    Array.isArray(value.headings) &&
    "contents" in value &&
    Array.isArray(value.contents)
  );
}

function hasFullPathInfo(info: unknown): boolean {
  return (
    typeof info === "object" &&
    info !== null &&
    "fullPath" in info &&
    typeof info.fullPath === "string" &&
    info.fullPath.length > 0
  );
}

function readRawBodyIfString(page: Page, docsRoot: string): string | null {
  const rawBody = "body" in page.data ? page.data.body : undefined;
  return typeof rawBody === "string"
    ? readConfinedDocFile(rawBody, docsRoot)
    : null;
}

function readFrontmatterFallback(
  page: Page,
  docsRoot: string,
): { title: string; description?: string; content: string } | null {
  const rawInfo = "info" in page.data ? page.data.info : undefined;
  if (!hasFullPathInfo(rawInfo)) return null;
  const raw = readConfinedDocFile(path.resolve(docsRoot, page.path), docsRoot);
  return raw !== null ? parseMarkdownMetadata(raw) : null;
}

export function resolvePageDetails(
  page: Page,
  options?: { docsRoot?: string },
): {
  title: string;
  description?: string;
  content: string;
} {
  const docsRoot =
    options?.docsRoot ?? path.resolve(process.cwd(), "content/docs");
  const rawBody = readRawBodyIfString(page, docsRoot);
  if (rawBody !== null) {
    return parseMarkdownMetadata(rawBody);
  }

  const title = (page.data as { title?: string }).title;
  const description = (page.data as { description?: string }).description;
  if (title !== undefined && title.length > 0) {
    return { title, description, content: description ?? "" };
  }

  return (
    readFrontmatterFallback(page, docsRoot) ?? {
      title: "DevTools Documentation",
      description,
      content: description ?? "",
    }
  );
}

function isAsyncLoader(value: unknown): value is () => Promise<unknown> {
  return typeof value === "function";
}

export async function buildSearchIndex(page: Page): Promise<{
  title: string;
  description: string | undefined;
  url: string;
  id: string;
  structuredData: StructuredData;
}> {
  const details = resolvePageDetails(page);

  let rawStructured: unknown;
  if ("structuredData" in page.data) {
    const candidate: unknown = page.data.structuredData;
    rawStructured = isAsyncLoader(candidate) ? await candidate() : candidate;
  } else if ("load" in page.data && isAsyncLoader(page.data.load)) {
    const loaded: unknown = await page.data.load();
    if (
      typeof loaded === "object" &&
      loaded !== null &&
      "structuredData" in loaded
    ) {
      rawStructured = loaded.structuredData;
    }
  }

  let structuredData = isStructuredData(rawStructured)
    ? rawStructured
    : undefined;

  structuredData ??= {
    headings: [{ id: "overview", content: details.title }],
    contents: [
      {
        heading: undefined,
        content:
          details.content.length > 0
            ? details.content
            : (details.description ?? ""),
      },
    ],
  };

  return {
    title: details.title,
    description: details.description,
    url: page.url,
    id: page.url,
    structuredData,
  };
}
