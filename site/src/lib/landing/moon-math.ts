export interface PlanetFeature {
  readonly id: "lighthouse" | "seo" | "images";
  readonly label: string;
  readonly soon: boolean;
  readonly color: string;
  readonly lightColor: string;
  readonly slogan: string;
}

export interface OrbitPosition {
  readonly x: number;
  readonly y: number;
  readonly depth: number;
}

export interface OrbitSnapshotItem {
  readonly feat: PlanetFeature;
  readonly idx: number;
  readonly pos: OrbitPosition;
}

export interface LunarMaps {
  readonly width: number;
  readonly height: number;
  readonly albedo: Float32Array;
  readonly dhDu: Float32Array;
  readonly dhDv: Float32Array;
}

interface Basin {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly r: number;
  readonly depth: number;
}

interface Crater3D {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly r: number;
  readonly rays: boolean;
  readonly maxR2: number;
}

export const PLANET_FEATURES: readonly PlanetFeature[] = [
  {
    id: "lighthouse",
    label: "lighthouse",
    soon: false,
    color: "#8fd16a",
    lightColor: "#15803d",
    slogan: "Audit Core Web Vitals locally.",
  },
  {
    id: "seo",
    label: "seo",
    soon: true,
    color: "#e2b86b",
    lightColor: "#8f5b10",
    slogan: "Catch metadata & crawl issues early.",
  },
  {
    id: "images",
    label: "images",
    soon: true,
    color: "#b68a3e",
    lightColor: "#8f5b10",
    slogan: "Optimize & compress assets in one pass.",
  },
];

export const MOON_RIG = {
  sx: 0.62,
  sy: -0.32,
  sz: 0.72,
  bump: 2.2,
  earthDark: 0.1,
  earthLight: 0.22,
  limbPow: 0.16,
  cx: 290,
  cy: 292,
  r: 138,
  rx: 228,
  ry: 68,
  tilt: -0.2,
} as const;

function hash1(n: number): number {
  let x = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return ((x ^ (x >>> 15)) >>> 0) / 4294967295;
}

function hash3(ix: number, iy: number, iz: number): number {
  let n = (ix * 374761393 + iy * 668265263 + iz * 2147483647) ^ 0x5bf03635;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);
  const nx00 = n000 + (n100 - n000) * sx;
  const nx10 = n010 + (n110 - n010) * sx;
  const nx01 = n001 + (n101 - n001) * sx;
  const nx11 = n011 + (n111 - n011) * sx;
  const nxy0 = nx00 + (nx10 - nx00) * sy;
  const nxy1 = nx01 + (nx11 - nx01) * sy;
  return nxy0 + (nxy1 - nxy0) * sz;
}

function fbm3(x: number, y: number, z: number): number {
  return (
    noise3(x * 2.2, y * 2.2, z * 2.2) * 0.48 +
    noise3(x * 5.1, y * 5.1, z * 5.1) * 0.27 +
    noise3(x * 11.4, y * 11.4, z * 11.4) * 0.15 +
    noise3(x * 24.0, y * 24.0, z * 24.0) * 0.1
  );
}

function sphPoint(
  lonDeg: number,
  latDeg: number,
): { x: number; y: number; z: number } {
  const lo = (lonDeg * Math.PI) / 180;
  const la = (latDeg * Math.PI) / 180;
  return {
    x: Math.cos(la) * Math.sin(lo),
    y: -Math.sin(la),
    z: Math.cos(la) * Math.cos(lo),
  };
}

const MARIA_BASINS: readonly Basin[] = [
  { ...sphPoint(-38, 16), r: 0.56, depth: 0.44 },
  { ...sphPoint(-14, 34), r: 0.36, depth: 0.42 },
  { ...sphPoint(18, 28), r: 0.28, depth: 0.4 },
  { ...sphPoint(32, 9), r: 0.3, depth: 0.41 },
  { ...sphPoint(56, 17), r: 0.18, depth: 0.38 },
  { ...sphPoint(48, -6), r: 0.24, depth: 0.36 },
  { ...sphPoint(-18, -22), r: 0.28, depth: 0.35 },
  { ...sphPoint(-40, -24), r: 0.2, depth: 0.34 },
  { ...sphPoint(120, 22), r: 0.34, depth: 0.34 },
  { ...sphPoint(-140, -18), r: 0.38, depth: 0.36 },
];

function createCraters(): Crater3D[] {
  const craters: Crater3D[] = [];
  for (let i = 0; i < 85; i++) {
    const u = hash1(i * 13 + 7);
    const z = 1 - 2 * (0.08 + hash1(i * 29 + 19) * 0.84);
    const rho = Math.sqrt(Math.max(0, 1 - z * z));
    const phi = u * Math.PI * 2;
    const rad =
      i < 6
        ? 0.085 + hash1(i * 41 + 3) * 0.045
        : i < 28
          ? 0.042 + hash1(i * 53 + 11) * 0.036
          : 0.018 + hash1(i * 67 + 23) * 0.022;
    const rays = i < 3;
    const maxR = rays ? rad * 3.4 : rad * 1.32;
    craters.push({
      x: Math.cos(phi) * rho,
      y: z,
      z: Math.sin(phi) * rho,
      r: rad,
      rays,
      maxR2: maxR * maxR,
    });
  }
  return craters;
}

function applyCraterCarving(
  sx: number,
  sy: number,
  sz: number,
  craters: readonly Crater3D[],
  hInit: number,
  albInit: number,
): { h: number; alb: number } {
  let h = hInit;
  let alb = albInit;
  for (let c = 0; c < craters.length; c++) {
    const cr = craters[c];
    if (!cr) continue;
    const dx = sx - cr.x;
    const dy = sy - cr.y;
    const dz = sz - cr.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= cr.maxR2) continue;
    const nd = Math.sqrt(d2) / cr.r;
    if (nd < 1.32) {
      if (nd < 0.82) {
        const t = nd / 0.82;
        h -= (1 - t * t) * (0.2 + cr.r * 1.1);
        alb -= (1 - t) * 0.04;
      } else {
        const rim = Math.sin(((nd - 0.82) / 0.5) * Math.PI);
        h += rim * (0.11 + cr.r * 0.45);
        alb += rim * 0.1;
      }
    }
    if (cr.rays && nd >= 0.9 && nd < 3.4) {
      const ang = Math.atan2(sy - cr.y, sx - cr.x + (sz - cr.z) * 0.5);
      const ray = Math.pow(Math.max(0, Math.sin(ang * 9 + c * 2.1)), 3);
      alb += ray * (1 - (nd - 0.9) / 2.5) * 0.13;
    }
  }
  return { h, alb: Math.max(0.24, Math.min(1.0, alb)) };
}

function sampleLunarSurface(
  sx: number,
  sy: number,
  sz: number,
  craters: readonly Crater3D[],
): { h: number; alb: number } {
  const reg = fbm3(sx, sy, sz);
  const micro = noise3(sx * 48, sy * 48, sz * 48);
  const warp = (reg - 0.5) * 0.16;

  let mariaMask = 0;
  for (const b of MARIA_BASINS) {
    const dx = sx - b.x;
    const dy = sy - b.y;
    const dz = sz - b.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    const maxD = b.r + 0.08;
    if (d2 >= maxD * maxD) continue;
    const d = Math.sqrt(d2) + warp;
    if (d < b.r) {
      const t = 1 - d / b.r;
      mariaMask = Math.max(mariaMask, t * t * (3 - 2 * t) * b.depth);
    }
  }

  const h = reg * 0.28 + micro * 0.06 - mariaMask * 0.25;
  const alb =
    0.88 - mariaMask * 0.82 + (reg - 0.5) * 0.16 + (micro - 0.5) * 0.06;
  return applyCraterCarving(sx, sy, sz, craters, h, alb);
}

/**
 * Generates procedural true-3D spherical lunar albedo and slope maps.
 */
export function buildLunarMaps(width: number, height: number): LunarMaps {
  const total = width * height;
  const albedo = new Float32Array(total);
  const heightMap = new Float32Array(total);
  const dhDu = new Float32Array(total);
  const dhDv = new Float32Array(total);
  const craters = createCraters();

  for (let y = 0; y < height; y++) {
    const theta = ((y + 0.5) / height) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = -Math.cos(theta);
    for (let x = 0; x < width; x++) {
      const phi = ((x + 0.5) / width) * Math.PI * 2;
      const idx = y * width + x;
      const sample = sampleLunarSurface(
        sinT * Math.sin(phi),
        cosT,
        sinT * Math.cos(phi),
        craters,
      );
      heightMap[idx] = sample.h;
      albedo[idx] = sample.alb;
    }
  }

  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const xm = (x - 1 + width) % width;
      const xp = (x + 1) % width;
      const idx = y * width + x;
      dhDu[idx] =
        ((heightMap[y * width + xp] ?? 0) - (heightMap[y * width + xm] ?? 0)) *
        0.5;
      dhDv[idx] =
        ((heightMap[yp * width + x] ?? 0) - (heightMap[ym * width + x] ?? 0)) *
        0.5;
    }
  }

  return { width, height, albedo, dhDu, dhDv };
}

/**
 * Computes 2D projected orbit positions and front-most leader index for hero feature pills.
 */
export function computeOrbitPositions(rot: number): {
  positions: OrbitSnapshotItem[];
  leaderIndex: number;
} {
  const cosTilt = Math.cos(MOON_RIG.tilt);
  const sinTilt = Math.sin(MOON_RIG.tilt);
  const step = (Math.PI * 2) / PLANET_FEATURES.length;

  const positions = PLANET_FEATURES.map((feat, idx) => {
    const angle = rot + idx * step;
    const ox = Math.cos(angle) * MOON_RIG.rx;
    const oy = Math.sin(angle) * MOON_RIG.ry;
    return {
      feat,
      idx,
      pos: {
        x: MOON_RIG.cx + ox * cosTilt - oy * sinTilt,
        y: MOON_RIG.cy + ox * sinTilt + oy * cosTilt,
        depth: Math.sin(angle),
      },
    };
  });

  let leaderIndex = 0;
  let bestDepth = -Infinity;
  for (let i = 0; i < positions.length; i++) {
    const item = positions[i];
    if (item && item.pos.depth > bestDepth) {
      bestDepth = item.pos.depth;
      leaderIndex = i;
    }
  }

  return { positions, leaderIndex };
}

function shadeMoonPixel(
  dx: number,
  dy: number,
  radius: number,
  rot: number,
  sun: readonly [number, number, number],
  earthshine: number,
  lightMode: boolean,
  maps: LunarMaps,
): readonly [number, number, number, number] {
  const dist = Math.hypot(dx, dy);
  if (dist > radius + 1.0) {
    return [0, 0, 0, 0];
  }
  const edgeAlpha =
    dist > radius - 1.0 ? Math.max(0, Math.min(1, radius + 0.5 - dist)) : 1;
  const nx = Math.max(-1, Math.min(1, dx / radius));
  const ny = Math.max(-1, Math.min(1, dy / radius));
  const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));

  const cosT = Math.cos(0.12);
  const sinT = Math.sin(0.12);
  const ty = ny * cosT - nz * sinT;
  const tz = ny * sinT + nz * cosT;
  const rawU = (Math.atan2(nx, tz) + rot) / (Math.PI * 2);
  const u = rawU - Math.floor(rawU);
  const v = Math.max(
    0.002,
    Math.min(0.998, Math.acos(Math.max(-1, Math.min(1, -ty))) / Math.PI),
  );

  const mx = Math.min(maps.width - 1, Math.floor(u * maps.width));
  const my = Math.min(maps.height - 1, Math.floor(v * maps.height));
  const mIdx = my * maps.width + mx;

  const alb = maps.albedo[mIdx] ?? 0.5;
  const dhdu = (maps.dhDu[mIdx] ?? 0) * MOON_RIG.bump;
  const dhdv = (maps.dhDv[mIdx] ?? 0) * MOON_RIG.bump;

  const pnx = nx - dhdu * nz;
  const pny = ny - dhdv;
  const pnz = nz + dhdu * nx;
  const plen = Math.hypot(pnx, pny, pnz) || 1;

  const ndotl = Math.max(
    0,
    (pnx * sun[0] + pny * sun[1] + pnz * sun[2]) / plen,
  );
  const limb = Math.pow(Math.max(0.08, nz), MOON_RIG.limbPow);
  const lit = (earthshine + Math.pow(ndotl, 0.85) * (1 - earthshine)) * limb;
  const lum = alb * lit;

  if (lightMode) {
    return [
      Math.min(255, 62 + lum * 190),
      Math.min(255, 58 + lum * 188),
      Math.min(255, 54 + lum * 184),
      Math.trunc(edgeAlpha * 255),
    ];
  }
  return [
    Math.min(255, 18 + lum * 232),
    Math.min(255, 18 + lum * 228),
    Math.min(255, 22 + lum * 212),
    Math.trunc(edgeAlpha * 255),
  ];
}

/**
 * Renders the gibbous moon sphere into an RGBA pixel buffer using unit-sphere shading.
 */
export function renderMoonPixels(
  data: Uint8ClampedArray,
  bufSize: number,
  radius: number,
  rot: number,
  lightMode: boolean,
  maps: LunarMaps,
): void {
  const slen = Math.hypot(MOON_RIG.sx, MOON_RIG.sy, MOON_RIG.sz);
  const sun: readonly [number, number, number] = [
    MOON_RIG.sx / slen,
    MOON_RIG.sy / slen,
    MOON_RIG.sz / slen,
  ];
  const earthshine = lightMode ? MOON_RIG.earthLight : MOON_RIG.earthDark;
  const half = bufSize * 0.5;

  for (let py = 0; py < bufSize; py++) {
    const dy = py + 0.5 - half;
    for (let px = 0; px < bufSize; px++) {
      const idx4 = (py * bufSize + px) * 4;
      const [r, g, b, a] = shadeMoonPixel(
        px + 0.5 - half,
        dy,
        radius,
        rot,
        sun,
        earthshine,
        lightMode,
        maps,
      );
      if (a === 0) {
        data[idx4 + 3] = 0;
        continue;
      }
      data[idx4] = r;
      data[idx4 + 1] = g;
      data[idx4 + 2] = b;
      data[idx4 + 3] = a;
    }
  }
}
