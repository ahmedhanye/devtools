"use client";

import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useTheme } from "next-themes";
import { type RefObject, useEffect, useRef } from "react";
import * as THREE from "three";

import { DARK_TERM_PAL, LIGHT_TERM_PAL } from "../../lib/landing/content";
import {
  clamp01,
  computeRoomFrameState,
  computeTerminalSnapshot,
  type RoomFrameState,
} from "../../lib/landing/room-math";
import {
  applyRoomLighting,
  applyRoomPose,
  buildRoomScene,
  disposeRoomScene,
  drawTerminalToContext,
  type RoomSceneRig,
  type TextureDrawFn,
} from "../../lib/landing/room-scene";

export interface RoomRenderer {
  readonly capabilities: { getMaxAnisotropy: () => number };
  setPixelRatio: (value: number) => void;
  setClearColor: (color: number, alpha?: number) => void;
  toneMapping: THREE.ToneMapping;
  toneMappingExposure: number;
  setSize: (width: number, height: number, updateStyle?: boolean) => void;
  render: (scene: THREE.Scene, camera: THREE.Camera) => void;
  dispose: () => void;
}

export type RendererFactory = (canvas: HTMLCanvasElement) => RoomRenderer;

export interface RoomFinaleCanvasProps {
  readonly pinRef: RefObject<HTMLDivElement | null>;
  readonly triggerRef?: RefObject<HTMLElement | null>;
  readonly onProgressChange: (state: RoomFrameState) => void;
  readonly onFallback: () => void;
  readonly createRenderer?: RendererFactory;
}

function defaultCreateRenderer(canvas: HTMLCanvasElement): RoomRenderer {
  return new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
}

function createCanvasTextureFactory(maxAniso: number) {
  return (
    w: number,
    h: number,
    drawFn: TextureDrawFn,
    repeatX = 1,
    repeatY = 1,
  ): THREE.Texture => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (ctx) {
      drawFn(ctx, w, h);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    if (repeatX > 1 || repeatY > 1) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
    }
    return tex;
  };
}

let scrollTriggerConfigured = false;

function bindRoomScrollTrigger(
  pinEl: HTMLDivElement,
  triggerEl: HTMLElement,
  onUpdate: (progress: number) => void,
) {
  if (!scrollTriggerConfigured) {
    ScrollTrigger.config({ ignoreMobileResize: true });
    scrollTriggerConfigured = true;
  }
  gsap.registerPlugin(ScrollTrigger);
  const st = ScrollTrigger.create({
    trigger: triggerEl,
    start: "top 56px",
    end: () => `bottom ${56 + pinEl.offsetHeight}px`,
    pin: false,
    scrub: 0.6,
    onUpdate: (self) => {
      onUpdate(self.progress);
    },
  });
  ScrollTrigger.refresh();
  return () => {
    st.kill();
  };
}

interface RoomCanvasState {
  progress: number;
  cursorVisible: boolean;
  lastTermKey: string;
  viewSize: { width: number; height: number };
  rig: RoomSceneRig | null;
  renderer: RoomRenderer | null;
  applyProgress: ((p: number) => void) | null;
}

interface RoomCanvasRefs {
  readonly isLightRef: RefObject<boolean>;
  readonly onProgressRef: RefObject<(state: RoomFrameState) => void>;
  readonly stateRef: RefObject<RoomCanvasState>;
}

function computeInitialRoomProgress(
  triggerEl: HTMLElement,
  pinEl: HTMLDivElement,
): number {
  const triggerRect = triggerEl.getBoundingClientRect();
  const pinHeight = pinEl.offsetHeight || pinEl.getBoundingClientRect().height;
  const runway = triggerRect.height - pinHeight;
  return runway > 0 ? clamp01((56 - triggerRect.top) / runway) : 0;
}

function mountRoomCanvas(
  pinEl: HTMLDivElement,
  triggerEl: HTMLElement,
  canvas: HTMLCanvasElement,
  createRenderer: RendererFactory,
  onFallback: () => void,
  refs: RoomCanvasRefs,
): (() => void) | undefined {
  let renderer: RoomRenderer;
  try {
    renderer = createRenderer(canvas);
  } catch {
    onFallback();
    return undefined;
  }

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x0b0a08, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  refs.stateRef.current.renderer = renderer;

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const makeTex = createCanvasTextureFactory(maxAniso);

  const termCanvas = document.createElement("canvas");
  termCanvas.width = 1920;
  termCanvas.height = 1200;
  const tctx = termCanvas.getContext("2d");
  const termTex = new THREE.CanvasTexture(termCanvas);
  termTex.colorSpace = THREE.SRGBColorSpace;
  termTex.anisotropy = maxAniso;
  termTex.minFilter = THREE.LinearMipmapLinearFilter;
  termTex.magFilter = THREE.LinearFilter;

  const rig = buildRoomScene({ createTexture: makeTex, termTex, dpr });
  refs.stateRef.current.rig = rig;

  function drawTerminal(tp: number, showCursor: boolean, force: boolean) {
    if (!tctx) return;
    const isLight = refs.isLightRef.current;
    const pal = isLight ? LIGHT_TERM_PAL : DARK_TERM_PAL;
    const snap = computeTerminalSnapshot(tp);
    const key = `${isLight ? "light" : "dark"}:${snap.c1}:${snap.curlStep}:${snap.barPct}:${snap.c2}:${snap.helpCount}:${snap.donePrompt ? 1 : 0}:${showCursor ? 1 : 0}`;
    if (!force && key === refs.stateRef.current.lastTermKey) return;
    refs.stateRef.current.lastTermKey = key;
    drawTerminalToContext(
      tctx,
      termCanvas.width,
      termCanvas.height,
      tp,
      showCursor,
      pal,
    );
    termTex.needsUpdate = true;
  }

  function applyProgress(p: number) {
    const s = refs.stateRef.current;
    s.progress = clamp01(p);
    const { width, height } = s.viewSize;
    const state = computeRoomFrameState(
      s.progress,
      width,
      height,
      rig.camera.fov,
      refs.isLightRef.current,
    );
    drawTerminal(state.termProgress, s.cursorVisible, false);
    applyRoomPose(rig, state);
    refs.onProgressRef.current(state);
    renderer.render(rig.scene, rig.camera);
  }

  refs.stateRef.current.applyProgress = applyProgress;

  let prevWidth = 0;
  function resize() {
    const rect = pinEl.getBoundingClientRect();
    const w = Math.max(320, pinEl.clientWidth || rect.width);
    const h = Math.max(240, pinEl.clientHeight || rect.height);
    const widthChanged = w !== prevWidth;
    prevWidth = w;
    refs.stateRef.current.viewSize = { width: w, height: h };
    renderer.setSize(w, h, false);
    rig.camera.aspect = w / h;
    rig.camera.updateProjectionMatrix();
    applyProgress(refs.stateRef.current.progress);
    if (widthChanged) {
      ScrollTrigger.refresh();
    }
  }

  const pinRo =
    typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          resize();
        })
      : null;
  pinRo?.observe(pinEl);

  let secVisible = false;
  let lastCursorToggle = 0;
  let rafId: number | null = null;
  let disposed = false;

  function timeLoop(now: number) {
    if (!secVisible || disposed) {
      rafId = null;
      return;
    }
    if (now - lastCursorToggle > 550) {
      lastCursorToggle = now;
      const s = refs.stateRef.current;
      s.cursorVisible = !s.cursorVisible;
      drawTerminal(clamp01(s.progress / 0.34), s.cursorVisible, false);
      renderer.render(rig.scene, rig.camera);
    }
    rafId = requestAnimationFrame(timeLoop);
  }

  const visIo =
    typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver(
          (entries) => {
            secVisible = entries.some((en) => en.isIntersecting);
            if (secVisible && rafId === null) {
              rafId = requestAnimationFrame(timeLoop);
            }
          },
          { threshold: 0.02 },
        )
      : null;
  visIo?.observe(pinEl);

  if ("fonts" in document) {
    void document.fonts.ready.then(() => {
      if (disposed) return undefined;
      refs.stateRef.current.lastTermKey = "";
      applyProgress(refs.stateRef.current.progress);
      return undefined;
    });
  }

  const lightingCfg = applyRoomLighting(rig, refs.isLightRef.current);
  renderer.setClearColor(lightingCfg.clearColor, 1);
  renderer.toneMappingExposure = lightingCfg.toneMappingExposure;
  refs.stateRef.current.progress = computeInitialRoomProgress(triggerEl, pinEl);
  resize();
  canvas.classList.add("is-ready");

  return () => {
    disposed = true;
    canvas.classList.remove("is-ready");
    pinRo?.disconnect();
    visIo?.disconnect();
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
    }
    const s = refs.stateRef.current;
    s.applyProgress = null;
    s.rig = null;
    s.renderer = null;
    disposeRoomScene(rig);
    termTex.dispose();
    renderer.dispose();
  };
}

export function RoomFinaleCanvas({
  pinRef,
  triggerRef,
  onProgressChange,
  onFallback,
  createRenderer = defaultCreateRenderer,
}: RoomFinaleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { resolvedTheme } = useTheme();
  const isLightRef = useRef(resolvedTheme === "light");
  const onProgressRef = useRef(onProgressChange);
  const onFallbackRef = useRef(onFallback);

  useEffect(() => {
    isLightRef.current = resolvedTheme === "light";
    onProgressRef.current = onProgressChange;
    onFallbackRef.current = onFallback;
  }, [resolvedTheme, onProgressChange, onFallback]);

  const stateRef = useRef<RoomCanvasState>({
    progress: 0,
    cursorVisible: true,
    lastTermKey: "",
    viewSize: { width: 1280, height: 720 },
    rig: null,
    renderer: null,
    applyProgress: null,
  });

  useEffect(() => {
    const pinEl = pinRef.current;
    const canvas = canvasRef.current;
    if (!pinEl || !canvas) return undefined;
    const triggerEl = triggerRef?.current ?? pinEl;
    return mountRoomCanvas(
      pinEl,
      triggerEl,
      canvas,
      createRenderer,
      () => {
        onFallbackRef.current();
      },
      {
        isLightRef,
        onProgressRef,
        stateRef,
      },
    );
  }, [createRenderer, pinRef, triggerRef]);

  useEffect(() => {
    const s = stateRef.current;
    if (!s.rig || !s.renderer) return;
    const lightingCfg = applyRoomLighting(s.rig, resolvedTheme === "light");
    s.renderer.setClearColor(lightingCfg.clearColor, 1);
    s.renderer.toneMappingExposure = lightingCfg.toneMappingExposure;
    s.lastTermKey = "";
    s.applyProgress?.(s.progress);
  }, [resolvedTheme]);

  useGSAP(
    () => {
      const pinEl = pinRef.current;
      const triggerEl = triggerRef?.current ?? pinEl;
      if (!pinEl || !triggerEl?.parentNode) return undefined;
      return bindRoomScrollTrigger(pinEl, triggerEl, (progress) => {
        stateRef.current.applyProgress?.(progress);
      });
    },
    { scope: pinRef },
  );

  return <canvas ref={canvasRef} id="s5-webgl" className="s5-webgl" />;
}
