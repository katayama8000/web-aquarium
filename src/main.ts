import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { BANNER, createFish, FUSILIER, SARDINE, TANG, TREVALLY, type FishShape } from './fish';
import { createHall } from './hall';
import { createOrca, ORCA_COLOR } from './orca';
import { createPipeline } from './pipeline';
import { createParticles, createReef } from './reef';
import { School, type SchoolOptions } from './school';
import { Simulation, type Sphere } from './sim';
import simUrl from './sim.wasm?url';
import { SUN_DIR, TANK } from './tank';
import { HINTS, View, type Mode } from './view';
import { Caustics, createSurface, shared, waterEnvironment } from './water';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const loading = document.querySelector<HTMLElement>('#loading')!;

async function start() {
  const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: false });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  // --- assets ---
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_u, n, total) => (document.querySelector('#progress')!.textContent = `${Math.round((n / total) * 100)}%`);
  const gltf = new GLTFLoader(manager), tex = new THREE.TextureLoader(manager);
  const base = import.meta.env.BASE_URL;
  const model = async (name: string) => {
    const g = await gltf.loadAsync(`${base}models/${name}.glb`);
    let mesh: THREE.Mesh | undefined;
    g.scene.updateMatrixWorld(true);
    g.scene.traverse((o) => { if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh; });
    if (!mesh) throw new Error(`${name}: no mesh`);
    mesh.geometry.applyMatrix4(mesh.matrixWorld);
    return mesh;
  };
  const simulation = fetch(simUrl).then(async (r) => {
    if (!r.ok) throw new Error(`sim.wasm: ${r.status}`);
    return Simulation.load(await r.arrayBuffer());
  });
  const [shark, manta, barramundi, a, b, c, d, cliff, map, normalMap] = await Promise.all([
    ...['shark', 'manta', 'barramundi', 'rock_a', 'rock_b', 'rock_c', 'rock_d', 'cliff'].map(model),
    tex.loadAsync(`${base}textures/sand_diff.webp`),
    tex.loadAsync(`${base}textures/sand_nor.webp`),
  ] as const) as [...THREE.Mesh[], THREE.Texture, THREE.Texture] as any;

  // --- scene ---
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  scene.environment = waterEnvironment(renderer);
  scene.environmentIntensity = 1.3;
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 80);

  const sun = new THREE.DirectionalLight(0xfff6e6, 9);
  const mid = new THREE.Vector3(0, 4, TANK.back / 2);
  sun.target.position.copy(mid);
  sun.position.copy(mid).addScaledVector(SUN_DIR, -22);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -19, right: 19, top: 16, bottom: -16, near: 2, far: 40 });
  sun.shadow.normalBias = 0.03;
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 2.5;
  scene.add(sun, sun.target);

  const reef = createReef({ a, b, c, d, cliff }, { map, normalMap });
  const particles = createParticles();
  scene.add(reef.group, createSurface(), createHall(), ...particles);

  // --- animals ---
  const sim = await simulation;
  sim.setObstacles(reef.obstacles);
  const TAU = Math.PI * 2;
  const schools: School[] = [];
  const add = (s: School) => { schools.push(s); scene.add(s.mesh); return s; };
  const animal = (mesh: THREE.Mesh, opt: SchoolOptions, color?: string, mat: THREE.MeshStandardMaterialParameters = {}) => {
    const old = mesh.material as THREE.MeshStandardMaterial;
    return add(new School(sim, mesh.geometry, new THREE.MeshStandardMaterial({ map: old.map, normalMap: old.normalMap, roughness: 0.55, ...mat }), opt, color, schools.length + 1));
  };
  const fish = (shape: FishShape, opt: SchoolOptions, mat: THREE.MeshStandardMaterialParameters) => {
    const f = createFish(shape);
    return add(new School(sim, f.geometry, new THREE.MeshStandardMaterial({ map: f.map, bumpMap: f.bumpMap, bumpScale: 0.6, side: THREE.DoubleSide, ...mat }), opt, undefined, schools.length + 1));
  };

  const sharks = animal(shark, {
    count: 3, length: 3, vary: 0.14, speed: 0.95, turn: 0.42, amp: 0.085, stride: 0.72, wave: [0.8, 0.12], glide: 0.35, clearance: 1,
    goalWeight: 1.6, goalRadius: 3,
    goal: (t, i, o) => {
      const k = t * 0.085 * (i === 1 ? -1 : 1) + (i * TAU) / 3 + 0.6;
      o.set(Math.cos(k) * (11.5 - i), 4.6 + 1.6 * Math.sin(t * 0.07 + i * 2.4) + (i - 1) * 0.7, -10 + Math.sin(k) * 7.8);
    },
  }, /* glsl */ `
    { float n = noise3(vLocal * 34.), m = noise3(vLocal * 190.);
      float l = dot(diffuseColor.rgb, vec3(.33));
      float back = smoothstep(-.045, .012, vLocal.y + vLocalN.y * .035 + (n - .5) * .02);
      back = max(back, smoothstep(.07, .10, abs(vLocal.x)) * .75);
      vec3 top = mix(vec3(.105,.135,.155), vec3(.16,.19,.20), n);
      diffuseColor.rgb = mix(vec3(.33,.36,.36), top, back) * (.86 + .22 * m) * (.82 + min(l, .5) * .6);
      vec2 e = vec2(vLocal.z - .418, vLocal.y + .006);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.006), smoothstep(.0085, .006, length(e)) * step(.02, abs(vLocal.x)));
      for (int i = 0; i < 5; i++) { // gill slits
        float gz = .318 - float(i) * .0125 - (vLocal.y + .01) * .18;
        float g = smoothstep(.0028, .0008, abs(vLocal.z - gz)) * smoothstep(.034, .022, abs(vLocal.y + .012)) * step(.03, abs(vLocal.x));
        diffuseColor.rgb *= 1. - .75 * g; } }`, { roughness: 0.5, normalScale: new THREE.Vector2(0.35, 0.35) });

  const mantas = animal(manta, {
    count: 3, length: 3.6, vary: 0.12, speed: 0.8, turn: 0.38, amp: 0.2, stride: 0.72, style: 'manta', glide: 0.55, clearance: 1.5,
    goalWeight: 1.6, goalRadius: 3,
    goal: (t, i, o) => {
      const k = t * 0.075 + i * 2.7 + 2;
      o.set(Math.sin(k) * 10.5, 6.6 + 1.3 * Math.sin(t * 0.09 + i * 3), -9 + Math.sin(k * 2) * 6);
    },
  }, /* glsl */ `
    { float n = noise3(vLocal * 26.), m = noise3(vLocal * 120.);
      float w = abs(vLocal.x);
      float top = smoothstep(-.12, .12, vLocalN.y);
      vec3 dorsal = vec3(.022,.028,.036) * (.9 + .2 * m);
      float patch_ = smoothstep(.035,.10, w + (n-.5)*.05) * smoothstep(.23,.12, w + (n-.5)*.06) * smoothstep(.03,.065, vLocal.z + (n-.5)*.03 - w*.12) * smoothstep(.19,.12, vLocal.z + w*.35 + (n-.5)*.04);
      dorsal = mix(dorsal, vec3(.42,.46,.48), patch_ * .85);
      vec3 ventral = mix(vec3(.42,.46,.47), vec3(.10,.12,.14), smoothstep(.26,.46, w + (n-.5)*.08));
      ventral = mix(ventral, vec3(.05,.06,.07), smoothstep(.70,.78, noise3(vLocal*38.+4.)) * smoothstep(.12,-.02, vLocal.z));
      for (int i=0;i<5;i++) ventral *= 1. - .6 * smoothstep(.004,.0015, abs(vLocal.z - .10 + float(i)*.021 + w*.12)) * smoothstep(.02,.03,w) * smoothstep(.085,.075,w);
      diffuseColor.rgb = mix(ventral, dorsal, top); }`, { roughness: 0.42 });

  const orca = add(new School(sim, createOrca(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, side: THREE.DoubleSide }), {
    count: 1, length: 7, vary: 0, speed: 1.5, turn: 0.5, amp: 0.085, stride: 0.6, style: 'whale', glide: 0.45, clearance: 2,
    goalWeight: 2, goalRadius: 3,
    goal: (t, _i, o) => {
      const k = t * 0.15 + 2.6;
      o.set(Math.cos(k) * 10, 6.1 + 0.9 * Math.sin(t * 0.08), -10.5 + Math.sin(k) * 6.4);
    },
  }, ORCA_COLOR, 77));

  animal(barramundi, {
    count: 16, length: 0.95, vary: 0.2, speed: 0.38, turn: 0.9, amp: 0.06, stride: 0.62, glide: 0.7, goalWeight: 0.9, goalRadius: 3,
    goal: (t, i, o) => { const k = t * 0.05 * (i % 2 ? 1 : -1) + i * 2.4; o.set(Math.cos(k) * (6 + (i % 3) * 2.5), 1.9 + (i % 4) * 0.7, -7.5 + Math.sin(k * 1.3) * 5.5); },
  }, `diffuseColor.rgb *= 1.5;`, { roughness: 0.4, metalness: 0.25 });

  const sardines = (count: number, goalRadius: number, swirl: number, goal: SchoolOptions['goal']) =>
    fish(SARDINE, {
      count, length: 0.27, vary: 0.12, speed: 1.0, turn: 3.4, amp: 0.075, stride: 0.75, goalWeight: 1.1, goalRadius, swirl, clearance: 0.6,
      flock: { range: 0.75, separate: 1.7, align: 1.5, cohere: 0.4 }, goal,
    }, { roughness: 0.27, metalness: 0.72 });
  // one big ball near the glass and a smaller one, circling the other way, further back
  sardines(4600, 5.2, 0.75, (t, _i, o) => o.set(Math.sin(t * 0.075 + 0.35) * 7, 4.8 + Math.sin(t * 0.11) * 1.2, -7 + Math.cos(t * 0.06) * 2));
  sardines(2800, 4.4, -0.75, (t, _i, o) => o.set(Math.sin(t * 0.068 + 3.6) * 9, 6.2 + Math.sin(t * 0.09 + 2) * 1.2, -11.5 + Math.cos(t * 0.05) * 2.5));

  fish(FUSILIER, {
    count: 650, length: 0.42, vary: 0.15, speed: 0.8, turn: 2.4, amp: 0.07, stride: 0.7, goalWeight: 0.9, goalRadius: 4,
    flock: { range: 0.95, separate: 1.35, align: 1.3, cohere: 0.5 },
    goal: (t, _i, o) => o.set(Math.cos(t * 0.1 + 2.4) * 9.5, 3 + Math.sin(t * 0.13) * 1.2, -8 + Math.sin(t * 0.1 + 2.4) * 5.5),
  }, { roughness: 0.4, metalness: 0.2 });

  fish(TREVALLY, {
    count: 110, length: 0.85, vary: 0.2, speed: 0.95, turn: 1.7, amp: 0.06, stride: 0.72, wave: [0.8, 0.06], goalWeight: 1, goalRadius: 3.5,
    flock: { range: 0.98, separate: 1.05, align: 1.4, cohere: 0.45 },
    goal: (t, _i, o) => o.set(Math.cos(-t * 0.09 + 0.4) * 9, 5.8 + Math.sin(t * 0.1 + 1) * 1.3, -9 + Math.sin(-t * 0.09 + 0.4) * 6),
  }, { roughness: 0.33, metalness: 0.5 });

  const reefHome = (y: number, spread: number) => (t: number, i: number, o: THREE.Vector3) => {
    const s = i % 5 < 2 ? -1 : 1, k = i * 2.4 + t * 0.07 * (i % 2 ? 1 : -1);
    o.set(s * 8.4 + Math.cos(k) * spread, y + 1.1 * Math.sin(i * 1.9 + t * 0.12), (s < 0 ? -6.6 : -8.6) + Math.sin(k) * spread * 0.8);
  };
  fish(TANG, {
    count: 100, length: 0.32, vary: 0.2, speed: 0.33, turn: 2.2, amp: 0.05, stride: 0.55, glide: 0.5, goalWeight: 0.8, goalRadius: 1.6,
    flock: { range: 0.8, separate: 1.5, align: 0.5, cohere: 0.2 }, goal: reefHome(2.4, 3.4),
  }, { roughness: 0.55 });
  fish(BANNER, {
    count: 60, length: 0.36, vary: 0.15, speed: 0.36, turn: 2, amp: 0.05, stride: 0.55, glide: 0.5, goalWeight: 0.8, goalRadius: 1.6,
    flock: { range: 0.9, separate: 1.4, align: 0.8, cohere: 0.4 }, goal: reefHome(3.4, 3),
  }, { roughness: 0.55 });

  // --- view ---
  const caustics = new Caustics();
  const composer = createPipeline(renderer, scene, camera);
  const subject = { p: new THREE.Vector3(), d: new THREE.Vector3() };
  const view = new View(camera, canvas, subject);
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('#modes button')];
  const hint = document.querySelector<HTMLElement>('#hint')!;
  const setMode = (m: Mode) => {
    view.set(m);
    hint.textContent = matchMedia('(pointer: coarse)').matches ? 'ドラッグで見回す' : HINTS[m];
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  };
  for (const b of buttons) b.addEventListener('click', () => { setMode(b.dataset.mode as Mode); b.blur(); });
  setMode('hall');

  let idle = 0;
  const wake = () => { idle = 0; document.body.classList.remove('idle'); };
  for (const e of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'focusin']) addEventListener(e, wake, { passive: true });

  let ratio = Math.min(devicePixelRatio, 1.5);
  const resize = () => {
    const w = innerWidth, h = innerHeight;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(ratio);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = w / h < 1 ? 66 : 50;
    camera.updateProjectionMatrix();
    const scale = (h * ratio) / Math.tan((camera.fov * Math.PI) / 360) / 2;
    for (const p of particles) (p.material as THREE.ShaderMaterial).uniforms.uScale.value = scale;
  };
  addEventListener('resize', resize);
  resize();

  const threats: Sphere[] = [...Array(sharks.opt.count)].map(() => ({ x: 0, y: 0, z: 0, r: 2.6 }));
  // small fish also keep clear of a diver, so none swims through the lens
  const diver: Sphere = { x: 0, y: 0, z: 0, r: 1.5 };
  // the orca scares everything, from its head to its tail
  const orcaParts: Sphere[] = [0, 1].map(() => ({ x: 0, y: 0, z: 0, r: 4 }));
  const avoid = [...threats, diver, ...orcaParts];
  const clearOfOrca: Sphere = { x: 0, y: 0, z: 0, r: 3.5 };
  const forOrca = [clearOfOrca];
  // sharks and mantas turn slowly, so they must give way earlier
  const wideBerth: Sphere[] = orcaParts.map((p) => ({ ...p, r: 6.5 }));
  const large = new Set([sharks, mantas]);
  let time = 0;
  const at = new THREE.Vector3(), ahead = new THREE.Vector3();
  const simulate = (dt: number) => {
    time += dt;
    const eye = { x: camera.position.x, y: camera.position.y, z: camera.position.z };
    Object.assign(diver, eye);
    Object.assign(clearOfOrca, eye);
    for (const s of schools) s.update(time, dt, s === orca ? forOrca : large.has(s) ? wideBerth : avoid);
    threats.forEach((h, i) => {
      sharks.position(i, at);
      h.x = at.x; h.y = at.y; h.z = at.z;
    });
    orca.position(0, at);
    orca.heading(0, ahead);
    orcaParts.forEach((h, i) => {
      const d = (i ? -0.12 : 0.28) * orca.opt.length;
      h.x = at.x + ahead.x * d; h.y = at.y + ahead.y * d; h.z = at.z + ahead.z * d;
      Object.assign(wideBerth[i], { x: h.x, y: h.y, z: h.z });
    });
  };
  // let the schools take shape before the curtain opens
  for (let i = 0; i < 360; i++) simulate(1 / 20);

  let last = performance.now(), slow = 0, frames = 0;
  renderer.setAnimationLoop((now) => {
    const real = (now - last) / 1000;
    last = now;
    const dt = Math.min(real, 1 / 20);
    simulate(dt);
    shared.uTime.value = time;
    const star = view.mode === 'orca' ? orca : sharks;
    star.position(0, subject.p);
    star.heading(0, subject.d);
    view.update(time, dt);
    caustics.render(renderer);
    composer.render(dt);

    idle += dt;
    if (idle > 5) document.body.classList.add('idle');
    // lower the resolution when the machine cannot keep up
    if (++frames > 60 && real < 0.5) {
      slow = slow * 0.97 + real * 0.03;
      if (slow > 1 / 38 && ratio > 0.75) { ratio = Math.max(0.75, ratio * 0.82); resize(); frames = 0; slow = 0; }
    }
    if (frames === 3) loading.classList.add('done');
  });

  if (import.meta.env.DEV) Object.assign(window, { aquarium: { view, camera, schools, simulate, setMode, renderer, freeze: (r: number) => { ratio = r; resize(); frames = -1e9; } } });
}

start().catch((e) => {
  console.error(e);
  loading.textContent = '水槽を表示できませんでした。WebGL2 に対応したブラウザで開いてください。';
});
