import type { ReactNode } from "react";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { source } from "@/lib/source";
import { DevToolsBrandMark } from "@/components/brand-mark";
import { GITHUB_REPO_URL } from "@/lib/landing/content";

const DOCS_NAV = {
  title: <DevToolsBrandMark />,
  url: "/",
};

const DOCS_SIDEBAR = {
  collapsible: true,
  defaultOpenLevel: 1,
};

/**
 * Standard sidebar-first documentation shell matching the DevTools brand mark and unified sidebar tree.
 */
export default function RootDocsLayout({ children }: { children: ReactNode }) {
  return (
    <DocsLayout
      tree={source.pageTree}
      nav={DOCS_NAV}
      githubUrl={GITHUB_REPO_URL}
      sidebar={DOCS_SIDEBAR}
    >
      {children}
    </DocsLayout>
  );
}
