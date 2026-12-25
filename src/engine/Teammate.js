// Nova, ECHO's teammate: the same robot in amber. Stays level and wide to offer a pass, makes runs
// when told to, and when the ball comes takes it down, holds it, and gives it back when ECHO needs it.
import * as THREE from 'three';
import { Config } from '../core/Config.js';
import { Steering } from '../orders/Steering.js';
import { Robot, KICK_CONTACT } from './Robot.js';

const { clamp } = THREE.MathUtils;
const LIMIT = Config.ARENA.RADIUS - 2;

export class Teammate {
  constructor() {
    this.robot = new Robot({ body: 0xb4a894, trim: 0xf0e6d4, joint: 0x4a4038, glow: 0xffab00, tip: 0xffd27a, light: false });
    this.mesh = this.robot.mesh;
    this.speed = 0;
    this.accel = 0;
    this.heading = 0;
    this.turnRate = 0;
    this.reset();
  }

  reset(x = 6, z = 1) {
    this.role = 'SUPPORT';   // SUPPORT | RUN | RECEIVE | HOLD
    this.runTo = null;
    this.wanted = false;     // ECHO has asked for the ball back
    this.still = false;      // ECHO is on its way over: wait there
    this.kickT = 0;
    this.side = 0;
    this.held = 0;
    this.speed = 0;
    this.turnRate = 0;
    this.heading = 0;
    this.mesh.position.set(x, this.robot.defaultHeight, z);
    this.robot.relax();
  }

  get settled() { return Math.abs(this.speed) < 0.6; }

  run(to) { this.role = 'RUN'; this.runTo = to; }
  receive() { this.role = 'RECEIVE'; this.t = 0; }
  give() { this.wanted = true; }

  /** @param ctx { ball, me, goalZ, hasBall, take(), giveBall() } */
  update(dt, ctx) {
    const p = this.mesh.position;
    const b = ctx.ball.position;
    let to = null;
    let max = Config.ROBOT.WALK_SPEED;
    let stop = 0.3;
    this.robot.look = { x: b.x, y: 0.6, z: b.z };

    if (ctx.hasBall) this.role = 'HOLD';
    else if (this.role === 'HOLD') { this.role = 'SUPPORT'; this.wanted = false; }

    switch (this.role) {
      case 'RUN': {
        to = this.runTo || { x: Math.sign(p.x || 1) * 6, z: Math.min(ctx.goalZ - 4, p.z + 9) };
        this.runTo = to;
        max = Config.ROBOT.RUN_SPEED;
        if (Math.hypot(to.x - p.x, to.z - p.z) < 0.5) this.arrived = true;
        break;
      }
      case 'RECEIVE': {
        this.t += dt;
        const { point } = Steering.predictIntercept(p, 5, b, ctx.ball.vel, this._aim ||= new THREE.Vector3());
        to = Math.hypot(b.x - p.x, b.z - p.z) < 2 ? { x: b.x, z: b.z } : point;
        max = 5.5;
        stop = 0.5;
        if (Math.hypot(b.x - p.x, b.z - p.z) < 1.3 && b.y < 2.2 && ctx.ball.horizontalSpeed < 15) { ctx.take(); this.role = 'HOLD'; this.held = 0; }
        else if (this.t > 4) this.role = 'SUPPORT';
        break;
      }
      case 'HOLD': {
        this.held = (this.held || 0) + dt;
        this.robot.look = { x: ctx.me.x, y: 1.6, z: ctx.me.z };
        this._face(ctx.me, dt);
        // Settled and facing ECHO: play it back, foot meeting ball at the clip's contact point
        if (this.wanted && this.held > 0.35 && Math.abs(this.turnRate) < 0.6 && !this.kickT) {
          this.kickT = this.robot.play('kick', { side: -1, style: 'tap', dur: 0.5 }) * KICK_CONTACT;
        }
        if (this.kickT) {
          this.kickT -= dt;
          if (this.kickT <= 0) { this.kickT = 0; this.wanted = false; this.role = 'SUPPORT'; ctx.giveBall(); }
        }
        this._move(dt, 0, this.turnRate);
        return;
      }
      default: {
        if (this.still) break;
        // Level with ECHO and a little ahead, on whichever side has more room
        const side = this.sideOf(ctx.me);
        to = { x: clamp(ctx.me.x + side * 6.5, -13, 13), z: clamp(ctx.me.z + 2.5, -18, ctx.goalZ - 4) };
        const far = Math.hypot(to.x - p.x, to.z - p.z);
        if (far < 1.8 && this.settled) to = null;         // close enough: don't fidget
        max = far > 5 ? Config.ROBOT.RUN_SPEED * 0.85 : Config.ROBOT.WALK_SPEED;
      }
    }

    if (to && this.still && this.role === 'SUPPORT') to = null;
    if (to) {
      const s = Steering.approach(p, this.heading, to, { max, stop });
      this._move(dt, s.speed, s.left < 0.1 ? 0 : s.turn);
    } else {
      this._face(this.still ? ctx.me : b, dt);
      this._move(dt, 0, this.turnRate);
    }
  }

  /** Which side of ECHO to stand on: stays put unless ECHO has clearly moved across. */
  sideOf(me) {
    if (me.x > 4) this.side = -1;
    else if (me.x < -4) this.side = 1;
    return (this.side ||= Math.sign(this.mesh.position.x - me.x) || 1);
  }

  _face(at, dt) {
    const p = this.mesh.position;
    const a = Math.atan2(at.x - p.x, at.z - p.z) - this.heading;
    const d = Math.atan2(Math.sin(a), Math.cos(a));
    const want = Math.abs(d) < 0.06 ? 0 : clamp(d * 5, -4, 4);
    this.turnRate += clamp(want - this.turnRate, -30 * dt, 30 * dt);
  }

  _move(dt, speed, turn) {
    const before = this.speed;
    const rate = (Math.abs(speed) > Math.abs(this.speed) ? 12 : 16) * dt;
    this.speed += clamp(speed - this.speed, -rate, rate);
    this.accel += ((this.speed - before) / dt - this.accel) * (1 - Math.exp(-14 * dt));
    this.turnRate += clamp(turn - this.turnRate, -30 * dt, 30 * dt);
    this.heading += this.turnRate * dt;
    const p = this.mesh.position;
    p.x += Math.sin(this.heading) * this.speed * dt;
    p.z += Math.cos(this.heading) * this.speed * dt;
    const r = Math.hypot(p.x, p.z);
    if (r > LIMIT) { p.x *= LIMIT / r; p.z *= LIMIT / r; }
    this.mesh.rotation.y = this.heading;
    this.robot.update(dt, { speed: this.speed, accel: this.accel, turnRate: this.turnRate, heading: this.heading });
  }
}
