import * as THREE from 'three';
import type { SimSchool, Simulation, Sphere } from './sim';
import { rng } from './tank';
import { submerge } from './water';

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
  style?: 'fish' | 'manta' | 'whale';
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
/** Whales beat their flukes up and down instead of sideways. */
const WHALE_DEFORM = /* glsl */ `
attribute vec4 aSwim;
vec3 deform(vec3 p) {
  float s = .5 - p.z;
  float env = .06 + .94 * s * s * s;
  p.y += aSwim.y * env * sin(3.6 * s - aSwim.x);
  p.x += aSwim.z * .42 * p.z * p.z;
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

export class School {
  readonly mesh: THREE.InstancedMesh;
  readonly pos: Float32Array;
  readonly dir: Float32Array;
  private state: SimSchool;
  private swim: THREE.InstancedBufferAttribute;
  private goal = new THREE.Vector3();

  constructor(
    private sim: Simulation,
    geometry: THREE.BufferGeometry,
    material: THREE.MeshStandardMaterial,
    readonly opt: SchoolOptions,
    color?: string,
    seed = 1,
  ) {
    const n = opt.count, r = rng(seed * 977);
    const manta = opt.style === 'manta';
    const state = (this.state = sim.createSchool(n, {
      length: opt.length, speed: opt.speed, turn: opt.turn, goalWeight: opt.goalWeight, goalRadius: opt.goalRadius,
      swirl: opt.swirl ?? 0, amp: opt.amp, stride: opt.stride, clearance: opt.clearance ?? 0.3, glide: opt.glide ?? 0,
      bank: manta ? 1.6 : 0.45,
      ...(opt.flock ?? { range: 0, separate: 0, align: 0, cohere: 0 }),
    }));
    this.pos = state.pos;
    this.dir = state.dir;

    // the GPU attributes read straight from the simulation's memory
    const wave = opt.wave ?? [0.95, 0.18];
    const deform = manta ? MANTA_DEFORM : opt.style === 'whale' ? WHALE_DEFORM : FISH_DEFORM(wave[0], wave[1]);
    const g = geometry.clone();
    this.swim = new THREE.InstancedBufferAttribute(state.swim, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aSwim', this.swim);
    this.mesh = new THREE.InstancedMesh(g, submerge(material, { deform, color }), n);
    this.mesh.instanceMatrix = new THREE.InstancedBufferAttribute(state.matrix, 16).setUsage(THREE.DynamicDrawUsage);
    this.mesh.customDepthMaterial = submerge(new THREE.MeshDepthMaterial(), { deform });
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;

    state.speed.fill(opt.speed);
    const v = this.goal;
    for (let i = 0; i < n; i++) {
      opt.goal(0, i, v);
      const s = opt.flock ? Math.min(2.6, opt.goalRadius) : 0.4;
      state.pos.set([v.x + (r() - 0.5) * 2 * s, v.y + (r() - 0.5) * s, v.z + (r() - 0.5) * 2 * s], i * 3);
      const a = r() * Math.PI * 2;
      state.dir.set([Math.cos(a), 0, Math.sin(a)], i * 3);
      state.size[i] = opt.length * (1 + (r() - 0.5) * 2 * (opt.vary ?? 0.15));
      state.seed[i] = r();
      state.swim[i * 4] = r() * 6.28;
    }
  }

  update(t: number, dt: number, threats: Sphere[]) {
    const { goal, state, opt } = this;
    for (let i = 0, o = 0; i < opt.count; i++, o += 3) {
      opt.goal(t, i, goal);
      state.goal[o] = goal.x; state.goal[o + 1] = goal.y; state.goal[o + 2] = goal.z;
    }
    this.sim.update(state, t, dt, threats);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.swim.needsUpdate = true;
  }

  position(i: number, out: THREE.Vector3) { return out.fromArray(this.pos, i * 3); }
  heading(i: number, out: THREE.Vector3) { return out.fromArray(this.dir, i * 3); }
}
