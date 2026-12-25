// Procedural goalkeeper with full FSM:
// SET -> SHUFFLE -> RUSH -> DIVE -> RECOVER,
// positioning along the ball-goal bisector, reaction delay,
// wind-up telegraph lean, and a read of the ball's flight, curl included.
import * as THREE from 'three';
import { Config } from '../core/Config.js';
import { events } from '../core/EventBus.js';
import { Robot } from './Robot.js';
import { RNG } from '../core/RNG.js';
import { fly } from '../plan/ballistics.js';

const TRACK_SPEED = Config.KEEPER.TRACK_SPEED;
const TRACK_BIAS = Config.KEEPER.TRACK_BIAS;
const DIVE_REACH = Config.KEEPER.DIVE_REACH;
const DIVE_SPEED = Config.KEEPER.DIVE_SPEED;
const CATCH = Config.KEEPER.CATCH;
const DIVE_TIME = Config.KEEPER.DIVE_TIME;
const RUSH_SPEED = Config.KEEPER.RUSH_SPEED;
const RECOVER_TIME = Config.KEEPER.RECOVER_TIME;

export class Goalkeeper {
  constructor(goal) {
    this.goal = goal;
    this.homeZ = goal.z - 0.6;
    this.half = goal.w / 2 - 0.5;

    this.fsmState = 'SET'; // 'SET' | 'SHUFFLE' | 'RUSH' | 'DIVE' | 'RECOVER'
    this.x = 0;
    this.z = this.homeZ;
    this.reachY = 1.0;
    this.diveT = 0;
    this.recoverT = 0;
    this.reactionTimer = 0;
    this.pendingShot = null;

    this.setX = 0;
    this.divePredX = 0;
    this.divePredY = 1.0;
    this.diveDir = 0;
    this.reachPoint = new THREE.Vector3(0, 1.0, this.homeZ);

    this.robot = new Robot({ body: 0x3f8f6b, trim: 0xe3f3ea, joint: 0x20382d, glow: 0x5dffb0, tip: 0xffe14d, light: false });
    this.mesh = this.robot.mesh;
    this.mesh.rotation.y = Math.PI; // facing up the pitch
    this.reset();
  }

  reset() {
    this.fsmState = 'SET';
    this.diveT = 0;
    this.recoverT = 0;
    this.reactionTimer = 0;
    this.pendingShot = null;
    this.reachY = 1;
    this.divePredY = 1;
    this.x = 0;
    this.z = this.homeZ;
    this.lastX = 0;
    this.mesh.position.set(0, this.robot.defaultHeight, this.homeZ);
  }

  onSave() {
    this.fsmState = 'RECOVER';
    this.recoverT = RECOVER_TIME;
    this.diveT = 0.2;
    events.emit('save', { keeper: 'gk', reachPoint: this.reachPoint });
  }

  /** Where and when the ball will cross his line, reading the curl on it. */
  _predictArrival(ball) {
    const hit = fly(ball.position, ball.vel, ball.spin, this.z, { dt: 0.02 });
    return hit ? { px: hit.x, py: Math.max(0.2, hit.y), t: hit.t } : { px: ball.position.x, py: 1, t: 9 };
  }

  /** Can he get something on a ball at this point? Hands at full stretch, or simply being in the way. */
  covers(b) {
    const dx = b.x - this.reachPoint.x;
    return Math.hypot(dx, b.y - this.reachPoint.y) < CATCH || (Math.abs(dx) < 0.45 && b.y < 1.95);
  }

  update(dt, ctx) {
    const ball = ctx.ball;
    const b = ball.position;
    const distToBall = Math.hypot(b.x - this.x, b.z - this.z);

    // Dynamic off-the-line positioning along the bisector to cut the angle
    const offLineDist = THREE.MathUtils.clamp((19 - distToBall) * 0.15, 0, Config.KEEPER.OFF_LINE);
    const targetZ = this.homeZ - (ctx.setPiece ? 0 : offLineDist);

    // Evaluate incoming shot
    const incoming = ball.vel.z > 3 && !ctx.possession && b.z < this.homeZ - 0.4 && b.z > this.homeZ - 18;

    if (this.fsmState === 'RECOVER') {
      this.recoverT -= dt;
      this.reachY += (1.0 - this.reachY) * Math.min(1, dt * 6);
      if (this.recoverT <= 0) {
        this.fsmState = 'SET';
      }
    } else if (this.fsmState === 'DIVE') {
      this.diveT = Math.max(0, this.diveT - dt);
      this.x += THREE.MathUtils.clamp(this.divePredX - this.x, -DIVE_SPEED * dt, DIVE_SPEED * dt);
      this.reachY += (this.divePredY - this.reachY) * Math.min(1, dt * 10);
      if (ball.vel.z < 1 || b.z > this.homeZ + 1.2 || this.diveT <= 0) {
        this.fsmState = 'RECOVER';
        this.recoverT = RECOVER_TIME;
      }
    } else if (incoming) {
      if (!this.pendingShot) {
        this.reactionTimer = RNG.range(...Config.KEEPER.REACTION);
        this.pendingShot = true;
      }
      this.reactionTimer -= dt;
      const { px, py, t } = this._predictArrival(ball);

      if (py > 2.5 && t < 2) {
        // Going over him: all he can do is backpedal and watch
        this.z = Math.min(this.homeZ, this.z + 1.5 * dt);
      } else if (t > DIVE_TIME * 0.8) {
        // Time to move his feet first
        this.x += THREE.MathUtils.clamp(THREE.MathUtils.clamp(px, -this.half, this.half) - this.x, -TRACK_SPEED * 0.55 * dt, TRACK_SPEED * 0.55 * dt);
      } else if (this.reactionTimer <= 0) {
        this.setX = this.x;
        const reach = DIVE_REACH * RNG.range(0.45, 1); // some dives are better than others
        this.divePredX = THREE.MathUtils.clamp(px, this.setX - reach, this.setX + reach);
        this.divePredY = THREE.MathUtils.clamp(py, 0.25, 2.6);
        this.diveDir = Math.sign(this.divePredX - this.setX) || 1;
        this.fsmState = 'DIVE';
        this.diveT = DIVE_TIME;
        this.pendingShot = false;
      }
    } else {
      this.pendingShot = false;

      // 1v1 Rush condition: loose ball or uncontrolled attacker within 6.5m
      if (distToBall < 6.5 && b.z > this.goal.z - 12 && !ctx.possession && !ctx.setPiece) {
        this.fsmState = 'RUSH';
        this.z += THREE.MathUtils.clamp(b.z - this.z, -RUSH_SPEED * dt, RUSH_SPEED * dt);
        this.x += THREE.MathUtils.clamp(b.x - this.x, -RUSH_SPEED * dt, RUSH_SPEED * dt);
      } else {
        // Shuffle along the line with central bias
        this.fsmState = 'SHUFFLE';
        this.z += (targetZ - this.z) * Math.min(1, dt * 4);
        const desiredX = THREE.MathUtils.clamp(b.x * TRACK_BIAS, -this.half, this.half);
        this.x += THREE.MathUtils.clamp(desiredX - this.x, -TRACK_SPEED * dt, TRACK_SPEED * dt);
        this.reachY += (1.0 - this.reachY) * Math.min(1, dt * 6);
      }
    }

    this.mesh.position.set(this.x, this.robot.defaultHeight, this.z);
    this.reachPoint.set(this.x, this.reachY, this.z);
    this.applyPose(dt, b);
  }

  applyPose(dt, b) {
    const diving = this.fsmState === 'DIVE' || (this.fsmState === 'RECOVER' && this.recoverT > RECOVER_TIME * 0.55);
    const side = this.diveDir;              // +1 dives toward +x; he faces the other way, so that is his right
    const high = this.divePredY > 1.3;
    const r = this.robot;
    r.look = { x: b.x, y: b.y, z: b.z };
    if (diving) {
      // Off the near leg, long, both hands at it
      r.stance = {
        tilt: side * (high ? 0.95 : 1.35), rigX: -side * 0.15, rigY: high ? 0.32 : -0.42, crouch: 0,
        lsX: -2.9, rsX: -2.9, lsZ: 0.1, rsZ: -0.1, leX: -0.1, reX: -0.1,
        [side > 0 ? 'ltX' : 'rtX']: -0.2, [side > 0 ? 'rtX' : 'ltX']: -0.8, [side > 0 ? 'rcX' : 'lcX']: 1.1,
      };
    } else {
      // Set: knees bent, hands out; up a little when he comes off his line
      const ready = this.pendingShot ? 0.75 : 0.42;
      r.stance = { crouch: ready, lsX: -0.55, rsX: -0.55, lsZ: 0.5, rsZ: -0.5, leX: -0.5, reX: -0.5 };
    }
    const v = (this.x - this.lastX) / dt;
    this.lastX = this.x;
    r.update(dt, { speed: diving ? 0 : Math.min(3, Math.abs(v)), heading: Math.PI });
  }
}
