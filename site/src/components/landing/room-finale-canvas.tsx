"use client";

import { type RefObject, useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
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

export function RoomFinaleCanvas({
  pinRef,
  onProgressChange,
  onFallback,
  createRenderer = defaultCreateRenderer,
}: RoomFinaleCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { resolvedTheme } = useTheme();
  const isLightRef = useRef(resolvedTheme === "light");
  isLightRef.current = resolvedTheme === "light";

  const onProgressRef = useRef(onProgressChange);
  onProgressRef.current = onProgressChange;
  const onFallbackRef = useRef(onFallback);
  onFallbackRef.current = onFallback;

  const progressRef = useRef(0);
  const cursorVisibleRef = useRef(true);
  const lastTermKeyRef = useRef("");
  const viewSizeRef = useRef({ width: 1280, height: 720 });
  const rigRef = useRef<RoomSceneRig | null>(null);
  const rendererRef = useRef<RoomRenderer | null>(null);
  const applyProgressFnRef = useRef<((p: number) => void) | null>(null);

  useEffect(() => {
    const pinEl = pinRef.current;
    const canvas = canvasRef.current;
    if (!pinEl || !canvas) return undefined;

    let renderer: RoomRenderer;
    try {
      renderer = createRenderer(canvas);
    } catch {
      onFallbackRef.current();
      return undefined;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x0b0a08, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    rendererRef.current = renderer;

    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const makeTex = (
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
    rigRef.current = rig;

    function drawTerminal(tp: number, showCursor: boolean, force: boolean) {
      if (!tctx) return;
      const isLight = isLightRef.current;
      const pal = isLight ? LIGHT_TERM_PAL : DARK_TERM_PAL;
      const snap = computeTerminalSnapshot(tp);
      const key = `${isLight ? "light" : "dark"}:${snap.c1}:${snap.curlStep}:${snap.barPct}:${snap.c2}:${snap.helpCount}:${snap.donePrompt ? 1 : 0}:${showCursor ? 1 : 0}`;
      if (!force && key === lastTermKeyRef.current) return;
      lastTermKeyRef.current = key;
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
      progressRef.current = clamp01(p);
      const { width, height } = viewSizeRef.current;
      const state = computeRoomFrameState(
        progressRef.current,
        width,
        height,
        rig.camera.fov,
        isLightRef.current,
      );
      drawTerminal(state.termProgress, cursorVisibleRef.current, false);
      applyRoomPose(rig, state);
      onProgressRef.current(state);
      renderer.render(rig.scene, rig.camera);
    }

    applyProgressFnRef.current = applyProgress;

    function resize() {
      if (!pinEl) return;
      const rect = pinEl.getBoundingClientRect();
      const w = Math.max(320, pinEl.clientWidth || rect.width);
      const h = Math.max(420, pinEl.clientHeight || rect.height);
      viewSizeRef.current = { width: w, height: h };
      renderer.setSize(w, h, false);
      rig.camera.aspect = w / h;
      rig.camera.updateProjectionMatrix();
      applyProgress(progressRef.current);
      ScrollTrigger.refresh();
    }

    const pinRo =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => resize())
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
        cursorVisibleRef.current = !cursorVisibleRef.current;
        drawTerminal(
          clamp01(progressRef.current / 0.34),
          cursorVisibleRef.current,
          false,
        );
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

    if (document.fonts) {
      void document.fonts.ready.then(() => {
        if (disposed) return undefined;
        lastTermKeyRef.current = "";
        applyProgress(progressRef.current);
        return undefined;
      });
    }

    const lightingCfg = applyRoomLighting(rig, isLightRef.current);
    renderer.setClearColor(lightingCfg.clearColor, 1);
    renderer.toneMappingExposure = lightingCfg.toneMappingExposure;
    resize();

    return () => {
      disposed = true;
      pinRo?.disconnect();
      visIo?.disconnect();
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      applyProgressFnRef.current = null;
      rigRef.current = null;
      rendererRef.current = null;
      disposeRoomScene(rig);
      termTex.dispose();
      renderer.dispose();
    };
  }, [createRenderer, pinRef]);

  useEffect(() => {
    const rig = rigRef.current;
    const renderer = rendererRef.current;
    if (!rig || !renderer) return;
    const lightingCfg = applyRoomLighting(rig, resolvedTheme === "light");
    renderer.setClearColor(lightingCfg.clearColor, 1);
    renderer.toneMappingExposure = lightingCfg.toneMappingExposure;
    lastTermKeyRef.current = "";
    applyProgressFnRef.current?.(progressRef.current);
  }, [resolvedTheme]);

  useGSAP(
    () => {
      const pinEl = pinRef.current;
      if (!pinEl || !pinEl.parentNode) return undefined;
      gsap.registerPlugin(ScrollTrigger);
      const st = ScrollTrigger.create({
        trigger: pinEl,
        start: "top 56px",
        end: "+=2800",
        pin: true,
        scrub: 0.6,
        anticipatePin: 1,
        onUpdate: (self) => {
          applyProgressFnRef.current?.(self.progress);
        },
      });
      ScrollTrigger.refresh();
      return () => {
        st.kill();
      };
    },
    { scope: pinRef },
  );

  return <canvas ref={canvasRef} id="s5-webgl" className="s5-webgl" />;
}
