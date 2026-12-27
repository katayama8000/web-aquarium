import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Simulation, type SimParams } from '../src/sim.ts';
import { sandHeight, TANK } from '../src/tank.ts';

const load = async () => Simulation.load(await readFile(new URL('../src/sim.wasm', import.meta.url)));
const PARAMS: SimParams = {
  length: 0.3, speed: 1, turn: 3, goalWeight: 1, goalRadius: 3, swirl: 0.7, amp: 0.07, stride: 0.7,
  clearance: 0.5, glide: 0, bank: 0.45, range: 0.75, separate: 1.7, align: 1.5, cohere: 0.4,
};

function school(sim: Simulation, n: number, params = PARAMS) {
  const s = sim.createSchool(n, params);
  for (let i = 0; i < n; i++) {
    const a = i * 2.399, r = Math.sqrt(i / n) * 3;
    s.pos.set([Math.cos(a) * r, 4 + Math.sin(i) * 1.5, -8 + Math.sin(a) * r], i * 3);
    s.dir.set([Math.cos(i), 0, Math.sin(i)], i * 3);
    s.goal.set([0, 4, -8], i * 3);
    s.seed[i] = (i * 0.618) % 1;
  }
  s.speed.fill(params.speed);
  s.size.fill(params.length);
  return s;
}

test('Rust and TypeScript agree on the shape of the sand', async () => {
  const sim = await load();
  for (let x = -TANK.x; x <= TANK.x; x += 1.7)
    for (let z = TANK.back; z <= 0; z += 1.3) assert.ok(Math.abs(sim.sandHeight(x, z) - sandHeight(x, z)) < 1e-4);
});

test('a school stays in the water, keeps moving and has sound matrices', async () => {
  const sim = await load();
  const n = 400, s = school(sim, n);
  sim.setObstacles([{ x: 2, y: 3, z: -8, r: 1 }]);
  for (let k = 0; k < 1200; k++) {
    const before = k % 100 === 99 ? s.pos.slice() : null;
    sim.update(s, k / 20, 1 / 20, []);
    if (!before) continue;
    for (let i = 0; i < n; i++) {
      const [x, y, z] = s.pos.subarray(i * 3, i * 3 + 3);
      assert.ok(Math.abs(x) < TANK.x && z < 0 && z > TANK.back && y < TANK.surface && y > sandHeight(x, z), `fish ${i} left the water`);
      assert.ok(Math.hypot(x - before[i * 3], y - before[i * 3 + 1], z - before[i * 3 + 2]) > 0.02, `fish ${i} stopped`);
      const m = s.matrix.subarray(i * 16, i * 16 + 16);
      const [X, Y, Z] = [0, 4, 8].map((o) => m.subarray(o, o + 3));
      const dot = (a: Float32Array, b: Float32Array) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      for (const v of [X, Y, Z]) assert.ok(Math.abs(Math.sqrt(dot(v, v)) - 0.3) < 1e-3);
      assert.ok(Math.abs(dot(X, Y)) + Math.abs(dot(Y, Z)) + Math.abs(dot(X, Z)) < 1e-3);
      const det = X[0] * (Y[1] * Z[2] - Y[2] * Z[1]) - Y[0] * (X[1] * Z[2] - X[2] * Z[1]) + Z[0] * (X[1] * Y[2] - X[2] * Y[1]);
      assert.ok(det > 0, 'mirrored fish');
      assert.ok(dot(Z, s.dir.subarray(i * 3, i * 3 + 3)) > 0.299, 'fish must face where it swims');
    }
  }
});

test('fish flee from a threat', async () => {
  const sim = await load();
  const s = school(sim, 200);
  const near = () => { let c = 0; for (let i = 0; i < 200; i++) if (Math.hypot(s.pos[i * 3], s.pos[i * 3 + 1] - 4, s.pos[i * 3 + 2] + 8) < 1.5) c++; return c; };
  const before = near();
  for (let k = 0; k < 100; k++) sim.update(s, k / 20, 1 / 20, [{ x: 0, y: 4, z: -8, r: 2.6 }]);
  assert.ok(before > 10 && near() < before * 0.1, `${before} → ${near()}`);
});
