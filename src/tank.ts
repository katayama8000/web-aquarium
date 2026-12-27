import { Vector3 } from 'three';

/** 1 unit = 1 m. The acrylic panel lies on z = 0; water is z < 0, the hall is z > 0. */
export const TANK = {
  x: 17,
  back: -26,
  floor: -0.6,
  surface: 10.5,
  glass: { x: 13, bottom: 0.45, top: 8.4 },
} as const;

/** Direction the light travels (from the lamps above, down into the water). */
export const SUN_DIR = new Vector3(0.22, -1, -0.16).normalize();

/** Height of the sand at a point. */
export function sandHeight(x: number, z: number): number {
  const back = Math.max(0, (-z - 12) / 14);
  return (
    TANK.floor + back * back * 1.1 +
    0.22 * Math.sin(x * 0.31 + 1.3) * Math.cos(z * 0.27) +
    0.1 * Math.sin(x * 0.83 + z * 0.61)
  );
}

export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
