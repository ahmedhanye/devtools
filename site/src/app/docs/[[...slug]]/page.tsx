import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { Callout } from "fumadocs-ui/components/callout";
import { Card, Cards } from "fumadocs-ui/components/card";
import { File, Folder, Files } from "fumadocs-ui/components/files";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { TypeTable } from "fumadocs-ui/components/type-table";
import defaultMdxComponents from "fumadocs-ui/mdx";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from "fumadocs-ui/page";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DocsPageActions } from "@/components/docs-page-actions";
import { JsonLd } from "@/components/json-ld";
import { Mermaid } from "@/components/mermaid";
import { resolvePageDetails } from "@/lib/docs-index";
import { GITHUB_REPO_URL } from "@/lib/landing/content";
import { buildDocsJsonLd, buildSharedSocialImages } from "@/lib/seo";
import { SITE_TITLE, buildSiteUrl } from "@/lib/site-config";
import { resolveDocPage, source } from "@/lib/source";

const BREADCRUMB_CONFIG = { enabled: true } as const;
const TOC_CONFIG = { enabled: true, style: "clerk" } as const;
const TOC_POPOVER_CONFIG = { enabled: true, style: "clerk" } as const;

const MDX_COMPONENTS = {
  ...defaultMdxComponents,
  Step,
  Steps,
  Tab,
  Tabs,
  Card,
  Cards,
  File,
  Folder,
  Files,
  Accordion,
  Accordions,
  TypeTable,
  Callout,
  Mermaid,
};

interface PageProps {
  params: Promise<{
    slug?: string[];
  }>;
}

function resolvePageMetadataText(
  page: NonNullable<ReturnType<typeof resolveDocPage>>,
) {
  const details = resolvePageDetails(page);
  const pageDesc =
    page.data.description !== undefined && page.data.description.length > 0
      ? page.data.description
      : undefined;
  const detailDesc =
    details.description !== undefined && details.description.length > 0
      ? details.description
      : undefined;
  return {
    title: page.data.title.length > 0 ? page.data.title : details.title,
    description: pageDesc ?? detailDesc,
    fallbackText: pageDesc ?? detailDesc ?? details.content,
  };
}

export default async function Page({ params }: PageProps) {
  const { slug } = await params;
  const page = resolveDocPage(slug);

  if (!page) {
    notFound();
  }

  const { title, description, fallbackText } = resolvePageMetadataText(page);
  const loaded = await page.data.load();
  const MdxContent = loaded.body;
  const processedMarkdown =
    typeof page.data.getText === "function"
      ? await page.data.getText("processed").catch(() => "")
      : "";
  const markdown = processedMarkdown || `# ${title}\n\n${fallbackText}`;
  const githubUrl = `${GITHUB_REPO_URL}/blob/main/site/content/docs/${page.path}`;

  return (
    <DocsPage
      toc={loaded.toc}
      full={page.data.full}
      breadcrumb={BREADCRUMB_CONFIG}
      tableOfContent={TOC_CONFIG}
      tableOfContentPopover={TOC_POPOVER_CONFIG}
    >
      <DocsTitle>{title}</DocsTitle>
      {description !== undefined && description.length > 0 ? (
        <DocsDescription>{description}</DocsDescription>
      ) : null}
      <DocsPageActions markdown={markdown} githubUrl={githubUrl} />
      <JsonLd
        data={buildDocsJsonLd({
          title,
          description,
          url: page.url,
          slugs: page.slugs,
          resolveAncestorPage: (prefixSlugs) => {
            const ancestor = resolveDocPage([...prefixSlugs]);
            if (!ancestor) return null;
            const ancestorMeta = resolvePageMetadataText(ancestor);
            return { title: ancestorMeta.title, url: ancestor.url };
          },
        })}
      />
      <DocsBody>
        {typeof MdxContent === "function" ? (
          <MdxContent components={MDX_COMPONENTS} />
        ) : (
          <div>
            <p>{fallbackText}</p>
          </div>
        )}
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const page = resolveDocPage(slug);

  if (!page) {
    return {
      title: "Not Found",
      robots: {
        index: false,
        follow: false,
      },
    };
  }

  const { title, description } = resolvePageMetadataText(page);
  const pageUrl = buildSiteUrl(`${page.url}/`);
  const images = [...buildSharedSocialImages()];

  return {
    title,
    description,
    alternates: {
      canonical: pageUrl,
    },
    openGraph: {
      type: "article",
      siteName: SITE_TITLE,
      title,
      description,
      url: pageUrl,
      images,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images,
    },
  };
}
