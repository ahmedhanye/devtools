import { describe, expect, it } from "bun:test";
import * as THREE from "three";
import { DARK_TERM_PAL, LIGHT_TERM_PAL } from "../src/lib/landing/content";
import { computeRoomFrameState } from "../src/lib/landing/room-math";
import {
  applyRoomLighting,
  applyRoomPose,
  buildRoomScene,
  disposeRoomScene,
  drawTerminalToContext,
} from "../src/lib/landing/room-scene";

function createMock2DContext() {
  const texts: string[] = [];
  const gradientStub = { addColorStop: () => {} };
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    setTransform: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    clearRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    fill: () => {},
    save: () => {},
    restore: () => {},
    setLineDash: () => {},
    createLinearGradient: () => gradientStub,
    createRadialGradient: () => gradientStub,
    measureText: (text: string) => ({ width: text.length * 12 }),
    fillText: (text: string) => {
      texts.push(text);
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts };
}

describe("room-scene unit tests", () => {
  it("draws CRT terminal across all timeline stages", () => {
    const { ctx, texts } = createMock2DContext();
    drawTerminalToContext(ctx, 1920, 1200, 0, true, DARK_TERM_PAL);
    expect(texts).toContain("~/my-app $ ");

    const mid = createMock2DContext();
    drawTerminalToContext(mid.ctx, 1920, 1200, 0.25, false, LIGHT_TERM_PAL);
    expect(mid.texts.some((t) => t.includes("% Total"))).toBe(true);
    expect(mid.texts.some((t) => t.includes("%"))).toBe(true);

    const end = createMock2DContext();
    (
      end.ctx as unknown as { measureText: (t: string) => { width: number } }
    ).measureText = (t: string) => ({ width: t.length * 20 });
    drawTerminalToContext(end.ctx, 1920, 1200, 1.0, true, LIGHT_TERM_PAL);
    expect(end.texts.some((t) => t.includes("Installed devtools"))).toBe(true);
    expect(end.texts.some((t) => t.includes("Usage: devtools"))).toBe(true);
    expect(end.texts.some((t) => t.includes("Commands:"))).toBe(true);
  });

  it("builds procedural room scene, applies lighting and poses, and disposes cleanly", () => {
    let createdTextures = 0;
    const termTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);

    const rig = buildRoomScene({
      dpr: 2,
      termTex,
      createTexture: (w, h, drawFn, repeatX = 1, repeatY = 1) => {
        createdTextures += 1;
        const { ctx } = createMock2DContext();
        drawFn(ctx, w, h);
        const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
        if (repeatX > 1 || repeatY > 1) {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
          tex.repeat.set(repeatX, repeatY);
        }
        return tex;
      },
    });

    expect(createdTextures).toBeGreaterThanOrEqual(8);
    expect(rig.scene).toBeInstanceOf(THREE.Scene);
    expect(rig.camera).toBeInstanceOf(THREE.PerspectiveCamera);
    expect(rig.screenMat.toneMapped).toBe(false);

    const darkCfg = applyRoomLighting(rig, false);
    expect(darkCfg.clearColor).toBe(0x0b0a08);
    expect(rig.morningSunDirLight.intensity).toBe(0);
    expect(rig.screenMat.uniforms["uIsLightTerm"]?.value).toBe(0);

    const lightCfg = applyRoomLighting(rig, true);
    expect(lightCfg.clearColor).toBe(0x2e2218);
    expect(rig.morningSunDirLight.intensity).toBe(2.6);
    expect(rig.lampPointLight.intensity).toBe(0.2);
    expect(rig.screenMat.uniforms["uIsLightTerm"]?.value).toBe(1);

    const pose = computeRoomFrameState(1.0, 1440, 800, 26, false);
    applyRoomPose(rig, pose);
    expect(rig.coneMesh.visible).toBe(true);
    expect(rig.matLightCone.opacity).toBe(1);
    expect(rig.screenMat.uniforms["uRadius"]?.value).toBeCloseTo(0.085, 5);

    const multiMat = new THREE.MeshBasicMaterial();
    let multiMatDisposed = false;
    multiMat.addEventListener("dispose", () => {
      multiMatDisposed = true;
    });
    const multiMatMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [
      multiMat,
    ]);
    rig.scene.add(multiMatMesh);

    expect(() => disposeRoomScene(rig)).not.toThrow();
    expect(multiMatDisposed).toBe(true);
  });
});
