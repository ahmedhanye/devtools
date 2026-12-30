import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  AGENT_LOOP_STEPS,
  AUDIT_META,
  AUDIT_OUTPUTS,
  AUDIT_PROGRESS,
  AUDIT_STAGES,
  CRT_HELP_LINES,
  DARK_TERM_PAL,
  DOCS_URL,
  GETTING_STARTED_URL,
  GITHUB_REPO_URL,
  INSTALL_COMMAND,
  LIGHT_TERM_PAL,
  STATUS_SECTIONS,
  WEB_UI_MODULES,
} from "../src/lib/landing/content";
import {
  MOON_RIG,
  PLANET_FEATURES,
  buildLunarMaps,
  computeOrbitPositions,
  renderMoonPixels,
} from "../src/lib/landing/moon-math";
import {
  clamp01,
  computeAct1CamZ,
  computeConnectorGeometry,
  computeRoomFrameState,
  computeTerminalSnapshot,
  lerp,
  resolveActiveSection,
  smoothstep,
} from "../src/lib/landing/room-math";

describe("landing content contracts", () => {
  it("exposes valid route and command constants", () => {
    expect(DOCS_URL.startsWith("/docs")).toBe(true);
    expect(GETTING_STARTED_URL.startsWith("/docs/")).toBe(true);
    expect(GITHUB_REPO_URL).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+$/);
    expect(INSTALL_COMMAND).toMatch(/^curl\s+.*https:\/\/.*\|\s*sh$/);
  });

  it("defines structured audit, agent loop, web UI, status bar, and CRT data", () => {
    expect(STATUS_SECTIONS.length).toBeGreaterThan(0);
    for (const sec of STATUS_SECTIONS) {
      expect(sec.id.length).toBeGreaterThan(0);
      expect(sec.label.length).toBeGreaterThan(0);
    }
    expect(new Set(STATUS_SECTIONS.map((s) => s.id)).size).toBe(
      STATUS_SECTIONS.length,
    );

    expect(AUDIT_STAGES.length).toBeGreaterThan(0);
    expect(AUDIT_PROGRESS.length).toBeGreaterThan(0);
    expect(AUDIT_OUTPUTS.human.length).toBeGreaterThan(0);
    expect(AUDIT_OUTPUTS.agent.length).toBeGreaterThan(0);
    expect(AUDIT_OUTPUTS.json.length).toBeGreaterThan(0);
    expect(AUDIT_META.human).toContain("ANSI");

    expect(AGENT_LOOP_STEPS.length).toBeGreaterThan(0);
    for (const step of AGENT_LOOP_STEPS) {
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.lines.length).toBeGreaterThan(0);
    }

    expect(WEB_UI_MODULES.lighthouse.url).toContain("/lighthouse");
    expect(WEB_UI_MODULES.seo.cards.length).toBeGreaterThan(0);
    expect(WEB_UI_MODULES.images.cards.length).toBeGreaterThan(0);
    for (const card of [
      ...WEB_UI_MODULES.seo.cards,
      ...WEB_UI_MODULES.images.cards,
    ]) {
      expect(card.k.length).toBeGreaterThan(0);
      expect(card.v.length).toBeGreaterThan(0);
    }

    expect(CRT_HELP_LINES.length).toBeGreaterThan(0);
    expect(DARK_TERM_PAL.isLight).toBe(false);
    expect(LIGHT_TERM_PAL.isLight).toBe(true);
    expect(LIGHT_TERM_PAL.bg).not.toBe(DARK_TERM_PAL.bg);
    expect(LIGHT_TERM_PAL.bg).toMatch(/^#[0-9a-f]{6}$/i);

    // Unique React keys across all terminal lines and audit progress items
    for (const lines of Object.values(AUDIT_OUTPUTS)) {
      expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
    }
    for (const step of AGENT_LOOP_STEPS) {
      expect(new Set(step.lines.map((l) => l.id)).size).toBe(step.lines.length);
    }
    expect(new Set(AUDIT_PROGRESS.map((p) => p.text)).size).toBe(
      AUDIT_PROGRESS.length,
    );
  });
});

describe("moon-math unit tests", () => {
  it("computes orbit positions and selects the front-most leader", () => {
    const { positions, leaderIndex } = computeOrbitPositions(0.35);
    expect(positions.length).toBe(PLANET_FEATURES.length);
    expect(leaderIndex).toBeGreaterThanOrEqual(0);
    expect(leaderIndex).toBeLessThan(PLANET_FEATURES.length);
    const maxDepth = Math.max(...positions.map((p) => p.pos.depth));
    expect(positions[leaderIndex]?.pos.depth).toBe(maxDepth);
  });

  it("builds lunar maps with bounded albedo and renders pixels for light and dark modes", () => {
    const maps = buildLunarMaps(64, 32);
    expect(maps.width).toBe(64);
    expect(maps.height).toBe(32);
    expect(maps.albedo.length).toBe(64 * 32);
    for (let i = 0; i < maps.albedo.length; i++) {
      const a = maps.albedo[i] ?? 0;
      expect(a).toBeGreaterThanOrEqual(0.24);
      expect(a).toBeLessThanOrEqual(1.0);
    }

    const buf = 20;
    const darkData = new Uint8ClampedArray(buf * buf * 4);
    darkData[3] = 255;
    renderMoonPixels(darkData, buf, 8, 0.35, false, maps);

    // Corner pixel is outside radius => transparent
    expect(darkData[3]).toBe(0);
    // Center pixel is inside radius => opaque
    const centerIdx = (10 * buf + 10) * 4;
    expect(darkData[centerIdx + 3]).toBe(255);

    const lightData = new Uint8ClampedArray(buf * buf * 4);
    renderMoonPixels(lightData, buf, 8, 0.35, true, maps);
    expect(lightData[centerIdx + 3]).toBe(255);
    expect(lightData[centerIdx]).toBeGreaterThan(darkData[centerIdx] ?? 0);
    expect(MOON_RIG.earthLight).toBeGreaterThan(MOON_RIG.earthDark);
  });
});

describe("room-math unit tests", () => {
  it("clamps, interpolates, and smoothsteps accurately", () => {
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(1.5)).toBe(1);
    expect(lerp(10, 20, 0.25)).toBe(12.5);
    expect(smoothstep(-1)).toBe(0);
    expect(smoothstep(0.5)).toBe(0.5);
    expect(smoothstep(2)).toBe(1);
  });

  it("computes terminal typing snapshots across timeline stages", () => {
    const s0 = computeTerminalSnapshot(0);
    expect(s0).toEqual({
      c1: 0,
      curlStep: 0,
      barPct: 0,
      c2: 0,
      helpCount: 0,
      donePrompt: false,
    });

    const sMid = computeTerminalSnapshot(0.28);
    expect(sMid.c1).toBeGreaterThan(0);
    expect(sMid.curlStep).toBe(2);
    expect(sMid.barPct).toBeGreaterThan(0);
    expect(sMid.c2).toBe(0);

    const sEnd = computeTerminalSnapshot(1.0);
    expect(sEnd.curlStep).toBe(3);
    expect(sEnd.c2).toBe("devtools --help".length);
    expect(sEnd.helpCount).toBe(CRT_HELP_LINES.length);
    expect(sEnd.donePrompt).toBe(true);
  });

  it("computes Act 1 camera Z and room frame states for desktop, mobile, light, and dark", () => {
    const zDesktop = computeAct1CamZ(26, 16 / 9, 2.86, 1.88, 0.568);
    expect(zDesktop).toBeGreaterThan(1.0);

    const act1 = computeRoomFrameState(0, 1440, 800, 26, false);
    expect(act1.termProgress).toBe(0);
    expect(act1.uUvScale).toBeGreaterThan(1.0);
    expect(act1.uRadius).toBe(0);
    expect(act1.uGlassFx).toBe(0);
    expect(act1.coneVisible).toBe(false);
    expect(act1.ctaInteractive).toBe(false);
    expect(act1.axis).toBe("X");

    const act3Dark = computeRoomFrameState(1.0, 1440, 800, 26, false);
    expect(act3Dark.termProgress).toBe(1);
    expect(act3Dark.uUvScale).toBe(1.0);
    expect(act3Dark.uRadius).toBeCloseTo(0.085, 5);
    expect(act3Dark.uGlassFx).toBe(1);
    expect(act3Dark.coneVisible).toBe(true);
    expect(act3Dark.coneOpacity).toBe(1);
    expect(act3Dark.shiftNdc).toBeCloseTo(0.21, 5);
    expect(act3Dark.ctaInteractive).toBe(true);

    const act3LightMobile = computeRoomFrameState(1.0, 390, 700, 26, true);
    expect(act3LightMobile.coneVisible).toBe(false);
    expect(act3LightMobile.coneOpacity).toBe(0);
    expect(act3LightMobile.shiftNdc).toBe(0);
    expect(act3LightMobile.axis).toBe("Y");
  });

  it("resolves active section for focal-line scroll-spy", () => {
    const entries = [
      { id: "fd-sec-hero", top: -600 },
      { id: "fd-sec-audit", top: -100 },
      { id: "sec-agent-loop", top: 220 },
      { id: "sec-web-ui", top: 900 },
      { id: "sec-start", top: 1800 },
    ];
    expect(resolveActiveSection(entries, 250)).toBe("sec-agent-loop");
    expect(resolveActiveSection(entries, 220)).toBe("sec-agent-loop");
    expect(resolveActiveSection(entries, 0)).toBe("fd-sec-audit");
    expect(resolveActiveSection([], 250)).toBe("fd-sec-hero");
  });

  it("computes SVG elbow connector geometry or returns null when collapsed", () => {
    expect(
      computeConnectorGeometry(
        { left: 0, top: 0, width: 0, height: 400 },
        { right: 100, top: 50, height: 40 },
        { left: 200, top: 20, width: 500, height: 300 },
      ),
    ).toBeNull();

    const geom = computeConnectorGeometry(
      { left: 10, top: 20, width: 800, height: 400 },
      { right: 310, top: 100, height: 40 },
      { left: 374, top: 40, width: 500, height: 300 },
    );
    expect(geom).not.toBeNull();
    expect(geom?.viewBox).toBe("0 0 800 400");
    expect(geom?.sx).toBe(300);
    expect(geom?.sy).toBe(100);
    expect(geom?.tx).toBe(364);
    expect(geom?.ty).toBe(155);
    expect(geom?.pathD).toBe("M 300 100 L 332 100 L 332 155 L 364 155");
  });

  it("html.dark .fd-landing .t-dim meets WCAG AA 4.5:1 contrast on dark terminal surfaces", () => {
    const css = readFileSync(
      resolve(import.meta.dir, "../src/app/landing.css"),
      "utf8",
    );
    const match =
      /html\.dark\s+\.fd-landing\s+\.t-dim\s*\{\s*color:\s*(#[0-9a-fA-F]{6})\s*;/.exec(
        css,
      );
    expect(match).not.toBeNull();
    const fg = match![1]!;

    const luminance = (hex: string): number => {
      const channels = [1, 3, 5].map((i) => {
        const srgb = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
        return srgb <= 0.03928
          ? srgb / 12.92
          : Math.pow((srgb + 0.055) / 1.055, 2.4);
      });
      return (
        0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
      );
    };
    const contrastRatio = (a: string, b: string): number => {
      const [l1, l2] = [luminance(a), luminance(b)].toSorted((x, y) => y - x);
      return (l1! + 0.05) / (l2! + 0.05);
    };

    expect(contrastRatio(fg, "#09090b")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(fg, "#0e0e12")).toBeGreaterThanOrEqual(4.5);
  });
});
