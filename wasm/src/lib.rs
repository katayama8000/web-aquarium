//! Swimming simulation: flocking, avoidance, steering and instance matrices.
//!
//! JavaScript allocates schools here once, then reads and writes their arrays through views on the
//! linear memory. Goals, obstacles and threats are written by JavaScript before `school_update`.

use std::f32::consts::{PI, TAU};

// Keep in step with src/tank.ts; test/sim.test.ts compares the two.
const TANK_X: f32 = 17.0;
const TANK_BACK: f32 = -26.0;
const TANK_FLOOR: f32 = -0.6;
const TANK_SURFACE: f32 = 10.5;

const GX: usize = 34;
const GY: usize = 13;
const GZ: usize = 26;
const MAX_NEIGHBOURS: u32 = 22;
const NONE: u32 = u32::MAX;

pub const MAX_OBSTACLES: usize = 64;
pub const MAX_THREATS: usize = 8;

#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Sphere {
    x: f32,
    y: f32,
    z: f32,
    r: f32,
}

pub struct World {
    head: Vec<u32>,
    obstacles: [Sphere; MAX_OBSTACLES],
    threats: [Sphere; MAX_THREATS],
}

/// The order of the fields is the order of `PARAMS` in src/sim.ts.
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Params {
    length: f32,
    speed: f32,
    turn: f32,
    goal_weight: f32,
    goal_radius: f32,
    swirl: f32,
    amp: f32,
    stride: f32,
    clearance: f32,
    glide: f32,
    bank: f32,
    /// 0 = does not flock
    range: f32,
    separate: f32,
    align: f32,
    cohere: f32,
}

pub struct School {
    params: Params,
    pos: Vec<[f32; 3]>,
    dir: Vec<[f32; 3]>,
    goal: Vec<[f32; 3]>,
    speed: Vec<f32>,
    size: Vec<f32>,
    seed: Vec<f32>,
    bank: Vec<f32>,
    /// phase, amplitude, bend, unused
    swim: Vec<[f32; 4]>,
    matrix: Vec<[f32; 16]>,
    next: Vec<u32>,
    /// last flocking force; half of the school refreshes it each step
    social: Vec<[f32; 3]>,
    step: usize,
}

fn sand(x: f32, z: f32) -> f32 {
    let back = ((-z - 12.0) / 14.0).max(0.0);
    TANK_FLOOR
        + back * back * 1.1
        + 0.22 * (x * 0.31 + 1.3).sin() * (z * 0.27).cos()
        + 0.1 * (x * 0.83 + z * 0.61).sin()
}

fn cell(x: f32, y: f32, z: f32) -> usize {
    // float → integer casts saturate, so only the upper end needs clamping
    let cx = ((x + TANK_X) as usize).min(GX - 1);
    let cy = ((y + 1.0) as usize).min(GY - 1);
    let cz = ((z - TANK_BACK) as usize).min(GZ - 1);
    (cy * GZ + cz) * GX + cx
}

fn length(x: f32, y: f32, z: f32) -> f32 {
    (x * x + y * y + z * z).sqrt()
}

fn smooth(x: f32) -> f32 {
    let t = (x * 1.5).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

impl School {
    fn build_grid(&mut self, head: &mut [u32]) {
        head.fill(NONE);
        for (i, p) in self.pos.iter().enumerate() {
            let c = &mut head[cell(p[0], p[1], p[2])];
            self.next[i] = *c;
            *c = i as u32;
        }
    }

    /// Separation, alignment and cohesion.
    fn flock(&self, i: usize, head: &[u32]) -> [f32; 3] {
        let mut f = [0.0f32; 3];
        let q = &self.params;
        let [px, py, pz] = self.pos[i];
        let (range, sep) = (q.range, self.size[i] * q.separate);
        let (mut n, mut a, mut c) = (0u32, [0.0f32; 3], [0.0f32; 3]);
        // the starting cell varies per fish, so the neighbour limit is not biased to one side
        let m = if i & 1 == 1 { range } else { -range };
        'scan: for kx in [-1.0, 0.0, 1.0] {
            let x = px + kx * m;
            if x.abs() >= TANK_X {
                continue;
            }
            for ky in [-1.0, 0.0, 1.0] {
                let y = py + ky * m;
                if y <= -1.0 || y >= GY as f32 - 1.0 {
                    continue;
                }
                for kz in [-1.0, 0.0, 1.0] {
                    let z = pz + kz * m;
                    if z >= 0.0 || z <= TANK_BACK {
                        continue;
                    }
                    let mut j = head[cell(x, y, z)];
                    while j != NONE {
                        let k = j as usize;
                        j = self.next[k];
                        if k == i {
                            continue;
                        }
                        let o = self.pos[k];
                        let e = [o[0] - px, o[1] - py, o[2] - pz];
                        let d2 = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
                        if d2 > range * range || d2 < 1e-8 {
                            continue;
                        }
                        let d = d2.sqrt();
                        let dir = self.dir[k];
                        let w = if d < sep { 1.6 * (sep - d) / sep / d } else { 0.0 };
                        for v in 0..3 {
                            a[v] += dir[v];
                            c[v] += e[v];
                            f[v] -= e[v] * w;
                        }
                        n += 1;
                        if n >= MAX_NEIGHBOURS {
                            break 'scan;
                        }
                    }
                }
            }
        }
        if n > 0 {
            let n = n as f32;
            for v in 0..3 {
                f[v] += a[v] / n * q.align + c[v] / n / range * q.cohere;
            }
        }
        f
    }

    fn update(&mut self, t: f32, dt: f32, head: &mut [u32], obstacles: &[Sphere], threats: &[Sphere]) {
        let q = self.params;
        let flocking = q.range > 0.0;
        if flocking {
            self.build_grid(head);
        }
        let margin = (0.5 + q.length * 0.9).min(3.6);
        let wall = |d: f32| if d < margin { ((margin - d) / margin).powi(2) * 5.0 } else { 0.0 };

        for i in 0..self.pos.len() {
            let (len, sd) = (self.size[i], self.seed[i]);
            let [px, py, pz] = self.pos[i];
            let [dx, dy, dz] = self.dir[i];
            let mut f = [dx, dy * 0.6, dz];
            let mut hurry = 0.0f32;

            // goal, with a swirl around it so that schools mill instead of piling up
            let g = self.goal[i];
            let (gx, gy, gz) = (g[0] - px, g[1] - py, g[2] - pz);
            let gd = length(gx, gy * 1.4, gz).max(1e-6);
            let slack = if flocking { 0.35 } else { 0.0 };
            let pull = q.goal_weight * (gd / q.goal_radius - slack).clamp(0.0, 2.5) / gd;
            f[0] += gx * pull - gz / gd * q.swirl;
            f[1] += gy * pull;
            f[2] += gz * pull + gx / gd * q.swirl;

            if flocking {
                // the first step has no earlier force to reuse; i / 2 keeps both scan directions in each half
                if self.step == 0 || (i / 2 + self.step) % 2 == 0 {
                    self.social[i] = self.flock(i, head);
                }
                for v in 0..3 {
                    f[v] += self.social[i][v];
                }
            }

            // a little individual will
            f[0] += 0.22 * (t * (0.5 + sd * 0.5) + sd * 40.0).sin();
            f[1] += 0.11 * (t * (0.4 + sd * 0.4) + sd * 90.0).sin();
            f[2] += 0.22 * (t * (0.45 + sd * 0.5) + sd * 60.0).cos();

            // glass, walls, surface, sand
            let ground = sand(px, pz);
            f[0] += wall(px + TANK_X - 0.6) - wall(TANK_X - 0.6 - px);
            f[1] += wall(py - ground - q.clearance) - wall(TANK_SURFACE - 0.4 - py);
            f[2] += wall(pz - TANK_BACK - 1.8) - wall(-0.35 - pz);
            for b in obstacles {
                let e = [px - b.x, py - b.y, pz - b.z];
                let (d, reach) = (length(e[0], e[1], e[2]), b.r + margin);
                if d < reach {
                    let k = ((reach - d) / margin).powi(2) * 3.0 / d.max(1e-6);
                    f[0] += e[0] * k;
                    f[1] += e[1] * k * 1.2;
                    f[2] += e[2] * k;
                }
            }
            for b in threats {
                let e = [px - b.x, py - b.y, pz - b.z];
                let d = length(e[0], e[1], e[2]);
                if d < b.r && d > 1e-4 {
                    let near = 1.0 - d / b.r;
                    for v in 0..3 {
                        f[v] += e[v] * near * 7.0 / d;
                    }
                    hurry = hurry.max(near);
                }
            }

            // steer: turn towards the wanted direction, but never faster than the body allows
            let flat = f[0].hypot(f[2]).max(1e-5);
            f[1] = f[1].clamp(-flat * 0.6, flat * 0.6);
            let fl = length(f[0], f[1], f[2]);
            let f = f.map(|v| v / fl);
            let cos = (f[0] * dx + f[1] * dy + f[2] * dz).clamp(-1.0, 1.0);
            let limit = q.turn * (1.0 + hurry * 2.5) * dt;
            let ease = (limit / cos.acos().max(1e-5))
                .min(dt * q.turn * 2.2 * (1.0 + hurry * 2.0))
                .min(1.0);
            let mut n = [dx + (f[0] - dx) * ease, dy + (f[1] - dy) * ease, dz + (f[2] - dz) * ease];
            if cos < -0.95 {
                n[0] += dz * ease;
                n[2] -= dx * ease;
            }
            let nl = length(n[0], n[1], n[2]).max(1e-6);
            let [nx, ny, nz] = n.map(|v| v / nl);
            let yaw = (dz * nx - dx * nz) / dt.max(1e-4); // > 0 turns towards local +x

            let beat = if q.glide > 0.0 {
                smooth((t * (0.35 + sd * 0.25) + sd * 50.0).sin() + 1.0 - q.glide)
            } else {
                1.0
            };
            let want = q.speed * (0.85 + sd * 0.3) * (0.82 + 0.25 * beat) * (1.0 + hurry * 1.9);
            self.speed[i] += (want - self.speed[i]) * (dt * if hurry > 0.1 { 5.0 } else { 1.2 }).min(1.0);
            let v = self.speed[i];
            let p = [
                (px + nx * v * dt).clamp(-TANK_X + 0.3, TANK_X - 0.3),
                (py + ny * v * dt).min(TANK_SURFACE - 0.15).max(ground + 0.1),
                (pz + nz * v * dt).min(-0.15 - len * 0.1).max(TANK_BACK + 0.4),
            ];
            self.pos[i] = p;
            self.dir[i] = [nx, ny, nz];

            let bend = (yaw * len / v.max(0.05)).clamp(-1.1, 1.1);
            let amp = q.amp * (0.3 + 0.7 * beat) * (1.0 + hurry * 0.5 + (bend.abs() * 0.4).min(0.4));
            let follow = (dt * 4.0).min(1.0);
            let s = &mut self.swim[i];
            s[0] = (s[0] + TAU * v / (q.stride * len) * dt * (0.35 + 0.65 * beat)) % (200.0 * PI);
            s[1] += (amp - s[1]) * follow;
            s[2] += (bend - s[2]) * follow;

            // instance matrix: forward z, rolled into the turn
            self.bank[i] += ((yaw * q.bank).clamp(-0.75, 0.75) - self.bank[i]) * (dt * 3.0).min(1.0);
            let (sb, cb) = self.bank[i].sin_cos();
            let h = nx.hypot(nz).max(1e-6);
            let (sx, sz) = (nz / h, -nx / h); // side = up × forward
            let up = [ny * sz, nz * sx - nx * sz, -ny * sx];
            let y = [up[0] * cb + sx * sb, up[1] * cb, up[2] * cb + sz * sb];
            let x = [y[1] * nz - y[2] * ny, y[2] * nx - y[0] * nz, y[0] * ny - y[1] * nx];
            self.matrix[i] = [
                x[0] * len, x[1] * len, x[2] * len, 0.0,
                y[0] * len, y[1] * len, y[2] * len, 0.0,
                nx * len, ny * len, nz * len, 0.0,
                p[0], p[1], p[2], 1.0,
            ];
        }
        self.step = self.step.wrapping_add(1);
    }
}

// ------------------------------------------------------------------ exports

#[no_mangle]
pub extern "C" fn world_new() -> *mut World {
    Box::into_raw(Box::new(World {
        head: vec![NONE; GX * GY * GZ],
        obstacles: [Sphere::default(); MAX_OBSTACLES],
        threats: [Sphere::default(); MAX_THREATS],
    }))
}

/// # Safety
/// `world` must come from `world_new`.
#[no_mangle]
pub unsafe extern "C" fn world_obstacles(world: *mut World) -> *mut f32 {
    (*world).obstacles.as_mut_ptr().cast()
}

/// # Safety
/// `world` must come from `world_new`.
#[no_mangle]
pub unsafe extern "C" fn world_threats(world: *mut World) -> *mut f32 {
    (*world).threats.as_mut_ptr().cast()
}

#[no_mangle]
pub extern "C" fn school_new(count: usize) -> *mut School {
    Box::into_raw(Box::new(School {
        params: Params::default(),
        pos: vec![[0.0; 3]; count],
        dir: vec![[0.0; 3]; count],
        goal: vec![[0.0; 3]; count],
        speed: vec![0.0; count],
        size: vec![0.0; count],
        seed: vec![0.0; count],
        bank: vec![0.0; count],
        swim: vec![[0.0; 4]; count],
        matrix: vec![[0.0; 16]; count],
        next: vec![NONE; count],
        social: vec![[0.0; 3]; count],
        step: 0,
    }))
}

/// Address of one of a school's arrays; the order is that of `FIELDS` in src/sim.ts.
///
/// # Safety
/// `school` must come from `school_new`.
#[no_mangle]
pub unsafe extern "C" fn school_field(school: *mut School, field: u32) -> *mut f32 {
    let s = &mut *school;
    match field {
        0 => (&raw mut s.params).cast(),
        1 => s.pos.as_mut_ptr().cast(),
        2 => s.dir.as_mut_ptr().cast(),
        3 => s.goal.as_mut_ptr().cast(),
        4 => s.speed.as_mut_ptr(),
        5 => s.size.as_mut_ptr(),
        6 => s.seed.as_mut_ptr(),
        7 => s.swim.as_mut_ptr().cast(),
        8 => s.matrix.as_mut_ptr().cast(),
        _ => std::ptr::null_mut(),
    }
}

/// # Safety
/// Both pointers must come from this module.
#[no_mangle]
pub unsafe extern "C" fn school_update(school: *mut School, world: *mut World, t: f32, dt: f32, obstacles: usize, threats: usize) {
    let w = &mut *world;
    (*school).update(t, dt, &mut w.head, &w.obstacles[..obstacles], &w.threats[..threats]);
}

#[no_mangle]
pub extern "C" fn sand_height(x: f32, z: f32) -> f32 {
    sand(x, z)
}
