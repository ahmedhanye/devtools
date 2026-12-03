import { cleanup, render } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { StoryQueryProvider } from "./story-query-provider";

describe("StoryQueryProvider", () => {
  afterEach(() => {
    cleanup();
  });

  it("resolves string, URL, and Request inputs and restores globalThis.fetch on unmount", async () => {
    const originalFetch = globalThis.fetch;
    const seenUrls: string[] = [];

    const { unmount } = render(
      React.createElement(StoryQueryProvider, {
        handler: async (url: string) => {
          seenUrls.push(url);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
        children: React.createElement("div", null, "child"),
      }),
    );

    await globalThis.fetch("https://example.com/one");
    await globalThis.fetch(new URL("https://example.com/two"));
    await globalThis.fetch(new Request("https://example.com/three"));

    expect(seenUrls).toEqual([
      "https://example.com/one",
      "https://example.com/two",
      "https://example.com/three",
    ]);

    unmount();
    expect(globalThis.fetch).toBe(originalFetch);
  });

  it("preserves stubbing under React.StrictMode and restores original fetch on unmount", async () => {
    const originalFetch = globalThis.fetch;
    const seenUrls: string[] = [];

    const { unmount } = render(
      React.createElement(
        React.StrictMode,
        null,
        React.createElement(StoryQueryProvider, {
          handler: async (url: string) => {
            seenUrls.push(url);
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
          },
          children: React.createElement("div", null, "strict"),
        }),
      ),
    );

    expect(globalThis.fetch).not.toBe(originalFetch);
    await globalThis.fetch("https://example.com/strict");
    expect(seenUrls).toEqual(["https://example.com/strict"]);

    unmount();
    expect(globalThis.fetch).toBe(originalFetch);
  });

  it("uses updated handler props and does not clobber externally replaced fetch on unmount", async () => {
    const originalFetch = globalThis.fetch;
    const seenTags: string[] = [];

    const { rerender, unmount } = render(
      React.createElement(StoryQueryProvider, {
        handler: async (url: string) => {
          seenTags.push(`first:${url}`);
          return new Response(null, { status: 200 });
        },
        children: React.createElement("div", null, "child"),
      }),
    );

    rerender(
      React.createElement(StoryQueryProvider, {
        handler: async (url: string) => {
          seenTags.push(`second:${url}`);
          return new Response(null, { status: 200 });
        },
        children: React.createElement("div", null, "child"),
      }),
    );

    await globalThis.fetch("https://example.com/updated");
    expect(seenTags).toEqual(["second:https://example.com/updated"]);

    const externalFetch = (async () =>
      new Response(null, { status: 204 })) as unknown as typeof fetch;
    globalThis.fetch = externalFetch;

    unmount();
    expect(globalThis.fetch).toBe(externalFetch);

    globalThis.fetch = originalFetch;
  });
});
