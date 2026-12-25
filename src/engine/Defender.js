// Procedural outfield defender & opponent agent with full FSM:
// JOCKEY -> PRESS -> COMMIT_TACKLE (snapshot target) -> RECOVER,
// or COVER_LANE for the one who isn't on the ball, with a shot-blocking hitbox.
import * as THREE from 'three';
import { Config } from '../core/Config.js';
import { events } from '../core/EventBus.js';
import { Robot } from './Robot.js';

const DEF_SPEED = Config.DEFENDER.SPEED;
const TACKLE_RANGE = Config.DEFENDER.TACKLE_RANGE;
const LUNGE_TIME = Config.DEFENDER.LUNGE_TIME;
const TACKLE_COOLDOWN = Config.DEFENDER.TACKLE_COOLDOWN;
const PRESSURE_RANGE = Config.DEFENDER.PRESSURE_RANGE;
const JOCKEY_DIST = Config.DEFENDER.JOCKEY_DIST;
const PATIENCE = Config.DEFENDER.PATIENCE;
const SET_PIECE = Config.DEFENDER.SET_PIECE;

export class Defender {
  constructor(goal, isSecondOpponent = false) {
    this.goal = goal;
    this.isSecondOpponent = isSecondOpponent;
    this.homeZ = goal.z - (isSecondOpponent ? 12 : 9);
    this.homeX = isSecondOpponent ? 4.0 : -2.0;

    this.fsmState = 'JOCKEY'; // 'JOCKEY' | 'PRESS' | 'COMMIT_TACKLE' | 'RECOVER' | 'CARRY' | 'SHOOT' | 'COVER_LANE'
    this.cooldown = 0;
    this.lungeT = 0;
    this.recoverT = 0;
    this.speedNow = 0;
    this.stride = 0;
    this.turnRate = 0;
    this.stunnedT = 0;
    this.shadowing = 0;     // how long he has been close enough to have a go
    this.snapshot = new THREE.Vector3(); // where the ball was when he committed, so a feint beats him

    // Shot blocking cylinder
    this.blockRadius = 0.3;
    this.blockHeight = 1.9;

    const kit = isSecondOpponent ? { body: 0xa8415f, trim: 0xf2d5dc, glow: 0xff5c8a } : { body: 0xb04a42, trim: 0xf4d9d3, glow: 0xff6a4d };
    this.robot = new Robot({ ...kit, joint: 0x3a2a33, tip: kit.glow, light: false });
    this.mesh = this.robot.mesh;
    this.heading = Math.PI;
    this.reset(this.homeX);
  }

  reset(x = this.homeX) {
    this.cooldown = 0;
    this.lungeT = 0;
    this.recoverT = 0;
    this.stunnedT = 0;
    this.shadowing = 0;
    this.speedNow = 0;
    this.heading = Math.PI;
    this.mesh.rotation.y = this.heading;
    this.fsmState = 'JOCKEY';
    this.mesh.position.set(x, this.robot.defaultHeight, this.homeZ);
    this.robot.relax();
  }

  stun(duration = 0.8) {
    this.stunnedT = duration;
    this.lungeT = 0;
    this.fsmState = 'RECOVER';
    this.robot.play('stumble', { dur: Math.max(0.95, duration) });
  }

  /**
   * Check if an in-flight ball intersects the defender's blocking cylinder.
   * @param {THREE.Vector3} ballPos 
   * @returns {boolean}
   */
  checkShotBlock(ballPos) {
    const me = this.mesh.position;
    const distHoriz = Math.hypot(ballPos.x - me.x, ballPos.z - me.z);
    return distHoriz < this.blockRadius + 0.36 && ballPos.y < this.blockHeight;
  }

  _moveToward(tx, tz, speed, dt) {
    const me = this.mesh.position;
    const dx = tx - me.x, dz = tz - me.z;
    const d = Math.hypot(dx, dz);
    // Ease up on arrival, and take a moment to get going
    const want = d > 0.05 ? Math.min(speed, d * 5) : 0;
    this.speedNow += THREE.MathUtils.clamp(want - this.speedNow, -18 * dt, 13 * dt);
    if (d > 0.02) {
      const s = Math.min(this.speedNow * dt, d);
      me.x += (dx / d) * s;
      me.z += (dz / d) * s;
      // Forward or back-pedalling, for the legs
      this.stride = this.speedNow * (Math.sin(this.heading) * dx + Math.cos(this.heading) * dz >= -0.2 * d ? 1 : -1);
    }
  }

  _face(tx, tz, dt) {
    const me = this.mesh.position;
    const a = Math.atan2(tx - me.x, tz - me.z) - this.heading;
    const step = Math.atan2(Math.sin(a), Math.cos(a)) * (1 - Math.exp(-9 * dt));
    this.heading += step;
    this.turnRate = step / dt;
    this.mesh.rotation.y = this.heading;
  }

  update(dt, ctx) {
    const b = ctx.ball.position;
    const me = this.mesh.position;
    this.turnRate = 0;
    this.robot.look = { x: b.x, y: 0.4, z: b.z };
    const toBall = Math.hypot(b.x - me.x, b.z - me.z);

    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.stunnedT > 0) {
      this.stunnedT -= dt;
      this.speedNow = 0;
      this.animate(dt);
      return;
    }

    ctx.setPressure(ctx.possession === 'robot' && toBall < PRESSURE_RANGE);
    const close = ctx.possession === 'robot' && toBall < TACKLE_RANGE + 0.9;
    this.shadowing = close ? this.shadowing + dt : Math.max(0, this.shadowing - dt * 2);
    const goes = this.shadowing > PATIENCE && this.cooldown <= 0;

    // A ball put down for a set piece: stand off it
    if (ctx.setPiece && this.fsmState !== 'COMMIT_TACKLE') {
      if (toBall < SET_PIECE) this._moveToward(me.x + ((me.x - b.x) / (toBall || 1)) * 2, me.z + ((me.z - b.z) / (toBall || 1)) * 2, DEF_SPEED * 0.8, dt);
      else this.speedNow = 0;
      this._face(b.x, b.z, dt);
      this.animate(dt);
      return;
    }
    // One goes to the ball, the other holds the space behind him
    if (!ctx.press && (this.fsmState === 'PRESS' || this.fsmState === 'JOCKEY')) this.fsmState = 'COVER_LANE';

    const goalZ = ctx.goalZ !== undefined ? ctx.goalZ : (ctx.goal ? ctx.goal.z : (this.goal ? this.goal.z : 23));

    // State Machine Evaluation
    switch (this.fsmState) {
      case 'COMMIT_TACKLE': {
        this.lungeT -= dt;
        // Drive toward snapshot target committed at start of tackle (so feints evade him!)
        this._moveToward(this.snapshot.x, this.snapshot.z, DEF_SPEED * 1.6, dt);
        this.animate(dt);

        if (this.lungeT <= 0) {
          const reBall = Math.hypot(b.x - me.x, b.z - me.z);
          if (ctx.possession === 'robot' && !ctx.shielding && reBall < TACKLE_RANGE) {
            ctx.onTackle();
            events.emit('tackle_won', { tackler: 'defender', cleanly: true });
          } else if (ctx.possession === 'robot') {
            events.emit('tackle_lost', { tackler: 'defender', reason: 'feint' });
          }
          this.fsmState = 'RECOVER';
          this.recoverT = Config.DEFENDER.RECOVER_LOCKOUT;
          this.shadowing = 0;
          this.cooldown = TACKLE_COOLDOWN;
        }
        break;
      }

      case 'RECOVER': {
        this.recoverT -= dt;
        this._moveToward(me.x, me.z + 1.0, DEF_SPEED * 0.4, dt);
        this._face(b.x, b.z, dt);
        this.animate(dt);
        if (this.recoverT <= 0) {
          this.fsmState = ctx.possession === 'robot' ? 'JOCKEY' : 'COVER_LANE';
        }
        break;
      }

      case 'PRESS': {
        this._moveToward(b.x, b.z + 0.5, DEF_SPEED, dt);
        this._face(b.x, b.z, dt);
        this.animate(dt);

        if (toBall < TACKLE_RANGE + 0.1 && goes) {
          // Commit to snapshot position of the ball at this instant
          this.snapshot.copy(b);
          this.fsmState = 'COMMIT_TACKLE';
          this.lungeT = LUNGE_TIME;
          this.robot.play('tackle');
        } else if (toBall > PRESSURE_RANGE + 1.5) {
          this.fsmState = 'JOCKEY';
        }
        break;
      }

      case 'JOCKEY': {
        // Hold distance from carrier, mirror lateral movement, stay goal-side
        const targetZ = Math.max(goalZ - 16, b.z + JOCKEY_DIST);
        const targetX = b.x * 0.85;
        this._moveToward(targetX, targetZ, DEF_SPEED * 0.8, dt);
        this._face(b.x, b.z, dt);
        this.animate(dt);

        if (toBall < TACKLE_RANGE + 0.4 && goes) {
          this.snapshot.copy(b);
          this.fsmState = 'COMMIT_TACKLE';
          this.lungeT = LUNGE_TIME;
          this.robot.play('tackle');
        } else if (toBall < PRESSURE_RANGE * 0.75) {
          this.fsmState = 'PRESS';
        }
        break;
      }

      case 'COVER_LANE':
      default: {
        // Off the ball: stay goal-side of Nova, which also leaves ECHO a way through
        const mx = ctx.mark.x;
        this._moveToward(mx - Math.sign(mx) * 1.2, Math.min(goalZ - 3.5, Math.max(ctx.mark.z + 2.4, goalZ - 14)), DEF_SPEED * 0.85, dt);
        this._face(b.x, b.z, dt);
        this.animate(dt);

        if (ctx.possession === 'robot' && ctx.press) {
          this.fsmState = toBall < PRESSURE_RANGE ? 'PRESS' : 'JOCKEY';
        }
        break;
      }
    }
  }

  animate(dt) {
    this.robot.update(dt, { speed: this.speedNow > 0.1 ? this.stride : 0, turnRate: this.turnRate, heading: this.heading });
  }
}
