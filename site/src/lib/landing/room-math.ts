import { CRT_HELP_LINES, INSTALL_COMMAND } from "./content";

export const SCREEN_WIDTH = 2.86;
export const SCREEN_HEIGHT = 1.88;
export const SCREEN_Y = 0.4;
export const SCREEN_BASE_Z = 0.568;

export interface TerminalSnapshot {
  readonly c1: number;
  readonly curlStep: number;
  readonly barPct: number;
  readonly c2: number;
  readonly helpCount: number;
  readonly donePrompt: boolean;
}

export interface RoomFrameState {
  readonly termProgress: number;
  readonly uUvScale: number;
  readonly uRadius: number;
  readonly uGlassFx: number;
  readonly camPos: readonly [number, number, number];
  readonly lookAt: readonly [number, number, number];
  readonly shiftNdc: number;
  readonly coneVisible: boolean;
  readonly coneOpacity: number;
  readonly scrimAlpha: number;
  readonly stagger: readonly [number, number, number, number];
  readonly axis: "X" | "Y";
  readonly ctaInteractive: boolean;
}

export interface SectionTopEntry {
  readonly id: string;
  readonly top: number;
}

export interface RectBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface EdgeRectBox {
  readonly right: number;
  readonly top: number;
  readonly height: number;
}

export interface TargetRectBox {
  readonly left: number;
  readonly top: number;
  readonly height: number;
  readonly width: number;
}

export interface ConnectorGeometry {
  readonly viewBox: string;
  readonly pathD: string;
  readonly sx: number;
  readonly sy: number;
  readonly tx: number;
  readonly ty: number;
}

/**
 * Clamps a numeric value to the inclusive [0, 1] interval.
 */
export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Linearly interpolates between `a` and `b` at factor `t`.
 */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Evaluates a Hermite smoothstep curve clamped to [0, 1].
 */
export function smoothstep(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/**
 * Computes deterministic CRT terminal typing progress for normalized Act 1 progress `tp`.
 */
export function computeTerminalSnapshot(tp: number): TerminalSnapshot {
  const cmd1Len = INSTALL_COMMAND.length;
  const cmd2Len = "devtools --help".length;
  const c1 = tp <= 0 ? 0 : Math.min(cmd1Len, Math.floor((tp / 0.18) * cmd1Len));
  const curlStep = tp < 0.2 ? 0 : tp < 0.24 ? 1 : tp < 0.34 ? 2 : 3;
  const barPct =
    tp < 0.22 ? 0 : Math.min(18, Math.floor(((tp - 0.22) / 0.1) * 18));
  const c2 =
    tp < 0.38
      ? 0
      : Math.min(cmd2Len, Math.floor(((tp - 0.38) / 0.12) * cmd2Len));
  const helpCount =
    tp < 0.54
      ? 0
      : Math.min(
          CRT_HELP_LINES.length,
          Math.floor(((tp - 0.54) / 0.4) * CRT_HELP_LINES.length) + 1,
        );
  return {
    c1,
    curlStep,
    barPct,
    c2,
    helpCount,
    donePrompt: tp >= 0.97,
  };
}

/**
 * Computes Act 1 camera Z so the CRT screen fills the viewport cleanly at any aspect ratio.
 */
export function computeAct1CamZ(
  fovDeg: number,
  aspect: number,
  screenW: number,
  screenH: number,
  screenBaseZ: number,
): number {
  const vFov = (fovDeg * Math.PI) / 180;
  const halfTan = Math.tan(vFov / 2);
  const distH = (screenH * 0.92) / (2 * halfTan);
  const distW = (screenW * 0.92) / (2 * halfTan * aspect);
  return screenBaseZ + 0.055 + Math.min(distH, distW);
}

/**
 * Computes full Section 5 camera, shader, lighting cone, and CTA overlay state at progress `p`.
 */
export function computeRoomFrameState(
  p: number,
  viewW: number,
  viewH: number,
  fovDeg: number,
  isLight: boolean,
): RoomFrameState {
  const clamped = clamp01(p);
  const isMobile = viewW < 900;
  const aspect = viewW / Math.max(1, viewH);

  const a2 = smoothstep((clamped - 0.36) / 0.28);
  const a3 = smoothstep((clamped - 0.64) / 0.36);

  const act1Z = computeAct1CamZ(
    fovDeg,
    aspect,
    SCREEN_WIDTH,
    SCREEN_HEIGHT,
    SCREEN_BASE_Z,
  );
  const vFov = (fovDeg * Math.PI) / 180;
  const act1Dist = act1Z - SCREEN_BASE_Z;
  const visH = act1Dist * 2 * Math.tan(vFov / 2);
  const visW = visH * aspect;
  const fracV = Math.min(1, visH / SCREEN_HEIGHT);
  const fracU = Math.min(1, visW / SCREEN_WIDTH);
  const act1Scale = 1.04 / Math.min(fracU, fracV);
  const morphT = smoothstep(a2 / 0.48);

  const dist = lerp(act1Z, isMobile ? 17.2 : 14.8, a2);
  const theta = lerp(0, isMobile ? -0.22 : -0.34, a3);
  const camY = lerp(SCREEN_Y, isMobile ? 1.15 : 0.68, a2);
  const targetX = lerp(0, isMobile ? 0.25 : 0.05, a3);
  const targetY = lerp(SCREEN_Y, isMobile ? lerp(-0.05, -1.45, a3) : 0.14, a2);

  const s1 = smoothstep((clamped - 0.7) / 0.12);
  const s2 = smoothstep((clamped - 0.74) / 0.12);
  const s3 = smoothstep((clamped - 0.8) / 0.12);
  const s4 = smoothstep((clamped - 0.85) / 0.12);

  return {
    termProgress: clamp01(clamped / 0.34),
    uUvScale: lerp(act1Scale, 1.0, morphT),
    uRadius: lerp(0.0, 0.085, smoothstep(a2 / 0.14)),
    uGlassFx: smoothstep(a2 / 0.35),
    camPos: [targetX + dist * Math.sin(theta), camY, dist * Math.cos(theta)],
    lookAt: [targetX, targetY, -0.05],
    shiftNdc: isMobile ? 0 : lerp(0, 0.21, a3),
    coneVisible: !isLight && a3 > 0.02,
    coneOpacity: isLight ? 0 : a3,
    scrimAlpha: smoothstep((clamped - 0.66) / 0.18),
    stagger: [s1, s2, s3, s4],
    axis: isMobile ? "Y" : "X",
    ctaInteractive: s3 > 0.5,
  };
}

/**
 * Resolves the active section id for the sticky bottom status bar using a focal-line rule.
 */
export function resolveActiveSection(
  entries: readonly SectionTopEntry[],
  focusY: number,
): string {
  let activeId = entries[0]?.id ?? "fd-sec-hero";
  for (const entry of entries) {
    if (entry.top <= focusY) {
      activeId = entry.id;
    }
  }
  return activeId;
}

/**
 * Computes the SVG elbow connector path between the active agent-loop step and telemetry window.
 */
export function computeConnectorGeometry(
  gridRect: RectBox,
  activeRect: EdgeRectBox,
  targetRect: TargetRectBox,
): ConnectorGeometry | null {
  if (gridRect.width === 0 || targetRect.width === 0) {
    return null;
  }
  const sx = activeRect.right - gridRect.left;
  const sy = activeRect.top + activeRect.height / 2 - gridRect.top;
  const tx = targetRect.left - gridRect.left;
  const ty = targetRect.top + targetRect.height * 0.45 - gridRect.top;
  const midX = sx + (tx - sx) * 0.5;
  return {
    viewBox: `0 0 ${gridRect.width} ${gridRect.height}`,
    pathD: `M ${sx} ${sy} L ${midX} ${sy} L ${midX} ${ty} L ${tx} ${ty}`,
    sx,
    sy,
    tx,
    ty,
  };
}
