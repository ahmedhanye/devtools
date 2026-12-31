import { describe, expect, it, mock, spyOn } from "bun:test";

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

void mock.module("next/navigation", () => ({
  usePathname: () => "/docs",
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useParams: () => ({ slug: [] }),
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

void mock.module("next/font/google", () => ({
  Geist: () => ({ variable: "--font-geist-sans" }),
  Geist_Mono: () => ({ variable: "--font-geist-mono" }),
  JetBrains_Mono: () => ({ variable: "--font-jetbrains-mono" }),
}));

import { RootProvider } from "fumadocs-ui/provider/next";

import DocsCatchAllPage, {
  generateMetadata,
  generateStaticParams,
} from "../src/app/docs/[[...slug]]/page";
import RootDocsLayout from "../src/app/docs/layout";
import {
  renderDocsStatusBadge,
  resolveDocsIcon,
  source,
} from "../src/lib/source";
import { findByRole } from "./helpers/accessible-queries";

const { default: RootSiteLayout } = await import("../src/app/layout");

describe("documentation shell and catch-all route seam", () => {
  it("generates static route parameters conforming to next.js catch-all schema", async () => {
    const params = await generateStaticParams();
    expect(Array.isArray(params)).toBe(true);
    expect(params.length).toBeGreaterThan(0);
    for (const param of params) {
      expect(Array.isArray(param.slug)).toBe(true);
    }
  });

  it("generates metadata for valid page slugs and returns fallback on non-existent slugs", async () => {
    const validMeta = await generateMetadata({
      params: Promise.resolve({ slug: [] }),
    });
    expect(typeof validMeta.title).toBe("string");

    const fallbackMeta = await generateMetadata({
      params: Promise.resolve({ slug: ["non-existent-page-xyz"] }),
    });
    expect(fallbackMeta.title).toBe("Not Found");
  });

  it("throws notFound error boundary when resolving non-existent page slug", async () => {
    let errorThrown = false;
    try {
      await DocsCatchAllPage({
        params: Promise.resolve({ slug: ["non-existent-page-xyz"] }),
      });
    } catch {
      errorThrown = true;
    }
    expect(errorThrown).toBe(true);
  });

  it("renders docs catch-all page within RootDocsLayout without throwing", async () => {
    const pageElement = await DocsCatchAllPage({
      params: Promise.resolve({ slug: [] }),
    });
    const element = React.createElement(
      RootProvider,
      null,
      React.createElement(RootDocsLayout, null, pageElement),
    );
    const html = renderToStaticMarkup(element);
    expect(typeof html).toBe("string");
    expect(html.length).toBeGreaterThan(0);
  });

  it("renders documentation layout with nested children cleanly", () => {
    const element = React.createElement(
      RootSiteLayout,
      null,
      React.createElement(
        RootDocsLayout,
        null,
        React.createElement("div", { id: "test-content" }, "Inner Docs Body"),
      ),
    );
    const html = renderToStaticMarkup(element);
    expect(html).toContain('id="test-content"');
  });

  it("renders documentation section page with shared brand mark and page actions", async () => {
    const pageElement = await DocsCatchAllPage({
      params: Promise.resolve({
        slug: ["features", "lighthouse", "performance-budgets"],
      }),
    });
    const html = renderToStaticMarkup(
      React.createElement(
        RootProvider,
        null,
        React.createElement(RootDocsLayout, null, pageElement),
      ),
    );
    expect(html).toContain("<article");
    expect(html).toContain("<h1");
    expect(html).toContain("devtools");
    expect(html).toContain("Copy Markdown");
    expect(html).toContain("View on GitHub");
    expect(resolveDocsIcon(undefined)).toBeUndefined();
    expect(resolveDocsIcon("")).toBeUndefined();
    expect(resolveDocsIcon("NonExistentIconXyz")).toBeUndefined();
    expect(resolveDocsIcon("Gauge")).toBeDefined();
    expect(
      (
        renderDocsStatusBadge("new") as React.ReactElement<{
          className?: string;
        }>
      ).props.className,
    ).toContain("emerald");
    expect(
      (
        renderDocsStatusBadge("custom") as React.ReactElement<{
          className?: string;
        }>
      ).props.className,
    ).toContain("bg-fd-muted");

    // Exercise empty-description metadata fallback branch
    const realPage = source.getPage([
      "features",
      "lighthouse",
      "performance-budgets",
    ]);
    expect(realPage).toBeDefined();
    if (realPage) {
      const getPageSpy = spyOn(source, "getPage").mockImplementation(() => ({
        ...realPage,
        data: {
          ...realPage.data,
          description: "",
          info: undefined,
        } as unknown as typeof realPage.data,
      }));
      try {
        const noDescElement = await DocsCatchAllPage({
          params: Promise.resolve({
            slug: ["features", "lighthouse", "performance-budgets"],
          }),
        });
        const noDescHtml = renderToStaticMarkup(
          React.createElement(
            RootProvider,
            null,
            React.createElement(RootDocsLayout, null, noDescElement),
          ),
        );
        expect(noDescHtml).toContain("<article");
      } finally {
        getPageSpy.mockRestore();
      }
    }
  });

  it("DocsPageActions copies page markdown and updates button state on click", async () => {
    const { DocsPageActions } =
      await import("../src/components/docs-page-actions");
    const { GlobalWindow } = await import("happy-dom");
    const { createRoot } = await import("react-dom/client");
    const { act } = await import("react");

    const customGlobal = globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const origAct = customGlobal.IS_REACT_ACT_ENVIRONMENT;
    const origWin = globalThis.window;
    const origDoc = globalThis.document;
    const origNav = globalThis.navigator;
    customGlobal.IS_REACT_ACT_ENVIRONMENT = true;

    const win = new GlobalWindow();
    const copied: string[] = [];
    Object.defineProperty(win.navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          copied.push(value);
        },
      },
      configurable: true,
    });
    globalThis.window = win as unknown as Window & typeof globalThis;
    globalThis.document = win.document as unknown as Document;
    globalThis.navigator = win.navigator as unknown as Navigator;

    const container = win.document.createElement("div");
    win.document.body.appendChild(container);
    const root = createRoot(container as unknown as HTMLElement);

    try {
      await act(async () => {
        root.render(
          React.createElement(DocsPageActions, {
            markdown: "# Sample Doc\n\nBody",
            githubUrl: "https://github.com/AhmedHanye/devtools",
          }),
        );
      });

      const button = findByRole(container, "button", {
        name: "Copy page as Markdown",
      });
      expect(button).not.toBeNull();
      expect(button?.textContent).toContain("Copy Markdown");

      await act(async () => {
        button?.click();
      });

      expect(copied).toEqual(["# Sample Doc\n\nBody"]);
      expect(button?.textContent).toContain("Copied");

      await act(async () => {
        root.unmount();
      });

      // Missing clipboard API does not show "Copied"
      const winNoClip = new GlobalWindow();
      globalThis.window = winNoClip as unknown as Window & typeof globalThis;
      globalThis.document = winNoClip.document as unknown as Document;
      globalThis.navigator = {} as Navigator;
      const container2 = winNoClip.document.createElement("div");
      winNoClip.document.body.appendChild(container2);
      const root2 = createRoot(container2 as unknown as HTMLElement);
      await act(async () => {
        root2.render(
          React.createElement(DocsPageActions, {
            markdown: "# Sample Doc",
            githubUrl: "https://github.com/AhmedHanye/devtools",
          }),
        );
      });
      const button2 = findByRole(container2, "button", {
        name: "Copy page as Markdown",
      });
      await act(async () => {
        button2?.click();
      });
      expect(button2?.textContent).toContain("Copy Markdown");
      await act(async () => {
        root2.unmount();
      });
      await winNoClip.close();
    } finally {
      await win.close();
      globalThis.window = origWin;
      globalThis.document = origDoc;
      globalThis.navigator = origNav;
      customGlobal.IS_REACT_ACT_ENVIRONMENT = origAct;
    }
  });
});
