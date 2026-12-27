import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { TANK } from './tank';
import { shared, WATER_GLSL } from './water';

const VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;
const RAY = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tDepth; uniform mat4 uInvProj, uCamWorld, uViewProj; uniform vec3 uCam;
vec3 worldAt(vec2 uv) {
  vec4 p = uInvProj * vec4(vec3(uv, texture(tDepth, uv).r) * 2. - 1., 1.);
  return (uCamWorld * vec4(p.xyz / p.w, 1.)).xyz;
}
// part of the ray that runs through water, as distances from the camera
vec2 wet(vec3 ro, vec3 rd, float len) {
  vec3 lo = vec3(${(-TANK.x).toFixed(1)}, ${(TANK.floor - 1).toFixed(1)}, ${TANK.back.toFixed(1)}), hi = vec3(${TANK.x.toFixed(1)}, ${TANK.surface.toFixed(1)}, 0.);
  vec3 a = (lo - ro) / rd, b = (hi - ro) / rd, mn = min(a, b), mx = max(a, b);
  return vec2(max(max(mn.x, max(mn.y, mn.z)), 0.), min(min(mx.x, min(mx.y, mx.z)), len));
}
const vec3 EXT = vec3(.120, .044, .032);
`;

/** Renders the scene, then adds light shafts, underwater absorption and floor reflections. */
class AquariumPass extends Pass {
  private scene3 = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  private fog = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private lit = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  private u = {
    ...shared,
    tDepth: { value: this.scene3.depthTexture }, tScene: { value: this.scene3.texture }, tFog: { value: this.fog.texture }, tLit: { value: this.lit.texture },
    uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uViewProj: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() },
    uFogSize: { value: new THREE.Vector2() },
  };
  private march = this.quad(/* glsl */ `
    ${RAY}${WATER_GLSL}
    float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
    void main(){
      vec3 d = worldAt(vUv) - uCam; float len = length(d); d /= len;
      vec2 s = wet(uCam, d, len); float path = max(s.y - s.x, 0.);
      if (path <= 0.) { gl_FragColor = vec4(0., 0., 0., 0.); return; }
      const int N = 30; vec3 sum = vec3(0.); float dt = path / float(N);
      float j = ign(gl_FragCoord.xy);
      float mu = dot(d, uSunDir), g = .55;
      float phase = .35 + .65 * (1. - g*g) / pow(1. + g*g + 2.*g*mu, 1.5);
      for (int i = 0; i < N; i++) {
        float t = (float(i) + j) * dt; vec3 p = uCam + d * (s.x + t);
        float depth = SURFACE_Y - p.y;
        float c = causticAt(p, 1.6 + depth * .1);
        float shaft = mix(.55, pow(c, 1.7) * 1.05, exp(-depth * .07));
        vec3 sun = sunAt(p) * shaft * phase * vec3(.22, .74, 1.);
        vec3 amb = mix(vec3(.006,.075,.19), vec3(.03,.34,.58), smoothstep(-1., SURFACE_Y, p.y));
        sum += exp(-EXT * t) * (sun * .021 + amb * .030) * dt;
      }
      gl_FragColor = vec4(sum, len);
    }`);
  private combine = this.quad(/* glsl */ `
    ${RAY}
    uniform sampler2D tScene, tFog; uniform vec2 uFogSize;
    void main(){
      vec3 d = worldAt(vUv) - uCam; float len = length(d); d /= len;
      vec2 s = wet(uCam, d, len); float path = max(s.y - s.x, 0.);
      vec3 col = texture(tScene, vUv).rgb;
      if (path > 0.) {
        // blur the noisy half-resolution shafts, but not across silhouettes
        vec3 f = vec3(0.); float w = 1e-5;
        for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
          vec4 q = texture(tFog, vUv + vec2(x, y) / uFogSize);
          float k = exp(-abs(q.a - len) * 3. / (1. + len * .12)) * exp(-float(x*x + y*y) * .22) + 1e-5;
          f += q.rgb * k; w += k;
        }
        col = col * exp(-EXT * path) + f / w;
        if (uCam.z > 0.) { // reflection on the acrylic
          float fres = .02 + .98 * pow(1. - abs(d.z), 5.);
          col *= 1. - fres;
        }
      }
      gl_FragColor = vec4(col, 1.);
    }`);
  private reflect = this.quad(/* glsl */ `
    ${RAY}
    uniform sampler2D tLit;
    float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5); }
    float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
    void main(){
      vec3 col = textureLod(tLit, vUv, 0.).rgb; vec3 p = worldAt(vUv);
      if (p.z > .72 && abs(p.y) < .012) {
        vec3 d = normalize(p - uCam); vec3 r = reflect(d, vec3(0., 1., 0.));
        if (r.z < -.01) {
          r.xy += (vec2(vn(p.xz*2.1), vn(p.xz*2.1+9.)) - .5) * .02;
          float t = -p.z / r.z; vec3 q = p + r * t;
          float in_ = smoothstep(${TANK.glass.x.toFixed(1)}+.3, ${TANK.glass.x.toFixed(1)}-.3, abs(q.x)) * smoothstep(${TANK.glass.bottom.toFixed(2)}-.1, ${TANK.glass.bottom.toFixed(2)}+.2, q.y) * smoothstep(${TANK.glass.top.toFixed(2)}+.3, ${TANK.glass.top.toFixed(2)}-.3, q.y);
          vec4 c = uViewProj * vec4(q, 1.); vec2 uv = c.xy / c.w * .5 + .5;
          vec2 e = smoothstep(vec2(-.25), vec2(.02), uv) * smoothstep(vec2(1.25), vec2(.98), uv);
          uv = clamp(uv, .004, .996);
          float lod = clamp(1.2 + t * .28, 0., 5.); vec3 a = vec3(0.);
          for (int i = -3; i <= 3; i++) a += textureLod(tLit, uv + vec2(0., float(i) * .006 * (1. + t * .15)), lod).rgb;
          float cosv = max(-d.y, 0.), f = .05 + .95 * pow(1. - cosv, 5.);
          float worn = .75 + .25 * vn(p.xz * 5.);
          col += a / 7. * f * in_ * e.x * e.y * worn * step(0., c.w);
        }
      }
      gl_FragColor = vec4(col, 1.);
    }`);

  constructor(private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) { super(); }
  private quad(fragmentShader: string) {
    return new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false }));
  }
  override setSize(w: number, h: number) {
    this.scene3.setSize(w, h);
    this.lit.setSize(w, h);
    const fw = Math.ceil(w / 2), fh = Math.ceil(h / 2);
    this.fog.setSize(fw, fh);
    this.u.uFogSize.value.set(fw, fh);
  }
  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget) {
    const cam = this.camera;
    renderer.setRenderTarget(this.scene3);
    renderer.clear();
    renderer.render(this.scene, cam);
    this.u.uInvProj.value.copy(cam.projectionMatrixInverse);
    this.u.uCamWorld.value.copy(cam.matrixWorld);
    this.u.uViewProj.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.u.uCam.value.setFromMatrixPosition(cam.matrixWorld);
    for (const [target, quad] of [[this.fog, this.march], [this.lit, this.combine], [writeBuffer, this.reflect]] as const) {
      renderer.setRenderTarget(target);
      quad.render(renderer);
    }
  }
}

export function createPipeline(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const composer = new EffectComposer(renderer);
  composer.addPass(new AquariumPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.22, 0.7, 1.1));
  composer.addPass(new OutputPass());
  const film = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uTime: shared.uTime },
    vertexShader: VERT,
    fragmentShader: /* glsl */ `varying vec2 vUv; uniform sampler2D tDiffuse; uniform float uTime;
      float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
      void main(){ vec2 q = vUv - .5; vec3 c = texture2D(tDiffuse, vUv).rgb;
        c *= 1. - dot(q,q) * .55; c += (h(gl_FragCoord.xy + fract(uTime)*61.) - .5) * .014; gl_FragColor = vec4(c, 1.); }`,
  });
  // ShaderPass clones uniforms; keep the clock shared
  film.uniforms.uTime = shared.uTime;
  film.material.uniforms.uTime = shared.uTime;
  composer.addPass(film);
  return composer;
}
