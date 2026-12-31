"use client";

import { useTheme } from "next-themes";
import { useEffect, useRef } from "react";

import {
  MOON_RIG,
  buildLunarMaps,
  computeOrbitPositions,
  renderMoonPixels,
  type LunarMaps,
  type OrbitSnapshotItem,
  type PlanetFeature,
} from "../../lib/landing/moon-math";
import type {
  MoonWorkerRequest,
  MoonWorkerResponse,
} from "../../lib/landing/moon-worker";
import { useReducedMotion } from "../../lib/landing/reduced-motion";

let cachedLunarMaps: LunarMaps | null = null;
function getLunarMaps(): LunarMaps {
  cachedLunarMaps ??= buildLunarMaps(768, 384);
  return cachedLunarMaps;
}

let cachedPreviewMaps: LunarMaps | null = null;
function getPreviewLunarMaps(): LunarMaps {
  cachedPreviewMaps ??= buildLunarMaps(64, 32);
  return cachedPreviewMaps;
}

const CANVAS_W = 580;
const CANVAS_H = 500;
const MOON_BUF = 284;
const MOON_R = 136;
const PREVIEW_BUF = 96;
const PREVIEW_R = 46;

interface StarPoint {
  readonly x: number;
  readonly y: number;
  readonly ph: number;
  readonly cross: boolean;
}

const STARS: readonly StarPoint[] = Array.from({ length: 34 }, (_, i) => ({
  x: (i * 97 + 19) % 560,
  y: (i * 53 + 14) % 470,
  ph: i * 0.65,
  cross: i % 5 === 0,
}));

const LIGHT_CARD_PAL = {
  bg: "#fdfcfa",
  leader: "#8f5b10",
  border: "#d6cfc2",
  text: "#1c1917",
  behindAlpha: 0.56,
} as const;

const DARK_CARD_PAL = {
  bg: "#0c0b0a",
  leader: "#e2b86b",
  border: "#3f3f46",
  text: "#ededeb",
  behindAlpha: 0.48,
} as const;

function drawOrbitCard(
  ctx: CanvasRenderingContext2D,
  item: OrbitSnapshotItem,
  behind: boolean,
  leader: boolean,
  lightMode: boolean,
): void {
  const { x, y } = item.pos;
  const { feat } = item;
  const isFrontLeader = leader && !behind;
  const pal = lightMode ? LIGHT_CARD_PAL : DARK_CARD_PAL;

  ctx.save();
  ctx.globalAlpha = behind ? pal.behindAlpha : 1.0;
  const text = feat.soon ? `${feat.label} · soon` : feat.label;
  ctx.font = "12.5px Geist Mono, monospace";
  const w = Math.ceil(ctx.measureText(text).width) + 26;
  const h = 26;

  ctx.fillStyle = pal.bg;
  ctx.fillRect(x - w / 2, y - h / 2, w, h);
  ctx.strokeStyle = isFrontLeader ? pal.leader : pal.border;
  ctx.strokeRect(x - w / 2, y - h / 2, w, h);
  ctx.fillStyle = lightMode ? feat.lightColor : feat.color;
  ctx.fillRect(x - w / 2 + 7, y - 2, 4, 4);
  ctx.fillStyle = isFrontLeader ? pal.leader : pal.text;
  ctx.fillText(text, x - w / 2 + 16, y + 3.5);
  ctx.restore();
}

function drawLighthouseSprite(
  ctx: CanvasRenderingContext2D,
  lx: number,
  ly: number,
  tick: number,
  bodyCol: string,
  accentCol: string,
  glowCol: string,
  lightMode: boolean,
): void {
  ctx.fillStyle = bodyCol;
  ctx.fillRect(lx + 6, ly + 10, 8, 20);
  ctx.fillStyle = accentCol;
  ctx.fillRect(lx + 6, ly + 16, 8, 4);
  ctx.fillStyle = glowCol;
  ctx.fillRect(lx + 7, ly + 4, 6, 6);
  const sweep = Math.sin(tick * 2.2);
  const dir = sweep >= 0 ? 1 : -1;
  const alpha =
    (lightMode ? 0.14 : 0.18) + Math.abs(sweep) * (lightMode ? 0.16 : 0.2);
  ctx.fillStyle = lightMode
    ? `rgba(143, 91, 16, ${alpha})`
    : `rgba(226, 184, 107, ${alpha})`;
  ctx.beginPath();
  ctx.moveTo(lx + 10, ly + 7);
  ctx.lineTo(lx + 10 + dir * 64, ly - 6);
  ctx.lineTo(lx + 10 + dir * 64, ly + 18);
  ctx.closePath();
  ctx.fill();
}

function drawSeoSprite(
  ctx: CanvasRenderingContext2D,
  lx: number,
  ly: number,
  tick: number,
  bodyCol: string,
  accentCol: string,
  lightMode: boolean,
): void {
  ctx.fillStyle = bodyCol;
  ctx.fillRect(lx + 8, ly + 22, 4, 8);
  ctx.fillRect(lx + 4, ly + 18, 12, 4);
  ctx.fillStyle = accentCol;
  ctx.fillRect(lx + 9, ly + 12, 2, 6);
  const pulse = (tick * 1.8) % 1;
  for (const offset of [0, 0.35, 0.7]) {
    const p = (pulse + offset) % 1;
    const rgb = lightMode ? "143, 91, 16" : "226, 184, 107";
    ctx.strokeStyle = `rgba(${rgb}, ${(1 - p) * 0.85})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(lx + 10, ly + 12, 6 + p * 16, -Math.PI * 0.82, -Math.PI * 0.18);
    ctx.stroke();
  }
}

function drawTopSprite(
  ctx: CanvasRenderingContext2D,
  featId: PlanetFeature["id"],
  tick: number,
  lightMode: boolean,
): void {
  const lx = MOON_RIG.cx - 10;
  const ly = MOON_RIG.cy - MOON_RIG.r - 30;
  const bodyCol = lightMode ? "#1c1917" : "#eceae2";
  const accentCol = lightMode ? "#8f5b10" : "#e2b86b";
  const glowCol = lightMode ? "#b68a3e" : "#e2b86b";

  if (featId === "lighthouse") {
    drawLighthouseSprite(
      ctx,
      lx,
      ly,
      tick,
      bodyCol,
      accentCol,
      glowCol,
      lightMode,
    );
    return;
  }
  if (featId === "seo") {
    drawSeoSprite(ctx, lx, ly, tick, bodyCol, accentCol, lightMode);
    return;
  }

  ctx.strokeStyle = bodyCol;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(lx + 1, ly + 6, 18, 20);
  ctx.fillStyle = glowCol;
  ctx.fillRect(lx + 4, ly + 16, 5, 6);
  ctx.fillRect(lx + 9, ly + 13, 6, 9);
  ctx.fillStyle = lightMode ? "#15803d" : "#8fd16a";
  ctx.fillRect(lx + 2, ly + 8 + ((tick * 18) % 16), 16, 2);
}

function drawStars(
  ctx: CanvasRenderingContext2D,
  rot: number,
  lightMode: boolean,
): void {
  const starRgb = lightMode ? "194, 65, 12" : "253, 230, 138";
  const baseA = lightMode ? 0.14 : 0.25;
  const ampA = lightMode ? 0.35 : 0.65;
  for (const s of STARS) {
    ctx.fillStyle = `rgba(${starRgb}, ${baseA + ampA * Math.abs(Math.sin(rot * 4 + s.ph))})`;
    if (s.cross) {
      ctx.fillRect(s.x - 2, s.y, 5, 1);
      ctx.fillRect(s.x, s.y - 2, 1, 5);
    } else {
      ctx.fillRect(s.x, s.y, 2, 2);
    }
  }
}

function drawMoonHalo(ctx: CanvasRenderingContext2D, lightMode: boolean): void {
  const halo = ctx.createRadialGradient(
    MOON_RIG.cx + 18,
    MOON_RIG.cy - 18,
    MOON_RIG.r * 0.72,
    MOON_RIG.cx,
    MOON_RIG.cy,
    MOON_RIG.r * 1.32,
  );
  if (lightMode) {
    halo.addColorStop(0, "rgba(194, 65, 12, 0.06)");
    halo.addColorStop(1, "rgba(250, 248, 244, 0)");
  } else {
    halo.addColorStop(0, "rgba(253, 230, 138, 0.14)");
    halo.addColorStop(1, "rgba(10, 10, 10, 0)");
  }
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(MOON_RIG.cx, MOON_RIG.cy, MOON_RIG.r * 1.32, 0, Math.PI * 2);
  ctx.fill();
}

function drawSpeechBubble(
  ctx: CanvasRenderingContext2D,
  feat: PlanetFeature,
  lightMode: boolean,
): void {
  const bt = feat.soon ? `${feat.slogan} (soon)` : feat.slogan;
  ctx.font = "12.5px Geist Mono, monospace";
  const tw = Math.ceil(ctx.measureText(bt).width) + 24;
  const bx = Math.round(MOON_RIG.cx - tw / 2);
  ctx.fillStyle = lightMode ? "#1c1917" : "#eceae2";
  ctx.fillRect(bx, 20, tw, 28);
  ctx.fillRect(MOON_RIG.cx - 4, 48, 8, 4);
  ctx.fillRect(MOON_RIG.cx - 2, 52, 4, 4);
  ctx.fillStyle = lightMode ? "#faf8f4" : "#0a0a0a";
  ctx.fillText(bt, bx + 12, 38);
}

function drawOrbitArc(
  ctx: CanvasRenderingContext2D,
  strokeStyle: string,
  startAngle: number,
  endAngle: number,
): void {
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(
    MOON_RIG.cx,
    MOON_RIG.cy,
    MOON_RIG.rx,
    MOON_RIG.ry,
    MOON_RIG.tilt,
    startAngle,
    endAngle,
  );
  ctx.stroke();
}

function drawOrbitCardsPass(
  ctx: CanvasRenderingContext2D,
  positions: readonly OrbitSnapshotItem[],
  leaderIndex: number,
  behind: boolean,
  lightMode: boolean,
): void {
  for (const item of positions) {
    const isBehind = item.pos.depth < 0;
    if (isBehind === behind) {
      drawOrbitCard(ctx, item, behind, item.idx === leaderIndex, lightMode);
    }
  }
}

interface MoonRendererHandle {
  readonly drawMoon: (
    ctx: CanvasRenderingContext2D,
    rot: number,
    lightMode: boolean,
  ) => void;
  readonly dispose: () => void;
}

function spawnMoonWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  try {
    return new Worker(
      new URL("../../lib/landing/moon-worker.ts", import.meta.url),
      { type: "module" },
    );
  } catch {
    return null;
  }
}

function createMoonRenderer(
  moonCanvas: HTMLCanvasElement,
  moonCtx: CanvasRenderingContext2D | null,
  moonImg: ImageData | null,
  onFrameReady: () => void,
): MoonRendererHandle {
  let worker = spawnMoonWorker();
  let fallbackMode = worker === null;
  let inFlight = false;
  let hasWorkerFrame = false;
  let hasPreviewFrame = false;
  let previewLight = false;
  let disposed = false;
  let requestId = 0;
  let lastRenderedRot = Number.NaN;
  let lastRenderedLight = false;

  function requestWorkerFrame(targetRot: number, lightMode: boolean): void {
    if (!worker || inFlight || fallbackMode) return;
    if (targetRot === lastRenderedRot && lightMode === lastRenderedLight) {
      return;
    }
    requestId += 1;
    inFlight = true;
    lastRenderedRot = targetRot;
    lastRenderedLight = lightMode;
    const msg: MoonWorkerRequest = {
      type: "render",
      requestId,
      bufSize: MOON_BUF,
      radius: MOON_R,
      rot: targetRot,
      lightMode,
    };
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage accepts (message, transfer), not targetOrigin
    worker.postMessage(msg);
  }

  if (worker) {
    worker.addEventListener(
      "message",
      (event: MessageEvent<MoonWorkerResponse>) => {
        const data: unknown = event.data;
        if (
          disposed ||
          typeof data !== "object" ||
          data === null ||
          !("type" in data) ||
          data.type !== "frame"
        ) {
          return;
        }
        inFlight = false;
        if (moonCtx && moonImg && event.data.bufSize === MOON_BUF) {
          moonImg.data.set(new Uint8ClampedArray(event.data.buffer));
          moonCtx.putImageData(moonImg, 0, 0);
          hasWorkerFrame = true;
          onFrameReady();
        }
      },
    );
    worker.addEventListener("error", () => {
      if (disposed) return;
      inFlight = false;
      fallbackMode = true;
      worker?.terminate();
      worker = null;
      onFrameReady();
    });
  }

  const previewCanvas = moonCanvas.ownerDocument.createElement("canvas");
  previewCanvas.width = PREVIEW_BUF;
  previewCanvas.height = PREVIEW_BUF;
  const previewCtx = previewCanvas.getContext("2d");
  const previewImg =
    previewCtx?.createImageData(PREVIEW_BUF, PREVIEW_BUF) ?? null;

  function drawMoonBuffer(
    rot: number,
    lightMode: boolean,
    maps: LunarMaps,
  ): boolean {
    if (!moonCtx || !moonImg) return false;
    renderMoonPixels(moonImg.data, MOON_BUF, MOON_R, rot, lightMode, maps);
    moonCtx.putImageData(moonImg, 0, 0);
    return true;
  }

  function drawPreviewMoon(
    ctx: CanvasRenderingContext2D,
    dx: number,
    dy: number,
    rot: number,
    lightMode: boolean,
  ): void {
    if (!previewCtx || !previewImg) return;
    if (!hasPreviewFrame || previewLight !== lightMode) {
      renderMoonPixels(
        previewImg.data,
        PREVIEW_BUF,
        PREVIEW_R,
        rot,
        lightMode,
        getPreviewLunarMaps(),
      );
      previewCtx.putImageData(previewImg, 0, 0);
      hasPreviewFrame = true;
      previewLight = lightMode;
    }
    ctx.drawImage(
      previewCanvas,
      0,
      0,
      PREVIEW_BUF,
      PREVIEW_BUF,
      dx,
      dy,
      MOON_BUF,
      MOON_BUF,
    );
  }

  return {
    drawMoon(ctx, rot, lightMode) {
      const dx = MOON_RIG.cx - MOON_BUF * 0.5;
      const dy = MOON_RIG.cy - MOON_BUF * 0.5;
      if (fallbackMode || !worker) {
        if (drawMoonBuffer(rot, lightMode, getLunarMaps())) {
          ctx.drawImage(moonCanvas, dx, dy);
        }
        return;
      }
      if (hasWorkerFrame) {
        ctx.drawImage(moonCanvas, dx, dy);
      } else {
        drawPreviewMoon(ctx, dx, dy, rot, lightMode);
      }
      requestWorkerFrame(rot, lightMode);
    },
    dispose() {
      disposed = true;
      worker?.terminate();
      worker = null;
    },
  };
}

export interface HeroMoonCanvasProps {
  readonly initialRot?: number;
  readonly forceLight?: boolean;
}

export function HeroMoonCanvas({
  initialRot = 0.35,
  forceLight,
}: HeroMoonCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { resolvedTheme } = useTheme();
  const domLight =
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("light");
  const isLight =
    forceLight ??
    (resolvedTheme === undefined ? domLight : resolvedTheme === "light");
  const isLightRef = useRef(isLight);
  const drawFrameRef = useRef<(() => void) | null>(null);
  const syncMotionRef = useRef<(() => void) | null>(null);
  const reducedMotion = useReducedMotion();
  const reducedMotionRef = useRef(reducedMotion);

  useEffect(() => {
    reducedMotionRef.current = reducedMotion;
    syncMotionRef.current?.();
  }, [reducedMotion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    const maxDpr = window.innerWidth <= 640 ? 1.5 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    canvas.width = CANVAS_W * dpr;
    canvas.height = CANVAS_H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const moonCanvas = document.createElement("canvas");
    moonCanvas.width = MOON_BUF;
    moonCanvas.height = MOON_BUF;
    const moonCtx = moonCanvas.getContext("2d");
    const moonImg = moonCtx?.createImageData(MOON_BUF, MOON_BUF) ?? null;

    let rot = initialRot;
    let rafId: number | null = null;
    let isVisible = true;

    const moonRenderer = createMoonRenderer(
      moonCanvas,
      moonCtx,
      moonImg,
      () => {
        if (reducedMotionRef.current || !isVisible) {
          drawFrame();
        }
      },
    );

    function drawFrame() {
      if (!ctx) return;
      const lightMode = isLightRef.current;
      const nowSec = performance.now() * 0.001;
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

      drawStars(ctx, rot, lightMode);
      drawOrbitArc(
        ctx,
        lightMode ? "rgba(194, 65, 12, 0.24)" : "rgba(253, 230, 138, 0.22)",
        Math.PI,
        Math.PI * 2,
      );

      const { positions, leaderIndex } = computeOrbitPositions(rot);
      const best = positions[leaderIndex];

      drawOrbitCardsPass(ctx, positions, leaderIndex, true, lightMode);
      drawMoonHalo(ctx, lightMode);
      moonRenderer.drawMoon(ctx, rot, lightMode);

      if (best) {
        drawTopSprite(ctx, best.feat.id, nowSec, lightMode);
        drawSpeechBubble(ctx, best.feat, lightMode);
      }

      drawOrbitArc(
        ctx,
        lightMode ? "rgba(194, 65, 12, 0.45)" : "rgba(253, 230, 138, 0.44)",
        0,
        Math.PI,
      );
      drawOrbitCardsPass(ctx, positions, leaderIndex, false, lightMode);
    }

    const MIN_FRAME_MS = 32;
    let lastFrameMs: number | null = null;

    function tick(now = performance.now()) {
      if (!isVisible || reducedMotionRef.current) {
        rafId = null;
        return;
      }
      if (lastFrameMs === null || now - lastFrameMs >= MIN_FRAME_MS) {
        const dt =
          lastFrameMs === null ? 16.667 : Math.min(now - lastFrameMs, 100);
        lastFrameMs = now;
        drawFrame();
        rot += 0.0045 * (dt / 16.667);
      }
      rafId = requestAnimationFrame(tick);
    }

    function syncMotion() {
      if (!reducedMotionRef.current && isVisible && rafId === null) {
        lastFrameMs = null;
        rafId = requestAnimationFrame(tick);
      } else if (reducedMotionRef.current && rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    }

    const observer =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              isVisible = entries.some((e) => e.isIntersecting);
              syncMotion();
            },
            { threshold: 0.02 },
          )
        : null;

    observer?.observe(canvas);

    drawFrameRef.current = drawFrame;
    syncMotionRef.current = syncMotion;
    drawFrame();
    syncMotion();

    return () => {
      drawFrameRef.current = null;
      syncMotionRef.current = null;
      observer?.disconnect();
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      moonRenderer.dispose();
    };
  }, [initialRot]);

  useEffect(() => {
    if (isLightRef.current === isLight) return;
    isLightRef.current = isLight;
    drawFrameRef.current?.();
  }, [isLight]);

  return (
    <canvas
      ref={canvasRef}
      id="fd-planet-canvas"
      className="planet-canvas"
      width={CANVAS_W}
      height={CANVAS_H}
      aria-label="Orbiting developer tools showcase around a 3D moon"
    />
  );
}
