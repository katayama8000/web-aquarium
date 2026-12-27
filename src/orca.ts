import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { grid, sampleProfile, type FishShape } from './fish';

// Body lengths. s runs from the nose (0) to the notch of the flukes (1).
const PROFILE: FishShape['profile'] = [
  [0, -0.018, -0.03, 0.004], [0.018, 0.012, -0.05, 0.032], [0.055, 0.044, -0.068, 0.055], [0.12, 0.072, -0.088, 0.078],
  [0.22, 0.094, -0.106, 0.098], [0.35, 0.102, -0.112, 0.106], [0.5, 0.088, -0.1, 0.092], [0.64, 0.062, -0.074, 0.064],
  [0.78, 0.034, -0.044, 0.032], [0.89, 0.016, -0.023, 0.013], [0.955, 0.005, -0.008, 0.006],
];

type V3 = [number, number, number];

/** A fin with a rounded, streamlined section, spanned between a leading and a trailing edge. */
function foil(leading: V3[], trailing: V3[], normal: V3, thickness: number) {
  const curve = (p: V3[]) => new THREE.CatmullRomCurve3(p.map((v) => new THREE.Vector3(...v)));
  const a = curve(leading), b = curve(trailing), n = new THREE.Vector3(...normal).normalize();
  return grid(18, 20, (u, v) => {
    const t = v * Math.PI * 2, chord = (1 - Math.cos(t)) / 2;
    const p = a.getPoint(u).lerp(b.getPoint(u), chord);
    const section = Math.sin(t) * (1 - chord * 0.75) * thickness * Math.sqrt(1 - u * u * 0.96);
    return { p: p.addScaledVector(n, section).toArray(), uv: [0, 0] };
  });
}

function tint(g: THREE.BufferGeometry, body: number, fluke: number) {
  const n = g.getAttribute('position').count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) c.set([body, fluke, 0], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

/** Built in code: +z is forward, one unit long. Vertex colour marks the part: r = body, g = flukes. */
export function createOrca(): THREE.BufferGeometry {
  const end = PROFILE[PROFILE.length - 1][0];
  const body = grid(72, 40, (u, v) => {
    const s = Math.pow(u, 1.35) * end, [top, bottom, w] = sampleProfile(PROFILE, s), a = v * Math.PI * 2;
    return { p: [Math.sin(a) * w, (top + bottom) / 2 + ((top - bottom) / 2) * Math.cos(a), 0.5 - s], uv: [0, 0] };
  });
  const normal = body.getAttribute('normal');
  for (let i = 0; i <= 72; i++) for (const j of [0, 40]) {
    const v = new THREE.Vector3(0, normal.getY(i * 41 + j), normal.getZ(i * 41 + j)).normalize();
    normal.setXYZ(i * 41 + j, v.x, v.y, v.z);
  }
  const parts = [tint(body, 1, 0)];
  parts.push(tint(foil(
    [[0, 0.085, 0.12], [0, 0.145, 0.085], [0, 0.205, 0.05], [0, 0.25, 0.014], [0, 0.256, 0.003]],
    [[0, 0.075, -0.015], [0, 0.135, 0.004], [0, 0.2, 0.0], [0, 0.246, -0.004], [0, 0.256, 0.002]], [1, 0, 0], 0.011), 0, 0));
  for (const m of [-1, 1]) {
    parts.push(tint(foil(
      [[m * 0.062, -0.062, 0.285], [m * 0.115, -0.094, 0.27], [m * 0.165, -0.126, 0.235], [m * 0.196, -0.146, 0.19], [m * 0.203, -0.15, 0.158]],
      [[m * 0.062, -0.07, 0.205], [m * 0.1, -0.096, 0.165], [m * 0.143, -0.124, 0.135], [m * 0.183, -0.144, 0.133], [m * 0.203, -0.15, 0.156]], [m * 0.5, 0.86, 0], 0.011), 0, 0));
    parts.push(tint(foil(
      [[0, -0.003, -0.385], [m * 0.05, -0.003, -0.408], [m * 0.1, -0.002, -0.442], [m * 0.146, 0, -0.492]],
      [[0, -0.003, -0.482], [m * 0.045, -0.003, -0.494], [m * 0.095, -0.002, -0.492], [m * 0.144, 0, -0.499]], [0, 1, 0], 0.008), 0, 1));
  }
  return mergeGeometries(parts)!;
}

export const ORCA_COLOR = /* glsl */ `
{ vec3 p = vLocal; float s = .5 - p.z, w = abs(p.x);
  float n = noise3(p * 60.) - .5, fine = noise3(p * 260.);
  float body = vColor.r, fluke = vColor.g;
  // chin and belly, pinched between the flippers, with a lobe that sweeps up the rear flank
  float line = mix(-.030, -.068, smoothstep(.03, .15, s));
  line = mix(line, -.096, smoothstep(.17, .27, s));
  line = mix(line, -.074, smoothstep(.42, .55, s));
  line = mix(line, -.12, smoothstep(.72, .80, s));
  float white = smoothstep(.0035, -.0035, p.y - line + n * .003);
  vec2 q = vec2(s - .625, p.y + .022); q = mat2(.94, -.34, .34, .94) * q;
  white = max(white, smoothstep(1.08, .94, length(q / vec2(.095, .021)) + n * .06) * step(.02, w));
  // eye patch
  vec2 e = vec2(s - .135, p.y - .020); e = mat2(.97, .22, -.22, .97) * e;
  white = max(white, smoothstep(1.07, .95, length(e / vec2(.036, .0135)) + n * .04) * step(.03, w));
  white *= body * smoothstep(.004, .014, s);
  white = max(white, fluke * smoothstep(.1, -.3, vLocalN.y) * smoothstep(.142, .125, w) * smoothstep(.40, .425, -p.z));
  // grey saddle behind the dorsal fin
  float saddle = body * smoothstep(1.2, .5, length(vec2((s - .545) / .062, (p.y - .088) / .038)) + n * .25);
  vec3 black = vec3(.010, .012, .015) * (.8 + .4 * fine);
  black = mix(black, vec3(.075, .085, .092), saddle * .8);
  diffuseColor.rgb = mix(black, vec3(.62, .65, .64) * (.93 + .1 * fine), white);
  float mouth = smoothstep(.0016, .0004, abs(p.y + .030 - s * .10)) * smoothstep(.085, .075, s) * body;
  diffuseColor.rgb *= 1. - .8 * mouth;
  float eye = length(vec2(s - .092, p.y + .012));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.03, .028, .025), smoothstep(.0042, .003, eye) * body); }`;
