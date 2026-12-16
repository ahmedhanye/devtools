import * as THREE from "three";
import {
  CRT_HELP_LINES,
  DARK_TERM_PAL,
  INSTALL_COMMAND,
  LIGHT_TERM_PAL,
  type TerminalPalette,
} from "./content";
import {
  SCREEN_BASE_Z,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
  SCREEN_Y,
  computeTerminalSnapshot,
  type RoomFrameState,
} from "./room-math";

export type TextureDrawFn = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
) => void;

export type TextureFactory = (
  width: number,
  height: number,
  drawFn: TextureDrawFn,
  repeatX?: number,
  repeatY?: number,
) => THREE.Texture;

export interface BuildRoomSceneOptions {
  readonly createTexture: TextureFactory;
  readonly termTex: THREE.Texture;
  readonly dpr: number;
}

export interface RoomSceneRig {
  readonly scene: THREE.Scene;
  readonly fog: THREE.FogExp2;
  readonly camera: THREE.PerspectiveCamera;
  readonly screenMat: THREE.ShaderMaterial;
  readonly coneMesh: THREE.Mesh;
  readonly matLightCone: THREE.MeshBasicMaterial;
  readonly pbrFloor: THREE.MeshStandardMaterial;
  readonly matBulb: THREE.MeshBasicMaterial;
  readonly matShadeInner: THREE.MeshBasicMaterial;
  readonly ambientLight: THREE.AmbientLight;
  readonly bulbKeyLight: THREE.PointLight;
  readonly crtSoftLight: THREE.PointLight;
  readonly pcAccentLight: THREE.PointLight;
  readonly lampPointLight: THREE.PointLight;
  readonly rimDirLight: THREE.DirectionalLight;
  readonly morningSunDirLight: THREE.DirectionalLight;
  readonly wallFillLight: THREE.PointLight;
  readonly rightShelfLight: THREE.PointLight;
}

export interface RoomLightingConfig {
  readonly clearColor: number;
  readonly toneMappingExposure: number;
}

function drawCurlOutput(
  ctx: CanvasRenderingContext2D,
  pal: TerminalPalette,
  curlStep: number,
  barPct: number,
  padX: number,
  startY: number,
  lh: number,
): number {
  let y = startY;
  if (curlStep >= 1) {
    ctx.fillStyle = pal.dim;
    ctx.fillText("  % Total    % Received  Time     Current", padX, y);
    y += lh;
  }
  if (curlStep >= 2) {
    const hashes = "#".repeat(barPct);
    const dots = " ".repeat(18 - barPct);
    const pctNum = Math.round((barPct / 18) * 100);
    const prefix = "100  4.2M  100  4.2M   0:00:01  4.1M/s  ";
    ctx.fillStyle = pal.stats;
    ctx.fillText(prefix, padX, y);
    const pw = ctx.measureText(prefix).width;
    ctx.fillStyle = pal.bar;
    ctx.fillText(`[${hashes}${dots}] ${pctNum}%`, padX + pw, y);
    y += lh;
  }
  if (curlStep >= 3) {
    ctx.fillStyle = pal.prompt;
    ctx.fillText("✔", padX, y);
    ctx.fillStyle = pal.cmd;
    ctx.fillText(
      " Installed devtools v0.1.0 to ~/.local/bin/devtools",
      padX + 20,
      y,
    );
    y += lh + 10;
  }
  return y;
}

function drawHelpLines(
  ctx: CanvasRenderingContext2D,
  pal: TerminalPalette,
  helpCount: number,
  padX: number,
  startY: number,
  lh: number,
): number {
  let y = startY;
  const roleColors: Record<
    "head" | "section" | "body" | "opt" | "cmd",
    string
  > = {
    head: pal.cmd,
    section: pal.section,
    body: pal.body,
    opt: pal.optKey,
    cmd: pal.cmdKey,
  };
  for (let i = 0; i < helpCount; i++) {
    const row = CRT_HELP_LINES[i];
    if (!row) continue;
    if (row.role === "blank") {
      y += lh * 0.62;
      continue;
    }
    ctx.fillStyle = roleColors[row.role];
    ctx.fillText(row.k, padX, y);
    if (row.role === "opt" || row.role === "cmd") {
      const kw = ctx.measureText(row.k).width;
      ctx.fillStyle = pal.body;
      ctx.fillText(row.v, padX + kw, y);
    }
    y += lh;
  }
  return y;
}

/**
 * Draws the CRT terminal session onto a 2D canvas context scaled to `1536×960` logical units.
 */
export function drawTerminalToContext(
  ctx: CanvasRenderingContext2D,
  width: number,
  _height: number,
  tp: number,
  showCursor: boolean,
  pal: TerminalPalette,
): void {
  const snap = computeTerminalSnapshot(tp);
  const logicalW = 1536;
  const logicalH = 960;
  ctx.setTransform(width / logicalW, 0, 0, width / logicalW, 0, 0);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, logicalW, logicalH);

  const padX = 48;
  const prompt = "~/my-app $ ";
  const longestLine =
    "  lighthouse [options] [url]  Execute Lighthouse performance audits and query audit history";
  let fontSize = 25;
  ctx.font = `500 ${fontSize}px "Geist Mono", "JetBrains Mono", monospace`;
  const measuredLongest = ctx.measureText(longestLine).width;
  const maxLineW = logicalW - padX * 2;
  if (measuredLongest > maxLineW) {
    fontSize = Math.max(
      20,
      Math.min(26, Math.floor(fontSize * (maxLineW / measuredLongest))),
    );
    ctx.font = `500 ${fontSize}px "Geist Mono", "JetBrains Mono", monospace`;
  }
  ctx.textBaseline = "middle";
  const promptW = ctx.measureText(prompt).width;
  const curW = Math.round(fontSize * 0.54);

  function drawPromptLine(
    yPos: number,
    typedStr: string,
    showCurHere: boolean,
  ): void {
    ctx.fillStyle = pal.prompt;
    ctx.fillText(prompt, padX, yPos);
    ctx.fillStyle = pal.cmd;
    ctx.fillText(typedStr, padX + promptW, yPos);
    if (showCurHere && showCursor) {
      const tw = ctx.measureText(typedStr).width;
      ctx.fillStyle = pal.cursor;
      ctx.fillRect(
        padX + promptW + tw + 4,
        yPos - fontSize * 0.5,
        curW,
        fontSize,
      );
    }
  }

  const lh = 46;
  let y = 74;
  drawPromptLine(y, INSTALL_COMMAND.slice(0, snap.c1), tp < 0.2);
  y = drawCurlOutput(ctx, pal, snap.curlStep, snap.barPct, padX, y + lh, lh);

  if (tp >= 0.38) {
    drawPromptLine(
      y,
      "devtools --help".slice(0, snap.c2),
      tp >= 0.38 && tp < 0.54,
    );
    y += lh + 4;
  }

  y = drawHelpLines(ctx, pal, snap.helpCount, padX, y, lh);

  if (snap.donePrompt) {
    drawPromptLine(y + 10, "", true);
  }
}

function addMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  pos: readonly [number, number, number] = [0, 0, 0],
  rot: readonly [number, number, number] = [0, 0, 0],
  addEdge = false,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.rotation.set(rot[0], rot[1], rot[2]);
  if (addEdge) {
    const edges = new THREE.EdgesGeometry(geo, 26);
    mesh.add(
      new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({ color: 0x0a0a0a }),
      ),
    );
  }
  parent.add(mesh);
  return mesh;
}

function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function drawWoodPanelTex(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  ctx.fillStyle = "#2d1f15";
  ctx.fillRect(0, 0, w, h);
  const planks = 8;
  const pw = w / planks;
  for (let i = 0; i < planks; i++) {
    const x = i * pw;
    ctx.fillStyle = i % 2 === 0 ? "#332318" : "#291c12";
    ctx.fillRect(x + 2, 0, pw - 4, h);
    for (let g = 0; g < 18; g++) {
      ctx.fillStyle = `rgba(18, 10, 6, ${0.08 + ((g * 7 + i * 3) % 10) * 0.015})`;
      ctx.fillRect(x + 4 + ((g * 13) % (pw - 10)), 0, 2, h);
    }
    ctx.fillStyle = "#140d08";
    ctx.fillRect(x, 0, 3, h);
  }
}

function drawDeskOakTex(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  ctx.fillStyle = "#3f2a1a";
  ctx.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 6) {
    ctx.fillStyle =
      y % 12 === 0 ? "rgba(255,232,200,0.04)" : "rgba(15,8,4,0.11)";
    ctx.fillRect(0, y, w, 3);
  }
  const grd = ctx.createRadialGradient(
    w * 0.35,
    h * 0.65,
    20,
    w * 0.35,
    h * 0.65,
    200,
  );
  grd.addColorStop(0, "rgba(95, 68, 44, 0.26)");
  grd.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, w, h);
}

function drawSingleKey(
  ctx: CanvasRenderingContext2D,
  kx: number,
  ky: number,
  keyW: number,
  kh: number,
  isDark: boolean,
): void {
  ctx.fillStyle = isDark ? "#a39e90" : "#eee9dc";
  ctx.fillRect(kx, ky, keyW, kh);
  ctx.fillStyle = "rgba(0,0,0,0.16)";
  ctx.fillRect(kx, ky + kh - 6, keyW, 6);
}

function drawKeyRow(
  ctx: CanvasRenderingContext2D,
  x0: number,
  ky: number,
  cols: number,
  kw: number,
  kh: number,
  gap: number,
  isSpaceRow: boolean,
  accentLastCol: boolean,
): void {
  for (let c = 0; c < cols; c++) {
    if (isSpaceRow && (c === 4 || c === 5)) continue;
    const keyW = isSpaceRow && c === 3 ? kw * 3.2 + gap * 2 : kw;
    const isDark = c === 0 || (accentLastCol && c === cols - 1);
    drawSingleKey(ctx, x0 + c * (kw + gap), ky, keyW, kh, isDark);
  }
}

function drawKeyBlock(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  cols: number,
  rows: number,
  kw: number,
  kh: number,
  gap: number,
  accentLastCol: boolean,
): void {
  const spaceRow = rows - 1;
  for (let r = 0; r < rows; r++) {
    drawKeyRow(
      ctx,
      x0,
      y0 + r * (kh + gap),
      cols,
      kw,
      kh,
      gap,
      r === spaceRow && cols > 8,
      accentLastCol,
    );
  }
}

function drawKeyboardTex(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  ctx.fillStyle = "#cfc9ba";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#1c1c20";
  ctx.fillRect(24, 24, w - 48, h - 48);
  drawKeyBlock(ctx, 36, 36, 12, 1, 42, 34, 8, false);
  drawKeyBlock(ctx, 36, 92, 13, 4, 42, 46, 8, true);
  drawKeyBlock(ctx, 704, 92, 3, 2, 36, 42, 8, false);
  drawKeyBlock(ctx, 748, 224, 1, 1, 36, 42, 8, false);
  drawKeyBlock(ctx, 704, 274, 3, 1, 36, 42, 8, false);
  drawKeyBlock(ctx, 842, 92, 4, 4, 34, 46, 8, false);
}

function drawLighthousePosterTex(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  ctx.fillStyle = "#101215";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "#2b2e36";
  ctx.lineWidth = 4;
  ctx.strokeRect(16, 16, w - 32, h - 32);

  const g = ctx.createRadialGradient(w * 0.5, 182, 10, w * 0.5, 182, 185);
  g.addColorStop(0, "rgba(255, 234, 194, 0.34)");
  g.addColorStop(0.55, "rgba(253, 230, 138, 0.10)");
  g.addColorStop(1, "rgba(16, 18, 21, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(20, 20, w - 40, h - 40);

  ctx.fillStyle = "rgba(255, 234, 194, 0.18)";
  ctx.beginPath();
  ctx.moveTo(210, 152);
  ctx.lineTo(392, 74);
  ctx.lineTo(392, 224);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(210, 152);
  ctx.lineTo(28, 100);
  ctx.lineTo(28, 200);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "#eceae2";
  ctx.fillRect(184, 174, 52, 130);
  ctx.fillStyle = "#b68a3e";
  ctx.fillRect(184, 216, 52, 24);
  ctx.fillStyle = "#fff1d0";
  ctx.fillRect(192, 140, 36, 32);

  ctx.fillStyle = "#8fd16a";
  ctx.fillRect(92, 336, 52, 8);
  ctx.fillRect(154, 336, 52, 8);
  ctx.fillRect(216, 336, 52, 8);
  ctx.fillStyle = "#e2b86b";
  ctx.fillRect(278, 336, 50, 8);

  ctx.textAlign = "center";
  ctx.fillStyle = "#ededed";
  ctx.font = '700 32px "Geist", -apple-system, sans-serif';
  ctx.fillText("Lighthouse", w / 2, 396);
  ctx.fillStyle = "#f5e2bc";
  ctx.font = '600 18px "Geist Mono", monospace';
  ctx.fillText("Local Web Audits", w / 2, 434);
  ctx.fillStyle = "#8a8a94";
  ctx.font = '500 13px "Geist Mono", monospace';
  ctx.fillText("Core Web Vitals · CLI & Web UI", w / 2, 466);
}

function drawSoonFrameTex(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  ctx.fillStyle = "#101110";
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.strokeStyle = "#32302c";
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.strokeRect(24, 24, w - 48, h - 48);
  ctx.restore();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#5c5850";
  ctx.font = '600 16px "Geist Mono", monospace';
  ctx.fillText("COMING SOON", w / 2, h / 2);
}

function drawDriveFaceTex(kind: "pc" | "floppy"): TextureDrawFn {
  return (ctx, w, h) => {
    ctx.fillStyle = "#d4cfc2";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#8f8b80";
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    if (kind === "floppy") {
      for (const bx of [24, 268]) {
        ctx.fillStyle = "#beb9aa";
        ctx.fillRect(bx, 18, 220, 124);
        ctx.fillStyle = "#141416";
        ctx.fillRect(bx + 18, 68, 160, 14);
        ctx.fillStyle = "#27272a";
        ctx.fillRect(bx + 82, 54, 32, 38);
      }
      return;
    }
    for (let vx = 24; vx < 230; vx += 12) {
      ctx.fillStyle = "#27272a";
      ctx.fillRect(vx, 28, 6, 104);
    }
    for (const [color, x, y, rw, rh] of [
      ["#beb9aa", 258, 24, 150, 112],
      ["#141416", 274, 72, 114, 12],
      ["#27272a", 438, 44, 38, 68],
    ] as const) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, rw, rh);
    }
  };
}

function createRoomMaterials(createTexture: TextureFactory) {
  const woodPanelTex = createTexture(512, 512, drawWoodPanelTex, 4, 2);
  const deskOakTex = createTexture(512, 512, drawDeskOakTex, 3, 1);
  const keyboardTex = createTexture(1024, 384, drawKeyboardTex);
  const lighthousePosterTex = createTexture(420, 540, drawLighthousePosterTex);
  const soonFrameTex = createTexture(320, 420, drawSoonFrameTex);
  const glowRimWarmWhiteTex = createTexture(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const g = ctx.createRadialGradient(
      w / 2,
      h / 2,
      w * 0.24,
      w / 2,
      h / 2,
      w * 0.52,
    );
    g.addColorStop(0, "rgba(255, 242, 218, 0.24)");
    g.addColorStop(0.55, "rgba(255, 232, 194, 0.06)");
    g.addColorStop(1, "rgba(255, 232, 194, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });

  return {
    pbrCream: new THREE.MeshStandardMaterial({
      color: 0xddd7c8,
      roughness: 0.58,
      metalness: 0.04,
    }),
    pbrCreamDim: new THREE.MeshStandardMaterial({
      color: 0xc2bcad,
      roughness: 0.68,
      metalness: 0.04,
    }),
    pbrDark: new THREE.MeshStandardMaterial({
      color: 0x151416,
      roughness: 0.72,
      metalness: 0.08,
    }),
    pbrCord: new THREE.MeshStandardMaterial({
      color: 0x222328,
      roughness: 0.65,
      metalness: 0.05,
    }),
    pbrDesk: new THREE.MeshStandardMaterial({
      map: deskOakTex,
      roughness: 0.74,
      metalness: 0.04,
    }),
    pbrWall: new THREE.MeshStandardMaterial({
      map: woodPanelTex,
      roughness: 0.86,
      metalness: 0.02,
    }),
    pbrFloor: new THREE.MeshStandardMaterial({
      color: 0x100e0d,
      roughness: 0.94,
      metalness: 0,
    }),
    pbrKeyboard: new THREE.MeshStandardMaterial({
      map: keyboardTex,
      roughness: 0.52,
      metalness: 0.05,
    }),
    pbrDrivePC: new THREE.MeshStandardMaterial({
      map: createTexture(512, 160, drawDriveFaceTex("pc")),
      roughness: 0.55,
      metalness: 0.06,
    }),
    pbrDriveFloppy: new THREE.MeshStandardMaterial({
      map: createTexture(512, 160, drawDriveFaceTex("floppy")),
      roughness: 0.55,
      metalness: 0.06,
    }),
    pbrBrass: new THREE.MeshStandardMaterial({
      color: 0xc9a86a,
      roughness: 0.3,
      metalness: 0.72,
    }),
    lighthousePosterTex,
    soonFrameTex,
    glowRimWarmWhiteTex,
  };
}

type RoomMaterials = ReturnType<typeof createRoomMaterials>;

function buildCrtMonitor(
  scene: THREE.Scene,
  mats: RoomMaterials,
  createTexture: TextureFactory,
  termTex: THREE.Texture,
  dpr: number,
): THREE.ShaderMaterial {
  const crtGroup = new THREE.Group();
  scene.add(crtGroup);

  const frontGeo = new THREE.ExtrudeGeometry(roundedRectShape(3.4, 2.5, 0.22), {
    depth: 0.5,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.06,
    bevelSegments: 3,
    curveSegments: 10,
  });
  addMesh(crtGroup, frontGeo, mats.pbrCream, [0, 0.3, 0], [0, 0, 0], true);

  const backGeo = new THREE.CylinderGeometry(
    Math.SQRT1_2,
    Math.SQRT1_2 * 0.62,
    1,
    4,
    1,
  );
  backGeo.rotateY(Math.PI / 4);
  backGeo.rotateX(Math.PI / 2);
  backGeo.scale(3.05, 2.2, 1.55);
  addMesh(crtGroup, backGeo, mats.pbrCream, [0, 0.3, -0.78], [0, 0, 0], true);

  const ventPts: THREE.Vector3[] = [];
  const xF = -1.525;
  const xB = -1.525 * 0.62;
  const zF = -0.14;
  const zB = -1.42;
  for (const dy of [-0.25, -0.12, 0.01, 0.14, 0.27]) {
    const t0 = 0.16;
    const t1 = 0.84;
    ventPts.push(
      new THREE.Vector3(
        xF + (xB - xF) * t0 - 0.005,
        0.3 + dy * (1 - 0.38 * t0),
        zF + (zB - zF) * t0,
      ),
      new THREE.Vector3(
        xF + (xB - xF) * t1 - 0.005,
        0.3 + dy * (1 - 0.38 * t1),
        zF + (zB - zF) * t1,
      ),
    );
  }
  crtGroup.add(
    new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(ventPts),
      new THREE.LineBasicMaterial({ color: 0x0a0a0a }),
    ),
  );

  const innerLipGeo = new THREE.ExtrudeGeometry(
    roundedRectShape(2.9, 1.92, 0.1),
    {
      depth: 0.04,
      bevelEnabled: false,
      curveSegments: 8,
    },
  );
  addMesh(
    crtGroup,
    innerLipGeo,
    mats.pbrDark,
    [0, 0.4, 0.525],
    [0, 0, 0],
    true,
  );

  const glowRimMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(3.25, 2.24),
    new THREE.MeshBasicMaterial({
      map: mats.glowRimWarmWhiteTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.65,
    }),
  );
  glowRimMesh.position.set(0, 0.4, 0.564);
  crtGroup.add(glowRimMesh);

  const screenGeo = new THREE.PlaneGeometry(
    SCREEN_WIDTH,
    SCREEN_HEIGHT,
    32,
    20,
  );
  const sPos = screenGeo.attributes["position"];
  if (sPos) {
    for (let i = 0; i < sPos.count; i++) {
      const vx = sPos.getX(i);
      const vy = sPos.getY(i);
      sPos.setZ(
        i,
        0.055 *
          (1 - Math.pow(vx / (SCREEN_WIDTH / 2), 2)) *
          (1 - Math.pow(vy / (SCREEN_HEIGHT / 2), 2)),
      );
    }
  }
  screenGeo.computeVertexNormals();

  const screenMat = new THREE.ShaderMaterial({
    toneMapped: false,
    transparent: true,
    uniforms: {
      uMap: { value: termTex },
      uDpr: { value: dpr },
      uSize: { value: new THREE.Vector2(SCREEN_WIDTH, SCREEN_HEIGHT) },
      uRadius: { value: 0.085 },
      uUvScale: { value: 1.0 },
      uBgColor: { value: new THREE.Color(LIGHT_TERM_PAL.bg) },
      uGlassFx: { value: 1.0 },
      uIsLightTerm: { value: 1.0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uDpr;
      uniform vec2 uSize;
      uniform float uRadius;
      uniform float uUvScale;
      uniform vec3 uBgColor;
      uniform float uGlassFx;
      uniform float uIsLightTerm;
      varying vec2 vUv;
      float sdRoundedBox(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + r;
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
      }
      void main() {
        vec2 uv = vUv;
        vec2 pos = (uv - 0.5) * uSize;
        float sdf = sdRoundedBox(pos, uSize * 0.5, uRadius);
        if (sdf > 0.0) discard;
        float edgeAA = 1.0 - smoothstep(-0.008, 0.0, sdf);
        vec2 tUv = (uv - 0.5) * uUvScale + 0.5;
        float inBounds = step(0.0, tUv.x) * step(tUv.x, 1.0) * step(0.0, tUv.y) * step(tUv.y, 1.0);
        vec3 sampled = texture2D(uMap, clamp(tUv, 0.001, 0.999)).rgb;
        vec3 texCol = mix(uBgColor, sampled, inBounds);
        float scanAmt = mix(0.025, 0.014, uIsLightTerm) * uGlassFx;
        float scan = 1.0 - scanAmt * step(2.0, mod(gl_FragCoord.y / uDpr, 3.0));
        vec2 vc = (uv - 0.5) * 2.0;
        float vigAmt = mix(0.05, 0.032, uIsLightTerm) * uGlassFx;
        float vig = 1.0 - dot(vc, vc) * vigAmt;
        gl_FragColor = vec4(texCol * scan * vig, edgeAA);
        #include <colorspace_fragment>
      }
    `,
  });

  const screenMesh = new THREE.Mesh(screenGeo, screenMat);
  screenMesh.position.set(0, SCREEN_Y, SCREEN_BASE_Z);
  crtGroup.add(screenMesh);

  const slotGeo = new THREE.ExtrudeGeometry(
    roundedRectShape(0.86, 0.08, 0.03),
    {
      depth: 0.025,
      bevelEnabled: false,
      curveSegments: 6,
    },
  );
  addMesh(
    crtGroup,
    slotGeo,
    mats.pbrDark,
    [0.82, -0.72, 0.555],
    [0, 0, 0],
    true,
  );

  const ledMesh = new THREE.Mesh(
    new THREE.CircleGeometry(0.032, 16),
    new THREE.MeshBasicMaterial({ color: 0xffe4b5 }),
  );
  ledMesh.position.set(-1.35, -0.72, 0.568);
  crtGroup.add(ledMesh);

  const wmTex = createTexture(256, 48, (ctx) => {
    ctx.font = '600 28px "Geist Mono", monospace';
    ctx.fillStyle = "rgba(10, 10, 10, 0.5)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("devtools", 128, 24);
  });
  const wmMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(0.5, 0.08),
    new THREE.MeshBasicMaterial({
      map: wmTex,
      transparent: true,
      depthWrite: false,
    }),
  );
  wmMesh.position.set(-0.95, -0.72, 0.568);
  crtGroup.add(wmMesh);

  addMesh(
    crtGroup,
    new THREE.BoxGeometry(1.0, 0.22, 0.7),
    mats.pbrCreamDim,
    [0, -1.06, -0.15],
    [0, 0, 0],
    true,
  );
  const plinthGeo = new THREE.ExtrudeGeometry(
    roundedRectShape(2.2, 1.3, 0.06),
    {
      depth: 0.1,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 2,
      curveSegments: 6,
    },
  );
  plinthGeo.rotateX(Math.PI / 2);
  addMesh(
    crtGroup,
    plinthGeo,
    mats.pbrCream,
    [0, -1.17, -0.05],
    [0, 0, 0],
    true,
  );

  return screenMat;
}

function buildDeskAndPeripherals(
  scene: THREE.Scene,
  mats: RoomMaterials,
): void {
  const deskGroup = new THREE.Group();
  scene.add(deskGroup);

  addMesh(
    deskGroup,
    new THREE.BoxGeometry(16.0, 0.16, 5.4),
    mats.pbrDesk,
    [2.8, -1.37, 0.35],
  );
  addMesh(
    deskGroup,
    new THREE.BoxGeometry(1.75, 2.35, 3.8),
    mats.pbrDesk,
    [-2.7, -2.625, 0.25],
  );
  addMesh(
    deskGroup,
    new THREE.BoxGeometry(2.2, 2.35, 3.8),
    mats.pbrDesk,
    [3.9, -2.625, 0.25],
  );
  for (const dy of [-1.95, -2.65, -3.35]) {
    addMesh(deskGroup, new THREE.BoxGeometry(1.52, 0.56, 0.05), mats.pbrDesk, [
      -2.7,
      dy,
      2.16,
    ]);
    addMesh(deskGroup, new THREE.BoxGeometry(1.94, 0.56, 0.05), mats.pbrDesk, [
      3.9,
      dy,
      2.16,
    ]);
    addMesh(deskGroup, new THREE.BoxGeometry(0.36, 0.04, 0.06), mats.pbrDark, [
      -2.7,
      dy,
      2.2,
    ]);
    addMesh(deskGroup, new THREE.BoxGeometry(0.42, 0.04, 0.06), mats.pbrDark, [
      3.9,
      dy,
      2.2,
    ]);
  }

  const kbGroup = new THREE.Group();
  kbGroup.position.set(0.05, -1.22, 1.52);
  kbGroup.rotation.y = -0.04;
  scene.add(kbGroup);

  addMesh(
    kbGroup,
    new THREE.BoxGeometry(2.65, 0.13, 0.96),
    mats.pbrCream,
    [0, 0, 0],
    [0.07, 0, 0],
  );
  const keybed = new THREE.Mesh(
    new THREE.PlaneGeometry(2.5, 0.84),
    mats.pbrKeyboard,
  );
  keybed.rotation.x = -Math.PI / 2 + 0.07;
  keybed.position.set(0, 0.068, 0);
  kbGroup.add(keybed);

  const coilPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 54; i++) {
    const t = i / 54;
    const bx = -1.05 + Math.sin(t * 2.4) * 0.28;
    const bz = 1.05 - t * 0.85;
    const angle = t * Math.PI * 2 * 14;
    coilPts.push(
      new THREE.Vector3(
        bx + Math.cos(angle) * 0.032,
        -1.25 + Math.sin(angle) * 0.025,
        bz,
      ),
    );
  }
  addMesh(
    scene,
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(coilPts),
      110,
      0.014,
      6,
      false,
    ),
    mats.pbrCord,
  );

  addMesh(
    scene,
    new THREE.BoxGeometry(0.92, 0.014, 0.82),
    mats.pbrDark,
    [2.0, -1.283, 1.56],
  );
  addMesh(
    scene,
    new THREE.BoxGeometry(0.34, 0.11, 0.48),
    mats.pbrCream,
    [2.0, -1.22, 1.54],
  );
  const mouseCord = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(2.0, -1.22, 1.3),
      new THREE.Vector3(2.15, -1.26, 0.88),
      new THREE.Vector3(2.55, -1.27, 0.45),
    ]),
    20,
    0.01,
    6,
    false,
  );
  addMesh(scene, mouseCord, mats.pbrCord);

  const pcGroup = new THREE.Group();
  pcGroup.position.set(3.25, 0, -0.05);
  pcGroup.rotation.y = -0.08;
  scene.add(pcGroup);

  addMesh(
    pcGroup,
    new THREE.BoxGeometry(2.02, 0.64, 1.92),
    mats.pbrCreamDim,
    [0, -0.97, 0],
  );
  const pcFront = new THREE.Mesh(
    new THREE.PlaneGeometry(1.92, 0.56),
    mats.pbrDrivePC,
  );
  pcFront.position.set(0, -0.97, 0.964);
  pcGroup.add(pcFront);

  const pcLed = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.04, 0.02),
    new THREE.MeshBasicMaterial({ color: 0xe8b878 }),
  );
  pcLed.position.set(0.78, -0.85, 0.972);
  pcGroup.add(pcLed);

  addMesh(
    pcGroup,
    new THREE.BoxGeometry(1.88, 0.48, 1.72),
    mats.pbrCream,
    [-0.04, -0.41, 0.04],
  );
  const floppyFront = new THREE.Mesh(
    new THREE.PlaneGeometry(1.78, 0.42),
    mats.pbrDriveFloppy,
  );
  floppyFront.position.set(-0.04, -0.41, 0.905);
  pcGroup.add(floppyFront);

  const driveLed = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.035, 0.02),
    new THREE.MeshBasicMaterial({ color: 0xf5d49a }),
  );
  driveLed.position.set(0.64, -0.34, 0.912);
  pcGroup.add(driveLed);
}

function buildArchitectLamp(
  scene: THREE.Scene,
  mats: RoomMaterials,
  createTexture: TextureFactory,
) {
  const lampAnchor = new THREE.Group();
  lampAnchor.position.set(-3.25, -1.29, 0.55);
  lampAnchor.rotation.y = -0.32;
  scene.add(lampAnchor);

  const matCharcoalMetal = new THREE.MeshStandardMaterial({
    color: 0x26272c,
    roughness: 0.48,
    metalness: 0.38,
  });
  const matShadeInner = new THREE.MeshBasicMaterial({
    color: 0xffdf9e,
    side: THREE.BackSide,
  });
  const matBulb = new THREE.MeshBasicMaterial({ color: 0xfff5de });

  const coneTex = createTexture(128, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "rgba(255, 232, 192, 0.22)");
    g.addColorStop(0.65, "rgba(255, 232, 192, 0.05)");
    g.addColorStop(1, "rgba(255, 232, 192, 0.0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
  const matLightCone = new THREE.MeshBasicMaterial({
    map: coneTex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const lampArchitectGroup = new THREE.Group();
  lampAnchor.add(lampArchitectGroup);
  addMesh(
    lampArchitectGroup,
    new THREE.CylinderGeometry(0.42, 0.48, 0.14, 28),
    matCharcoalMetal,
    [0, 0.07, 0],
  );
  for (const oz of [-0.055, 0.055]) {
    addMesh(
      lampArchitectGroup,
      new THREE.BoxGeometry(0.042, 1.22, 0.042),
      matCharcoalMetal,
      [-0.2, 0.68, oz],
      [0, 0, 0.26],
    );
    addMesh(
      lampArchitectGroup,
      new THREE.BoxGeometry(0.036, 1.12, 0.036),
      matCharcoalMetal,
      [0.08, 1.66, oz],
      [0, 0, -0.78],
    );
  }
  addMesh(
    lampArchitectGroup,
    new THREE.CylinderGeometry(0.075, 0.075, 0.19, 16),
    mats.pbrBrass,
    [-0.35, 1.26, 0],
    [Math.PI / 2, 0, 0],
  );

  const archHead = new THREE.Group();
  archHead.position.set(0.5, 2.02, 0);
  archHead.rotation.z = 0.68;
  lampArchitectGroup.add(archHead);
  addMesh(
    archHead,
    new THREE.CylinderGeometry(0.18, 0.46, 0.48, 30, 1, true),
    matCharcoalMetal,
    [0, 0, 0],
  );
  addMesh(
    archHead,
    new THREE.CylinderGeometry(0.173, 0.452, 0.474, 30, 1, true),
    matShadeInner,
    [0, 0, 0],
  );
  addMesh(
    archHead,
    new THREE.CylinderGeometry(0.13, 0.18, 0.22, 22),
    matCharcoalMetal,
    [0, 0.33, 0],
  );
  addMesh(
    archHead,
    new THREE.SphereGeometry(0.135, 16, 16),
    matBulb,
    [0, -0.07, 0],
  );
  const coneMesh = addMesh(
    archHead,
    new THREE.CylinderGeometry(0.32, 0.78, 1.55, 24, 1, true),
    matLightCone,
    [0, -0.96, 0],
  );

  return { coneMesh, matLightCone, matBulb, matShadeInner };
}

function buildRoomArchitecture(scene: THREE.Scene, mats: RoomMaterials): void {
  const roomGroup = new THREE.Group();
  scene.add(roomGroup);

  addMesh(
    roomGroup,
    new THREE.PlaneGeometry(32, 14),
    mats.pbrWall,
    [2.5, 2.2, -2.15],
  );
  addMesh(
    roomGroup,
    new THREE.PlaneGeometry(14, 14),
    mats.pbrWall,
    [-4.8, 2.2, 2.5],
    [0, Math.PI / 2, 0],
  );
  addMesh(
    roomGroup,
    new THREE.PlaneGeometry(32, 14),
    mats.pbrFloor,
    [2.5, -3.8, 2.5],
    [-Math.PI / 2, 0, 0],
  );

  const soonMat = new THREE.MeshStandardMaterial({
    map: mats.soonFrameTex,
    roughness: 0.7,
  });
  const lhMat = new THREE.MeshStandardMaterial({
    map: mats.lighthousePosterTex,
    roughness: 0.6,
  });
  for (const frame of [
    { x: -0.95, mat: lhMat },
    { x: 0.65, mat: soonMat },
    { x: 2.25, mat: soonMat },
  ]) {
    addMesh(roomGroup, new THREE.BoxGeometry(1.32, 1.66, 0.06), mats.pbrDark, [
      frame.x,
      2.25,
      -2.11,
    ]);
    const art = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.54), frame.mat);
    art.position.set(frame.x, 2.25, -2.075);
    roomGroup.add(art);
  }

  addMesh(
    roomGroup,
    new THREE.BoxGeometry(0.24, 0.36, 0.04),
    mats.pbrDark,
    [3.15, 0.95, -2.12],
  );
  for (const pts of [
    [
      new THREE.Vector3(3.12, 0.95, -2.08),
      new THREE.Vector3(2.95, 0.0, -1.95),
      new THREE.Vector3(3.1, -0.9, -1.45),
    ],
    [
      new THREE.Vector3(3.19, 0.88, -2.08),
      new THREE.Vector3(3.45, -0.1, -1.85),
      new THREE.Vector3(3.6, -0.95, -1.35),
    ],
  ]) {
    addMesh(
      roomGroup,
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(pts),
        18,
        0.016,
        6,
        false,
      ),
      mats.pbrCord,
    );
  }

  addMesh(
    roomGroup,
    new THREE.BoxGeometry(2.65, 0.12, 0.85),
    mats.pbrDesk,
    [4.35, 1.95, -1.72],
  );
  const bookPalette = [
    0x6b2d2d, 0x2d4a3e, 0x3b4252, 0x7c5c36, 0x4c3f54, 0x2a2d34,
  ];
  for (let b = 0; b < 14; b++) {
    const bh = 0.62 + ((b * 17) % 5) * 0.06;
    const bw = 0.12 + (b % 3) * 0.03;
    const color = bookPalette[b % bookPalette.length] ?? 0x3b4252;
    const bMat = new THREE.MeshStandardMaterial({ color, roughness: 0.78 });
    addMesh(roomGroup, new THREE.BoxGeometry(bw, bh, 0.56), bMat, [
      3.22 + b * 0.17,
      2.01 + bh / 2,
      -1.7,
    ]);
  }

  const tallCase = new THREE.Group();
  tallCase.position.set(6.2, -0.4, -1.35);
  roomGroup.add(tallCase);
  addMesh(
    tallCase,
    new THREE.BoxGeometry(1.5, 5.4, 1.15),
    mats.pbrDesk,
    [0, 0, -0.1],
  );
  [-1.8, -0.6, 0.6, 1.8].forEach((sy, sIdx) => {
    addMesh(tallCase, new THREE.BoxGeometry(1.54, 0.1, 1.24), mats.pbrDesk, [
      0,
      sy,
      0,
    ]);
    for (let k = 0; k < 6; k++) {
      const kh = 0.58 + ((k + sIdx) % 3) * 0.1;
      const color = bookPalette[(k + sIdx) % bookPalette.length] ?? 0x3b4252;
      const bMat = new THREE.MeshStandardMaterial({ color, roughness: 0.82 });
      addMesh(tallCase, new THREE.BoxGeometry(0.14, kh, 0.65), bMat, [
        -0.52 + k * 0.18,
        sy + 0.05 + kh / 2,
        0.22,
      ]);
    }
  });
}

function buildRoomLights(scene: THREE.Scene) {
  const ambientLight = new THREE.AmbientLight(0x2b251e, 1.05);
  scene.add(ambientLight);

  const bulbKeyLight = new THREE.PointLight(0xffe9c7, 6.4, 17.0, 1.35);
  bulbKeyLight.position.set(-1.8, 2.5, 2.4);
  scene.add(bulbKeyLight);

  const crtSoftLight = new THREE.PointLight(0xfff3de, 2.0, 7.5, 1.6);
  crtSoftLight.position.set(0, 0.38, 1.25);
  scene.add(crtSoftLight);

  const pcAccentLight = new THREE.PointLight(0xffd9a0, 0.45, 5.5, 1.8);
  pcAccentLight.position.set(3.2, -0.4, 1.05);
  scene.add(pcAccentLight);

  const lampPointLight = new THREE.PointLight(0xffe6be, 4.4, 12.0, 1.45);
  lampPointLight.position.set(-2.55, 0.65, 0.85);
  scene.add(lampPointLight);

  const rimDirLight = new THREE.DirectionalLight(0xfff0d6, 0.45);
  rimDirLight.position.set(-3, 5, 4);
  scene.add(rimDirLight);

  const morningSunDirLight = new THREE.DirectionalLight(0xffebd0, 0);
  morningSunDirLight.position.set(-8, 6.5, 5.5);
  scene.add(morningSunDirLight);

  const wallFillLight = new THREE.PointLight(0x8c7d6b, 1.9, 15.0, 1.4);
  wallFillLight.position.set(4.6, 1.9, 1.9);
  scene.add(wallFillLight);

  const rightShelfLight = new THREE.PointLight(0x9c8669, 1.3, 12.0, 1.55);
  rightShelfLight.position.set(5.2, 0.8, 0.5);
  scene.add(rightShelfLight);

  return {
    ambientLight,
    bulbKeyLight,
    crtSoftLight,
    pcAccentLight,
    lampPointLight,
    rimDirLight,
    morningSunDirLight,
    wallFillLight,
    rightShelfLight,
  };
}

/**
 * Builds the procedural Three.js 3D developer desk room and CRT terminal rig.
 */
export function buildRoomScene(options: BuildRoomSceneOptions): RoomSceneRig {
  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0x0b0a08, 0.022);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(26, 16 / 9, 0.1, 80);

  const mats = createRoomMaterials(options.createTexture);
  const screenMat = buildCrtMonitor(
    scene,
    mats,
    options.createTexture,
    options.termTex,
    options.dpr,
  );
  buildDeskAndPeripherals(scene, mats);
  const lamp = buildArchitectLamp(scene, mats, options.createTexture);
  buildRoomArchitecture(scene, mats);
  const lights = buildRoomLights(scene);

  return {
    scene,
    fog,
    camera,
    screenMat,
    coneMesh: lamp.coneMesh,
    matLightCone: lamp.matLightCone,
    pbrFloor: mats.pbrFloor,
    matBulb: lamp.matBulb,
    matShadeInner: lamp.matShadeInner,
    ...lights,
  };
}

type ColorIntensityPair = readonly [color: number, intensity: number];

type LightingScalarsTuple = readonly [
  floorColor: number,
  bulbColor: number,
  shadeInnerColor: number,
  fogColor: number,
  fogDensity: number,
  clearColor: number,
  toneMappingExposure: number,
  crtSoft: number,
  pcAccent: number,
  lampPoint: number,
];

type LightingPairsTuple = readonly [
  ambient: ColorIntensityPair,
  sun: ColorIntensityPair,
  bulbKey: ColorIntensityPair,
  rimDir: ColorIntensityPair,
  wallFill: ColorIntensityPair,
  rightShelf: ColorIntensityPair,
];

interface LightingPresetTuple {
  readonly scalars: LightingScalarsTuple;
  readonly pairs: LightingPairsTuple;
}

interface LightingPreset {
  readonly floorColor: number;
  readonly bulbColor: number;
  readonly shadeInnerColor: number;
  readonly fogColor: number;
  readonly fogDensity: number;
  readonly clearColor: number;
  readonly toneMappingExposure: number;
  readonly ambient: readonly [color: number, intensity: number];
  readonly sun: readonly [color: number, intensity: number];
  readonly bulbKey: readonly [color: number, intensity: number];
  readonly crtSoft: number;
  readonly pcAccent: number;
  readonly lampPoint: number;
  readonly rimDir: readonly [color: number, intensity: number];
  readonly wallFill: readonly [color: number, intensity: number];
  readonly rightShelf: readonly [color: number, intensity: number];
}

const LIGHTING_PRESET_DATA: Record<"dark" | "light", LightingPresetTuple> = {
  dark: {
    scalars: [
      0x100e0d, 0xfff5de, 0xffdf9e, 0x0b0a08, 0.022, 0x0b0a08, 1.08, 2.0, 0.45,
      4.4,
    ],
    pairs: [
      [0x2b251e, 1.05],
      [0xffebd0, 0],
      [0xffe9c7, 6.4],
      [0xfff0d6, 0.45],
      [0x8c7d6b, 1.9],
      [0x9c8669, 1.3],
    ],
  },
  light: {
    scalars: [
      0x31241a, 0xc8c2b8, 0x3a3734, 0x3e2f21, 0.01, 0x2e2218, 1.24, 1.55, 0.35,
      0.2,
    ],
    pairs: [
      [0x9c846b, 1.7],
      [0xfff0d8, 2.6],
      [0xffe8c7, 5.6],
      [0xfff6e5, 1.25],
      [0xf0dac0, 3.5],
      [0xe6cda9, 2.8],
    ],
  },
};

function getLightingPreset(isLight: boolean): LightingPreset {
  const {
    scalars: [
      floorColor,
      bulbColor,
      shadeInnerColor,
      fogColor,
      fogDensity,
      clearColor,
      toneMappingExposure,
      crtSoft,
      pcAccent,
      lampPoint,
    ],
    pairs: [ambient, sun, bulbKey, rimDir, wallFill, rightShelf],
  } = isLight ? LIGHTING_PRESET_DATA.light : LIGHTING_PRESET_DATA.dark;
  return {
    floorColor,
    bulbColor,
    shadeInnerColor,
    fogColor,
    fogDensity,
    clearColor,
    toneMappingExposure,
    ambient,
    sun,
    bulbKey,
    crtSoft,
    pcAccent,
    lampPoint,
    rimDir,
    wallFill,
    rightShelf,
  };
}

function setLightColorAndIntensity(
  light: THREE.Light,
  pair: ColorIntensityPair,
): void {
  const [color, intensity] = pair;
  light.color.setHex(color);
  light.intensity = intensity;
}

/**
 * Applies Light Mode (warm morning sunlight, lamp off) or Dark Mode (2700K lamp on) to the room.
 */
export function applyRoomLighting(
  rig: RoomSceneRig,
  isLight: boolean,
): RoomLightingConfig {
  const pal = isLight ? LIGHT_TERM_PAL : DARK_TERM_PAL;
  const uBg = rig.screenMat.uniforms["uBgColor"];
  if (uBg && uBg.value instanceof THREE.Color) {
    uBg.value.set(pal.bg);
  }
  const uIsLight = rig.screenMat.uniforms["uIsLightTerm"];
  if (uIsLight) {
    uIsLight.value = pal.isLight ? 1.0 : 0.0;
  }

  const preset = getLightingPreset(isLight);
  rig.pbrFloor.color.setHex(preset.floorColor);
  rig.matBulb.color.setHex(preset.bulbColor);
  rig.matShadeInner.color.setHex(preset.shadeInnerColor);
  rig.fog.color.setHex(preset.fogColor);
  rig.fog.density = preset.fogDensity;

  setLightColorAndIntensity(rig.ambientLight, preset.ambient);
  setLightColorAndIntensity(rig.morningSunDirLight, preset.sun);
  setLightColorAndIntensity(rig.bulbKeyLight, preset.bulbKey);
  setLightColorAndIntensity(rig.rimDirLight, preset.rimDir);
  setLightColorAndIntensity(rig.wallFillLight, preset.wallFill);
  setLightColorAndIntensity(rig.rightShelfLight, preset.rightShelf);

  rig.crtSoftLight.intensity = preset.crtSoft;
  rig.pcAccentLight.intensity = preset.pcAccent;
  rig.lampPointLight.intensity = preset.lampPoint;

  return {
    clearColor: preset.clearColor,
    toneMappingExposure: preset.toneMappingExposure,
  };
}

/**
 * Applies computed camera pose, shader uniforms, and lamp cone state to the Three.js rig.
 */
export function applyRoomPose(rig: RoomSceneRig, state: RoomFrameState): void {
  const uUvScale = rig.screenMat.uniforms["uUvScale"];
  if (uUvScale) uUvScale.value = state.uUvScale;
  const uRadius = rig.screenMat.uniforms["uRadius"];
  if (uRadius) uRadius.value = state.uRadius;
  const uGlassFx = rig.screenMat.uniforms["uGlassFx"];
  if (uGlassFx) uGlassFx.value = state.uGlassFx;

  rig.camera.position.set(state.camPos[0], state.camPos[1], state.camPos[2]);
  rig.camera.lookAt(state.lookAt[0], state.lookAt[1], state.lookAt[2]);
  rig.coneMesh.visible = state.coneVisible;
  rig.matLightCone.opacity = state.coneOpacity;
  rig.camera.filmOffset = state.shiftNdc * 0.5 * rig.camera.getFilmWidth();
  rig.camera.updateProjectionMatrix();
  rig.camera.updateMatrixWorld();
}

function disposeMaterialAndTextures(mat: THREE.Material): void {
  if ("map" in mat && mat.map instanceof THREE.Texture) {
    mat.map.dispose();
  }
  mat.dispose();
}

/**
 * Disposes all geometries, materials, and textures owned by the procedural Three.js room scene.
 */
export function disposeRoomScene(rig: RoomSceneRig): void {
  rig.scene.traverse((obj) => {
    if ("geometry" in obj && obj.geometry instanceof THREE.BufferGeometry) {
      obj.geometry.dispose();
    }
    if ("material" in obj) {
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) {
          if (m instanceof THREE.Material) disposeMaterialAndTextures(m);
        }
      } else if (obj.material instanceof THREE.Material) {
        disposeMaterialAndTextures(obj.material);
      }
    }
  });
}
