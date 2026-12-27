import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { TANK } from './tank';
import { shared } from './water';

/** The dark viewing hall. It is lit only by the tank, treated as one large glowing rectangle. */
export function createHall() {
  const { x: gx, bottom, top } = TANK.glass;
  const material = (color: number, rough = 0) =>
    new THREE.ShaderMaterial({
      uniforms: { ...shared, uColor: { value: new THREE.Color(color) }, uRough: { value: rough } },
      vertexShader: `varying vec3 w, n; void main(){ vec4 p = modelMatrix*vec4(position,1.); w = p.xyz; n = normalize(mat3(modelMatrix)*normal); gl_Position = projectionMatrix*viewMatrix*p; }`,
      fragmentShader: /* glsl */ `
        varying vec3 w, n; uniform vec3 uColor, uSunDir; uniform float uTime, uRough; uniform sampler2D uCaustics;
        float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5); }
        float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){
          vec3 N = normalize(n); vec3 e = vec3(0.);
          for (int i=0;i<6;i++) for (int j=0;j<3;j++) {
            vec3 q = vec3((float(i)+.5)/6.*${(gx * 2).toFixed(1)}-${gx.toFixed(1)}, mix(${bottom.toFixed(2)},${top.toFixed(2)},(float(j)+.5)/3.), 0.);
            vec3 d = q - w; float r2 = dot(d,d) + .6; d /= sqrt(r2);
            float shimmer = .75 + .25 * textureLod(uCaustics, q.xy*.09 + w.xz*.035, 3.).r;
            e += mix(vec3(.01,.10,.24), vec3(.05,.36,.58), float(j)*.5) * max(dot(N,d),0.) * max(-d.z,0.) / r2 * shimmer;
          }
          e *= ${((gx * 2 * (top - bottom)) / 18 / Math.PI).toFixed(3)};
          vec2 uv = abs(N.y) > .5 ? w.xz : abs(N.x) > .5 ? w.zy : w.xy;
          float t = 1. - uRough * (.35*vn(uv*1.3) + .3*vn(uv*7.) + .2*vn(uv*41.));
          gl_FragColor = vec4(uColor * t * (e * 9. + vec3(.004,.011,.017)), 1.);
        }`,
    });

  const group = new THREE.Group();
  const wall = material(0x6a6f74, 0.6), dark = material(0x24282c, 0.3), floorMat = material(0x2a2d31, 0.35), bench = material(0x7a6a58, 0.35);
  const box = (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, r = 0) => {
    const mesh = new THREE.Mesh(r ? new RoundedBoxGeometry(w, h, d, 4, r) : new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    group.add(mesh);
  };
  const W = 21, D = 24, H = 10.2, t = 0.7;
  // wall around the acrylic panel
  box(dark, W * 2, 6, t, 0, top + 3, t / 2);
  box(dark, W * 2, 3, t, 0, bottom - 1.5, t / 2);
  for (const s of [-1, 1]) {
    box(dark, W - gx + 2, 14, t, s * (gx + (W - gx + 2) / 2), 5, t / 2);
    box(wall, 1, H + 2, D, s * (W + 0.5), H / 2, D / 2);
  }
  box(floorMat, W * 2, 1, D, 0, -0.5, D / 2);
  box(dark, W * 2, 1, D, 0, H + 0.5, D / 2);
  box(wall, W * 2, H, 1, 0, H / 2, D + 0.5);
  // low step in front of the glass and two benches
  box(dark, gx * 2 + 1, 0.16, 0.9, 0, 0.08, t + 0.45, 0.03);
  for (const x of [-5.2, 5.2]) {
    box(bench, 4.2, 0.12, 0.62, x, 0.44, 6.6, 0.05);
    for (const s of [-1, 1]) box(dark, 0.12, 0.38, 0.5, x + s * 1.6, 0.19, 6.6);
  }
  return group;
}
