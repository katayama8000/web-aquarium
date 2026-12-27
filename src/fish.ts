import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type P2 = [number, number];
type RGB = [number, number, number];

/** Side-view description of a fish. s runs 0 (nose) → 1 (tail tip); lengths are in body lengths. */
export interface FishShape {
  /** [s, top, bottom, half width] */
  profile: [number, number, number, number][];
  fins: { base: P2[]; tip: P2[] }[];
  pectoral: { at: P2; length: number; width: number };
  eye: { at: P2; r: number; iris: RGB };
  finColor: RGB;
  /** v: 1 back … -1 belly */
  paint: (s: number, v: number, n: number) => RGB;
  segments: [number, number];
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const mixc = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const step = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function sampleProfile(p: FishShape['profile'], s: number): [number, number, number] {
  let i = 0;
  while (i < p.length - 2 && s > p[i + 1][0]) i++;
  const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
  const h = c[0] - b[0], t = Math.min(1, Math.max(0, (s - b[0]) / h));
  const out = [1, 2, 3].map((k) => {
    const m0 = i === 0 ? ((c[k] - b[k]) / h) * 1.6 : (c[k] - a[k]) / (c[0] - a[0]);
    const m1 = d === c ? 0 : (d[k] - b[k]) / (d[0] - b[0]);
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * c[k] + (t3 - t2) * h * m1;
  });
  return out as [number, number, number];
}

function alongLine(pts: P2[], t: number): P2 {
  const f = t * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(f));
  return [lerp(pts[i][0], pts[i + 1][0], f - i), lerp(pts[i][1], pts[i + 1][1], f - i)];
}

export function grid(cols: number, rows: number, at: (u: number, v: number) => { p: number[]; uv: P2 }) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= cols; i++)
    for (let j = 0; j <= rows; j++) {
      const q = at(i / cols, j / rows);
      pos.push(...q.p);
      uv.push(...q.uv);
      if (i < cols && j < rows) {
        const a = i * (rows + 1) + j, b = a + rows + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createFish(shape: FishShape) {
  const { profile, segments } = shape;
  const bodyEnd = profile[profile.length - 1][0];
  let extent = 0;
  for (const p of profile) extent = Math.max(extent, p[1], -p[2]);
  for (const f of shape.fins) for (const p of f.tip) extent = Math.max(extent, Math.abs(p[1]));
  extent *= 1.12;
  const uvOf = (s: number, y: number): P2 => [s, y / (2 * extent) + 0.5];

  const body = grid(segments[0], segments[1], (u, v) => {
    const s = Math.pow(u, 1.5) * bodyEnd;
    const [top, bottom, w] = sampleProfile(profile, s);
    const a = v * Math.PI * 2, c = Math.cos(a), n = Math.sin(a);
    const y = (top + bottom) / 2 + ((top - bottom) / 2) * c;
    return { p: [Math.sign(n) * Math.pow(Math.abs(n), 0.85) * w, y, 0.5 - s], uv: uvOf(s, y) };
  });
  // close the normal seam along the back
  {
    const n = body.getAttribute('normal'), r = segments[1];
    for (let i = 0; i <= segments[0]; i++) for (const j of [0, r]) {
      const k = i * (r + 1) + j;
      const v = new THREE.Vector3(0, n.getY(k), n.getZ(k)).normalize();
      n.setXYZ(k, v.x, v.y, v.z);
    }
  }

  const parts = [body];
  for (const fin of shape.fins)
    parts.push(grid(14, 4, (u, v) => {
      const a = alongLine(fin.base, u), b = alongLine(fin.tip, u);
      const s = lerp(a[0], b[0], v), y = lerp(a[1], b[1], v);
      return { p: [Math.sin(u * 40) * 0.0015 * v, y, 0.5 - s], uv: uvOf(s, y) };
    }));
  const pec = shape.pectoral;
  const pw = sampleProfile(profile, pec.at[0])[2];
  for (const side of [-1, 1])
    parts.push(grid(6, 4, (u, v) => {
      const l = v * pec.length * (0.55 + 0.45 * Math.sin(u * Math.PI * 0.8 + 0.5));
      const spread = (u - 0.5) * pec.width * (0.45 + 0.75 * v);
      return {
        p: [side * (pw * 0.92 + l * 0.5), pec.at[1] + spread - l * 0.35, 0.5 - pec.at[0] - l * 0.8],
        uv: [0.02 + u * 0.05, 0.02 + v * 0.05],
      };
    }));
  const geometry = mergeGeometries(parts)!;

  // --- texture: painted per pixel in side projection ---
  const W = 768, H = 384;
  const canvas = document.createElement('canvas'), bumpCanvas = document.createElement('canvas');
  canvas.width = bumpCanvas.width = W;
  canvas.height = bumpCanvas.height = H;
  const ctx = canvas.getContext('2d')!, bctx = bumpCanvas.getContext('2d')!;
  const img = ctx.createImageData(W, H), bmp = bctx.createImageData(W, H);
  for (let px = 0; px < W; px++) {
    const s = px / W;
    const inS = s <= bodyEnd;
    const [top, bottom] = inS ? sampleProfile(profile, s) : [0, 0];
    for (let py = 0; py < H; py++) {
      const y = (0.5 - py / H) * 2 * extent;
      const noise = Math.sin(px * 12.9898 + py * 78.233) * 43758.5453;
      const n = noise - Math.floor(noise);
      let c: RGB, bump = 128;
      if (inS && y < top + 0.004 && y > bottom - 0.004) {
        const v = ((y - bottom) / (top - bottom || 1)) * 2 - 1;
        c = shape.paint(s, v, n);
        // overlapping scales, fading out on the head
        const k = 96, row = Math.floor(y * k * 1.25), sx = s * k + (row & 1) * 0.5;
        const dx = sx - Math.floor(sx) - 0.5, dy = y * k * 1.25 - row - 0.5;
        const scale = step(0.62, 0.3, Math.hypot(dx + 0.25, dy));
        const onBody = step(0.2, 0.27, s);
        const shade = 1 - onBody * 0.13 * (1 - scale) + (n - 0.5) * 0.05;
        c = [c[0] * shade, c[1] * shade, c[2] * shade];
        bump = 128 + onBody * scale * 45;
        // gill cover, mouth
        const g = s - (0.215 + 0.035 * Math.sqrt(Math.max(0, 1 - v * v)));
        const gill = Math.exp(-((g / 0.004) ** 2)) * step(0.75, 0.4, Math.abs(v));
        const my = lerp(bottom, top, 0.42) - (y + s * 0.25);
        const mouth = Math.exp(-((my / 0.004) ** 2)) * step(0.06, 0.045, s);
        const dark = 1 - 0.38 * Math.max(gill, mouth);
        c = [c[0] * dark, c[1] * dark, c[2] * dark];
        bump -= 80 * gill;
      } else {
        const a = s > bodyEnd - 0.03 ? Math.atan2(y, s - bodyEnd + 0.06) * 74 : (s + y * 0.55) * 420;
        const ray = 0.88 + 0.1 * Math.sin(a) + (n - 0.5) * 0.06;
        c = [shape.finColor[0] * ray, shape.finColor[1] * ray, shape.finColor[2] * ray];
        bump = 90 + ray * 80;
      }
      const e = Math.hypot(s - shape.eye.at[0], y - shape.eye.at[1]) / shape.eye.r;
      if (e < 1.15) {
        const eye: RGB = e < 0.66 ? [4, 5, 7] : e < 0.97 ? mixc([30, 32, 32], shape.eye.iris, 0.55 * step(0.66, 0.8, e)) : [26, 28, 32];
        c = mixc(eye, c, step(1, 1.15, e));
        if (Math.hypot(s - shape.eye.at[0] + shape.eye.r * 0.2, y - shape.eye.at[1] - shape.eye.r * 0.25) < shape.eye.r * 0.16) c = [235, 245, 250];
        bump = 200;
      }
      const o = (py * W + px) * 4;
      img.data.set([c[0], c[1], c[2], 255], o);
      bmp.data.set([bump, bump, bump, 255], o);
    }
  }
  ctx.putImageData(img, 0, 0);
  bctx.putImageData(bmp, 0, 0);
  const map = new THREE.CanvasTexture(canvas), bumpMap = new THREE.CanvasTexture(bumpCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = bumpMap.anisotropy = 8;
  return { geometry, map, bumpMap };
}

// ---------------------------------------------------------------- species

export const SARDINE: FishShape = {
  segments: [14, 10],
  profile: [[0, 0, -0.004, 0.002], [0.08, 0.042, -0.042, 0.028], [0.25, 0.078, -0.085, 0.048], [0.42, 0.082, -0.092, 0.05], [0.62, 0.055, -0.06, 0.034], [0.8, 0.02, -0.022, 0.01], [0.84, 0.02, -0.02, 0.004]],
  fins: [
    { base: [[0.82, 0.018], [0.82, -0.018]], tip: [[1, 0.115], [0.93, 0.04], [0.885, 0], [0.93, -0.04], [1, -0.115]] },
    { base: [[0.4, 0.075], [0.52, 0.066]], tip: [[0.45, 0.14], [0.55, 0.078]] },
    { base: [[0.64, -0.052], [0.77, -0.025]], tip: [[0.67, -0.078], [0.79, -0.036]] },
  ],
  pectoral: { at: [0.24, -0.045], length: 0.1, width: 0.035 },
  eye: { at: [0.075, 0.012], r: 0.02, iris: [205, 205, 190] },
  finColor: [120, 135, 140],
  paint: (s, v, n) => {
    let c = mixc([222, 232, 236], [38, 74, 96], step(0.25, 0.62, v));
    c = mixc(c, [240, 244, 244], step(-0.1, -0.7, v));
    const dot = Math.exp(-((((s * 17) % 1) - 0.5) ** 2) * 22 - ((v - 0.28) / 0.13) ** 2) * step(0.24, 0.28, s) * step(0.75, 0.65, s);
    return mixc(c, [28, 44, 58], dot * 0.8 + n * 0.04);
  },
};

export const FUSILIER: FishShape = {
  segments: [22, 14],
  profile: [[0, 0, -0.005, 0.003], [0.07, 0.055, -0.05, 0.035], [0.24, 0.12, -0.115, 0.062], [0.42, 0.13, -0.13, 0.066], [0.62, 0.085, -0.09, 0.045], [0.78, 0.032, -0.034, 0.015], [0.83, 0.032, -0.032, 0.005]],
  fins: [
    { base: [[0.81, 0.03], [0.81, -0.03]], tip: [[1, 0.19], [0.92, 0.07], [0.875, 0], [0.92, -0.07], [1, -0.19]] },
    { base: [[0.28, 0.122], [0.74, 0.042]], tip: [[0.33, 0.185], [0.5, 0.165], [0.76, 0.07]] },
    { base: [[0.56, -0.1], [0.74, -0.042]], tip: [[0.61, -0.155], [0.77, -0.065]] },
    { base: [[0.3, -0.12], [0.36, -0.125]], tip: [[0.38, -0.185], [0.42, -0.16]] },
  ],
  pectoral: { at: [0.26, -0.03], length: 0.16, width: 0.05 },
  eye: { at: [0.095, 0.02], r: 0.026, iris: [190, 200, 205] },
  finColor: [206, 176, 62],
  paint: (s, v) => {
    let c = mixc([150, 196, 214], [34, 98, 158], step(-0.3, 0.6, v));
    c = mixc(c, [226, 226, 224], step(-0.2, -0.8, v));
    return mixc(c, [222, 184, 44], step(0.32, 0.62, s + v * 0.26) * step(-0.55, 0.0, v + s * 0.5));
  },
};

export const TREVALLY: FishShape = {
  segments: [28, 18],
  profile: [[0, -0.02, -0.03, 0.004], [0.05, 0.06, -0.07, 0.035], [0.18, 0.15, -0.125, 0.066], [0.36, 0.17, -0.15, 0.072], [0.58, 0.115, -0.11, 0.05], [0.76, 0.03, -0.03, 0.018], [0.82, 0.024, -0.024, 0.007]],
  fins: [
    { base: [[0.8, 0.022], [0.8, -0.022]], tip: [[1, 0.215], [0.9, 0.085], [0.855, 0], [0.9, -0.085], [1, -0.215]] },
    { base: [[0.42, 0.158], [0.75, 0.034]], tip: [[0.53, 0.275], [0.55, 0.175], [0.66, 0.1], [0.77, 0.05]] },
    { base: [[0.46, -0.14], [0.75, -0.034]], tip: [[0.56, -0.25], [0.57, -0.16], [0.67, -0.095], [0.77, -0.05]] },
    { base: [[0.24, 0.158], [0.36, 0.168]], tip: [[0.3, 0.205], [0.39, 0.185]] },
  ],
  pectoral: { at: [0.25, -0.03], length: 0.26, width: 0.05 },
  eye: { at: [0.095, 0.03], r: 0.024, iris: [196, 180, 120] },
  finColor: [66, 74, 78],
  paint: (s, v, n) => {
    let c = mixc([196, 206, 208], [62, 82, 92], step(0.0, 0.9, v));
    c = mixc(c, [226, 230, 228], step(-0.2, -0.8, v));
    const scute = Math.exp(-((v / 0.09) ** 2)) * step(0.55, 0.66, s);
    return mixc(c, [48, 56, 60], scute * 0.6 + (n > 0.985 && s > 0.25 ? 0.35 : 0));
  },
};

const DISC: Pick<FishShape, 'profile' | 'fins' | 'pectoral' | 'segments'> = {
  segments: [26, 16],
  profile: [[0, 0.0, -0.02, 0.003], [0.07, 0.055, -0.06, 0.026], [0.2, 0.2, -0.17, 0.05], [0.4, 0.27, -0.25, 0.062], [0.62, 0.2, -0.19, 0.045], [0.78, 0.055, -0.055, 0.016], [0.84, 0.045, -0.045, 0.006]],
  fins: [
    { base: [[0.82, 0.045], [0.82, -0.045]], tip: [[1, 0.15], [0.965, 0.07], [0.955, 0], [0.965, -0.07], [1, -0.15]] },
    { base: [[0.22, 0.2], [0.42, 0.262], [0.78, 0.055]], tip: [[0.27, 0.3], [0.55, 0.38], [0.84, 0.13]] },
    { base: [[0.36, -0.235], [0.55, -0.215], [0.78, -0.055]], tip: [[0.42, -0.32], [0.62, -0.35], [0.84, -0.13]] },
  ],
  pectoral: { at: [0.27, -0.02], length: 0.17, width: 0.08 },
};

export const TANG: FishShape = {
  ...DISC,
  eye: { at: [0.135, 0.07], r: 0.022, iris: [70, 60, 30] },
  finColor: [226, 178, 22],
  paint: (_s, v) => mixc([238, 194, 34], [214, 160, 16], step(0, 1, Math.abs(v))),
};

export const BANNER: FishShape = {
  ...DISC,
  fins: [
    DISC.fins[0],
    { base: [[0.3, 0.24], [0.42, 0.262], [0.78, 0.055]], tip: [[0.85, 0.62], [0.5, 0.35], [0.7, 0.3], [0.84, 0.13]] },
    DISC.fins[2],
  ],
  eye: { at: [0.13, 0.06], r: 0.022, iris: [24, 22, 20] },
  finColor: [216, 190, 72],
  paint: (s, v) => {
    const q = s - v * 0.07;
    const band = step(0.25, 0.265, q) * step(0.4, 0.385, q) + step(0.54, 0.555, q) * step(0.72, 0.705, q) + step(0.11, 0.12, s) * step(0.155, 0.145, s) * step(-0.1, 0.1, v);
    return mixc([232, 234, 228], [20, 20, 24], Math.min(1, band));
  },
};
