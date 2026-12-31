"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { WEB_UI_MODULES, type WebUiModule } from "../../lib/landing/content";
import { useReducedMotion } from "../../lib/landing/reduced-motion";
import { useIntersectionOnce } from "../../lib/landing/use-intersection-once";
import { buildAssetPath } from "../../lib/site-config";

const VIDEO_POSTER_SRC = buildAssetPath("/videos/lighthouse-web-poster.webp");
const VIDEO_WEBM_SRC = buildAssetPath("/videos/lighthouse-web.webm");
const VIDEO_MP4_SRC = buildAssetPath("/videos/lighthouse-web.mp4");

type ModuleKey = WebUiModule["key"];

const MODULE_LIST: readonly WebUiModule[] = [
  WEB_UI_MODULES.lighthouse,
  WEB_UI_MODULES.seo,
  WEB_UI_MODULES.images,
];

function ModuleIcon({ modKey }: { readonly modKey: ModuleKey }) {
  if (modKey === "lighthouse") {
    return (
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <path d="M8 2v2M5.5 6h5l.8 8H4.7l.8-8Z" />
        <path d="M3 6l5-2.5L13 6" />
      </svg>
    );
  }
  if (modKey === "seo") {
    return (
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        aria-hidden="true"
      >
        <circle cx="7" cy="7" r="4.5" />
        <path d="M10.5 10.5L14 14" />
      </svg>
    );
  }
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden="true"
    >
      <rect x="2" y="3" width="12" height="10" rx="1" />
      <path d="M4 11l3-3 2.5 2.5L11.5 8.5 14 11" />
    </svg>
  );
}

function SoonOverlay({
  title,
  desc,
  cards,
  onBack,
}: {
  readonly title?: string;
  readonly desc?: string;
  readonly cards: readonly {
    readonly k: string;
    readonly v: string;
    readonly d: string;
  }[];
  readonly onBack: () => void;
}) {
  return (
    <div className="soon-overlay" id="qa-soon-overlay">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          width: "100%",
          maxWidth: "640px",
        }}
      >
        <span
          className="mod-tag"
          style={{ color: "#e2b86b", borderColor: "#e2b86b" }}
        >
          coming soon
        </span>
        <button
          type="button"
          className="replay-btn"
          data-back-lh="true"
          onClick={onBack}
        >
          ← Back to Lighthouse
        </button>
      </div>
      <div>
        <div style={{ fontSize: "21px", fontWeight: 600, color: "#ededed" }}>
          {title}
        </div>
        <p
          className="t-dim"
          style={{ fontSize: "13px", marginTop: "4px", maxWidth: "56ch" }}
        >
          {desc}
        </p>
      </div>
      <div className="soon-wire-grid">
        {cards.map((c) => (
          <div key={c.k} className="soon-wire-card">
            <div className="t-yellow" style={{ marginBottom: "4px" }}>
              {c.k}
            </div>
            <div
              className="t-white"
              style={{ fontWeight: 600, marginBottom: "4px" }}
            >
              {c.v}
            </div>
            <div className="t-dim">{c.d}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function isInertCapable(el: Element): el is HTMLElement {
  return "inert" in el;
}

function markSiblingsInert(
  current: HTMLElement,
  parentEl: HTMLElement,
): HTMLElement[] {
  const madeInert: HTMLElement[] = [];
  for (const child of Array.from(parentEl.children)) {
    if (child !== current && isInertCapable(child) && !child.inert) {
      child.inert = true;
      madeInert.push(child);
    }
  }
  return madeInert;
}

function markAncestorsInert(dialog: HTMLElement | null): HTMLElement[] {
  const madeInert: HTMLElement[] = [];
  let current: HTMLElement | null = dialog;
  while (current?.parentElement && current !== document.body) {
    const parentEl: HTMLElement = current.parentElement;
    madeInert.push(...markSiblingsInert(current, parentEl));
    current = parentEl;
  }
  return madeInert;
}

function WebUiLightbox({
  onClose,
  returnFocusRef,
}: {
  readonly onClose: () => void;
  readonly returnFocusRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const returnFocusEl = returnFocusRef.current;
    const madeInert = markAncestorsInert(dialogRef.current);
    closeBtnRef.current?.focus();

    return () => {
      for (const el of madeInert) {
        el.inert = false;
      }
      returnFocusEl?.focus();
    };
  }, [returnFocusRef]);

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions -- native dialog handles Escape via window listener and cancel event; click closes on backdrop tap
    <dialog
      ref={dialogRef}
      open
      className="lb-modal"
      id="lb-modal"
      aria-modal="true"
      aria-label="Lighthouse Web UI preview"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="lb-inner">
        <div className="vid-chrome">
          <span className="mono lb-url" style={{ fontSize: "12px" }}>
            http://127.0.0.1:4000/lighthouse
          </span>
          <button
            ref={closeBtnRef}
            type="button"
            className="replay-btn"
            id="lb-close"
            onClick={onClose}
          >
            ESC · Close
          </button>
        </div>
        <video
          id="lb-vid"
          poster={VIDEO_POSTER_SRC}
          autoPlay
          muted
          loop
          playsInline
          controls
        >
          <source src={VIDEO_WEBM_SRC} type="video/webm" />
          <source src={VIDEO_MP4_SRC} type="video/mp4" />
        </video>
      </div>
    </dialog>
  );
}

function ModuleCards({
  activeMod,
  onSelect,
}: {
  readonly activeMod: ModuleKey;
  readonly onSelect: (key: ModuleKey) => void;
}) {
  return (
    <div className="sbs-cards">
      {MODULE_LIST.map((mod) => {
        const active = mod.key === activeMod;
        return (
          <button
            key={mod.key}
            type="button"
            className={`sbs-card${active ? " is-active" : ""}`}
            data-mod={mod.key}
            aria-pressed={active}
            onClick={() => {
              onSelect(mod.key);
            }}
          >
            <div className="sbs-card-head">
              <div className="sbs-card-head-left">
                <span className="sbs-ico">
                  <ModuleIcon modKey={mod.key} />
                </span>
                <span className="sbs-title">{mod.label}</span>
              </div>
              <span className={`mod-tag${mod.isLive ? " is-live" : ""}`}>
                {mod.badge}
              </span>
            </div>
            <div className="sbs-desc">{mod.summary}</div>
          </button>
        );
      })}
    </div>
  );
}

function observeVideoPlayback(
  video: HTMLVideoElement,
  onVisibilityChange: (visible: boolean) => void,
): (() => void) | undefined {
  if (typeof IntersectionObserver === "undefined") {
    return undefined;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      onVisibilityChange(entries.some((e) => e.isIntersecting));
    },
    { threshold: 0.1 },
  );
  observer.observe(video);
  return () => {
    observer.disconnect();
  };
}

function useAutoplayVideoObserver(
  shouldLoadVideo: boolean,
  active: boolean,
  videoRef: React.RefObject<HTMLVideoElement | null>,
): void {
  useEffect(() => {
    if (!shouldLoadVideo) return undefined;
    const video = videoRef.current;
    if (!video) return undefined;
    if (!active) {
      video.pause();
      return undefined;
    }
    let cancelled = false;
    const stopObserving = observeVideoPlayback(video, (visible) => {
      if (cancelled) return;
      if (visible) {
        void video.play().catch(() => {});
      } else {
        video.pause();
      }
    });
    return () => {
      cancelled = true;
      stopObserving?.();
    };
  }, [active, shouldLoadVideo, videoRef]);
}

function useSyncReducedMotion(
  reducedMotion: boolean,
  onReduced: () => void,
): void {
  const [prevReducedMotion, setPrevReducedMotion] = useState(reducedMotion);
  if (prevReducedMotion !== reducedMotion) {
    setPrevReducedMotion(reducedMotion);
    if (reducedMotion) {
      onReduced();
    }
  }
}

function useWebUiController() {
  const reducedMotion = useReducedMotion();
  const [activeMod, setActiveMod] = useState<ModuleKey>("lighthouse");
  const [isPlaying, setIsPlaying] = useState(() => !reducedMotion);
  const [shouldLoadVideo, setShouldLoadVideo] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  useSyncReducedMotion(reducedMotion, () => {
    setIsPlaying(false);
  });

  const sectionRef = useRef<HTMLElement | null>(null);
  const inlineVideoRef = useRef<HTMLVideoElement | null>(null);
  const expandBtnRef = useRef<HTMLButtonElement | null>(null);

  const handleLoadVideo = useCallback(() => {
    setShouldLoadVideo(true);
  }, []);

  useIntersectionOnce(sectionRef, {
    enabled: !shouldLoadVideo,
    rootMargin: "300px 0px",
    onIntersect: handleLoadVideo,
  });

  useAutoplayVideoObserver(
    shouldLoadVideo,
    !lightboxOpen && isPlaying && activeMod === "lighthouse",
    inlineVideoRef,
  );

  useEffect(() => {
    if (!lightboxOpen) return undefined;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setLightboxOpen(false);
        expandBtnRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [lightboxOpen]);

  function togglePlayPause() {
    setShouldLoadVideo(true);
    const video = inlineVideoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => {});
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
    }
  }

  function closeLightbox() {
    setLightboxOpen(false);
    expandBtnRef.current?.focus();
  }

  return {
    activeMod,
    setActiveMod,
    isPlaying,
    shouldLoadVideo,
    setShouldLoadVideo,
    lightboxOpen,
    setLightboxOpen,
    sectionRef,
    inlineVideoRef,
    expandBtnRef,
    togglePlayPause,
    closeLightbox,
  };
}

export function WebUiSection() {
  const {
    activeMod,
    setActiveMod,
    isPlaying,
    shouldLoadVideo,
    setShouldLoadVideo,
    lightboxOpen,
    setLightboxOpen,
    sectionRef,
    inlineVideoRef,
    expandBtnRef,
    togglePlayPause,
    closeLightbox,
  } = useWebUiController();

  const currentModule = WEB_UI_MODULES[activeMod];

  return (
    <section
      ref={sectionRef}
      className="fd-sec"
      id="sec-web-ui"
      data-fd-status="Dashboard · Inspect audit history and Core Web Vitals locally"
    >
      <div className="sec-badge">
        <span className="sec-badge-dot" />
        <span>Built-in web UI.</span>
      </div>
      <h2 className="sec-h2">
        Beyond the terminal,
        <br />
        <span className="or">right in your browser</span>.
      </h2>
      <p className="sec-lead">
        Start <code>devtools web</code> to explore audit history, inspect Core
        Web Vitals, and compare runs visually — without leaving your machine.
      </p>

      <div className="sbs-grid">
        <div className="vid-glow">
          <div className="vid-frame">
            <div className="vid-chrome">
              <div className="vid-dots">
                <span className="vid-dot" style={{ background: "#ef4444" }} />
                <span className="vid-dot" style={{ background: "#eab308" }} />
                <span className="vid-dot" style={{ background: "#22c55e" }} />
              </div>
              <div className="vid-url-pill" id="qa-url">
                {currentModule.url}
              </div>
              <div className="vid-chrome-actions">
                <button
                  type="button"
                  className="replay-btn"
                  data-toggle-vid="qa-vid"
                  onClick={togglePlayPause}
                >
                  {isPlaying ? "Pause" : "Play"}
                </button>
                <button
                  ref={expandBtnRef}
                  type="button"
                  className="replay-btn"
                  data-expand-vid="true"
                  onClick={() => {
                    setShouldLoadVideo(true);
                    setLightboxOpen(true);
                  }}
                >
                  ⤢ Expand
                </button>
              </div>
            </div>

            <div
              className={
                currentModule.isLive ? "vid-viewport" : "vid-viewport is-soon"
              }
            >
              <video
                ref={inlineVideoRef}
                id="qa-vid"
                poster={VIDEO_POSTER_SRC}
                muted
                loop
                playsInline
                preload={shouldLoadVideo ? "metadata" : "none"}
              >
                {shouldLoadVideo ? (
                  <>
                    <source src={VIDEO_WEBM_SRC} type="video/webm" />
                    <source src={VIDEO_MP4_SRC} type="video/mp4" />
                  </>
                ) : null}
              </video>
              {currentModule.isLive ? null : (
                <SoonOverlay
                  title={currentModule.title}
                  desc={currentModule.desc}
                  cards={currentModule.cards}
                  onBack={() => {
                    setActiveMod("lighthouse");
                  }}
                />
              )}
            </div>
          </div>
        </div>

        <ModuleCards activeMod={activeMod} onSelect={setActiveMod} />
      </div>

      {lightboxOpen ? (
        <WebUiLightbox onClose={closeLightbox} returnFocusRef={expandBtnRef} />
      ) : null}
    </section>
  );
}
