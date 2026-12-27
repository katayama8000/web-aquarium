import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TANK, rng, sandHeight } from './tank';
import { submerge, shared } from './water';
import type { Obstacle } from './school';

export interface RockAssets { a: THREE.Mesh; b: THREE.Mesh; c: THREE.Mesh; d: THREE.Mesh; cliff: THREE.Mesh }

// [type, x, y offset above sand, z, scale, yaw, tilt]
type Placement = [keyof RockAssets, number, number, number, number, number, number];
const PLACEMENTS: Placement[] = [
  // back wall
  ['cliff', -9, -1, -23.5, 1.05, 0.1, 0], ['cliff', 9.5, -1.2, -23, 1.1, -0.15, 0], ['cliff', 0, -2.2, -25, 1.25, 0, 0],
  // left pile
  ['c', -9.2, -0.5, -8.5, 3, 0.4, 0], ['d', -10.4, 1.3, -9.6, 3.4, 1.2, 0.15], ['a', -7.4, -0.3, -7.2, 9, 0.8, 0.1],
  ['b', -11.5, -0.2, -6.4, 20, 2.2, 0], ['d', -8.4, 2.6, -9.6, 2.2, -0.5, -0.1], ['b', -6.1, -0.15, -6.1, 11, 0.3, 0],
  // right pile
  ['c', 8.6, -0.4, -11, 3.6, 2.7, 0], ['d', 10.4, 1.6, -11.6, 4, -0.4, 0.12], ['c', 9.4, 2.7, -12.2, 2, 0.6, 0.1],
  ['a', 6.2, -0.4, -9.3, 10, 2.1, 0.1], ['b', 12.2, -0.3, -8.2, 26, 0.9, 0], ['b', 5.2, -0.15, -8.1, 10, 1.7, 0],
  // low stones in the middle
  ['d', -0.8, -0.35, -15.5, 3.4, 0.3, 0], ['a', 1.6, -0.3, -14.2, 7, 1, 0], ['b', -2.9, -0.1, -4.2, 7, 0.6, 0],
  ['b', 2.7, -0.06, -3.1, 5, 2.6, 0], ['a', -3.3, -0.2, -13.4, 6, 2.4, 0], ['d', 14, -0.4, -4.4, 2.6, 1, 0], ['c', -14.2, -0.3, -4, 1.8, 1.6, 0],
];

const ROCK_COLOR = /* glsl */ `
{ float n1 = noise3(vWater * .9), n2 = noise3(vWater * 3.7 + 9.), n3 = noise3(vWater * 11.);
  float l = dot(diffuseColor.rgb, vec3(.3,.6,.1));
  vec3 base = mix(vec3(l) * vec3(.92,1.,.98), diffuseColor.rgb, .35) * 1.15;
  float up = smoothstep(-.1, .8, vLocalN.y);
  base = mix(base, l * vec3(.55,.78,.42) * 1.5, up * smoothstep(.35,.7,n1*.6+n3*.4) * .75);          // algae
  base = mix(base, l * vec3(1.15,.6,.85) * 1.3, smoothstep(.62,.72,n2*.7+n1*.3) * .65);              // coralline crust
  diffuseColor.rgb = base; }`;

export function createReef(rocks: RockAssets, sand: { map: THREE.Texture; normalMap: THREE.Texture }) {
  const group = new THREE.Group();
  const obstacles: Obstacle[] = [];
  const rockMeshes: THREE.InstancedMesh[] = [];

  for (const key of Object.keys(rocks) as (keyof RockAssets)[]) {
    const list = PLACEMENTS.filter((p) => p[0] === key), src = rocks[key];
    const old = src.material as THREE.MeshStandardMaterial;
    const mat = submerge(new THREE.MeshStandardMaterial({ map: old.map, normalMap: old.normalMap, roughness: 0.93 }), { color: ROCK_COLOR });
    const mesh = new THREE.InstancedMesh(src.geometry, mat, list.length);
    src.geometry.computeBoundingBox();
    const box = src.geometry.boundingBox!;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    list.forEach(([, x, dy, z, s, yaw, tilt], i) => {
      m.compose(new THREE.Vector3(x, sandHeight(x, z) + dy, z), q.setFromEuler(new THREE.Euler(tilt, yaw, tilt * 0.6, 'YXZ')), new THREE.Vector3(s, s, s));
      mesh.setMatrixAt(i, m);
      if (key !== 'cliff') {
        // long rocks get two spheres along their longest horizontal side
        const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
        const alongX = size.x > size.z, long = Math.max(size.x, size.z), short = Math.min(size.x, size.z);
        for (const e of [-1, 1]) {
          const p = c.clone();
          p[alongX ? 'x' : 'z'] += e * (long - short) * 0.45;
          p.applyMatrix4(m);
          obstacles.push({ x: p.x, y: p.y, z: p.z, r: Math.max(short, size.y) * s * 0.55 });
        }
      }
    });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mesh.updateMatrixWorld();
    rockMeshes.push(mesh);
    group.add(mesh);
  }

  // --- sand ---
  const plane = new THREE.PlaneGeometry(TANK.x * 2, -TANK.back, 160, 120).rotateX(-Math.PI / 2).translate(0, 0, TANK.back / 2);
  const p = plane.getAttribute('position');
  for (let i = 0; i < p.count; i++) p.setY(i, sandHeight(p.getX(i), p.getZ(i)));
  plane.computeVertexNormals();
  for (const t of [sand.map, sand.normalMap]) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(12, 9);
    t.anisotropy = 8;
  }
  sand.map.colorSpace = THREE.SRGBColorSpace;
  const floor = new THREE.Mesh(
    plane,
    submerge(new THREE.MeshStandardMaterial({ map: sand.map, normalMap: sand.normalMap, normalScale: new THREE.Vector2(1.3, 1.3), roughness: 0.96 }), {
      color: `{ float l = dot(diffuseColor.rgb, vec3(.3,.6,.1));
        diffuseColor.rgb = mix(vec3(l), diffuseColor.rgb, .35) * vec3(1.02,1.,.92) * 1.7 * (.78 + .4 * noise3(vWater * vec3(.6,0.,.6)));
        float debris = smoothstep(.6,.95,noise3(vWater*vec3(31.,0.,27.))*.35+noise3(vWater*vec3(9.,0.,11.))*.3+noise3(vWater*vec3(1.1,0.,1.1))*.35);
        diffuseColor.rgb *= 1. - .5 * debris; }`,
    }),
  );
  floor.receiveShadow = true;
  group.add(floor);

  group.add(...createWalls());
  group.add(...plantCorals(rockMeshes));
  return { group, obstacles };
}

function createWalls() {
  const mat = submerge(new THREE.MeshStandardMaterial({ color: 0x1d4a63, roughness: 0.9, side: THREE.DoubleSide }));
  const h = TANK.surface - TANK.floor + 1, y = (TANK.surface + TANK.floor) / 2;
  const back = new THREE.Mesh(new THREE.PlaneGeometry(TANK.x * 2, h), mat);
  back.position.set(0, y, TANK.back);
  const sides = [-1, 1].map((s) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(-TANK.back, h), mat);
    m.position.set(s * TANK.x, y, TANK.back / 2);
    m.rotation.y = (-s * Math.PI) / 2;
    return m;
  });
  return [back, ...sides];
}

// ------------------------------------------------------------------ corals

/** Recursive tapered branches with vertex colours that pale towards the growing tips. */
function branching(seed: number, o: { depth: number; length: number; radius: number; spread: number; flat: number; split: number; base: string; tip: string }) {
  const r = rng(seed), parts: THREE.BufferGeometry[] = [];
  const cBase = new THREE.Color(o.base), cTip = new THREE.Color(o.tip), c = new THREE.Color();
  const grow = (from: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, d: number) => {
    const bend = new THREE.Vector3(r() - 0.5, r() * 0.5, (r() - 0.5) * o.flat).multiplyScalar(0.35);
    const mid = from.clone().addScaledVector(dir, len * 0.5).addScaledVector(bend, len * 0.4);
    const end = from.clone().addScaledVector(dir, len).addScaledVector(bend, len);
    const curve = new THREE.QuadraticBezierCurve3(from, mid, end);
    const g = new THREE.TubeGeometry(curve, 3, rad, 6, false);
    const p = g.getAttribute('position'), col: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const ring = Math.floor(i / 7) / 3, ctr = curve.getPointAt(ring);
      const taper = d === 0 ? 1 - ring * 0.65 : 1 - ring * 0.25;
      p.setXYZ(i, ctr.x + (p.getX(i) - ctr.x) * taper, ctr.y + (p.getY(i) - ctr.y) * taper, ctr.z + (p.getZ(i) - ctr.z) * taper);
      c.copy(cBase).lerp(cTip, Math.pow((o.depth - d + ring) / (o.depth + 1), 2));
      col.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    parts.push(g);
    if (d === 0) return;
    const n = o.split + (r() > 0.55 ? 1 : 0);
    for (let k = 0; k < n; k++) {
      const a = r() * Math.PI * 2;
      const nd = dir.clone().add(new THREE.Vector3(Math.cos(a) * o.spread, 0.35 + r() * 0.2, Math.sin(a) * o.spread * o.flat)).normalize();
      grow(k === 0 ? end : curve.getPointAt(0.45 + r() * 0.5), nd, len * (0.66 + r() * 0.25), rad * 0.74, d - 1);
    }
  };
  const stems = o.flat < 0.5 ? 1 : 5;
  for (let i = 0; i < stems; i++) {
    const a = (i / stems) * Math.PI * 2 + r();
    const lean = stems === 1 ? 0 : 0.75;
    grow(new THREE.Vector3(0, -0.05, 0), new THREE.Vector3(Math.cos(a) * lean, 1, Math.sin(a) * lean).normalize(), o.length, o.radius, o.depth);
  }
  return mergeGeometries(parts)!;
}

function plate(seed: number) {
  const g = mergeVertices(new THREE.SphereGeometry(1, 72, 20).deleteAttribute('uv').deleteAttribute('normal'));
  const p = g.getAttribute('position'), col: number[] = [], c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), rad = Math.hypot(x, z);
    const edge = 1 + 0.13 * Math.sin(a * 3 + seed) + 0.07 * Math.sin(a * 7 + seed * 2) + 0.03 * Math.sin(a * 23);
    const stalk = y < 0 ? Math.pow(1 - Math.min(1, rad), 7) * 0.6 : 0;
    p.setXYZ(i, x * edge, 0.42 + y * 0.045 + rad * rad * 0.14 + 0.012 * Math.sin(rad * 40 + Math.sin(a * 12)) - stalk, z * edge);
    c.set('#6d6a4a').lerp(new THREE.Color('#b5ad8a'), Math.pow(rad, 5));
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function mound() {
  const g = new THREE.SphereGeometry(1, 40, 24).scale(1, 0.72, 1);
  const c = new Float32Array(g.getAttribute('position').count * 3).fill(1);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

function plantCorals(rocks: THREE.InstancedMesh[]) {
  const sway = /* glsl */ `
    vec3 deform(vec3 p) { float h = max(p.y, 0.); float ph = float(gl_InstanceID) * 1.7;
      p.x += h * h * .10 * sin(uTime * .8 + ph + p.y * 1.5); p.z += h * h * .16 * sin(uTime * .63 + ph * 1.3 + p.x); return p; }`;
  const polyps = `diffuseColor.rgb *= .72 + .5 * noise3(vWater * 55.) * noise3(vWater * 21.) * 1.8;`;
  const brain = `{ vec3 q = vLocal * 5.; q += 1.3 * vec3(noise3(q*1.1), noise3(q*1.1+7.), noise3(q*1.1+13.));
      float g = abs(sin(q.x*3.2 + 2.5*noise3(q))); diffuseColor.rgb *= mix(.38, 1.1, smoothstep(.15,.7,g)); }`;
  const kinds: { g: THREE.BufferGeometry; n: number; s: [number, number]; color?: string; tints: string[]; deform?: string }[] = [
    { g: branching(3, { depth: 3, length: 0.34, radius: 0.045, spread: 0.75, flat: 1, split: 2, base: '#6b5a41', tip: '#d8cfae' }), n: 20, s: [0.7, 1.3], color: polyps, tints: ['#ffffff', '#c9c2ff', '#ffe0b8'] },
    { g: branching(11, { depth: 3, length: 0.26, radius: 0.06, spread: 0.6, flat: 1, split: 2, base: '#7a4a52', tip: '#e2b3ab' }), n: 16, s: [0.6, 1.1], color: polyps, tints: ['#ffffff', '#ffd0a8', '#d9b8ff'] },
    { g: branching(29, { depth: 5, length: 0.36, radius: 0.026, spread: 0.85, flat: 0.12, split: 2, base: '#5a2438', tip: '#c05a5e' }), n: 13, s: [0.8, 1.5], tints: ['#ffffff', '#ffb25e', '#d58cff'], deform: sway },
    { g: plate(2), n: 9, s: [0.45, 0.95], color: polyps, tints: ['#ffffff', '#d4e0c0', '#e0c8b0'] },
    { g: mound(), n: 18, s: [0.22, 0.62], color: brain, tints: ['#a39a58', '#8f7a56', '#7d9468', '#a07a78'] },
  ];
  const r = rng(77), ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
  const areas = [[-9, -8.4, 3.8], [8.8, -10.6, 4.2], [0, -14.8, 3.2], [-9, -21, 6], [9, -21, 6]];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), yaw = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), nm = new THREE.Matrix3(), im = new THREE.Matrix4();
  return kinds.map((k) => {
    const mat = submerge(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide }), { color: k.color, deform: k.deform });
    const mesh = new THREE.InstancedMesh(k.g, mat, k.n);
    if (k.deform) mesh.customDepthMaterial = submerge(new THREE.MeshDepthMaterial(), { deform: k.deform });
    let i = 0;
    for (let tries = 0; i < k.n && tries < 900; tries++) {
      const [ax, az, ar] = areas[Math.floor(r() * r() * areas.length * 1.3) % areas.length];
      const a = r() * 6.283, d = Math.sqrt(r()) * ar;
      ray.set(new THREE.Vector3(ax + Math.cos(a) * d, 10, az + Math.sin(a) * d), down);
      const hit = ray.intersectObjects(rocks, false)[0];
      if (!hit || !hit.face || hit.point.y < sandHeight(hit.point.x, hit.point.z) + 0.15) continue;
      (hit.object as THREE.InstancedMesh).getMatrixAt(hit.instanceId!, im);
      const n = hit.face.normal.clone().applyMatrix3(nm.getNormalMatrix(im)).normalize();
      if (n.y < 0.4) continue;
      const s = k.s[0] + r() * (k.s[1] - k.s[0]);
      q.setFromUnitVectors(up, n.lerp(up, 0.6).normalize()).multiply(yaw.setFromAxisAngle(up, k.deform ? (r() - 0.5) * 1.4 : r() * 6.28));
      mesh.setMatrixAt(i, m.compose(hit.point, q, new THREE.Vector3(s, s, s)));
      mesh.setColorAt(i, new THREE.Color(k.tints[i % k.tints.length]));
      i++;
    }
    mesh.count = i;
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  });
}

// --------------------------------------------------------- drifting particles

export function createParticles() {
  const r = rng(5), n = 1600, pos = new Float32Array(n * 3), seed = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos.set([(r() - 0.5) * TANK.x * 2, TANK.floor + r() * (TANK.surface - TANK.floor), r() * TANK.back * 0.75], i * 3);
    seed[i] = r();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const snow = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { ...shared, uScale: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `attribute float seed; uniform float uTime, uScale; varying float a;
      void main(){ vec3 p = position; float t = uTime * .12 + seed * 60.;
        p += vec3(sin(t*1.3+seed*9.), sin(t+seed*20.)*.6, cos(t*1.1+seed*5.)) * .5; p.z = min(p.z, -.1);
        vec4 v = modelViewMatrix * vec4(p,1.); gl_Position = projectionMatrix * v;
        float s = uScale * (.006 + .012*seed*seed) / max(-v.z,.2);
        a = min(1., s*s/2.) * smoothstep(.2,.8,-v.z); gl_PointSize = clamp(s, 1.4, 14.); }`,
    fragmentShader: `varying float a; void main(){ float d = length(gl_PointCoord-.5); gl_FragColor = vec4(vec3(.5,.75,.85)*a*.5*smoothstep(.5,.1,d), 1.); }`,
  }));

  const bn = 260, bp = new Float32Array(bn * 3), bs = new Float32Array(bn);
  for (let i = 0; i < bn; i++) {
    const src = i % 2 ? [-12.6, -10.8] : [13.2, -13.5];
    bp.set([src[0] + (r() - 0.5) * 0.25, TANK.floor + 0.2, src[1] + (r() - 0.5) * 0.25], i * 3);
    bs[i] = r();
  }
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.BufferAttribute(bp, 3));
  bg.setAttribute('seed', new THREE.BufferAttribute(bs, 1));
  const bubbles = new THREE.Points(bg, new THREE.ShaderMaterial({
    uniforms: { ...shared, uScale: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `attribute float seed; uniform float uTime, uScale;
      void main(){ float h = ${(TANK.surface - TANK.floor - 0.2).toFixed(2)}; float k = fract(uTime * (.10+.05*seed) + seed*17.3);
        vec3 p = position; p.y += k*h; float w = k*.9 + .1;
        p.x += sin(uTime*2.3+seed*70.)*.13*w + (seed-.5)*w*.9; p.z += cos(uTime*2.+seed*33.)*.13*w + (fract(seed*7.)-.5)*w*.9;
        vec4 v = modelViewMatrix*vec4(p,1.); gl_Position = projectionMatrix*v;
        gl_PointSize = max(1.5, uScale*(.02+.05*fract(seed*31.))*(.7+.6*k)/max(-v.z,.2)); }`,
    fragmentShader: `void main(){ vec2 q = gl_PointCoord-.5; float d = length(q)*2.; if(d>1.) discard;
      float rim = smoothstep(.55,.95,d)*smoothstep(1.,.93,d); float hi = smoothstep(.22,.0,length(q-vec2(-.14,-.2)));
      gl_FragColor = vec4(vec3(.45,.8,.95)*(rim*.8+hi*1.6+.05),1.); }`,
  }));
  snow.frustumCulled = bubbles.frustumCulled = false;
  return [snow, bubbles];
}
