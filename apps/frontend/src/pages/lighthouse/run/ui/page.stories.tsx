import type { LighthouseRunDetail } from "@devtools/lighthouse/schemas";
import type * as React from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";

import { chromaticDisableSnapshot, responsiveModes } from "#storybook/modes";
import preview from "#storybook/preview";
import {
  type StoryFetchHandler,
  StoryQueryProvider,
} from "#storybook/utils/story-query-provider";
import { updateNativeSearchParams } from "@/shared/lib";

import { RunPage } from "./page";

type FetchHandler = StoryFetchHandler;

class MockEventSource {
  static instances: MockEventSource[] = [];
  readonly listeners = new Map<string, Set<(event: Event) => void>>();
  readonly url: string;
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, fn: (event: Event) => void) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)?.add(fn);
  }

  removeEventListener(type: string, fn: (event: Event) => void) {
    this.listeners.get(type)?.delete(fn);
  }

  emit(type: string, event: Event) {
    for (const fn of this.listeners.get(type) ?? []) {
      fn(event);
    }
  }

  close() {
    this.closed = true;
  }
}

function withSearchParams(initialSearch: string) {
  return () => {
    const previousSearch = window.location.search;
    updateNativeSearchParams(initialSearch, { replace: true });
    return () => {
      updateNativeSearchParams(previousSearch, { replace: true });
    };
  };
}

function RunProviders({
  handler,
  children,
}: {
  handler: FetchHandler;
  children: React.ReactNode;
}) {
  return <StoryQueryProvider handler={handler}>{children}</StoryQueryProvider>;
}

const SAMPLE_DETAIL: LighthouseRunDetail = {
  id: "run-detail-1",
  url: "https://shop.example.com/",
  finalUrl: "https://shop.example.com/",
  formFactor: "mobile",
  throttlingMethod: "simulate",
  performanceScore: 91,
  accessibilityScore: 97,
  bestPracticesScore: 95,
  seoScore: 100,
  lcpMs: 1900,
  cls: 0.03,
  tbtMs: 95,
  fcpMs: 980,
  siMs: 1550,
  ttfbMs: 220,
  durationMs: 4100,
  createdAt: "2026-11-22T02:00:00.000Z",
  hasHtmlReport: false,
  summary: {
    lcpElement: null,
    lcpPhases: null,
    clsCulprits: [],
    insights: [],
    failedAudits: [],
    runWarnings: [],
    runtimeError: null,
    medianMetadata: null,
  },
};

const PREVIOUS_SAME_URL_RUN: LighthouseRunDetail = {
  ...SAMPLE_DETAIL,
  id: "run-prev-0",
  createdAt: "2026-11-21T02:00:00.000Z",
};

function toListItem(detail: LighthouseRunDetail) {
  const { summary: _summary, ...rest } = detail;
  return rest;
}

function makeDetailHandler(detail: LighthouseRunDetail): FetchHandler {
  return async (rawUrl: string) => {
    if (rawUrl === `/api/lighthouse/runs/${detail.id}`) {
      return new Response(JSON.stringify(detail), { status: 200 });
    }
    if (rawUrl.startsWith("/api/lighthouse/runs")) {
      return new Response(
        JSON.stringify({
          runs: [toListItem(detail), toListItem(PREVIOUS_SAME_URL_RUN)],
          total: 2,
          limit: 100,
          offset: 0,
        }),
        { status: 200 },
      );
    }
    return new Response(null, { status: 404 });
  };
}

const detailHandler = makeDetailHandler(SAMPLE_DETAIL);

const activeStreamHandler: FetchHandler = async (rawUrl: string) => {
  if (rawUrl === "/api/lighthouse/audits/active") {
    return new Response(
      JSON.stringify({
        active: true,
        job: {
          id: "job-stream-1",
          url: "https://shop.example.com/",
          formFactor: "mobile",
          throttlingMethod: "simulate",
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
      { status: 200 },
    );
  }
  return detailHandler(rawUrl);
};

const expiredJobHandler: FetchHandler = async () =>
  new Response(JSON.stringify({ active: false, job: null }), { status: 200 });

const noopHandler: FetchHandler = async () =>
  new Response(null, { status: 404 });

const meta = preview.meta({
  title: "Pages/Lighthouse/RunPage",
  component: RunPage,
  parameters: {
    layout: "fullscreen",
    nextjs: { appDirectory: true },
    chromatic: {
      modes: responsiveModes,
    },
  },
  beforeEach() {
    MockEventSource.instances = [];
    const previousEventSource = globalThis.EventSource;
    Object.defineProperty(globalThis, "EventSource", {
      value: MockEventSource,
      writable: true,
      configurable: true,
    });
    return () => {
      if (Object.is(globalThis.EventSource, MockEventSource)) {
        Object.defineProperty(globalThis, "EventSource", {
          value: previousEventSource,
          writable: true,
          configurable: true,
        });
      }
      MockEventSource.instances = [];
    };
  },
});

export const Default = meta.story({
  beforeEach: withSearchParams("?id=run-detail-1"),
  render: () => (
    <RunProviders handler={detailHandler}>
      <RunPage />
    </RunProviders>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("https://shop.example.com/"),
    ).toBeInTheDocument();

    const compareLink = canvas.getByRole("link", { name: "Compare Run" });
    await waitFor(async () => {
      await expect(compareLink).toHaveAttribute(
        "href",
        "/lighthouse/compare?runs=run-prev-0%2Crun-detail-1&baseline=run-prev-0",
      );
    });
  },
});

export const TabQueryParamSync = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
    docs: { story: { inline: false } },
  },
  beforeEach: withSearchParams("?id=run-detail-1"),
  render: () => (
    <RunProviders handler={detailHandler}>
      <RunPage />
    </RunProviders>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step("Verify compare link and tab query-param sync", async () => {
      await expect(
        await canvas.findByText("https://shop.example.com/"),
      ).toBeInTheDocument();

      const compareLink = canvas.getByRole("link", { name: "Compare Run" });
      await waitFor(async () => {
        await expect(compareLink).toHaveAttribute(
          "href",
          "/lighthouse/compare?runs=run-prev-0%2Crun-detail-1&baseline=run-prev-0",
        );
      });

      await userEvent.click(canvas.getByRole("tab", { name: "HTML Report" }));
      await expect(
        await canvas.findByText("HTML Report Artifact unavailable"),
      ).toBeInTheDocument();
      await expect(window.location.search).toContain("tab=report");

      await userEvent.click(canvas.getByRole("tab", { name: "Audit Summary" }));
      await expect(window.location.search).toBe("?id=run-detail-1");
    });
  },
});

export const LiveJobStreamsToCompleteDetail = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
    docs: { story: { inline: false } },
  },
  beforeEach: withSearchParams("?job=job-stream-1"),
  render: () => (
    <RunProviders handler={activeStreamHandler}>
      <RunPage />
    </RunProviders>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step(
      "Stream live progress and complete into detail view",
      async () => {
        const targetLink = await canvas.findByRole("link", {
          name: "shop.example.com",
        });
        await expect(targetLink).toHaveAttribute(
          "href",
          "https://shop.example.com/",
        );
        await expect(
          canvas.queryByText(/Live Audit Job/),
        ).not.toBeInTheDocument();

        const source = MockEventSource.instances[0];
        if (!source) throw new Error("Expected MockEventSource instance");

        source.emit(
          "progress",
          new MessageEvent("progress", {
            data: JSON.stringify({
              jobId: "job-stream-1",
              status: "running",
              stage: "analyzing",
              message: "Analyzing traces",
              runIndex: 1,
              totalRuns: 3,
              timestamp: "2026-11-22T02:00:05.000Z",
            }),
          }),
        );

        await expect(
          await canvas.findByText(/Analyzing traces \(Iteration 2 of 3\)/),
        ).toBeInTheDocument();

        const iter1Toggle = canvas.getByRole("button", {
          name: /Iteration 1 of 3/i,
        });
        await userEvent.click(iter1Toggle);
        await expect(iter1Toggle).toHaveAttribute("aria-expanded", "true");

        source.emit(
          "complete",
          new MessageEvent("complete", {
            data: JSON.stringify({
              jobId: "job-stream-1",
              status: "completed",
              runId: "run-detail-1",
              run: SAMPLE_DETAIL,
            }),
          }),
        );

        await expect(
          await canvas.findByText("Category Scores", {}, { timeout: 4000 }),
        ).toBeInTheDocument();
        await expect(window.location.search).toBe("?id=run-detail-1");
      },
    );
  },
});

const polledDisconnectHandler: FetchHandler = async (rawUrl) => {
  if (rawUrl === "/api/lighthouse/audits/active") {
    return new Response(
      JSON.stringify({
        active: true,
        job: {
          id: "job-polled-1",
          url: "https://shop.example.com/",
          formFactor: "mobile",
          throttlingMethod: "simulate",
          runs: 3,
          categories: ["performance"],
          status: "running",
          startedAt: "2026-11-22T02:00:00.000Z",
          completedAt: null,
          latestProgress: {
            jobId: "job-polled-1",
            status: "running",
            stage: "navigating",
            message: "Navigating page",
            runIndex: 1,
            totalRuns: 3,
            timestamp: "2026-11-22T02:00:04.000Z",
          },
          runId: null,
          error: null,
        },
      }),
      { status: 200 },
    );
  }
  return detailHandler(rawUrl);
};

async function exhaustStreamRetries(retryIndex = 0): Promise<void> {
  if (retryIndex >= 5) {
    return;
  }
  await waitFor(
    async () => {
      await expect(MockEventSource.instances.length).toBeGreaterThan(
        retryIndex,
      );
    },
    { timeout: 4000 },
  );
  const source = MockEventSource.instances[retryIndex];
  if (!source) throw new Error(`Expected MockEventSource[${retryIndex}]`);
  source.emit("error", new Event("error"));
  await exhaustStreamRetries(retryIndex + 1);
}

export const MountWithPolledProgressAndStreamDisconnect = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
    docs: { story: { inline: false } },
  },
  beforeEach: withSearchParams("?job=job-polled-1"),
  render: () => (
    <RunProviders handler={polledDisconnectHandler}>
      <RunPage />
    </RunProviders>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step(
      "Render polled progress and verify ticking elapsed timer",
      async () => {
        await expect(
          await canvas.findByText(/Navigating page \(Iteration 2 of 3\)/),
        ).toBeInTheDocument();

        const iter2Toggle = canvas.getByRole("button", {
          name: /Iteration 2 of 3/i,
        });
        await expect(iter2Toggle).toHaveAttribute("aria-expanded", "true");

        await waitFor(async () => {
          await expect(canvas.queryByText("0.0s")).not.toBeInTheDocument();
        });
      },
    );

    await step(
      "Exhaust stream retries and display disconnect banner",
      async () => {
        await exhaustStreamRetries();
        await expect(
          await canvas.findByText(
            "Live stream disconnected",
            {},
            { timeout: 4000 },
          ),
        ).toBeInTheDocument();
        const reconnectBtn = canvas.getByRole("button", { name: "Reconnect" });
        await userEvent.click(reconnectBtn);
        await waitFor(async () => {
          await expect(
            canvas.queryByText("Live stream disconnected"),
          ).not.toBeInTheDocument();
          await expect(MockEventSource.instances.length).toBe(6);
        });
      },
    );
  },
});

export const LiveJobSseError = meta.story({
  parameters: {
    docs: { story: { inline: false } },
  },
  beforeEach: withSearchParams("?job=job-fail-1"),
  render: () => (
    <RunProviders handler={activeStreamHandler}>
      <RunPage />
    </RunProviders>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const source = await waitFor(() => {
      const instance = MockEventSource.instances[0];
      if (!instance) throw new Error("Expected MockEventSource instance");
      return instance;
    });

    source.emit(
      "error",
      new MessageEvent("error", {
        data: JSON.stringify({
          jobId: "job-fail-1",
          status: "failed",
          error: {
            code: "AUDIT_FAILED",
            message: "Browser exited unexpectedly",
          },
        }),
      }),
    );

    await expect(
      await canvas.findByText("Audit Job Failed (AUDIT_FAILED)"),
    ).toBeInTheDocument();
  },
});

export const ExpiredJobFallback = meta.story({
  parameters: {
    docs: { story: { inline: false } },
  },
  beforeEach: withSearchParams("?job=job-gone-1"),
  render: () => (
    <RunProviders handler={expiredJobHandler}>
      <RunPage />
    </RunProviders>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const source = await waitFor(() => {
      const instance = MockEventSource.instances[0];
      if (!instance) throw new Error("Expected MockEventSource instance");
      return instance;
    });

    source.emit("error", new Event("error"));
    await expect(
      await canvas.findByText("Audit Job not found or expired"),
    ).toBeInTheDocument();
  },
});

export const MissingQueryParams = meta.story({
  parameters: {
    docs: { story: { inline: false } },
  },
  beforeEach: withSearchParams(""),
  render: () => (
    <RunProviders handler={noopHandler}>
      <RunPage />
    </RunProviders>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("No Audit Run or Audit Job selected"),
    ).toBeInTheDocument();
  },
});

const MOCK_REPORT_SRC_DOC = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Lighthouse Report Preview</title>
    <style>
      body { font-family: system-ui, sans-serif; margin: 24px; color: #1c1917; background: #faf8f4; }
      h1 { font-size: 18px; margin: 0 0 8px; }
      p { font-size: 13px; color: #57534e; margin: 0; }
    </style>
  </head>
  <body>
    <h1>Lighthouse Report (Static Preview)</h1>
    <p>Sandboxed standalone HTML report fixture for https://shop.example.com/ (Performance 91).</p>
  </body>
</html>`;

export const RunDetailWithHtmlReportTab = meta.story({
  parameters: {
    docs: { story: { inline: false } },
  },
  beforeEach: withSearchParams("?id=run-report-1&tab=report"),
  render: () => {
    const detailWithReport: LighthouseRunDetail = {
      ...SAMPLE_DETAIL,
      id: "run-report-1",
      hasHtmlReport: true,
    };
    return (
      <RunProviders handler={makeDetailHandler(detailWithReport)}>
        <RunPage reportSrcDoc={MOCK_REPORT_SRC_DOC} />
      </RunProviders>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const frame = await canvas.findByTitle("Lighthouse HTML Report");
    await expect(frame).toHaveAttribute("srcdoc", MOCK_REPORT_SRC_DOC);
    await expect(frame).toHaveAttribute(
      "sandbox",
      "allow-scripts allow-popups allow-downloads",
    );
    const reportWindowLinks = canvas.getAllByRole("link", {
      name: "New Window",
    });
    await expect(
      reportWindowLinks.some(
        (link) =>
          link.getAttribute("href") ===
          "/api/lighthouse/runs/run-report-1/report",
      ),
    ).toBe(true);
  },
});

export const TransientSseDropRecoversAndCompletes = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
    docs: { story: { inline: false } },
  },
  beforeEach: withSearchParams("?job=job-recover-1"),
  render: () => {
    let jobActive = true;
    const handler: FetchHandler = async (rawUrl) => {
      if (rawUrl === "/api/lighthouse/audits/active") {
        return new Response(
          JSON.stringify(
            jobActive
              ? {
                  active: true,
                  job: {
                    id: "job-recover-1",
                    url: "https://shop.example.com/pricing?plan=pro",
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
                }
              : { active: false, job: null },
          ),
          { status: 200 },
        );
      }
      if (rawUrl === "/api/lighthouse/audits/job-recover-1/mark-inactive") {
        jobActive = false;
      }
      return detailHandler(rawUrl);
    };
    const wrappedHandler: FetchHandler = async (rawUrl) => {
      const response = await handler(rawUrl);
      if (rawUrl === "/api/lighthouse/audits/active" && jobActive) {
        jobActive = false;
      }
      return response;
    };
    return (
      <RunProviders handler={wrappedHandler}>
        <RunPage />
      </RunProviders>
    );
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step("Recover from transient SSE drop and complete", async () => {
      const targetLink = await canvas.findByRole("link", {
        name: "shop.example.com",
      });
      await expect(targetLink).toHaveAttribute(
        "href",
        "https://shop.example.com/pricing?plan=pro",
      );
      await expect(
        await canvas.findByText("/pricing?plan=pro"),
      ).toBeInTheDocument();

      const firstSource = MockEventSource.instances[0];
      if (!firstSource) throw new Error("Expected initial MockEventSource");
      firstSource.emit("error", new Event("error"));

      const recoverySource = await waitFor(() => {
        const next = MockEventSource.instances[1];
        if (!next) throw new Error("Expected recovery MockEventSource");
        return next;
      });
      await expect(
        canvas.queryByText("Audit Job not found or expired"),
      ).not.toBeInTheDocument();

      recoverySource.emit(
        "complete",
        new MessageEvent("complete", {
          data: JSON.stringify({
            jobId: "job-recover-1",
            status: "completed",
            runId: "run-detail-1",
            run: SAMPLE_DETAIL,
          }),
        }),
      );

      await expect(
        await canvas.findByText("Category Scores", {}, { timeout: 4000 }),
      ).toBeInTheDocument();
      await expect(window.location.search).toBe("?id=run-detail-1");
    });
  },
});

export const RunErrorRetryAndRerun = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
    docs: { story: { inline: false } },
    nextjs: {
      appDirectory: true,
      navigation: { pathname: "/lighthouse/run" },
    },
  },
  beforeEach: withSearchParams("?id=run-detail-1"),
  render: () => {
    let attempts = 0;
    let rerunTriggered = false;
    const handler: FetchHandler = async (rawUrl: string, init) => {
      if (rawUrl === "/api/lighthouse/audits" && init?.method === "POST") {
        rerunTriggered = true;
        return new Response(
          JSON.stringify({
            job: {
              id: "job-rerun-1",
              url: "https://shop.example.com/",
              formFactor: "mobile",
              throttlingMethod: "simulate",
              runs: 1,
              categories: ["performance"],
              status: "running",
              startedAt: "2026-11-22T02:05:00.000Z",
              completedAt: null,
              latestProgress: null,
              runId: null,
              error: null,
            },
          }),
          { status: 202 },
        );
      }
      if (rawUrl === "/api/lighthouse/audits/active") {
        return new Response(
          JSON.stringify(
            rerunTriggered
              ? {
                  active: true,
                  job: {
                    id: "job-rerun-1",
                    url: "https://shop.example.com/",
                    formFactor: "mobile",
                    throttlingMethod: "simulate",
                    runs: 1,
                    categories: ["performance"],
                    status: "running",
                    startedAt: "2026-11-22T02:05:00.000Z",
                    completedAt: null,
                    latestProgress: null,
                    runId: null,
                    error: null,
                  },
                }
              : { active: false, job: null },
          ),
          { status: 200 },
        );
      }
      if (rawUrl === `/api/lighthouse/runs/${SAMPLE_DETAIL.id}`) {
        attempts += 1;
        if (attempts === 1) {
          return new Response(
            JSON.stringify({
              error: {
                code: "INTERNAL",
                message: "Run store temporary failure",
              },
            }),
            { status: 500 },
          );
        }
      }
      return detailHandler(rawUrl);
    };
    return (
      <RunProviders handler={handler}>
        <RunPage />
      </RunProviders>
    );
  },
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await step("Retry failed run fetch and launch re-run", async () => {
      await expect(
        await canvas.findByText("Unable to load Audit Run"),
      ).toBeInTheDocument();
      await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
      await expect(
        await canvas.findByText("https://shop.example.com/"),
      ).toBeInTheDocument();

      await userEvent.click(canvas.getByRole("button", { name: "Re-run" }));
      await expect(
        await body.findByText("New Lighthouse Audit"),
      ).toBeInTheDocument();
      await userEvent.click(
        await body.findByRole("button", { name: "Run Lighthouse Audit" }),
      );
      const rerunTargetLink = await canvas.findByRole("link", {
        name: "shop.example.com",
      });
      await expect(rerunTargetLink).toHaveAttribute(
        "href",
        "https://shop.example.com/",
      );
      await expect(window.location.search).toBe("?job=job-rerun-1");
    });
  },
});

const switchJobHandler: FetchHandler = async (rawUrl: string) => {
  if (rawUrl === "/api/lighthouse/audits/active") {
    const isSecondJob = window.location.search.includes("job-next-2");
    const activeId = isSecondJob ? "job-next-2" : "job-fail-1";
    return new Response(
      JSON.stringify({
        active: true,
        job: {
          id: activeId,
          url: "https://shop.example.com/",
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
      }),
      { status: 200 },
    );
  }
  return detailHandler(rawUrl);
};

export const SwitchJobResetsPreviousError = meta.story({
  parameters: {
    chromatic: chromaticDisableSnapshot,
    docs: { story: { inline: false } },
  },
  beforeEach: withSearchParams("?job=job-fail-1"),
  render: () => (
    <RunProviders handler={switchJobHandler}>
      <RunPage />
    </RunProviders>
  ),
  play: async ({ canvasElement, step }) => {
    const canvas = within(canvasElement);
    await step(
      "Emit error on first job then switch job query param",
      async () => {
        const firstSource = await waitFor(() => {
          const src = MockEventSource.instances[0];
          if (!src) throw new Error("Expected first MockEventSource");
          return src;
        });

        firstSource.emit(
          "error",
          new MessageEvent("error", {
            data: JSON.stringify({
              jobId: "job-fail-1",
              status: "failed",
              error: {
                code: "NAVIGATION_FAILED",
                message: "Old job navigation failed",
              },
            }),
          }),
        );

        await expect(
          await canvas.findByText("Old job navigation failed"),
        ).toBeInTheDocument();

        updateNativeSearchParams("?job=job-next-2", { replace: true });

        const secondSource = await waitFor(() => {
          const src = MockEventSource.instances[1];
          if (!src) throw new Error("Expected second MockEventSource");
          return src;
        });

        secondSource.emit(
          "progress",
          new MessageEvent("progress", {
            data: JSON.stringify({
              jobId: "job-next-2",
              stage: "navigating",
              message: "Navigating new target URL",
              runIndex: 0,
              totalRuns: 1,
            }),
          }),
        );

        await waitFor(async () => {
          await expect(
            canvas.queryByText("Old job navigation failed"),
          ).not.toBeInTheDocument();
        });
      },
    );
  },
});
