import * as THREE from 'three';
import { TANK, sandHeight } from './tank';

export type Mode = 'hall' | 'dive' | 'follow' | 'orca';
export const HINTS: Record<Mode, string> = {
  hall: 'ドラッグで見回す ・ WASD / 矢印キーで歩く ・ ホイールで近づく',
  dive: 'ドラッグで見回す ・ WASD / 矢印キーで泳ぐ ・ Q / E で上下',
  follow: 'ドラッグで回り込む ・ ホイールで距離を変える',
  orca: 'ドラッグで回り込む ・ ホイールで距離を変える',
};

/** Hall walk, free dive and animal chase, with smooth flights between them. */
export class View {
  mode: Mode = 'hall';
  private pos = new THREE.Vector3(0, 1.65, 12.5);
  private yaw = 0;
  private pitch = 0.13;
  private orbit = { yaw: 0.9, pitch: 0.12, dist: 4.2 };
  private look = new THREE.Quaternion();
  private flight = 1;
  private from = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
  private keys = new Set<string>();
  private vel = new THREE.Vector3();
  private chaseYaw: number | null = null;

  constructor(private camera: THREE.PerspectiveCamera, el: HTMLElement, private subject: { p: THREE.Vector3; d: THREE.Vector3 }) {
    let id = -1, x = 0, y = 0;
    el.addEventListener('pointerdown', (e) => { if (id !== -1) return; id = e.pointerId; x = e.clientX; y = e.clientY; el.setPointerCapture(id); });
    el.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const dx = (e.clientX - x) * 0.0032, dy = (e.clientY - y) * 0.0032;
      x = e.clientX; y = e.clientY;
      if (this.chasing) {
        this.orbit.yaw -= dx;
        this.orbit.pitch = clamp(this.orbit.pitch + dy, -0.5, 1);
      } else {
        this.yaw += dx;
        this.pitch = clamp(this.pitch + dy, -1.35, 1.35);
      }
    });
    const end = (e: PointerEvent) => { if (e.pointerId === id) id = -1; };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const k = clamp(e.deltaY, -100, 100);
      if (this.chasing) this.orbit.dist = clamp(this.orbit.dist * (1 + k * 0.0015), 2.2, 13);
      else this.vel.addScaledVector(DIR.set(0, 0, 1).applyQuaternion(this.camera.quaternion), k * 0.02);
    }, { passive: false });
    addEventListener('keydown', (e) => { if (!e.metaKey && !e.ctrlKey && !e.altKey) this.keys.add(e.code); });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  private get chasing() { return this.mode === 'follow' || this.mode === 'orca'; }

  set(mode: Mode) {
    if (mode === this.mode) return;
    this.from.p.copy(this.camera.position);
    this.from.q.copy(this.camera.quaternion);
    this.flight = 0;
    this.mode = mode;
    this.vel.set(0, 0, 0);
    this.chaseYaw = null;
    this.yaw = 0;
    this.orbit.dist = mode === 'orca' ? 8.5 : 4.2;
    if (mode === 'hall') { this.pos.set(0, 1.65, 12.5); this.pitch = 0.13; }
    if (mode === 'dive') { this.pos.set(0, 2.6, -2.6); this.pitch = 0.14; }
  }

  update(t: number, dt: number) {
    const target = V1;
    if (this.chasing) {
      const heading = Math.atan2(this.subject.d.x, this.subject.d.z);
      this.chaseYaw ??= heading;
      this.chaseYaw += wrap(heading - this.chaseYaw) * Math.min(1, dt * 0.9);
      const a = this.chaseYaw + Math.PI + this.orbit.yaw, c = Math.cos(this.orbit.pitch), d = this.orbit.dist;
      target.set(Math.sin(a) * c * d, Math.sin(this.orbit.pitch) * d, Math.cos(a) * c * d).add(this.subject.p);
      this.keepInWater(target);
      M.lookAt(target, this.subject.p, UP);
      this.look.setFromRotationMatrix(M);
    } else {
      this.look.setFromEuler(E.set(this.pitch, this.yaw, 0));
      const k = (a: string, b: string) => (this.keys.has(a) || this.keys.has(b) ? 1 : 0);
      DIR.set(k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'), 0, k('KeyS', 'ArrowDown') - k('KeyW', 'ArrowUp')).applyQuaternion(this.look);
      if (this.mode === 'hall') DIR.y = 0;
      else DIR.y += k('KeyE', 'Space') - k('KeyQ', 'KeyQ');
      this.vel.addScaledVector(DIR, dt * 9).multiplyScalar(Math.exp(-dt * 3.2));
      this.pos.addScaledVector(this.vel, dt);
      if (this.mode === 'hall') {
        this.pos.set(clamp(this.pos.x, -17, 17), 1.65, clamp(this.pos.z, 1.9, 21));
      } else this.keepInWater(this.pos);
      target.copy(this.pos);
      if (this.mode === 'dive') target.y += Math.sin(t * 0.6) * 0.05;
    }
    if (this.flight < 1) {
      this.flight = Math.min(1, this.flight + dt / 2.6);
      const k = this.flight * this.flight * (3 - 2 * this.flight);
      this.camera.position.lerpVectors(this.from.p, target, k);
      this.camera.quaternion.slerpQuaternions(this.from.q, this.look, k);
    } else {
      this.camera.position.copy(target);
      this.camera.quaternion.copy(this.look);
    }
  }

  private keepInWater(p: THREE.Vector3) {
    p.x = clamp(p.x, -TANK.x + 0.8, TANK.x - 0.8);
    p.z = clamp(p.z, TANK.back + 4, -0.5);
    p.y = clamp(p.y, sandHeight(p.x, p.z) + 0.4, TANK.surface - 0.5);
  }
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const V1 = new THREE.Vector3(), DIR = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const E = new THREE.Euler(0, 0, 0, 'YXZ');
const M = new THREE.Matrix4();
