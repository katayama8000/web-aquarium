import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { SUN_DIR, TANK } from './tank';

export const shared = {
  uTime: { value: 0 },
  uCaustics: { value: null as THREE.Texture | null },
  uSunDir: { value: SUN_DIR },
};

/** Water optics, shared by the surface materials and the volumetric pass. */
export const WATER_GLSL = /* glsl */ `
uniform float uTime;
uniform sampler2D uCaustics;
uniform vec3 uSunDir;
const float SURFACE_Y = ${TANK.surface.toFixed(2)};
float causticAt(vec3 p, float lod) {
  float depth = max(SURFACE_Y - p.y, 0.0);
  vec2 q = p.xz - uSunDir.xz / uSunDir.y * (p.y - SURFACE_Y);
  float a = textureLod(uCaustics, q / 6.5, lod).r;
  float b = textureLod(uCaustics, mat2(.8, -.6, .6, .8) * q / 9.7 + .37, lod).r;
  return mix(1.0, (a + b) * .5, smoothstep(0.0, 1.5, depth));
}
vec3 sunAt(vec3 p) { // colour left after the light has travelled down
  return exp(-vec3(.13, .035, .022) * max(SURFACE_Y - p.y, 0.0));
}
`;

/** Renders an animated, tileable caustic pattern (mean ≈ 1) every frame. */
export class Caustics {
  private target = new THREE.WebGLRenderTarget(512, 512, {
    type: THREE.HalfFloatType,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter,
    generateMipmaps: true,
    depthBuffer: false,
  });
  private quad = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { uTime: shared.uTime },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform float uTime;
        void main() {
          vec2 p = mod(vUv * 6.28318530718, 6.28318530718) - 250.0;
          vec2 i = p; float c = 1.0; float t0 = uTime * .55 + 23.0;
          for (int n = 0; n < 5; n++) {
            float t = t0 * (1.0 - 3.5 / float(n + 1));
            i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
            c += 1.0 / length(vec2(p.x / (sin(i.x + t) / .005), p.y / (cos(i.y + t) / .005)));
          }
          c = 1.17 - pow(c / 5.0, 1.4);
          float v = pow(abs(c), 8.0);
          gl_FragColor = vec4(vec3(min(.45 + v * 2.6, 5.0)), 1.0);
        }`,
    }),
  );
  constructor() {
    shared.uCaustics.value = this.target.texture;
  }
  render(renderer: THREE.WebGLRenderer) {
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
  }
}

interface Patch {
  /** Declarations + `vec3 deform(vec3 p)`, applied to position and normal. */
  deform?: string;
  /** Statements that may change `diffuseColor`; `vLocal` is the undeformed position. */
  color?: string;
  uniforms?: Record<string, THREE.IUniform>;
}

/** Adds caustic light, depth-tinted sun and optional deformation to a standard material. */
export function submerge<T extends THREE.Material>(material: T, patch: Patch = {}): T {
  const isDepth = material instanceof THREE.MeshDepthMaterial;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, patch.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vWater; varying vec3 vLocal; varying vec3 vLocalN;\n${patch.deform ? `uniform float uTime;\n${patch.deform}` : ''}`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>\n vLocalN = objectNormal;\n${
          patch.deform
            ? `{ vec3 d0 = deform(position); const float e = .004;
                 vec3 dx = (deform(position + vec3(e,0,0)) - d0) / e;
                 vec3 dy = (deform(position + vec3(0,e,0)) - d0) / e;
                 vec3 dz = (deform(position + vec3(0,0,e)) - d0) / e;
                 objectNormal = normalize(mat3(cross(dy,dz), cross(dz,dx), cross(dx,dy)) * objectNormal); }`
            : ''
        }`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n vLocal = position;\n${patch.deform ? 'transformed = deform(position);' : ''}`,
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        { vec4 wp = vec4(transformed, 1.);
          #ifdef USE_INSTANCING
            wp = instanceMatrix * wp;
          #endif
          vWater = (modelMatrix * wp).xyz; }`,
      );
    if (isDepth) return;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vWater; varying vec3 vLocal; varying vec3 vLocalN;\n${WATER_GLSL}
        float hash3(vec3 p){ p = fract(p*.3183099+.1); p *= 17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
        float noise3(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
          return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x),mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
                     mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x),mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y),f.z); }`,
      )
      .replace('#include <color_fragment>', `#include <color_fragment>\n${patch.color ?? ''}`)
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        { float lod = clamp((SURFACE_Y - vWater.y) * .16, 0., 2.);
          vec3 sun = sunAt(vWater) * causticAt(vWater, lod);
          reflectedLight.directDiffuse *= sun; reflectedLight.directSpecular *= sun;
          vec3 amb = mix(vec3(.35,.6,.8), vec3(1.), smoothstep(-1., SURFACE_Y, vWater.y));
          reflectedLight.indirectDiffuse *= amb; reflectedLight.indirectSpecular *= amb; }`,
      );
  };
  material.customProgramCacheKey = () => (patch.deform ?? '') + (patch.color ?? '');
  return material;
}

/** Small light box used for reflections and ambient light under water. */
export function waterEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  scene.add(
    new THREE.Mesh(
      new THREE.SphereGeometry(10, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: `varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        fragmentShader: `varying vec3 d; void main(){ vec3 n = normalize(d);
          vec3 c = mix(vec3(.012,.05,.085), vec3(.03,.2,.33), smoothstep(-.7,.35,n.y));
          c = mix(c, vec3(.75,1.5,1.8), smoothstep(.5,.95,n.y));
          c += vec3(.02,.05,.06) * smoothstep(.0,-1.,n.y);
          gl_FragColor = vec4(c,1.); }`,
      }),
    ),
  );
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(scene, 0.02).texture;
  pmrem.dispose();
  return texture;
}

/** The underside of the water surface, with Snell's window. */
export function createSurface(): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(TANK.x * 2, -TANK.back).rotateX(Math.PI / 2);
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.ShaderMaterial({
      uniforms: { ...shared },
      side: THREE.DoubleSide,
      vertexShader: `varying vec3 w; void main(){ vec4 p = modelMatrix*vec4(position,1.); w = p.xyz; gl_Position = projectionMatrix*viewMatrix*p; }`,
      fragmentShader: /* glsl */ `
        varying vec3 w; uniform float uTime; uniform vec3 uSunDir;
        vec2 wave(vec2 p){ vec2 g = vec2(0.); float a = .05, f = .9;
          for (int i=0;i<6;i++){ float an = float(i)*2.4; vec2 d = vec2(cos(an), sin(an));
            g += d*a*cos(dot(p,d)*f + uTime*(.7+.35*float(i)) + 1.7*float(i) + .8*sin(p.y*f*.4+uTime*.3)); f *= 1.55; a *= .82; }
          return g; }
        void main(){
          vec3 v = normalize(w - cameraPosition); vec2 g = wave(w.xz);
          vec3 n = normalize(vec3(-g.x, -1., -g.y));
          vec3 r = refract(v, n, 1.333);
          vec3 below = mix(vec3(.01,.06,.10), vec3(.02,.16,.24), .5 + .5*g.x*4.);
          vec3 col = below;
          if (dot(r,r) > .01) {
            float s = max(dot(r, -uSunDir), 0.);
            float edge = smoothstep(0., .35, r.y);
            col = mix(below, vec3(.5,.95,1.15) + vec3(7.,7.5,7.)*pow(s,90.) + vec3(.8)*pow(s,6.), edge);
          }
          gl_FragColor = vec4(col, 1.);
        }`,
    }),
  );
  mesh.position.set(0, TANK.surface, TANK.back / 2);
  return mesh;
}
