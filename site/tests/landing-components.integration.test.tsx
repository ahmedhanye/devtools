import { afterAll, describe, expect, it } from "bun:test";

import React from "react";

import { STATUS_SECTIONS } from "../src/lib/landing/content";
import {
  findAllByRole,
  findAllByTag,
  findByClass,
  findById,
  findByRole,
  findByTag,
} from "./helpers/accessible-queries";
import { createCanvas2DMock, withHappyDom } from "./helpers/dom-canvas-mock";

describe("landing components integration (Slice A)", () => {
  it("CopyButton copies text via injected seam, resets after timeout, and handles default fallback", async () => {
    const { CopyButton } =
      await import("../src/components/landing/copy-button");
    const { act } = await import("react");

    await withHappyDom(async ({ win, mount }) => {
      const copiedValues: string[] = [];
      const m1 = await mount(
        React.createElement(CopyButton, {
          text: "curl -fsSL https://ahmedhanye.github.io/devtools/install.sh | sh",
          resetDelayMs: 10,
          writeClipboard: async (val: string) => {
            copiedValues.push(val);
          },
        }),
      );
      const btn = findByRole(m1.container, "button");
      expect(btn).not.toBeNull();
      expect(btn?.getAttribute("data-copied")).toBe("false");

      await act(async () => {
        btn?.click();
      });
      expect(copiedValues).toEqual([
        "curl -fsSL https://ahmedhanye.github.io/devtools/install.sh | sh",
      ]);
      expect(btn?.getAttribute("data-copied")).toBe("true");

      // Re-click clears previous timer and wait for reset
      await act(async () => {
        btn?.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(btn?.getAttribute("data-copied")).toBe("false");
      await m1.unmount();

      // Default omitted seam path with real clipboard mock
      const defaultCopied: string[] = [];
      Object.defineProperty(win.navigator, "clipboard", {
        value: {
          writeText: async (val: string) => {
            defaultCopied.push(val);
          },
        },
        configurable: true,
      });
      const m2 = await mount(
        React.createElement(CopyButton, {
          text: "devtools --help",
          iconOnly: true,
          ariaLabel: "Copy command",
        }),
      );
      const btn2 = findByRole(m2.container, "button");
      expect(btn2?.getAttribute("aria-label")).toBe("Copy command");
      await act(async () => {
        btn2?.click();
      });
      expect(defaultCopied).toEqual(["devtools --help"]);
      expect(btn2?.getAttribute("data-copied")).toBe("true");
      expect(btn2?.getAttribute("data-copy-status")).toBe("copied");
      await m2.unmount();

      // Failing write shows failure feedback and never reports copied
      const m3 = await mount(
        React.createElement(CopyButton, {
          text: "devtools --help",
          resetDelayMs: 10,
          writeClipboard: async () => {
            throw new Error("denied");
          },
        }),
      );
      const btn3 = findByRole(m3.container, "button");
      await act(async () => {
        btn3?.click();
      });
      expect(btn3?.getAttribute("data-copied")).toBe("false");
      expect(btn3?.getAttribute("data-copy-status")).toBe("failed");
      expect(btn3?.textContent).toBe("Failed");
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });
      expect(btn3?.getAttribute("data-copy-status")).toBe("idle");
      expect(btn3?.textContent).toBe("Copy");
      await m3.unmount();
    });
  });

  it("LandingHeader renders nav links, search trigger (custom + SearchProvider), GitHub link, and theme toggle", async () => {
    const { LandingHeader } = await import("../src/components/landing/header");
    const { SearchProvider } = await import("fumadocs-ui/contexts/search");
    const { act } = await import("react");

    await withHappyDom(async ({ win, mount }) => {
      let searchOpened = 0;
      const m = await mount(
        React.createElement(LandingHeader, {
          onOpenSearch: () => {
            searchOpened += 1;
          },
        }),
      );
      expect(findByRole(m.container, "navigation")).not.toBeNull();
      expect(
        findByTag<HTMLAnchorElement>(
          m.container,
          "a",
          (el) => el.getAttribute("href") === "/docs",
        ),
      ).not.toBeNull();
      expect(
        findByTag<HTMLAnchorElement>(
          m.container,
          "a",
          (el) =>
            el.getAttribute("href") ===
            "https://github.com/AhmedHanye/devtools",
        )?.getAttribute("rel"),
      ).toBe("noreferrer noopener");

      const searchBtn = findByRole(m.container, "button", {
        name: /Search documentation/,
      });
      expect(searchBtn?.getAttribute("aria-label")).toBeNull();
      expect(
        searchBtn ? findByClass(searchBtn, "sr-only")?.textContent : undefined,
      ).toBe("Search documentation");
      expect(
        searchBtn
          ? findByClass(searchBtn, "fd-search-label")?.getAttribute(
              "aria-hidden",
            )
          : undefined,
      ).toBe("true");
      expect(
        searchBtn
          ? findByTag(searchBtn, "span", (el) =>
              el.classList.contains("mono"),
            )?.getAttribute("aria-hidden")
          : undefined,
      ).toBe("true");
      expect(
        searchBtn ? findByClass(searchBtn, "fd-search-ico") : null,
      ).not.toBeNull();
      await act(async () => {
        searchBtn?.click();
      });
      expect(searchOpened).toBe(1);

      const themeBtn = findByRole(m.container, "button", {
        name: "Toggle color theme",
      });
      await act(async () => {
        themeBtn?.click();
      });
      await m.unmount();

      // Default SearchProvider path without onOpenSearch seam
      const mDefault = await mount(
        React.createElement(
          SearchProvider,
          { SearchDialog: () => null },
          React.createElement(LandingHeader),
        ),
      );
      const defaultSearchBtn = findByRole(mDefault.container, "button", {
        name: /Search documentation/,
      });
      await act(async () => {
        defaultSearchBtn?.click();
      });
      await mDefault.unmount();

      // ViewTransition path when document.startViewTransition is supported
      const { ThemeProvider } = await import("next-themes");
      win.localStorage.removeItem("theme");
      let viewTransitionCalls = 0;
      const docWithVt = win.document as unknown as {
        startViewTransition?: (cb: () => void) => void;
      };
      const origVt = docWithVt.startViewTransition;
      docWithVt.startViewTransition = (cb: () => void) => {
        viewTransitionCalls += 1;
        cb();
      };
      try {
        const mVt = await mount(
          React.createElement(
            ThemeProvider,
            { attribute: "class", defaultTheme: "light", enableSystem: false },
            React.createElement(LandingHeader),
          ),
        );
        const vtThemeBtn = findByRole(mVt.container, "button", {
          name: "Toggle color theme",
        });
        await act(async () => {
          vtThemeBtn?.click();
        });
        expect(viewTransitionCalls).toBe(1);
        expect(win.document.documentElement.classList.contains("dark")).toBe(
          true,
        );
        await mVt.unmount();
      } finally {
        docWithVt.startViewTransition = origVt;
      }
    });
  });

  it("LandingHero and HeroMoonCanvas render in light/dark themes and animate across rAF ticks", async () => {
    const { LandingHero } = await import("../src/components/landing/hero");
    const { HeroMoonCanvas } =
      await import("../src/components/landing/hero-moon-canvas");
    const { ThemeProvider } = await import("next-themes");
    const { act } = await import("react");

    await withHappyDom(async ({ win, triggerIntersect, mount }) => {
      win.matchMedia = (() => ({
        matches: false,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;

      // Dark theme animation frames
      const mDark = await mount(
        React.createElement(
          ThemeProvider,
          { attribute: "class", forcedTheme: "dark" },
          React.createElement(LandingHero),
        ),
      );
      expect(findById(mDark.container, "fd-sec-hero")).not.toBeNull();
      expect(
        findByTag<HTMLAnchorElement>(
          mDark.container,
          "a",
          (el) => el.getAttribute("href") === "/docs/quickstart",
        ),
      ).not.toBeNull();
      expect(findById(mDark.container, "fd-planet-canvas")).not.toBeNull();

      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });
      await act(async () => {
        triggerIntersect(false);
      });
      await act(async () => {
        triggerIntersect(true);
      });
      await mDark.unmount();

      // Light theme render + all 3 leader rotations (lighthouse=1.57, images=3.66, seo=5.76)
      win.localStorage.setItem("theme", "light");
      for (const rot of [1.57, 3.66, 5.76]) {
        const mLight = await mount(
          React.createElement(
            ThemeProvider,
            { attribute: "class", defaultTheme: "light", enableSystem: false },
            React.createElement(HeroMoonCanvas, {
              initialRot: rot,
              forceLight: true,
            }),
          ),
        );
        await act(async () => {
          await new Promise((r) => setTimeout(r, 25));
        });
        await mLight.unmount();
      }

      // Worker path: mock Worker receives render message and delivers frame buffer
      const OriginalWorker = globalThis.Worker;
      const postedRequests: unknown[] = [];
      let terminated = false;
      class MockWorker {
        private readonly messageListeners: Array<(e: MessageEvent) => void> =
          [];
        addEventListener(type: string, listener: (e: MessageEvent) => void) {
          if (type === "message") {
            this.messageListeners.push(listener);
          }
        }
        postMessage(data: { requestId: number; bufSize: number }) {
          postedRequests.push(data);
          const buf = new Uint8ClampedArray(data.bufSize * data.bufSize * 4);
          buf.fill(255);
          const event = {
            data: {
              type: "frame",
              requestId: data.requestId,
              bufSize: data.bufSize,
              buffer: buf.buffer,
            },
          } as MessageEvent;
          for (const listener of this.messageListeners) {
            listener({ data: { type: "ignored" } } as MessageEvent);
            listener(event);
          }
        }
        terminate() {
          terminated = true;
        }
      }
      globalThis.Worker = MockWorker as unknown as typeof Worker;
      try {
        const mWorker = await mount(
          React.createElement(
            ThemeProvider,
            { attribute: "class", forcedTheme: "dark" },
            React.createElement(HeroMoonCanvas),
          ),
        );
        expect(postedRequests.length).toBeGreaterThan(0);
        await mWorker.unmount();
        expect(terminated).toBe(true);
      } finally {
        globalThis.Worker = OriginalWorker;
      }
    });
  });

  it("HeroMoonCanvas renders textured preview before worker frame and reuses worker across theme toggle", async () => {
    const { HeroMoonCanvas } =
      await import("../src/components/landing/hero-moon-canvas");
    const { ThemeProvider, useTheme } = await import("next-themes");
    const { act } = await import("react");

    function ThemeToggleHarness() {
      const { setTheme } = useTheme();
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(
          "button",
          {
            type: "button",
            onClick: () => {
              setTheme("light");
            },
          },
          "Light",
        ),
        React.createElement(HeroMoonCanvas),
      );
    }

    await withHappyDom(async ({ win, mount }) => {
      win.localStorage.setItem("theme", "dark");
      win.matchMedia = (() => ({
        matches: true,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;

      let putImageDataOpaqueCount = 0;
      let drawImageCount = 0;
      const origGetContextDesc = Object.getOwnPropertyDescriptor(
        win.HTMLCanvasElement.prototype,
        "getContext",
      );
      win.HTMLCanvasElement.prototype.getContext = ((type: string) => {
        const mockCtx = type === "2d" ? createCanvas2DMock() : null;
        if (!mockCtx) return null;
        const origPut = mockCtx.putImageData;
        const origDrawImage = mockCtx.drawImage;
        mockCtx.putImageData = (img?: ImageData) => {
          if (img?.data.some((v, idx) => idx % 4 === 3 && v > 0) === true) {
            putImageDataOpaqueCount += 1;
          }
          origPut();
        };
        mockCtx.drawImage = () => {
          drawImageCount += 1;
          origDrawImage();
        };
        return mockCtx as unknown as CanvasRenderingContext2D;
      }) as typeof win.HTMLCanvasElement.prototype.getContext;

      const OriginalWorker = globalThis.Worker;
      let spawnCount = 0;
      let terminateCount = 0;
      const postedRequests: Array<{
        requestId: number;
        bufSize: number;
        lightMode: boolean;
      }> = [];
      let activeDeliverFrame:
        | ((requestId: number, bufSize: number) => void)
        | null = null;

      class ControllableMockWorker {
        private readonly messageListeners: Array<(e: MessageEvent) => void> =
          [];
        constructor() {
          spawnCount += 1;
          activeDeliverFrame = (requestId, bufSize) => {
            this.deliverFrame(requestId, bufSize);
          };
        }
        addEventListener(type: string, listener: (e: MessageEvent) => void) {
          if (type === "message") {
            this.messageListeners.push(listener);
          }
        }
        postMessage(data: {
          requestId: number;
          bufSize: number;
          lightMode: boolean;
        }) {
          postedRequests.push(data);
        }
        deliverFrame(requestId: number, bufSize: number) {
          const buf = new Uint8ClampedArray(bufSize * bufSize * 4);
          buf.fill(255);
          const event = {
            data: {
              type: "frame",
              requestId,
              bufSize,
              buffer: buf.buffer,
            },
          } as MessageEvent;
          for (const listener of this.messageListeners) {
            listener(event);
          }
        }
        terminate() {
          terminateCount += 1;
        }
      }

      globalThis.Worker = ControllableMockWorker as unknown as typeof Worker;
      try {
        const m = await mount(
          React.createElement(
            ThemeProvider,
            { attribute: "class", defaultTheme: "dark", enableSystem: false },
            React.createElement(ThemeToggleHarness),
          ),
        );

        // Before the worker delivers its first frame, a textured preview must be drawn.
        expect(spawnCount).toBe(1);
        expect(postedRequests.length).toBeGreaterThan(0);
        expect(putImageDataOpaqueCount).toBeGreaterThan(0);
        expect(drawImageCount).toBeGreaterThan(0);

        const firstReq = postedRequests[0]!;
        await act(async () => {
          activeDeliverFrame?.(firstReq.requestId, firstReq.bufSize);
        });

        const reqCountBeforeToggle = postedRequests.length;
        const toggleBtn = findByRole(m.container, "button", {
          name: "Light",
        });
        await act(async () => {
          toggleBtn?.click();
        });

        // Theme toggle must reuse the existing worker instead of respawning it.
        expect(spawnCount).toBe(1);
        expect(terminateCount).toBe(0);
        const lightRequests = postedRequests
          .slice(reqCountBeforeToggle)
          .filter((r) => r.lightMode);
        expect(lightRequests.length).toBeGreaterThan(0);

        await m.unmount();
        expect(terminateCount).toBe(1);
      } finally {
        globalThis.Worker = OriginalWorker;
        if (origGetContextDesc) {
          Object.defineProperty(
            win.HTMLCanvasElement.prototype,
            "getContext",
            origGetContextDesc,
          );
        }
      }
    });
  });

  it("HeroMoonCanvas uses compact 96x96 preview buffer and detects html.light before ThemeProvider hydrates", async () => {
    const { HeroMoonCanvas } =
      await import("../src/components/landing/hero-moon-canvas");
    const { ThemeProvider } = await import("next-themes");

    await withHappyDom(async ({ win, mount }) => {
      win.document.documentElement.classList.add("light");
      win.localStorage.setItem("theme", "light");
      win.matchMedia = (() => ({
        matches: true,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;

      const putImageSizes: Array<{ width: number; height: number }> = [];
      const origGetContextDesc = Object.getOwnPropertyDescriptor(
        win.HTMLCanvasElement.prototype,
        "getContext",
      );
      win.HTMLCanvasElement.prototype.getContext = ((type: string) => {
        const mockCtx = type === "2d" ? createCanvas2DMock() : null;
        if (!mockCtx) return null;
        const origPut = mockCtx.putImageData;
        mockCtx.putImageData = (img?: ImageData) => {
          if (img) {
            putImageSizes.push({ width: img.width, height: img.height });
          }
          origPut();
        };
        return mockCtx as unknown as CanvasRenderingContext2D;
      }) as typeof win.HTMLCanvasElement.prototype.getContext;

      const OriginalWorker = globalThis.Worker;
      class NoopMockWorker {
        addEventListener() {}
        postMessage() {}
        terminate() {}
      }
      globalThis.Worker = NoopMockWorker as unknown as typeof Worker;

      try {
        const m = await mount(
          React.createElement(
            ThemeProvider,
            { attribute: "class", defaultTheme: "system", enableSystem: true },
            React.createElement(HeroMoonCanvas),
          ),
        );

        expect(putImageSizes.length).toBe(1);
        expect(putImageSizes[0]!.width).toBeLessThanOrEqual(96);
        expect(putImageSizes[0]!.height).toBeLessThanOrEqual(96);

        await m.unmount();
      } finally {
        globalThis.Worker = OriginalWorker;
        win.document.documentElement.classList.remove("light");
        if (origGetContextDesc) {
          Object.defineProperty(
            win.HTMLCanvasElement.prototype,
            "getContext",
            origGetContextDesc,
          );
        }
      }
    });
  });

  it("HeroMoonCanvas falls back to main-thread rendering when Worker constructor throws or errors", async () => {
    const { HeroMoonCanvas } =
      await import("../src/components/landing/hero-moon-canvas");
    const { ThemeProvider } = await import("next-themes");
    const { act } = await import("react");

    await withHappyDom(async ({ win, mount }) => {
      win.matchMedia = (() => ({
        matches: true,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;

      let putImageDataOpaqueCount = 0;
      let drawImageCount = 0;
      const origGetContextDesc = Object.getOwnPropertyDescriptor(
        win.HTMLCanvasElement.prototype,
        "getContext",
      );
      win.HTMLCanvasElement.prototype.getContext = ((type: string) => {
        const mockCtx = type === "2d" ? createCanvas2DMock() : null;
        if (!mockCtx) return null;
        const origPut = mockCtx.putImageData;
        const origDrawImage = mockCtx.drawImage;
        mockCtx.putImageData = (img?: ImageData) => {
          if (img?.data.some((v, idx) => idx % 4 === 3 && v > 0) === true) {
            putImageDataOpaqueCount += 1;
          }
          origPut();
        };
        mockCtx.drawImage = () => {
          drawImageCount += 1;
          origDrawImage();
        };
        return mockCtx as unknown as CanvasRenderingContext2D;
      }) as typeof win.HTMLCanvasElement.prototype.getContext;

      const OriginalWorker = globalThis.Worker;
      try {
        // 1. Worker constructor throws -> immediate fallback mode
        globalThis.Worker = function ThrowingWorker() {
          throw new Error("Worker blocked");
        } as unknown as typeof Worker;

        const mThrow = await mount(
          React.createElement(
            ThemeProvider,
            { attribute: "class", forcedTheme: "dark" },
            React.createElement(HeroMoonCanvas),
          ),
        );
        expect(putImageDataOpaqueCount).toBeGreaterThan(0);
        expect(drawImageCount).toBeGreaterThan(0);
        await mThrow.unmount();

        // 2. Worker fires "error" event -> switches to fallback mode and terminates worker
        const errorListeners: Array<() => void> = [];
        let terminated = false;
        class ErroringWorker {
          addEventListener(type: string, listener: () => void) {
            if (type === "error") {
              errorListeners.push(listener);
            }
          }
          postMessage() {}
          terminate() {
            terminated = true;
          }
        }
        globalThis.Worker = ErroringWorker as unknown as typeof Worker;

        const mError = await mount(
          React.createElement(
            ThemeProvider,
            { attribute: "class", forcedTheme: "dark" },
            React.createElement(HeroMoonCanvas),
          ),
        );
        expect(errorListeners.length).toBeGreaterThan(0);
        const drawCountBeforeError = drawImageCount;
        await act(async () => {
          for (const listener of errorListeners) {
            listener();
          }
        });
        expect(terminated).toBe(true);
        expect(drawImageCount).toBeGreaterThan(drawCountBeforeError);
        await mError.unmount();
      } finally {
        globalThis.Worker = OriginalWorker;
        if (origGetContextDesc) {
          Object.defineProperty(
            win.HTMLCanvasElement.prototype,
            "getContext",
            origGetContextDesc,
          );
        }
      }
    });
  });

  it("HeroMoonCanvas restarts animation loop when prefers-reduced-motion transitions from true to false and stops on false to true", async () => {
    const { HeroMoonCanvas } =
      await import("../src/components/landing/hero-moon-canvas");
    const { ThemeProvider } = await import("next-themes");
    const { act } = await import("react");

    await withHappyDom(async ({ win, mount }) => {
      let reducedMatches = true;
      const listeners = new Set<() => void>();
      win.matchMedia = ((query: string) => ({
        matches: query.includes("prefers-reduced-motion")
          ? reducedMatches
          : false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: (_event: string, cb: () => void) => {
          if (query.includes("prefers-reduced-motion")) {
            listeners.add(cb);
          }
        },
        removeEventListener: (_event: string, cb: () => void) => {
          listeners.delete(cb);
        },
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;

      let clearRectCalls = 0;
      const origGetContextDesc = Object.getOwnPropertyDescriptor(
        win.HTMLCanvasElement.prototype,
        "getContext",
      );
      win.HTMLCanvasElement.prototype.getContext = ((type: string) => {
        const mockCtx = type === "2d" ? createCanvas2DMock() : null;
        if (!mockCtx) return null;
        const origClear = mockCtx.clearRect;
        mockCtx.clearRect = () => {
          clearRectCalls += 1;
          origClear();
        };
        return mockCtx as unknown as CanvasRenderingContext2D;
      }) as typeof win.HTMLCanvasElement.prototype.getContext;

      let rafCalls = 0;
      let cancelCalls = 0;
      const origRaf = globalThis.requestAnimationFrame;
      const origCancel = globalThis.cancelAnimationFrame;
      const pendingCbs = new Map<number, FrameRequestCallback>();
      let nextId = 1;
      globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
        rafCalls += 1;
        const id = nextId;
        nextId += 1;
        pendingCbs.set(id, cb);
        return id;
      };
      globalThis.cancelAnimationFrame = (id: number) => {
        cancelCalls += 1;
        pendingCbs.delete(id);
      };

      try {
        const m = await mount(
          React.createElement(
            ThemeProvider,
            { attribute: "class", forcedTheme: "dark" },
            React.createElement(HeroMoonCanvas),
          ),
        );

        const initialClearCount = clearRectCalls;
        expect(initialClearCount).toBe(1);
        rafCalls = 0;
        pendingCbs.clear();

        await act(async () => {
          reducedMatches = false;
          for (const cb of listeners) {
            cb();
          }
        });

        expect(rafCalls).toBeGreaterThan(0);
        const scheduled = Array.from(pendingCbs.entries());
        pendingCbs.clear();
        for (const [, cb] of scheduled) {
          cb(performance.now() + 50);
        }
        expect(clearRectCalls).toBeGreaterThan(initialClearCount);
        expect(pendingCbs.size).toBeGreaterThan(0);

        await act(async () => {
          reducedMatches = true;
          for (const cb of listeners) {
            cb();
          }
        });

        expect(cancelCalls).toBeGreaterThan(0);
        await m.unmount();
      } finally {
        globalThis.requestAnimationFrame = origRaf;
        globalThis.cancelAnimationFrame = origCancel;
        if (origGetContextDesc) {
          Object.defineProperty(
            win.HTMLCanvasElement.prototype,
            "getContext",
            origGetContextDesc,
          );
        }
      }
    });
  });

  it("CliAuditSection switches tabs and replays typing animation cleanly", async () => {
    const { CliAuditSection } =
      await import("../src/components/landing/cli-audit-section");
    const { act } = await import("react");

    await withHappyDom(async ({ win, mount }) => {
      const m = await mount(React.createElement(CliAuditSection));
      expect(findById(m.container, "fd-sec-audit")).not.toBeNull();

      const agentTab = findByRole(m.container, "button", { name: /agent/i });
      await act(async () => {
        agentTab?.click();
      });
      expect(agentTab?.getAttribute("aria-pressed")).toBe("true");

      // Reduced-motion replay path
      win.matchMedia = (() => ({
        matches: true,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;

      const replayBtn = findByRole(m.container, "button", {
        name: "[ replay ]",
      });
      await act(async () => {
        replayBtn?.click();
      });

      // Normal animated replay path (fast injected delays)
      await m.unmount();
      const mFast = await mount(
        React.createElement(CliAuditSection, {
          charDelayMs: 1,
          progressDelayMs: 1,
          stdoutDelayMs: 1,
        }),
      );
      win.matchMedia = (() => ({
        matches: false,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;

      const fastReplayBtn = findByRole(mFast.container, "button", {
        name: "[ replay ]",
      });
      await act(async () => {
        fastReplayBtn?.click();
      });

      // Missing matchMedia falls back to animated replay
      win.matchMedia = undefined as unknown as typeof win.matchMedia;
      await act(async () => {
        fastReplayBtn?.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 150));
      });

      const jsonTab = findByRole(mFast.container, "button", { name: /json/i });
      await act(async () => {
        jsonTab?.click();
      });
      expect(jsonTab?.getAttribute("aria-pressed")).toBe("true");
      await mFast.unmount();
    });
  });
});

describe("landing components integration (Slice B)", () => {
  it("AgentLoopSection switches steps, measures desktop SVG connector, and toggles auto-advance", async () => {
    const { AgentLoopSection } =
      await import("../src/components/landing/agent-loop-section");
    const { act } = await import("react");

    await withHappyDom(
      async ({ win, triggerIntersect, triggerResize, mount }) => {
        (win as unknown as { innerWidth: number }).innerWidth = 1280;
        const svgProto = (
          win as unknown as {
            SVGElement: { prototype: Record<string, unknown> };
          }
        ).SVGElement.prototype;
        const origGetTotal = svgProto.getTotalLength;
        const origGetPoint = svgProto.getPointAtLength;
        svgProto.getTotalLength = () => 120;
        svgProto.getPointAtLength = (d: number) => ({ x: d, y: 100 });

        try {
          const m = await mount(
            React.createElement(AgentLoopSection, { autoIntervalMs: 25 }),
          );
          expect(findById(m.container, "sec-agent-loop")).not.toBeNull();

          const grid = findById(m.container, "tb-grid");
          const previewWin = findById(m.container, "tb-preview-win");
          const stepBtns = findAllByRole(m.container, "button").filter(
            (el) => !el.textContent.trim().startsWith("auto:"),
          );
          if (grid && previewWin) {
            grid.getBoundingClientRect = () =>
              ({
                left: 0,
                top: 0,
                width: 1000,
                height: 400,
                right: 1000,
                bottom: 400,
              }) as DOMRect;
            previewWin.getBoundingClientRect = () =>
              ({
                left: 384,
                top: 20,
                width: 600,
                height: 350,
                right: 984,
                bottom: 370,
              }) as DOMRect;
          }
          stepBtns.forEach((btn) => {
            btn.getBoundingClientRect = () =>
              ({
                left: 10,
                top: 40,
                width: 300,
                height: 48,
                right: 310,
                bottom: 88,
              }) as DOMRect;
          });

          await act(async () => {
            triggerResize();
            await new Promise((r) => setTimeout(r, 60));
          });

          const activePath = findByTag<
            SVGPathElement & {
              getTotalLength?: () => number;
              getPointAtLength?: (d: number) => { x: number; y: number };
            }
          >(m.container, "path", (el) => el.id === "tb-svg-active");
          if (activePath) {
            activePath.getTotalLength = () => 120;
            activePath.getPointAtLength = (d: number) =>
              ({ x: d, y: 100 }) as unknown as DOMPoint;
          }

          await act(async () => {
            await new Promise((r) => setTimeout(r, 40));
          });

          const step3 = stepBtns[2];
          await act(async () => {
            step3?.click();
          });
          expect(step3?.getAttribute("aria-pressed")).toBe("true");

          await act(async () => {
            await new Promise((r) => setTimeout(r, 40));
          });

          await act(async () => {
            triggerIntersect(true);
            await new Promise((r) => setTimeout(r, 40));
          });
          const dotEl = findById(m.container, "tb-svg-dot");
          expect(dotEl?.getAttribute("cy")).toBe("100");
          expect(Number(dotEl?.getAttribute("cx"))).toBeGreaterThan(0);

          await act(async () => {
            triggerIntersect(false);
          });

          const autoBtn = findByRole(m.container, "button", {
            name: /^auto:/,
          });
          expect(autoBtn?.getAttribute("aria-pressed")).toBe("false");
          await act(async () => {
            autoBtn?.click();
          });
          expect(autoBtn?.getAttribute("aria-pressed")).toBe("true");

          // Mobile width collapses connector
          (win as unknown as { innerWidth: number }).innerWidth = 600;
          await act(async () => {
            triggerResize();
          });
          await m.unmount();

          // Reduced-motion path skips rAF & interval
          win.matchMedia = (() => ({
            matches: true,
            media: "(prefers-reduced-motion: reduce)",
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
          })) as unknown as typeof win.matchMedia;
          const mReduced = await mount(React.createElement(AgentLoopSection));
          await mReduced.unmount();

          // No-IntersectionObserver fallback path runs rAF immediately
          win.matchMedia = (() => ({
            matches: false,
            media: "(prefers-reduced-motion: reduce)",
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
          })) as unknown as typeof win.matchMedia;
          const origIO = globalThis.IntersectionObserver;
          (
            globalThis as unknown as { IntersectionObserver?: unknown }
          ).IntersectionObserver = undefined;
          try {
            const mNoIo = await mount(React.createElement(AgentLoopSection));
            await act(async () => {
              await new Promise((r) => setTimeout(r, 30));
            });
            await mNoIo.unmount();
          } finally {
            globalThis.IntersectionObserver = origIO;
          }
        } finally {
          svgProto.getTotalLength = origGetTotal;
          svgProto.getPointAtLength = origGetPoint;
        }
      },
    );
  });

  it("WebUiSection switches modules, toggles play/pause, handles intersection, and closes lightbox via backdrop and ESC", async () => {
    const { WebUiSection } =
      await import("../src/components/landing/web-ui-section");
    const { act } = await import("react");

    await withHappyDom(async ({ win, triggerIntersect, mount }) => {
      const m = await mount(React.createElement(WebUiSection));
      expect(findById(m.container, "sec-web-ui")).not.toBeNull();

      const video = findByTag<HTMLVideoElement>(
        m.container,
        "video",
        (el) => el.id === "qa-vid",
      );
      expect(video?.getAttribute("poster")).toBe(
        "/devtools/videos/lighthouse-web-poster.webp",
      );
      expect(video?.getAttribute("preload")).toBe("none");
      expect(video ? findAllByTag(video, "source").length : 0).toBe(0);

      let pausedState = false;
      let playCount = 0;
      if (video) {
        Object.defineProperty(video, "paused", {
          get: () => pausedState,
          configurable: true,
        });
        video.play = async () => {
          playCount += 1;
          pausedState = false;
        };
        video.pause = () => {
          pausedState = true;
        };
      }

      await act(async () => {
        triggerIntersect(true);
      });
      const sources = video ? findAllByTag(video, "source") : [];
      expect(sources.map((s) => s.getAttribute("src"))).toEqual([
        "/devtools/videos/lighthouse-web.webm",
        "/devtools/videos/lighthouse-web.mp4",
      ]);
      expect(video?.getAttribute("preload")).toBe("metadata");

      await act(async () => {
        triggerIntersect(true);
      });
      expect(playCount).toBeGreaterThan(0);
      expect(pausedState).toBe(false);

      await act(async () => {
        triggerIntersect(false);
      });

      const playToggle = findByRole(m.container, "button", {
        name: /^(Pause|Play)$/,
      });
      await act(async () => {
        playToggle?.click();
      });
      await act(async () => {
        playToggle?.click();
      });

      const seoCard = findByRole(m.container, "button", { name: /SEO/i });
      await act(async () => {
        seoCard?.click();
      });
      expect(seoCard?.getAttribute("aria-pressed")).toBe("true");
      expect(
        findByClass(m.container, "vid-viewport")?.classList.contains("is-soon"),
      ).toBe(true);
      expect(findByClass(m.container, "soon-overlay")).not.toBeNull();

      const backBtn = findByRole(m.container, "button", {
        name: /Back to Lighthouse/,
      });
      await act(async () => {
        backBtn?.click();
      });
      expect(
        findByClass(m.container, "vid-viewport")?.classList.contains("is-soon"),
      ).toBe(false);
      expect(findByClass(m.container, "soon-overlay")).toBeNull();

      const expandBtn = findByRole(m.container, "button", {
        name: /Expand/,
      });
      await act(async () => {
        expandBtn?.click();
      });
      const dialog = findByRole(m.container, "dialog");
      expect(dialog).not.toBeNull();
      const lbVideo = findByTag<HTMLVideoElement>(
        m.container,
        "video",
        (el) => el.id === "lb-vid",
      );
      const lbSources = lbVideo ? findAllByTag(lbVideo, "source") : [];
      expect(lbSources.map((s) => s.getAttribute("src"))).toEqual([
        "/devtools/videos/lighthouse-web.webm",
        "/devtools/videos/lighthouse-web.mp4",
      ]);
      expect(win.document.activeElement.id).toBe("lb-close");

      // Backdrop click closes modal
      await act(async () => {
        dialog?.click();
      });
      expect(findByRole(m.container, "dialog")).toBeNull();

      // ESC closes modal
      await act(async () => {
        expandBtn?.click();
      });
      await act(async () => {
        win.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape" }));
      });
      expect(findByRole(m.container, "dialog")).toBeNull();

      // Native dialog cancel event closes modal
      await act(async () => {
        expandBtn?.click();
      });
      const cancelDialog = findByRole(m.container, "dialog");
      await act(async () => {
        cancelDialog?.dispatchEvent(
          new win.Event("cancel", { cancelable: true }) as unknown as Event,
        );
      });
      expect(findByRole(m.container, "dialog")).toBeNull();

      await m.unmount();

      // No-IntersectionObserver fallback loads video sources immediately
      const origIO = globalThis.IntersectionObserver;
      (
        globalThis as unknown as { IntersectionObserver?: unknown }
      ).IntersectionObserver = undefined;
      try {
        const mNoIo = await mount(React.createElement(WebUiSection));
        const noIoVid = findByTag<HTMLVideoElement>(
          mNoIo.container,
          "video",
          (el) => el.id === "qa-vid",
        );
        expect(noIoVid ? findAllByTag(noIoVid, "source").length : 0).toBe(2);
        expect(noIoVid?.getAttribute("preload")).toBe("metadata");
        await mNoIo.unmount();
      } finally {
        globalThis.IntersectionObserver = origIO;
      }
    });
  });

  it("LandingStatusBar renders 5 jump tabs, syncs on scroll, and updates active location on click", async () => {
    const { LandingStatusBar } =
      await import("../src/components/landing/status-bar");
    const { act } = await import("react");

    await withHappyDom(async ({ win, mount }) => {
      let heroTop = 0;
      let auditTop = 600;
      const heroEl = win.document.createElement("div");
      heroEl.id = "fd-sec-hero";
      const auditEl = win.document.createElement("div");
      auditEl.id = "fd-sec-audit";
      auditEl.getBoundingClientRect = () =>
        ({ top: auditTop }) as unknown as ReturnType<
          typeof auditEl.getBoundingClientRect
        >;
      heroEl.getBoundingClientRect = () =>
        ({ top: heroTop }) as unknown as ReturnType<
          typeof heroEl.getBoundingClientRect
        >;
      win.document.body.appendChild(heroEl);
      win.document.body.appendChild(auditEl);

      const m = await mount(React.createElement(LandingStatusBar));
      await act(async () => {
        await new Promise((r) => setTimeout(r, 30));
      });
      const tabs = findAllByRole(m.container, "link");
      expect(tabs.length).toBe(STATUS_SECTIONS.length);
      expect(tabs[0]?.getAttribute("aria-current")).toBe("location");

      let scrolledTabCount = 0;
      const tab1 = tabs[1] as HTMLAnchorElement | undefined;
      if (tab1) {
        tab1.scrollIntoView = () => {
          scrolledTabCount += 1;
        };
      }

      heroTop = -400;
      auditTop = 100;
      await act(async () => {
        win.dispatchEvent(new win.Event("scroll"));
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(tabs[1]?.getAttribute("aria-current")).toBe("location");
      expect(scrolledTabCount).toBe(1);

      await act(async () => {
        (tabs[0] as HTMLAnchorElement | undefined)?.click();
      });
      expect(tabs[0]?.getAttribute("aria-current")).toBe("location");

      // Clicking tab whose section element is absent returns early cleanly
      await act(async () => {
        (tabs[2] as HTMLAnchorElement | undefined)?.click();
      });
      await m.unmount();

      // Fresh mount: dispatch scroll and unmount immediately so pending rAF is cancelled in cleanup
      const m2 = await mount(React.createElement(LandingStatusBar));
      win.dispatchEvent(new win.Event("scroll"));
      await m2.unmount();
    });
  });

  it("RoomFinaleSection renders static fallback on reduced-motion and mounts dynamic canvas on intersection", async () => {
    const { RoomFinaleSection } =
      await import("../src/components/landing/room-finale");
    const { act } = await import("react");

    await withHappyDom(async ({ win, triggerIntersect, mount }) => {
      win.matchMedia = (() => ({
        matches: true,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;

      const mReduced = await mount(React.createElement(RoomFinaleSection));
      expect(
        findById(mReduced.container, "s5-pin")?.classList.contains("is-static"),
      ).toBe(true);
      await mReduced.unmount();

      // Non-reduced motion intersection triggers dynamic canvas mount (and falls back cleanly in happy-dom)
      win.matchMedia = (() => ({
        matches: false,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;

      const mDynamic = await mount(React.createElement(RoomFinaleSection));
      await act(async () => {
        triggerIntersect(true);
        await new Promise((r) => setTimeout(r, 250));
      });
      await mDynamic.unmount();

      // Seam-pair: injected CanvasComponent triggers onFallback -> switches to static mode
      const mFallback = await mount(
        React.createElement(RoomFinaleSection, {
          CanvasComponent: ({
            onFallback,
          }: {
            readonly onFallback: () => void;
          }) => {
            React.useEffect(() => {
              onFallback();
            }, [onFallback]);
            return null;
          },
        }),
      );
      await act(async () => {
        triggerIntersect(true);
      });
      expect(
        findById(mFallback.container, "s5-pin")?.classList.contains(
          "is-static",
        ),
      ).toBe(true);
      expect(
        findById(mFallback.container, "sec-start")?.classList.contains(
          "is-static",
        ),
      ).toBe(true);
      await mFallback.unmount();

      // CTA container stays hidden at Act 1 and becomes visible at Act 3, with mobile license notice
      const { computeRoomFrameState } =
        await import("../src/lib/landing/room-math");
      let triggerProgress:
        | ((state: ReturnType<typeof computeRoomFrameState>) => void)
        | null = null;
      let receivedTriggerRef = false;
      const mCtaVisibility = await mount(
        React.createElement(RoomFinaleSection, {
          CanvasComponent: ({
            triggerRef,
            onProgressChange,
          }: {
            readonly triggerRef?: React.RefObject<HTMLElement | null>;
            readonly onProgressChange: (
              state: ReturnType<typeof computeRoomFrameState>,
            ) => void;
          }) => {
            receivedTriggerRef = Boolean(triggerRef?.current);
            triggerProgress = onProgressChange;
            return null;
          },
        }),
      );
      await act(async () => {
        triggerIntersect(true);
      });
      expect(receivedTriggerRef).toBe(true);
      const ctaEl = findById(mCtaVisibility.container, "s5-cta");
      expect(ctaEl?.style.opacity).toBe("0");
      expect(ctaEl?.style.visibility).toBe("hidden");
      expect(
        findByClass(mCtaVisibility.container, "s5-mobile-license"),
      ).not.toBeNull();

      await act(async () => {
        triggerProgress?.(computeRoomFrameState(1, 390, 700, 26, false));
      });
      expect(ctaEl?.style.opacity).toBe("1");
      expect(ctaEl?.style.visibility).toBe("visible");
      await mCtaVisibility.unmount();

      // Without matchMedia
      win.matchMedia = undefined as unknown as typeof win.matchMedia;
      const mNoMM = await mount(React.createElement(RoomFinaleSection));
      await mNoMM.unmount();
    });
  });

  it("RoomFinaleCanvas handles WebGL failure (injected and default seam) and full lifecycle with mock RoomRenderer", async () => {
    const { RoomFinaleCanvas } =
      await import("../src/components/landing/room-finale-canvas");
    const { ThemeProvider } = await import("next-themes");
    const { act } = await import("react");

    await withHappyDom(
      async ({ win, triggerIntersect, triggerResize, mount }) => {
        const pinEl = win.document.createElement(
          "div",
        ) as unknown as HTMLDivElement;
        win.document.body.appendChild(
          pinEl as unknown as Parameters<
            typeof win.document.body.appendChild
          >[0],
        );

        // Default omitted createRenderer seam (fails in happy-dom => calls onFallback)
        let defaultFallback = 0;
        const mDefault = await mount(
          React.createElement(RoomFinaleCanvas, {
            pinRef: { current: pinEl },
            onProgressChange: () => {},
            onFallback: () => {
              defaultFallback += 1;
            },
          }),
        );
        expect(defaultFallback).toBe(1);
        await mDefault.unmount();

        // Injected failing createRenderer seam
        let injectedFallback = 0;
        const mFail = await mount(
          React.createElement(RoomFinaleCanvas, {
            pinRef: { current: pinEl },
            onProgressChange: () => {},
            onFallback: () => {
              injectedFallback += 1;
            },
            createRenderer: () => {
              throw new Error("WebGL unsupported in test");
            },
          }),
        );
        expect(injectedFallback).toBe(1);
        await mFail.unmount();

        // Happy-path mock RoomRenderer with resize, intersection, cursor blink, fonts.ready, and theme update
        (
          win.document as unknown as { fonts?: { ready: Promise<void> } }
        ).fonts = {
          ready: Promise.resolve(),
        };
        let renderCount = 0;
        let disposeCount = 0;
        let progressCalls = 0;
        const { ACESFilmicToneMapping } = await import("three");
        const { ScrollTrigger } = await import("gsap/ScrollTrigger");
        const mockRenderer = {
          capabilities: { getMaxAnisotropy: () => 4 },
          setPixelRatio: () => {},
          setClearColor: () => {},
          toneMapping: ACESFilmicToneMapping,
          toneMappingExposure: 1,
          setSize: () => {},
          render: () => {
            renderCount += 1;
          },
          dispose: () => {
            disposeCount += 1;
          },
        };

        const createMockRenderer = () => mockRenderer;
        const pinRefObj = { current: pinEl };
        const { createRoot } = await import("react-dom/client");
        const container = win.document.createElement(
          "div",
        ) as unknown as HTMLElement;
        win.document.body.appendChild(
          container as unknown as Parameters<
            typeof win.document.body.appendChild
          >[0],
        );
        const root = createRoot(container);

        await act(async () => {
          root.render(
            React.createElement(
              ThemeProvider,
              { attribute: "class", forcedTheme: "light" },
              React.createElement(RoomFinaleCanvas, {
                pinRef: pinRefObj,
                onProgressChange: () => {
                  progressCalls += 1;
                },
                onFallback: () => {},
                createRenderer: createMockRenderer,
              }),
            ),
          );
        });

        await act(async () => {
          triggerResize();
          triggerIntersect(true);
          await new Promise((r) => setTimeout(r, 600));
          triggerIntersect(false);
          await new Promise((r) => setTimeout(r, 30));
          triggerIntersect(true);
        });

        await act(async () => {
          root.render(
            React.createElement(
              ThemeProvider,
              { attribute: "class", forcedTheme: "dark" },
              React.createElement(RoomFinaleCanvas, {
                pinRef: pinRefObj,
                onProgressChange: () => {
                  progressCalls += 1;
                },
                onFallback: () => {},
                createRenderer: createMockRenderer,
              }),
            ),
          );
        });

        expect(ScrollTrigger.getAll().length).toBeGreaterThan(0);
        const st = ScrollTrigger.getAll()[0];
        expect(st?.vars.pin).toBe(false);
        expect(renderCount).toBeGreaterThanOrEqual(2);
        expect(progressCalls).toBeGreaterThanOrEqual(2);
        await act(async () => {
          root.unmount();
        });
        expect(ScrollTrigger.getAll().length).toBe(0);
        expect(disposeCount).toBe(1);
        const { gsap } = await import("gsap");
        (ScrollTrigger as unknown as { disable?: () => void }).disable?.();
        gsap.ticker.sleep();
      },
    );
  });

  it("RoomFinaleSection prefetches on idle with 1800px rootMargin and RoomFinaleCanvas seeds progress + sets is-ready", async () => {
    const { RoomFinaleSection } =
      await import("../src/components/landing/room-finale");
    const { RoomFinaleCanvas } =
      await import("../src/components/landing/room-finale-canvas");
    const { ThemeProvider } = await import("next-themes");
    const { ACESFilmicToneMapping } = await import("three");
    const { ScrollTrigger } = await import("gsap/ScrollTrigger");
    const { act } = await import("react");

    await withHappyDom(async ({ win, ioOptions, mount }) => {
      win.matchMedia = (() => ({
        matches: false,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;

      // 1. Idle prefetch via requestIdleCallback + cancellation on unmount + 1800px rootMargin
      let idleCb: (() => void) | null = null;
      const cancelledIds: number[] = [];
      (
        win as unknown as {
          requestIdleCallback: (
            cb: () => void,
            opts?: { timeout?: number },
          ) => number;
        }
      ).requestIdleCallback = (cb) => {
        idleCb = cb;
        return 42;
      };
      (
        win as unknown as { cancelIdleCallback: (id: number) => void }
      ).cancelIdleCallback = (id) => {
        cancelledIds.push(id);
      };

      let prefetchCalls = 0;
      const mIdle = await mount(
        React.createElement(RoomFinaleSection, {
          prefetchCanvas: async () => {
            prefetchCalls += 1;
          },
        }),
      );
      expect(ioOptions.some((o) => o?.rootMargin === "1800px 0px")).toBe(true);
      expect(prefetchCalls).toBe(0);
      await act(async () => {
        idleCb?.();
      });
      expect(prefetchCalls).toBe(1);
      await mIdle.unmount();
      expect(cancelledIds).toEqual([42]);

      // Default prefetchCanvas invokes loadRoomFinaleCanvas cleanly
      const mDefaultPrefetch = await mount(
        React.createElement(RoomFinaleSection),
      );
      await act(async () => {
        idleCb?.();
      });
      await mDefaultPrefetch.unmount();

      // 2. Fallback to setTimeout when requestIdleCallback is unavailable
      (
        win as unknown as { requestIdleCallback?: unknown }
      ).requestIdleCallback = undefined;
      let timeoutPrefetchCalls = 0;
      const mTimeout = await mount(
        React.createElement(RoomFinaleSection, {
          prefetchCanvas: async () => {
            timeoutPrefetchCalls += 1;
          },
        }),
      );
      await act(async () => {
        await new Promise((r) => setTimeout(r, 250));
      });
      expect(timeoutPrefetchCalls).toBe(1);
      await mTimeout.unmount();

      // 3. Reduced motion skips prefetch
      win.matchMedia = (() => ({
        matches: true,
        media: "(prefers-reduced-motion: reduce)",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      })) as unknown as typeof win.matchMedia;
      let reducedPrefetchCalls = 0;
      const mReduced = await mount(
        React.createElement(RoomFinaleSection, {
          prefetchCanvas: async () => {
            reducedPrefetchCalls += 1;
          },
        }),
      );
      await act(async () => {
        await new Promise((r) => setTimeout(r, 250));
      });
      expect(reducedPrefetchCalls).toBe(0);
      await mReduced.unmount();

      // 4. RoomFinaleCanvas does NOT add is-ready when createRenderer throws
      const pinEl = win.document.createElement(
        "div",
      ) as unknown as HTMLDivElement;
      win.document.body.appendChild(
        pinEl as unknown as Parameters<typeof win.document.body.appendChild>[0],
      );
      const mFail = await mount(
        React.createElement(RoomFinaleCanvas, {
          pinRef: { current: pinEl },
          onProgressChange: () => {},
          onFallback: () => {},
          createRenderer: () => {
            throw new Error("WebGL unsupported");
          },
        }),
      );
      expect(
        findById(mFail.container, "s5-webgl")?.classList.contains("is-ready"),
      ).toBe(false);
      await mFail.unmount();

      // 5. RoomFinaleCanvas seeds initial progress from triggerRef and adds is-ready on first render
      const triggerEl = win.document.createElement(
        "section",
      ) as unknown as HTMLElement;
      win.document.body.appendChild(
        triggerEl as unknown as Parameters<
          typeof win.document.body.appendChild
        >[0],
      );
      Object.defineProperty(pinEl, "offsetHeight", {
        value: 800,
        configurable: true,
      });
      triggerEl.getBoundingClientRect = () => ({
        top: -2744,
        height: 3600,
        bottom: 856,
        left: 0,
        right: 1280,
        width: 1280,
        x: 0,
        y: -2744,
        toJSON: () => ({}),
      });

      const recordedStates: {
        ctaInteractive: boolean;
        scrimAlpha: number;
      }[] = [];
      const mockRenderer = {
        capabilities: { getMaxAnisotropy: () => 4 },
        setPixelRatio: () => {},
        setClearColor: () => {},
        toneMapping: ACESFilmicToneMapping,
        toneMappingExposure: 1,
        setSize: () => {},
        render: () => {},
        dispose: () => {},
      };
      const mReady = await mount(
        React.createElement(
          ThemeProvider,
          { attribute: "class", forcedTheme: "dark" },
          React.createElement(RoomFinaleCanvas, {
            pinRef: { current: pinEl },
            triggerRef: { current: triggerEl },
            onProgressChange: (state) => {
              recordedStates.push({
                ctaInteractive: state.ctaInteractive,
                scrimAlpha: state.scrimAlpha,
              });
            },
            onFallback: () => {},
            createRenderer: () => mockRenderer,
          }),
        ),
      );
      expect(recordedStates.length).toBeGreaterThan(0);
      expect(recordedStates[0]?.ctaInteractive).toBe(true);
      expect(recordedStates[0]?.scrimAlpha).toBe(1);
      const canvasEl = findById(mReady.container, "s5-webgl");
      expect(canvasEl?.classList.contains("is-ready")).toBe(true);

      await mReady.unmount();
      expect(canvasEl?.classList.contains("is-ready")).toBe(false);
      await win.happyDOM.close();
      ScrollTrigger.killAll();
      (ScrollTrigger as unknown as { disable?: () => void }).disable?.();
      const { gsap } = await import("gsap");
      gsap.globalTimeline.clear();
      gsap.ticker.sleep();
    });
  });

  it("WebUiSection syncs reduced-motion Play label, isolates lightbox focus/inert, and guards queued observers", async () => {
    const { WebUiSection } =
      await import("../src/components/landing/web-ui-section");
    const { act } = await import("react");

    await withHappyDom(async ({ win, mount }) => {
      let reducedMatches = false;
      let reduceListener: (() => void) | null = null;
      win.matchMedia = ((query: string) => ({
        get matches() {
          return query.includes("prefers-reduced-motion") && reducedMatches;
        },
        media: query,
        addEventListener: (_type: string, cb: () => void) => {
          if (query.includes("prefers-reduced-motion")) {
            reduceListener = cb;
          }
        },
        removeEventListener: () => {},
      })) as unknown as typeof win.matchMedia;

      const sibling = win.document.createElement("div");
      sibling.id = "bg-sibling";
      win.document.body.appendChild(sibling);

      const m = await mount(React.createElement(WebUiSection));
      const playToggle = findByRole(m.container, "button", {
        name: /^(Pause|Play)$/,
      });
      expect(playToggle?.textContent).toBe("Pause");
      await act(async () => {
        reducedMatches = true;
        reduceListener?.();
      });
      expect(playToggle?.textContent).toBe("Play");

      const expandBtn = findByRole(m.container, "button", {
        name: /Expand/,
      });
      await act(async () => {
        expandBtn?.click();
      });
      expect(win.document.activeElement.id).toBe("lb-close");
      expect(sibling.inert).toBe(true);

      const closeBtn = findByRole(m.container, "button", { name: /Close/ });
      await act(async () => {
        closeBtn?.click();
      });
      expect(sibling.inert).toBe(false);
      expect(win.document.activeElement.getAttribute("data-expand-vid")).toBe(
        "true",
      );

      await m.unmount();
      sibling.remove();
    });
  });

  it("RoomFinaleSection falls back to static when IntersectionObserver is missing and marks invisible CTA inert", async () => {
    const { RoomFinaleSection } =
      await import("../src/components/landing/room-finale");
    const { act } = await import("react");

    await withHappyDom(async ({ mount }) => {
      const origIO = globalThis.IntersectionObserver;
      (
        globalThis as unknown as { IntersectionObserver?: unknown }
      ).IntersectionObserver = undefined;
      try {
        const m = await mount(
          React.createElement(RoomFinaleSection, {
            prefetchCanvas: async () => {},
          }),
        );
        expect(
          findById(m.container, "sec-start")?.classList.contains("is-static"),
        ).toBe(true);
        await m.unmount();
      } finally {
        globalThis.IntersectionObserver = origIO;
      }

      const mAnimated = await mount(
        React.createElement(RoomFinaleSection, {
          prefetchCanvas: async () => {},
          CanvasComponent: () => React.createElement("div"),
        }),
      );
      const cta = findById(mAnimated.container, "s5-cta");
      expect(cta?.hasAttribute("inert")).toBe(true);
      await act(async () => {
        await mAnimated.unmount();
      });
    });
  });

  it("LandingStatusBar respects reduced motion and reconciles after jump lock", async () => {
    const { LandingStatusBar } =
      await import("../src/components/landing/status-bar");
    const { act } = await import("react");

    await withHappyDom(async ({ win, mount }) => {
      win.matchMedia = ((query: string) => ({
        matches: query.includes("prefers-reduced-motion"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as unknown as typeof win.matchMedia;

      const secHero = win.document.createElement("section");
      secHero.id = STATUS_SECTIONS[0]!.id;
      secHero.getBoundingClientRect = () =>
        ({ top: 0 }) as unknown as ReturnType<
          typeof secHero.getBoundingClientRect
        >;
      const secCli = win.document.createElement("section");
      secCli.id = STATUS_SECTIONS[1]!.id;
      secCli.getBoundingClientRect = () =>
        ({ top: 600 }) as unknown as ReturnType<
          typeof secCli.getBoundingClientRect
        >;
      win.document.body.append(secHero, secCli);

      const scrollBehaviors: Array<ScrollBehavior | undefined> = [];
      win.scrollTo = ((opts?: ScrollToOptions) => {
        scrollBehaviors.push(opts?.behavior);
      }) as typeof win.scrollTo;

      const m = await mount(React.createElement(LandingStatusBar));
      const tab = findByRole(m.container, "link", {
        name: new RegExp(STATUS_SECTIONS[1]!.label),
      });
      await act(async () => {
        tab?.click();
      });
      expect(scrollBehaviors).toContain("auto");
      await act(async () => {
        await new Promise((r) => setTimeout(r, 950));
      });
      const tab0 = findByRole(m.container, "link", {
        name: new RegExp(STATUS_SECTIONS[0]!.label),
      });
      expect(tab0?.getAttribute("aria-current")).toBe("location");
      await m.unmount();
      secHero.remove();
      secCli.remove();
    });
  });
});

afterAll(async () => {
  try {
    const { ScrollTrigger } = await import("gsap/ScrollTrigger");
    (ScrollTrigger as unknown as { disable?: () => void }).disable?.();
  } catch {
    // ScrollTrigger may not be loaded if tests were filtered.
  }
});
