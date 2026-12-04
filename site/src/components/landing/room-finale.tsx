"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import {
  type ComponentType,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  GETTING_STARTED_URL,
  GITHUB_REPO_URL,
  INSTALL_COMMAND,
} from "../../lib/landing/content";
import {
  computeRoomFrameState,
  lerp,
  type RoomFrameState,
} from "../../lib/landing/room-math";
import { CopyButton } from "./copy-button";
import type { RoomFinaleCanvasProps } from "./room-finale-canvas";

function loadRoomFinaleCanvas() {
  return import("./room-finale-canvas");
}

const DynamicRoomFinaleCanvas = dynamic(
  () => loadRoomFinaleCanvas().then((mod) => mod.RoomFinaleCanvas),
  { ssr: false },
);

function scheduleIdlePrefetch(prefetch: () => Promise<unknown>): () => void {
  const run = () => {
    void Promise.resolve(prefetch()).catch(() => {});
  };
  if (
    typeof window !== "undefined" &&
    typeof window.requestIdleCallback === "function"
  ) {
    const id = window.requestIdleCallback(run, { timeout: 1500 });
    return () => {
      window.cancelIdleCallback?.(id);
    };
  }
  const timerId = window.setTimeout(run, 200);
  return () => {
    window.clearTimeout(timerId);
  };
}

const INITIAL_FRAME_STATE: RoomFrameState = computeRoomFrameState(
  0,
  1280,
  720,
  26,
  false,
);

function subscribeReducedMotion(callback: () => void): () => void {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return () => {};
  }
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", callback);
  return () => {
    mq.removeEventListener("change", callback);
  };
}

function getReducedMotionSnapshot(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getReducedMotionServerSnapshot(): boolean {
  return false;
}

function getStaggerStyle(
  frameState: RoomFrameState,
  isStatic: boolean,
  idx: 0 | 1 | 2 | 3,
) {
  if (isStatic) return undefined;
  const v = frameState.stagger[idx];
  return {
    opacity: v,
    transform: `translate${frameState.axis}(${lerp(24, 0, v)}px)`,
  };
}

function RoomFinaleCta({
  frameState,
  isStatic,
}: {
  readonly frameState: RoomFrameState;
  readonly isStatic: boolean;
}) {
  return (
    <div
      className="s5-cta"
      id="s5-cta"
      style={
        isStatic
          ? undefined
          : {
              pointerEvents: frameState.ctaInteractive ? "auto" : "none",
              opacity: frameState.scrimAlpha,
              visibility: frameState.scrimAlpha <= 0.001 ? "hidden" : "visible",
            }
      }
    >
      <h2 className="s5-h2" id="s5-h2">
        <span
          className="s5-h2-line"
          id="s5-h2-l1"
          style={getStaggerStyle(frameState, isStatic, 0)}
        >
          Your dev toolkit,
        </span>
        <span
          className="s5-h2-line"
          id="s5-h2-l2"
          style={getStaggerStyle(frameState, isStatic, 1)}
        >
          <span className="or">one command away</span>.
        </span>
      </h2>

      <div
        className="s5-install-bar"
        id="s5-install-bar"
        style={getStaggerStyle(frameState, isStatic, 2)}
      >
        <code className="s5-install-code">$ {INSTALL_COMMAND}</code>
        <CopyButton
          text={INSTALL_COMMAND}
          className="s5-install-copy copy-btn"
          iconOnly
          ariaLabel="Copy install command"
          title="Copy"
        />
      </div>

      <div
        className="s5-btn-row"
        id="s5-btn-row"
        style={getStaggerStyle(frameState, isStatic, 3)}
      >
        <Link href={GETTING_STARTED_URL} className="fd-btn-yellow">
          Get started
        </Link>
        <a
          href={GITHUB_REPO_URL}
          target="_blank"
          rel="noreferrer noopener"
          className="s5-btn-sec"
        >
          Star on GitHub
        </a>
      </div>

      <p className="s5-mobile-license">
        MIT License · Copyright (c) 2026 Ahmed Hanye
      </p>
    </div>
  );
}

export interface RoomFinaleSectionProps {
  readonly CanvasComponent?: ComponentType<RoomFinaleCanvasProps>;
  readonly prefetchCanvas?: () => Promise<unknown>;
}

export function RoomFinaleSection({
  CanvasComponent = DynamicRoomFinaleCanvas,
  prefetchCanvas = loadRoomFinaleCanvas,
}: RoomFinaleSectionProps) {
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );
  const [shouldMountCanvas, setShouldMountCanvas] = useState(false);
  const [webglFallback, setWebglFallback] = useState(false);
  const [frameState, setFrameState] =
    useState<RoomFrameState>(INITIAL_FRAME_STATE);

  const sectionRef = useRef<HTMLElement | null>(null);
  const pinRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (reducedMotion || shouldMountCanvas) return undefined;
    return scheduleIdlePrefetch(prefetchCanvas);
  }, [prefetchCanvas, reducedMotion, shouldMountCanvas]);

  useEffect(() => {
    if (reducedMotion || shouldMountCanvas) return undefined;
    const section = sectionRef.current;
    if (!section) return undefined;

    const observer =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((e) => e.isIntersecting)) {
                setShouldMountCanvas(true);
                observer?.disconnect();
              }
            },
            { rootMargin: "1800px 0px" },
          )
        : null;

    observer?.observe(section);
    return () => {
      observer?.disconnect();
    };
  }, [reducedMotion, shouldMountCanvas]);

  const handleFallback = useCallback(() => {
    setWebglFallback(true);
  }, []);

  const isStatic = reducedMotion || webglFallback;

  return (
    <section
      ref={sectionRef}
      id="sec-start"
      className={isStatic ? "is-static" : undefined}
      data-fd-status="MIT License · Copyright (c) 2026 Ahmed Hanye"
    >
      <div
        className={`s5-pin${isStatic ? " is-static" : ""}`}
        id="s5-pin"
        ref={pinRef}
      >
        {!isStatic && shouldMountCanvas ? (
          <CanvasComponent
            pinRef={pinRef}
            triggerRef={sectionRef}
            onProgressChange={setFrameState}
            onFallback={handleFallback}
          />
        ) : null}

        <div
          className="s5-scrim"
          id="s5-scrim"
          style={isStatic ? undefined : { opacity: frameState.scrimAlpha }}
        />

        <RoomFinaleCta frameState={frameState} isStatic={isStatic} />
      </div>
    </section>
  );
}
