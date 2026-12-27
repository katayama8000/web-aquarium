/** Bindings to the swimming simulation in wasm/src/lib.rs. Memory never grows, so views stay valid. */

interface Exports {
  memory: WebAssembly.Memory;
  world_new(): number;
  world_obstacles(world: number): number;
  world_threats(world: number): number;
  school_new(count: number): number;
  school_field(school: number, field: number): number;
  school_update(school: number, world: number, t: number, dt: number, obstacles: number, threats: number): void;
  sand_height(x: number, z: number): number;
}

/** Order of `Params` in Rust. */
const PARAMS = [
  'length', 'speed', 'turn', 'goalWeight', 'goalRadius', 'swirl', 'amp', 'stride',
  'clearance', 'glide', 'bank', 'range', 'separate', 'align', 'cohere',
] as const;
export type SimParams = Record<(typeof PARAMS)[number], number>;

/** Order of `school_field` in Rust, with the number of floats per fish. */
const FIELDS = { pos: 3, dir: 3, goal: 3, speed: 1, size: 1, seed: 1, swim: 4, matrix: 16 } as const;
export type SimSchool = Record<keyof typeof FIELDS, Float32Array> & { ptr: number };

const MAX_OBSTACLES = 64;
const MAX_THREATS = 8;

export interface Sphere { x: number; y: number; z: number; r: number }

export class Simulation {
  private wasm: Exports;
  private world: number;
  private obstacles: Float32Array;
  private threats: Float32Array;
  private obstacleCount = 0;

  private constructor(wasm: Exports) {
    this.wasm = wasm;
    this.world = wasm.world_new();
    this.obstacles = this.view(wasm.world_obstacles(this.world), MAX_OBSTACLES * 4);
    this.threats = this.view(wasm.world_threats(this.world), MAX_THREATS * 4);
  }

  static async load(bytes: BufferSource): Promise<Simulation> {
    const { instance } = await WebAssembly.instantiate(bytes);
    return new Simulation(instance.exports as unknown as Exports);
  }

  private view(ptr: number, length: number) {
    return new Float32Array(this.wasm.memory.buffer, ptr, length);
  }

  createSchool(count: number, params: SimParams): SimSchool {
    const ptr = this.wasm.school_new(count);
    this.view(this.wasm.school_field(ptr, 0), PARAMS.length).set(PARAMS.map((k) => params[k]));
    const fields = Object.entries(FIELDS).map(([name, n], i) => [name, this.view(this.wasm.school_field(ptr, i + 1), count * n)]);
    return { ptr, ...Object.fromEntries(fields) };
  }

  setObstacles(list: Sphere[]) {
    if (list.length > MAX_OBSTACLES) throw new Error(`too many obstacles: ${list.length}`);
    list.forEach((s, i) => this.obstacles.set([s.x, s.y, s.z, s.r], i * 4));
    this.obstacleCount = list.length;
  }

  update(school: SimSchool, t: number, dt: number, threats: Sphere[]) {
    if (threats.length > MAX_THREATS) throw new Error(`too many threats: ${threats.length}`);
    for (let i = 0; i < threats.length; i++) {
      const s = threats[i], o = i * 4;
      this.threats[o] = s.x; this.threats[o + 1] = s.y; this.threats[o + 2] = s.z; this.threats[o + 3] = s.r;
    }
    this.wasm.school_update(school.ptr, this.world, t, dt, this.obstacleCount, threats.length);
  }

  sandHeight(x: number, z: number) { return this.wasm.sand_height(x, z); }
}
