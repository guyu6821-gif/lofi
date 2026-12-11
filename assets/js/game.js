/* ==========================================================================
   game.js — the drive itself: chill physics, steering, camera, stats
   ========================================================================== */

import { CFG, HALF, TRACK_LEN, centerAt, elevAt, curvatureAt } from './world.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, rate, dt) => lerp(a, b, 1 - Math.exp(-rate * dt));

export const SPEED = {
  max: 3400,        // 34 m/s ≈ 122 km/h
  cruise: 2350,     // the speed the road "wants" you at
  accel: 640,
  coast: 240,
  brake: 2100,
  reverse: 260,
};

export class Drive {
  constructor(renderer, world, art) {
    this.renderer = renderer;
    this.world = world;
    this.art = art;

    this.s = 2400;
    this.x = 0;
    this.speed = 0;
    this.steer = 0;          // -1 … 1 (target)
    this.steerSmooth = 0;
    this.camX = 0;
    this.camYaw = 0;
    this.camYOffset = 0;
    this.throttle = false;
    this.braking = false;
    this.assist = false;
    this.car = 'silver';
    this.carView = 'straight';
    this.carW = 178;
    this.time = 0;
    this.distance = 0;       // metres travelled this session
    this.elapsed = 0;
    this.running = false;
    this.driftPhase = 0;
    this.bob = 0;
  }

  reset(keepDistance) {
    this.s = 2400;
    this.x = 0;
    this.speed = 0;
    this.steerSmooth = 0;
    this.camX = 0;
    this.camYaw = 0;
    this.time = 0;
    if (!keepDistance) {
      this.distance = 0;
      this.elapsed = 0;
    }
  }

  /* input comes as a small object: {left,right,gas,brake} */
  step(dt, input) {
    this.time += dt;
    if (this.running) this.elapsed += dt;

    const max = SPEED.max;
    let target = this.speed;

    if (input.brake) {
      // hold still at zero, gently reverse if pressed long
      if (this.speed > 0) target = Math.max(0, this.speed - SPEED.brake * dt);
      else target = Math.max(-SPEED.reverse, this.speed - SPEED.reverse * dt * 2);
      this.braking = this.speed > 20;
      this.throttle = false;
    } else if (input.gas) {
      this.braking = false;
      this.throttle = true;
      // ease in: strong from a standstill, tapering near top speed
      const bite = 1 - Math.pow(this.speed / max, 1.6);
      target = Math.min(max, this.speed + SPEED.accel * (0.35 + bite) * dt);
    } else {
      this.braking = false;
      this.throttle = false;
      // relax toward a lazy cruise, never fully stop on its own
      const coast = this.speed > SPEED.cruise ? SPEED.coast * dt : 0;
      target = Math.max(SPEED.cruise * 0.55, this.speed - coast);
    }

    this.speed = target;

    /* ── steering ── */
    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    this.steer = damp(this.steer, dir, dir === 0 ? 5.5 : 9, dt);

    const speed01 = clamp(Math.abs(this.speed) / max, 0, 1);
    // lateral authority grows with speed but is capped so it stays chill
    const authority = 620 * (0.25 + speed01 * 0.75);
    this.x += this.steerSmooth * authority * dt;

    // ease the steering input so the car never feels twitchy
    this.steerSmooth = damp(this.steerSmooth, this.steer, 7, dt);

    /* ── centrifugal drift through the bends ── */
    const k = curvatureAt(this.s);
    const pull = -k * this.speed * this.speed * 42;
    this.x += pull * dt;

    /* ── soft cruise assist: lean the car back to the centre ── */
    if (this.assist) {
      this.x = damp(this.x, 0, 0.55, dt);
    }

    /* keep on the tarmac, with a gentle rumble at the edges */
    const limit = HALF * 0.80;
    if (this.x > limit) { this.x = limit - (this.x - limit) * 0.15; this.edge = 1; }
    else if (this.x < -limit) { this.x = -limit - (this.x + limit) * 0.15; this.edge = 1; }
    else this.edge = Math.max(0, (this.edge || 0) - dt * 3);

    // touching gravel scrubs a little speed
    if (this.edge > 0.5) this.speed = Math.max(SPEED.cruise * 0.4, this.speed - 160 * dt);

    /* ── advance along the road ── */
    const ds = this.speed * dt;
    this.s += ds;
    if (this.s >= TRACK_LEN) this.s -= TRACK_LEN;
    if (this.s < 0) this.s += TRACK_LEN;
    this.distance += ds / 100;
    this.driftPhase += ds * 0.00002;

    /* ── camera ── */
    this.camX = damp(this.camX, this.x * 0.55, 3.2, dt);
    const h = 5000;
    const yawTarget = Math.atan2(centerAt(this.s + h) - centerAt(this.s - h), 2 * h);
    // unwrap
    let dy = yawTarget - this.camYaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    this.camYaw += dy * (1 - Math.exp(-6 * dt));

    // subtle bob & roll from the road surface
    const bump = Math.sin(this.s * 0.0021) * 0.5 + Math.sin(this.s * 0.0007) * 0.8;
    this.bob = damp(this.bob, speed01 * bump, 4, dt);
    this.camYOffset = damp(this.camYOffset, this.edge * Math.sin(this.time * 34) * 1.6, 20, dt);

    /* ── pick the sprite for this frame ── */
    const turning = Math.abs(this.steerSmooth);
    if (this.braking) this.carView = 'brake';
    else if (turning > 0.18) this.carView = this.steerSmooth > 0 ? 'turnR' : 'turnL';
    else this.carView = 'straight';
  }

  /* state handed to the renderer each frame */
  snapshot() {
    return {
      s: this.s,
      x: this.x,
      speed: this.speed,
      steer: this.steerSmooth,
      braking: this.braking,
      car: this.car,
      carView: this.carView,
      carW: this.carW,
      camX: this.camX,
      camY: this.camYOffset,
      camYBob: this.bob,
      yaw: this.camYaw,
      time: this.time,
      world: this.world,
      art: this.art,
      edge: this.edge,
    };
  }
}
