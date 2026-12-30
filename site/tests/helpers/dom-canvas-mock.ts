import { GlobalWindow } from "happy-dom";
import type React from "react";

interface GlobalWithReactAct {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
}

export interface Canvas2DMockOptions {
  width?: number;
  height?: number;
  charWidth?: number;
  onFillText?: (text: string) => void;
}

export function createCanvas2DMock(options: Canvas2DMockOptions = {}) {
  const { width = 580, height = 500, charWidth = 8, onFillText } = options;
  const grad = { addColorStop: () => {} };
  return {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    setTransform: () => {},
    clearRect: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    fillText: (text: string) => {
      onFillText?.(text);
    },
    measureText: (t: string) => ({ width: t.length * charWidth }),
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    fill: () => {},
    stroke: () => {},
    arc: () => {},
    ellipse: () => {},
    save: () => {},
    restore: () => {},
    setLineDash: () => {},
    drawImage: () => {},
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createImageData: (w = width, h = height) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4),
    }),
    putImageData: () => {},
  };
}

export interface HappyDomContext {
  win: InstanceType<typeof GlobalWindow>;
  triggerIntersect: (isIntersecting: boolean) => void;
  triggerResize: () => void;
  ioOptions: (IntersectionObserverInit | undefined)[];
  mount: (
    el: React.ReactElement,
  ) => Promise<{ container: HTMLElement; unmount: () => Promise<void> }>;
}

export async function withHappyDom(
  fn: (ctx: HappyDomContext) => Promise<void>,
) {
  const customGlobal = globalThis as typeof globalThis & GlobalWithReactAct;
  const origAct = customGlobal.IS_REACT_ACT_ENVIRONMENT;
  customGlobal.IS_REACT_ACT_ENVIRONMENT = true;

  const win = new GlobalWindow();
  const origWindow = globalThis.window;
  const origDoc = globalThis.document;
  const origNav = globalThis.navigator;
  const origRAF = globalThis.requestAnimationFrame;
  const origCAF = globalThis.cancelAnimationFrame;
  const origGCS = globalThis.getComputedStyle;
  const origNode = (globalThis as unknown as { Node?: unknown }).Node;
  const origIO = globalThis.IntersectionObserver;
  const origRO = globalThis.ResizeObserver;
  const origGetContextDesc = Object.getOwnPropertyDescriptor(
    win.HTMLCanvasElement.prototype,
    "getContext",
  );
  const origMatchMediaDesc = Object.getOwnPropertyDescriptor(win, "matchMedia");
  const origRIC = (win as unknown as { requestIdleCallback?: unknown })
    .requestIdleCallback;
  const origCIC = (win as unknown as { cancelIdleCallback?: unknown })
    .cancelIdleCallback;

  const ioCallbacks = new Set<IntersectionObserverCallback>();
  const ioOptions: (IntersectionObserverInit | undefined)[] = [];
  const roCallbacks = new Set<ResizeObserverCallback>();

  class MockIntersectionObserver {
    private readonly cb: IntersectionObserverCallback;
    constructor(
      cb: IntersectionObserverCallback,
      options?: IntersectionObserverInit,
    ) {
      this.cb = cb;
      ioCallbacks.add(cb);
      ioOptions.push(options);
    }
    observe() {}
    unobserve() {}
    disconnect() {
      ioCallbacks.delete(this.cb);
    }
    takeRecords() {
      return [];
    }
  }

  class MockResizeObserver {
    private readonly cb: ResizeObserverCallback;
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
      roCallbacks.add(cb);
    }
    observe() {}
    unobserve() {}
    disconnect() {
      roCallbacks.delete(this.cb);
    }
  }

  (
    win as unknown as { requestIdleCallback: (cb: () => void) => number }
  ).requestIdleCallback = () => 1;
  (
    win as unknown as { cancelIdleCallback: (id: number) => void }
  ).cancelIdleCallback = () => {};
  win.HTMLCanvasElement.prototype.getContext = ((type: string) =>
    type === "2d"
      ? createCanvas2DMock()
      : null) as typeof win.HTMLCanvasElement.prototype.getContext;

  globalThis.window = win as unknown as Window & typeof globalThis;
  globalThis.document = win.document as unknown as Document;
  globalThis.navigator = win.navigator as unknown as Navigator;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    win.requestAnimationFrame(cb)) as unknown as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = (id: number) => {
    win.cancelAnimationFrame(
      id as unknown as Parameters<typeof win.cancelAnimationFrame>[0],
    );
  };
  globalThis.getComputedStyle = win.getComputedStyle.bind(
    win,
  ) as unknown as typeof getComputedStyle;
  (globalThis as unknown as { Node: unknown }).Node = win.Node;
  globalThis.IntersectionObserver =
    MockIntersectionObserver as unknown as typeof IntersectionObserver;
  globalThis.ResizeObserver = MockResizeObserver;

  try {
    const { gsap } = await import("gsap");
    const core = gsap.core as unknown as {
      globals?: () => { ScrollTrigger?: { enable?: () => void } };
    };
    core.globals?.().ScrollTrigger?.enable?.();
  } catch {
    // ScrollTrigger may not be registered for non-GSAP tests.
  }

  const { createRoot } = await import("react-dom/client");
  const { act } = await import("react");

  const mount = async (el: React.ReactElement) => {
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
      root.render(el);
    });
    return {
      container,
      unmount: async () => {
        await act(async () => {
          root.unmount();
        });
      },
    };
  };

  const triggerIntersect = (isIntersecting: boolean) => {
    for (const cb of Array.from(ioCallbacks)) {
      cb(
        [{ isIntersecting } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    }
  };

  const triggerResize = () => {
    for (const cb of Array.from(roCallbacks)) {
      cb([], {} as ResizeObserver);
    }
  };

  try {
    await fn({ win, triggerIntersect, triggerResize, ioOptions, mount });
  } finally {
    await win.close();
    try {
      const { ScrollTrigger } = await import("gsap/ScrollTrigger");
      if (ScrollTrigger.getAll().length > 0) {
        ScrollTrigger.killAll();
      }
      (ScrollTrigger as unknown as { disable?: () => void }).disable?.();
      const { gsap } = await import("gsap");
      gsap.globalTimeline.clear();
      gsap.ticker.sleep();
    } catch {
      // ScrollTrigger may not be registered for non-GSAP tests.
    }
    (win as unknown as { requestIdleCallback?: unknown }).requestIdleCallback =
      origRIC;
    (win as unknown as { cancelIdleCallback?: unknown }).cancelIdleCallback =
      origCIC;
    if (origGetContextDesc) {
      Object.defineProperty(
        win.HTMLCanvasElement.prototype,
        "getContext",
        origGetContextDesc,
      );
    }
    if (origMatchMediaDesc) {
      Object.defineProperty(win, "matchMedia", origMatchMediaDesc);
    }
    globalThis.IntersectionObserver = origIO;
    globalThis.ResizeObserver = origRO;
    (globalThis as unknown as { Node?: unknown }).Node = origNode;
    globalThis.getComputedStyle = origGCS;
    globalThis.requestAnimationFrame = origRAF;
    globalThis.cancelAnimationFrame = origCAF;
    globalThis.window = origWindow;
    globalThis.document = origDoc;
    globalThis.navigator = origNav;
    customGlobal.IS_REACT_ACT_ENVIRONMENT = origAct;
  }
}
