import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiRequestError } from "@/shared/api";

import {
  extractConflictJobId,
  getSubmitErrorMessage,
  useTriggerAuditForm,
} from "./use-trigger-audit-form";

vi.mock("next/navigation", () => ({
  usePathname: () => "/lighthouse",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const MOCK_APP_ROUTER = {
  back: vi.fn(),
  bfcacheId: "test-bfcache-id",
  forward: vi.fn(),
  prefetch: vi.fn(async () => {}),
  push: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
};

function createWrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      AppRouterContext.Provider,
      { value: MOCK_APP_ROUTER },
      createElement(QueryClientProvider, { client }, children),
    );
  };
}

describe("useTriggerAuditForm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("extracts 409 activeJobId conflicts and formats submission error messages", () => {
    const conflict = new ApiRequestError({
      status: 409,
      code: "CONFLICT",
      message: "Audit already running",
      details: { activeJobId: "job-active-1" },
    });
    expect(extractConflictJobId(conflict)).toBe("job-active-1");
    expect(
      extractConflictJobId(
        new ApiRequestError({ status: 400, code: "BAD", message: "Bad" }),
      ),
    ).toBeNull();
    expect(extractConflictJobId(new Error("boom"))).toBeNull();

    expect(getSubmitErrorMessage("Bad URL", null, null)).toBe("Bad URL");
    expect(getSubmitErrorMessage(null, conflict, "job-active-1")).toBeNull();
    expect(getSubmitErrorMessage(null, new Error("Network down"), null)).toBe(
      "Network down",
    );
    expect(getSubmitErrorMessage(null, "unknown", null)).toBe(
      "Failed to start Audit Job",
    );
  });

  it("validates fields, toggles categories, and submits audit requests", async () => {
    const onClose = vi.fn();
    const onJobStarted = vi.fn();
    const fetchSpy = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url.includes("/api/lighthouse/audits/active")) {
          return new Response(JSON.stringify({ active: false, job: null }), {
            status: 200,
          });
        }
        if (url.includes("/api/lighthouse/runs")) {
          return new Response(JSON.stringify({ runs: [], total: 0 }), {
            status: 200,
          });
        }
        if (url.includes("/api/lighthouse/audits") && init?.method === "POST") {
          return new Response(
            JSON.stringify({
              job: {
                id: "job-new-1",
                url: "https://example.com/",
                formFactor: "mobile",
                throttlingMethod: "devtools",
                runs: 3,
                categories: ["performance"],
                status: "running",
                startedAt: "2026-11-22T02:00:00.000Z",
                completedAt: null,
                latestProgress: null,
                runId: null,
                error: null,
              },
            }),
            { status: 202 },
          );
        }
        return new Response("{}", { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchSpy);

    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    const { result } = renderHook(
      () =>
        useTriggerAuditForm({
          initialUrl: "not-a-url",
          onClose,
          onJobStarted,
        }),
      { wrapper: createWrapper(client) },
    );

    act(() => {
      result.current.handleSubmit({
        preventDefault: vi.fn(),
      } as unknown as React.SubmitEvent<HTMLFormElement>);
    });
    expect(result.current.submissionErrorMessage).toBeTruthy();

    act(() => {
      result.current.handleUrlChange({
        target: { value: "https://example.com/" },
      } as React.ChangeEvent<HTMLInputElement>);
      result.current.handleThrottlingChange("devtools");
      result.current.handleRunsChange("3");
      result.current.handleToggleCategory("seo");
      result.current.handleToggleCategory("seo");
    });

    expect(result.current.throttlingMethod).toBe("devtools");
    expect(result.current.runs).toBe("3");

    act(() => {
      result.current.handleThrottlingChange(null);
      result.current.handleThrottlingChange("invalid");
      result.current.handleRunsChange(null);
      result.current.handleRunsChange("99");
    });

    expect(result.current.throttlingMethod).toBe("devtools");
    expect(result.current.runs).toBe("3");

    act(() => {
      result.current.handleSubmit({
        preventDefault: vi.fn(),
      } as unknown as React.SubmitEvent<HTMLFormElement>);
    });

    await waitFor(() => {
      expect(onJobStarted).toHaveBeenCalledOnce();
    });
    expect(onClose).toHaveBeenCalledOnce();
    expect(
      (onJobStarted.mock.calls[0]?.[0] as { id?: string } | undefined)?.id,
    ).toBe("job-new-1");
  });

  it("clears 409 conflict blocker once post-conflict active-job poll confirms no job is active", async () => {
    let activeJobPayload: {
      active: boolean;
      job: Record<string, unknown> | null;
    } = { active: false, job: null };
    const fetchSpy = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url.includes("/api/lighthouse/audits/active")) {
          return new Response(JSON.stringify(activeJobPayload), {
            status: 200,
          });
        }
        if (url.includes("/api/lighthouse/runs")) {
          return new Response(JSON.stringify({ runs: [], total: 0 }), {
            status: 200,
          });
        }
        if (url.includes("/api/lighthouse/audits") && init?.method === "POST") {
          activeJobPayload = {
            active: true,
            job: {
              id: "job-409",
              url: "https://example.com/",
              formFactor: "mobile",
              throttlingMethod: "simulate",
              runs: 1,
              categories: ["performance"],
              status: "running",
              startedAt: "2026-11-22T02:00:00.000Z",
              completedAt: null,
              latestProgress: null,
              runId: null,
              error: null,
            },
          };
          return new Response(
            JSON.stringify({
              error: {
                code: "CONFLICT",
                message: "Audit already running",
                details: { activeJobId: "job-409" },
              },
            }),
            { status: 409 },
          );
        }
        return new Response("{}", { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchSpy);

    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    const { result } = renderHook(
      () =>
        useTriggerAuditForm({
          initialUrl: "https://example.com/",
          onClose: vi.fn(),
        }),
      { wrapper: createWrapper(client) },
    );

    await waitFor(() => {
      expect(result.current.effectiveActiveJobId).toBeNull();
    });

    act(() => {
      result.current.handleSubmit({
        preventDefault: vi.fn(),
      } as unknown as React.SubmitEvent<HTMLFormElement>);
    });

    await waitFor(() => {
      expect(result.current.activeJob?.id).toBe("job-409");
    });
    expect(result.current.effectiveActiveJobId).toBe("job-409");
    expect(result.current.submissionErrorMessage).toBeNull();

    activeJobPayload = { active: false, job: null };
    await act(async () => {
      await client.invalidateQueries({
        queryKey: ["lighthouse", "active-job"],
      });
    });

    await waitFor(() => {
      expect(result.current.activeJob).toBeNull();
    });
    await waitFor(() => {
      expect(result.current.effectiveActiveJobId).toBeNull();
    });
    expect(result.current.submissionErrorMessage).toBeNull();
  });

  it("clears previous submission errors when the user edits the URL or categories", async () => {
    const fetchSpy = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url.includes("/api/lighthouse/audits/active")) {
          return new Response(JSON.stringify({ active: false, job: null }), {
            status: 200,
          });
        }
        if (url.includes("/api/lighthouse/runs")) {
          return new Response(JSON.stringify({ runs: [], total: 0 }), {
            status: 200,
          });
        }
        if (url.includes("/api/lighthouse/audits") && init?.method === "POST") {
          return new Response(
            JSON.stringify({
              error: { code: "INTERNAL", message: "Runner failed to start" },
            }),
            { status: 500 },
          );
        }
        return new Response("{}", { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchSpy);

    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    const { result } = renderHook(
      () =>
        useTriggerAuditForm({
          initialUrl: "https://example.com/",
          onClose: vi.fn(),
        }),
      { wrapper: createWrapper(client) },
    );

    act(() => {
      result.current.handleSubmit({
        preventDefault: vi.fn(),
      } as unknown as React.SubmitEvent<HTMLFormElement>);
    });

    await waitFor(() => {
      expect(result.current.submissionErrorMessage).toBe(
        "Runner failed to start",
      );
    });

    act(() => {
      result.current.handleUrlChange({
        target: { value: "https://example.org/" },
      } as React.ChangeEvent<HTMLInputElement>);
    });
    expect(result.current.submissionErrorMessage).toBeNull();

    act(() => {
      result.current.handleSubmit({
        preventDefault: vi.fn(),
      } as unknown as React.SubmitEvent<HTMLFormElement>);
    });
    await waitFor(() => {
      expect(result.current.submissionErrorMessage).toBe(
        "Runner failed to start",
      );
    });

    act(() => {
      result.current.handleToggleCategory("seo");
    });
    expect(result.current.submissionErrorMessage).toBeNull();
  });

  it("keeps pending submission active when fields are edited mid-request and surfaces its failure", async () => {
    let rejectPost: ((reason?: unknown) => void) | undefined;
    const fetchSpy = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url.includes("/api/lighthouse/audits/active")) {
          return new Response(JSON.stringify({ active: false, job: null }), {
            status: 200,
          });
        }
        if (url.includes("/api/lighthouse/runs")) {
          return new Response(JSON.stringify({ runs: [], total: 0 }), {
            status: 200,
          });
        }
        if (url.includes("/api/lighthouse/audits") && init?.method === "POST") {
          return new Promise<Response>((_, reject) => {
            rejectPost = reject;
          });
        }
        return new Response("{}", { status: 404 });
      },
    );
    vi.stubGlobal("fetch", fetchSpy);

    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });

    const { result } = renderHook(
      () =>
        useTriggerAuditForm({
          initialUrl: "https://example.com/",
          onClose: vi.fn(),
        }),
      { wrapper: createWrapper(client) },
    );

    act(() => {
      result.current.handleSubmit({
        preventDefault: vi.fn(),
      } as unknown as React.SubmitEvent<HTMLFormElement>);
    });

    await waitFor(() => {
      expect(result.current.isPending).toBe(true);
    });

    act(() => {
      result.current.handleUrlChange({
        target: { value: "https://example.org/" },
      } as React.ChangeEvent<HTMLInputElement>);
      result.current.handleToggleCategory("seo");
    });

    expect(result.current.isPending).toBe(true);

    act(() => {
      rejectPost?.(new Error("Request timed out"));
    });

    await waitFor(() => {
      expect(result.current.submissionErrorMessage).toBe("Request timed out");
    });
    expect(result.current.isPending).toBe(false);

    act(() => {
      result.current.handleUrlChange({
        target: { value: "https://example.net/" },
      } as React.ChangeEvent<HTMLInputElement>);
    });
    expect(result.current.submissionErrorMessage).toBeNull();
  });
});
