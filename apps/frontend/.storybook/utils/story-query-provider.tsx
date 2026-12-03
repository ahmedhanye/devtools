"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as React from "react";
import { useLayoutEffect, useRef, useState } from "react";

/**
 * Fetch stub handler signature used by Storybook story wrappers.
 */
export type StoryFetchHandler = (
  url: string,
  init?: RequestInit,
) => Promise<Response>;

function resolveRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof URL) {
    return input.toString();
  }
  return input.url;
}

/**
 * Provides an isolated per-story `QueryClient` and temporarily stubs
 * `globalThis.fetch`, restoring the original `fetch` implementation and
 * clearing the query cache on unmount.
 */
export function StoryQueryProvider({
  handler,
  children,
}: {
  readonly handler: StoryFetchHandler;
  readonly children: React.ReactNode;
}) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, gcTime: 0 },
          mutations: { retry: false },
        },
      }),
  );
  const handlerRef = useRef(handler);

  useLayoutEffect(() => {
    handlerRef.current = handler;
  }, [handler]);

  useLayoutEffect(() => {
    const previousFetch = globalThis.fetch;
    const stubFetch: typeof fetch = Object.assign(
      (input: RequestInfo | URL, init?: RequestInit) =>
        handlerRef.current(resolveRequestUrl(input), init),
      { preconnect: previousFetch.preconnect },
    );
    globalThis.fetch = stubFetch;

    return () => {
      if (globalThis.fetch === stubFetch) {
        globalThis.fetch = previousFetch;
      }
      client.clear();
    };
  }, [client]);

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
