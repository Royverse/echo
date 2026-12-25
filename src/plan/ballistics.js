// The ball in flight, and the launch that puts it where a shot is aimed. The preview arc and the
// real kick both come from here, and the integration matches Ball.fixedUpdate, so what is drawn is
// what happens. Pure: plain { x, y, z } points in and out.
import { Config } from '../core/Config.js';

const P = Config.PHYSICS;
const G = P.GRAVITY;

/** Follows a launch until it reaches the plane z = toZ. Returns { x, y, t, path? } or null if it never gets there. */
export function fly(from, vel, spin, toZ, { dt = 1 / 120, keep = false, bounce = true } = {}) {
  let { x, y, z } = from;
  let { x: vx, y: vy, z: vz } = vel;
  let s = spin;
  const path = keep ? [x, y, z] : null;
  for (let t = 0; t < 4; t += dt) {
    if (Math.abs(s) > 0.01) { // Magnus: spin about the vertical bends the path sideways
      const ax = s * vz * P.BALL_MAGNUS;
      const az = -s * vx * P.BALL_MAGNUS;
      vx += ax * dt; vz += az * dt;
      s *= Math.exp(-P.BALL_SPIN_DECAY * dt);
    }
    vy -= G * dt;
    const drag = Math.exp(-P.BALL_AIR_DRAG * dt);
    vx *= drag; vz *= drag;
    x += vx * dt; y += vy * dt; z += vz * dt;
    if (y < P.BALL_RADIUS) {
      if (!bounce) return { x, y: -1, t, path };
      y = P.BALL_RADIUS; vy = Math.abs(vy) * P.BALL_RESTITUTION;
    }
    if (keep) path.push(x, y, z);
    if (z >= toZ) return { x, y, t, path };
    if (vz <= 0) return null;
  }
  return null;
}

/** The launch that sends the ball from `from` through `to` at about `speed` along the ground, allowing for drag and curl. */
export function aimAt(from, to, speed, spin = 0) {
  const dz = Math.max(0.5, to.z - from.z);
  const t = Math.max(0.12, Math.hypot(to.x - from.x, dz) / speed);
  const v = { x: (to.x - from.x) / t, z: dz / t, y: (to.y - from.y + 0.5 * G * t * t) / t };
  // Correct by what a trial flight misses by; three goes gets it within a couple of centimetres
  for (let i = 0; i < 4; i++) {
    const hit = fly(from, v, spin, to.z, { dt: 1 / 90, bounce: false });
    if (!hit) { v.z *= 1.1; v.y += 0.5; continue; }
    v.x += (to.x - hit.x) / Math.max(0.12, hit.t);
    v.y += (to.y - hit.y) / Math.max(0.12, hit.t);
  }
  return v;
}

/**
 * A chip: up over someone standing at `overZ` and down under the bar. Goes up steeply and slowly; the
 * nearer the player to beat, the steeper. Returns null when there isn't room for it to come down.
 */
export function chipOver(from, to, overZ, clear) {
  for (let speed = 13; speed >= 4.5; speed -= 0.5) {
    const v = aimAt(from, to, speed);
    const over = fly(from, v, 0, overZ);
    const end = fly(from, v, 0, to.z, { bounce: false });
    if (over && end && over.y >= clear && Math.abs(end.y - to.y) < 0.35) return v;
  }
  return null;
}
