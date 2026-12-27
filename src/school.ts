import * as THREE from 'three';
import { TANK, rng, sandHeight } from './tank';
import { submerge } from './water';

export interface Obstacle { x: number; y: number; z: number; r: number }
export interface Threat { p: THREE.Vector3; r: number }

export interface SchoolOptions {
  count: number;
  length: number;
  /** relative size variation */
  vary?: number;
  /** cruising speed, m/s */
  speed: number;
  /** maximum turn rate, rad/s */
  turn: number;
  /** where individual i would like to be at time t */
  goal: (t: number, i: number, out: THREE.Vector3) => void;
  goalWeight: number;
  /** distance from the goal at which it is ignored */
  goalRadius: number;
  /** direction in which the school circles its goal */
  swirl?: number;
  flock?: { range: number; separate: number; align: number; cohere: number };
  /** tail beat: sideways amplitude and distance travelled per beat, in body lengths */
  amp: number;
  stride: number;
  /** body wave: waves per body length, amount of head movement */
  wave?: [number, number];
  /** how far above the sand it stays */
  clearance?: number;
  style?: 'fish' | 'manta';
  /** probability-like factor for pausing the tail beat and gliding */
  glide?: number;
}

const FISH_DEFORM = (k: number, head: number) => /* glsl */ `
attribute vec4 aSwim; // phase, amplitude, bend, –
vec3 deform(vec3 p) {
  float s = .5 - p.z;
  float env = ${head.toFixed(3)} + ${(1 - head).toFixed(3)} * s * s;
  p.x += aSwim.y * env * sin(${(k * Math.PI * 2).toFixed(3)} * s - aSwim.x);
  p.x += aSwim.z * .5 * p.z * p.z; // the body follows the curve it swims
  return p;
}`;
const MANTA_DEFORM = /* glsl */ `
attribute vec4 aSwim;
vec3 deform(vec3 p) {
  float w = abs(p.x) * 2.;
  float f = w * w * (.55 + .45 * w);
  p.y += f * (aSwim.y * sin(aSwim.x - w * 1.35 + p.z * 2.2) - .06);
  p.x *= 1. - .10 * f * abs(aSwim.y) * 4. * (.5 + .5 * sin(aSwim.x - .4));
  float tail = max(-p.z - .22, 0.);
  p.x += tail * tail * aSwim.z * 2.;
  p.y += tail * .25 * sin(aSwim.x - 2.);
  return p;
}`;

const CELL = 1;
const GX = TANK.x * 2, GY = 13, GZ = -TANK.back;
const head = new Int32Array(GX * GY * GZ);

export class School {
  readonly mesh: THREE.InstancedMesh;
  readonly pos: Float32Array;
  readonly dir: Float32Array;
  private speed: Float32Array;
  private size: Float32Array;
  private bank: Float32Array;
  private seed: Float32Array;
  private next: Int32Array;
  private swim: THREE.InstancedBufferAttribute;

  constructor(
    geometry: THREE.BufferGeometry,
    material: THREE.MeshStandardMaterial,
    readonly opt: SchoolOptions,
    color?: string,
    seed = 1,
  ) {
    const n = opt.count, r = rng(seed * 977);
    const wave = opt.wave ?? [0.95, 0.18];
    const deform = opt.style === 'manta' ? MANTA_DEFORM : FISH_DEFORM(wave[0], wave[1]);
    const g = geometry.clone();
    this.swim = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aSwim', this.swim);
    this.mesh = new THREE.InstancedMesh(g, submerge(material, { deform, color }), n);
    this.mesh.customDepthMaterial = submerge(new THREE.MeshDepthMaterial(), { deform });
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;

    this.pos = new Float32Array(n * 3);
    this.dir = new Float32Array(n * 3);
    this.speed = new Float32Array(n).fill(opt.speed);
    this.size = new Float32Array(n);
    this.bank = new Float32Array(n);
    this.seed = new Float32Array(n);
    this.next = new Int32Array(n);
    const v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      opt.goal(0, i, v);
      const s = opt.flock ? Math.min(2.6, opt.goalRadius) : 0.4;
      this.pos.set([v.x + (r() - 0.5) * 2 * s, v.y + (r() - 0.5) * s, v.z + (r() - 0.5) * 2 * s], i * 3);
      const a = r() * Math.PI * 2;
      this.dir.set([Math.cos(a), 0, Math.sin(a)], i * 3);
      this.size[i] = opt.length * (1 + (r() - 0.5) * 2 * (opt.vary ?? 0.15));
      this.seed[i] = r();
      this.swim.setX(i, r() * 6.28);
    }
  }

  private buildGrid() {
    head.fill(-1);
    for (let i = 0; i < this.opt.count; i++) {
      const c = this.cell(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
      this.next[i] = head[c];
      head[c] = i;
    }
  }
  private cell(x: number, y: number, z: number) {
    const cx = Math.min(GX - 1, Math.max(0, Math.floor((x + TANK.x) / CELL)));
    const cy = Math.min(GY - 1, Math.max(0, Math.floor((y + 1) / CELL)));
    const cz = Math.min(GZ - 1, Math.max(0, Math.floor((z - TANK.back) / CELL)));
    return (cy * GZ + cz) * GX + cx;
  }

  update(t: number, dt: number, obstacles: Obstacle[], threats: Threat[]) {
    const { pos, dir, opt } = this;
    const f = opt.flock;
    if (f) this.buildGrid();
    const goal = V[0], z = V[1], x = V[2], y = V[3], up = V[4];
    const margin = 0.5 + opt.length * 0.9;

    for (let i = 0; i < opt.count; i++) {
      const o = i * 3, L = this.size[i], sd = this.seed[i];
      const px = pos[o], py = pos[o + 1], pz = pos[o + 2];
      const dx = dir[o], dy = dir[o + 1], dz = dir[o + 2];
      let fx = dx, fy = dy * 0.6, fz = dz;
      let hurry = 0;

      // goal, with a swirl around it so that schools mill instead of piling up
      opt.goal(t, i, goal);
      const gx = goal.x - px, gy = goal.y - py, gz = goal.z - pz;
      const gd = Math.hypot(gx, gy * 1.4, gz) || 1;
      const pull = opt.goalWeight * Math.min(2.5, Math.max(0, gd / opt.goalRadius - (f ? 0.35 : 0)));
      fx += (gx / gd) * pull; fy += (gy / gd) * pull; fz += (gz / gd) * pull;
      if (opt.swirl) { fx += (-gz / gd) * opt.swirl; fz += (gx / gd) * opt.swirl; }

      if (f) {
        let n = 0, ax = 0, ay = 0, az = 0, cx = 0, cy = 0, cz = 0;
        const R = f.range, sep = L * f.separate;
        scan: for (let kx = -1; kx <= 1; kx++) for (let ky = -1; ky <= 1; ky++) for (let kz = -1; kz <= 1; kz++) {
          // the starting cell varies per fish, so the neighbour limit is not biased to one side
          const m = i & 1 ? 1 : -1;
          const X = px + kx * m * R, Y = py + ky * m * R, Z = pz + kz * m * R;
          if (Math.abs(X) >= TANK.x || Z >= 0 || Z <= TANK.back || Y <= -1 || Y >= GY - 1) continue;
          for (let j = head[this.cell(X, Y, Z)]; j >= 0; j = this.next[j]) {
            if (j === i) continue;
            const q = j * 3, ex = pos[q] - px, ey = pos[q + 1] - py, ez = pos[q + 2] - pz;
            const d2 = ex * ex + ey * ey + ez * ez;
            if (d2 > R * R || d2 < 1e-8) continue;
            const d = Math.sqrt(d2);
            ax += dir[q]; ay += dir[q + 1]; az += dir[q + 2];
            cx += ex; cy += ey; cz += ez;
            if (d < sep) {
              const w = (1.6 * (sep - d)) / sep / d;
              fx -= ex * w; fy -= ey * w; fz -= ez * w;
            }
            if (++n >= 22) break scan;
          }
        }
        if (n) {
          fx += (ax / n) * f.align + (cx / n / R) * f.cohere;
          fy += (ay / n) * f.align + (cy / n / R) * f.cohere;
          fz += (az / n) * f.align + (cz / n / R) * f.cohere;
        }
      }

      // a little individual will
      const w = 0.22;
      fx += w * Math.sin(t * (0.5 + sd * 0.5) + sd * 40);
      fy += w * 0.5 * Math.sin(t * (0.4 + sd * 0.4) + sd * 90);
      fz += w * Math.cos(t * (0.45 + sd * 0.5) + sd * 60);

      // glass, walls, surface, sand
      const wall = (d: number) => (d < margin ? ((margin - d) / margin) ** 2 * 5 : 0);
      fx += wall(px + TANK.x - 0.6) - wall(TANK.x - 0.6 - px);
      fz += wall(pz - TANK.back - 1.8) - wall(-0.35 - pz);
      fy += wall(py - sandHeight(px, pz) - (opt.clearance ?? 0.3)) - wall(TANK.surface - 0.4 - py);
      for (const b of obstacles) {
        const ex = px - b.x, ey = py - b.y, ez = pz - b.z, d = Math.hypot(ex, ey, ez), reach = b.r + margin;
        if (d < reach) {
          const k = (((reach - d) / margin) ** 2 * 3) / (d || 1);
          fx += ex * k; fy += ey * k * 1.2; fz += ez * k;
        }
      }
      for (const b of threats) {
        const ex = px - b.p.x, ey = py - b.p.y, ez = pz - b.p.z, d = Math.hypot(ex, ey, ez);
        if (d < b.r && d > 1e-4) {
          const k = ((1 - d / b.r) * 7) / d;
          fx += ex * k; fy += ey * k; fz += ez * k;
          hurry = Math.max(hurry, 1 - d / b.r);
        }
      }

      // steer: turn towards the wanted direction, but never faster than the body allows
      const flat = Math.hypot(fx, fz) || 1e-5;
      fy = Math.max(-flat * 0.6, Math.min(flat * 0.6, fy));
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl; fy /= fl; fz /= fl;
      const cos = Math.max(-1, Math.min(1, fx * dx + fy * dy + fz * dz));
      const angle = Math.acos(cos);
      const limit = opt.turn * (1 + hurry * 2.5) * dt;
      const ease = Math.min(1, limit / Math.max(angle, 1e-5), dt * opt.turn * 2.2 * (1 + hurry * 2));
      let nx = dx + (fx - dx) * ease, ny = dy + (fy - dy) * ease, nz = dz + (fz - dz) * ease;
      if (cos < -0.95) { nx += dz * ease; nz -= dx * ease; }
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      const yaw = (dz * nx - dx * nz) / Math.max(dt, 1e-4); // > 0 turns towards local +x

      const beat = opt.glide ? step(Math.sin(t * (0.35 + sd * 0.25) + sd * 50) + 1 - opt.glide) : 1;
      const want = opt.speed * (0.85 + sd * 0.3) * (0.82 + 0.25 * beat) * (1 + hurry * 1.9);
      this.speed[i] += (want - this.speed[i]) * Math.min(1, dt * (hurry > 0.1 ? 5 : 1.2));
      const v = this.speed[i];
      pos[o] = Math.max(-TANK.x + 0.3, Math.min(TANK.x - 0.3, px + nx * v * dt));
      pos[o + 1] = Math.max(sandHeight(px, pz) + 0.1, Math.min(TANK.surface - 0.15, py + ny * v * dt));
      pos[o + 2] = Math.max(TANK.back + 0.4, Math.min(-0.15 - L * 0.1, pz + nz * v * dt));
      dir[o] = nx; dir[o + 1] = ny; dir[o + 2] = nz;

      const bendWant = Math.max(-1.1, Math.min(1.1, (yaw * L) / Math.max(v, 0.05)));
      const a = this.swim.array as Float32Array, q = i * 4;
      a[q] = (a[q] + ((Math.PI * 2 * v) / (opt.stride * L)) * dt * (0.35 + 0.65 * beat)) % (Math.PI * 200);
      const amp = opt.amp * (0.3 + 0.7 * beat) * (1 + hurry * 0.5 + Math.min(0.4, Math.abs(bendWant) * 0.4));
      a[q + 1] += (amp - a[q + 1]) * Math.min(1, dt * 4);
      a[q + 2] += (bendWant - a[q + 2]) * Math.min(1, dt * 4);

      const bankWant = Math.max(-0.75, Math.min(0.75, yaw * (opt.style === 'manta' ? 1.6 : 0.45)));
      this.bank[i] += (bankWant - this.bank[i]) * Math.min(1, dt * 3);
      z.set(nx, ny, nz);
      x.crossVectors(UP, z).normalize();
      up.crossVectors(z, x);
      const cb = Math.cos(this.bank[i]), sb = Math.sin(this.bank[i]);
      y.copy(up).multiplyScalar(cb).addScaledVector(x, sb);
      x.crossVectors(y, z);
      M.makeBasis(x, y, z).scale(S.setScalar(L)).setPosition(pos[o], pos[o + 1], pos[o + 2]);
      this.mesh.setMatrixAt(i, M);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.swim.needsUpdate = true;
  }

  position(i: number, out: THREE.Vector3) { return out.fromArray(this.pos, i * 3); }
  heading(i: number, out: THREE.Vector3) { return out.fromArray(this.dir, i * 3); }
}

const step = (x: number) => { const t = Math.min(1, Math.max(0, x * 1.5)); return t * t * (3 - 2 * t); };
const V = Array.from({ length: 5 }, () => new THREE.Vector3());
const UP = new THREE.Vector3(0, 1, 0);
const S = new THREE.Vector3();
const M = new THREE.Matrix4();
