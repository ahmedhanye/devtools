import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useDaemonHealth } from "./use-daemon-health";

function createQueryWrapper() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });
  return function QueryWrapper({ children }: { readonly children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

describe("useDaemonHealth", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reports checking while pending and online when GET /api/health returns ok", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        status: "ok",
        timestamp: "2026-04-01T12:00:00.000Z",
        uptime: 42.5,
        version: "0.1.0",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { result, unmount } = renderHook(() => useDaemonHealth(), {
      wrapper: createQueryWrapper(),
    });

    expect(result.current).toEqual({
      status: "checking",
      label: "Checking Daemon...",
      variant: "neutral",
    });

    await waitFor(() => {
      expect(result.current.status).toBe("online");
    });

    expect(result.current).toEqual({
      status: "online",
      label: "Loopback Daemon Online",
      variant: "success",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/health",
      expect.objectContaining({ method: "GET" }),
    );
    unmount();
  });

  it("reports degraded when GET /api/health returns degraded", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          status: "degraded",
          timestamp: "2026-04-01T12:00:00.000Z",
          uptime: 42.5,
          version: "0.1.0",
        }),
      ),
    );

    const { result, unmount } = renderHook(() => useDaemonHealth(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => {
      expect(result.current.status).toBe("degraded");
    });

    expect(result.current).toEqual({
      status: "degraded",
      label: "Loopback Daemon Degraded",
      variant: "warning",
    });
    unmount();
  });

  it("reports offline when GET /api/health returns error status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          status: "error",
          timestamp: "2026-04-01T12:00:00.000Z",
          uptime: 42.5,
          version: "0.1.0",
        }),
      ),
    );

    const { result, unmount } = renderHook(() => useDaemonHealth(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => {
      expect(result.current.status).toBe("offline");
    });

    expect(result.current).toEqual({
      status: "offline",
      label: "Loopback Daemon Offline",
      variant: "destructive",
    });
    unmount();
  });

  it("reports offline when GET /api/health fails or returns non-2xx", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 503 })),
    );

    const { result, unmount } = renderHook(() => useDaemonHealth(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => {
      expect(result.current.status).toBe("offline");
    });

    expect(result.current).toEqual({
      status: "offline",
      label: "Loopback Daemon Offline",
      variant: "destructive",
    });
    unmount();
  });

  it("transitions from online to offline when a subsequent periodic poll fails with prior cached data", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          status: "ok",
          timestamp: "2026-04-01T12:00:00.000Z",
          uptime: 42.5,
          version: "0.1.0",
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);

    const { result, unmount } = renderHook(() => useDaemonHealth(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => {
      expect(result.current.status).toBe("online");
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    await waitFor(() => {
      expect(result.current.status).toBe("offline");
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual({
      status: "offline",
      label: "Loopback Daemon Offline",
      variant: "destructive",
    });
    unmount();
  });
});
