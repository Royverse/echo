// What ECHO can do: one coroutine per kind of step. Each is resumed once per physics tick, moves the
// robot through the engine, and finishes by saying how it went (see PlanRunner for the contract).
//
// They all have the same shape, and it is what makes a step read as deliberate: look at the thing,
// go to it (following it if it moves), gather, act on the beat of the animation, follow through,
// and only then report. Nothing here jumps anywhere; if ECHO needs to be somewhere, it walks.
import * as THREE from 'three';
import { Config } from '../core/Config.js';
import { events } from '../core/EventBus.js';
import { Steering } from '../orders/Steering.js';
import { STEPS, PLACES } from '../plan/schema.js';
import { nameOf } from '../plan/words.js';
import { locate, weave, around, beyond, angleOf, dist, inBox, chipRange, CHIP_FROM } from '../plan/places.js';
import { aimAt, chipOver } from '../plan/ballistics.js';
import { CLIP_TIME, KICK_CONTACT } from './Robot.js';

const R = Config.ROBOT;
const STRIDE = R.STEP_SIZE;
const PACE = { walk: R.WALK_SPEED, run: R.RUN_SPEED };
const DRIBBLE = { walk: 3.2, run: 6.4, none: 5 };
const OK = { status: 'done' };
const LOST = { status: 'lost' };
const { clamp } = THREE.MathUtils;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Body {
  constructor(engine) {
    this.e = engine;
    this._dir = new THREE.Vector3();
    this._out = new THREE.Vector3();
    this.open = 0;              // the side of the goal ECHO has picked for a shot: +1 left, -1 right
  }

  // ------------------------------------------------------------------------ what the runner asks first

  get has() { return this.e.possession === 'robot'; }

  missing(step) {
    if (STEPS[step.type].needs !== 'ball' || this.has) return null;
    return step.type === 'kick' && this.deadBall ? null : 'ball';
  }

  /** A ball ECHO put down himself: it is struck where it lies, with a run-up. */
  get deadBall() { return this.e.left && this.e.ball.horizontalSpeed < 0.1; }

  pointless(step) {
    const e = this.e;
    if (step.type === 'topple' && this.cone(step.to)?.down) return 'it\'s already down';
    if (step.type === 'nutmeg') {
      const d = this.nearestDefender();
      if (!d || dist(d, this.at) > 11) return 'nobody near enough';
    }
    if (step.how === 'past' && step.to === 'defender' && !this.nearestDefender()) return 'nobody to go past';
    return null;
  }

  hold() {
    const e = this.e;
    e.nav = null;
    e.turnTo = null;
    e.robot.brace = 0;
    e.robot.look = null;
    e.shielding = false;
    e.teammate.still = false;
    if (e.robot.clip) e.robot.relax();
    if (e.juggling) e.stopJuggling();
  }

  /** Look at what the next step is about, just before turning to it. */
  glance(step) {
    const id = step.to || step.over || step.at || step.for || (step.type === 'kick' ? 'goal' : step.type === 'collect' ? 'ball' : null);
    const t = id && locate(id, this.world());
    if (t) this.lookAt(t);
  }

  // ----------------------------------------------------------------------------------- small helpers

  get at() { return this.e.robot.mesh.position; }

  world() {
    const e = this.e;
    const xz = (p) => ({ x: p.x, z: p.z });
    const me = xz(this.at);
    return {
      me, ball: xz(e.ball.position), nova: xz(e.teammate.mesh.position), keeper: { x: e.keeper.x, z: e.keeper.z },
      defender: xz((this.nearestDefender() || e.defender.mesh.position)), you: e.viewer(), cones: e.cones.places, hasBall: this.has,
    };
  }

  nearestDefender() {
    const e = this.e;
    const near = [e.defender, e.defender2].map((d) => d.mesh.position).filter((p) => Math.hypot(p.x, p.z) < Config.ARENA.RADIUS + 1);
    return near.sort((a, b) => dist(a, this.at) - dist(b, this.at))[0] || null;
  }

  /**
   * What a step is about, asked again every tick. Things that move are looked up afresh; a part of the
   * pitch, or "the cone" (whichever was nearest), is settled once and stays put for the whole step.
   */
  target(id, memo) {
    if (PLACES.includes(id) || id === 'you') return (memo.place ??= locate(id, this.world()));
    if (id === 'cone') return locate((memo.cone ??= locate(id, this.world()).id), this.world());
    return locate(id, this.world());
  }

  cone(id) { return this.e.cones.get(locate(id, this.world())?.id); }
  lookAt(t, y = 0.6) { this.e.robot.look = t ? { x: t.x, y, z: t.z } : null; }
  *beat(t) { while (t > 0) t -= yield; }

  /** Resumes until `until` is true or the time runs out; true if it happened. */
  *watch(until, limit) {
    for (let t = 0; t < limit; t += yield) if (until()) return true;
    return until();
  }

  /** Turn to a heading, or to face a point, and settle there. */
  *turnTo(to, { limit = 2.5, exact = 0.05 } = {}) {
    const e = this.e;
    for (let t = 0; t < limit; t += yield) {
      const p = typeof to === 'function' ? to() : to;
      const h = typeof p === 'number' ? p : Math.atan2(p.x - this.at.x, p.z - this.at.z);
      e.turnTo = h;
      if (Math.abs(wrap(h - e.heading)) < exact && Math.abs(e.turnRate) < 0.35) break;
    }
    e.turnTo = null;
  }

  /** Push a direction sideways so ECHO goes round the things in the way instead of through them. */
  clearOf(to, things) {
    const p = this.at;
    this._dir.set(to.x - p.x, 0, to.z - p.z);
    const d = this._dir.length();
    if (d < 0.6) return to;
    this._dir.divideScalar(d);
    let side = 0;
    for (const { x, z, r } of things) {
      const ox = x - p.x;
      const oz = z - p.z;
      const along = ox * this._dir.x + oz * this._dir.z;
      if (along < 0.1 || along > Math.min(d + 0.4, r * 3)) continue;
      const off = ox * this._dir.z - oz * this._dir.x;  // how far to one side of the line it stands
      const room = r - Math.abs(off);
      if (room > 0) side += (off > 0 ? -1 : 1) * room * (1.5 - along / (r * 3));
    }
    if (!side) return to;
    const reach = Math.min(d, 3);
    return { x: p.x + this._dir.x * reach + this._dir.z * side * 1.5, z: p.z + this._dir.z * reach - this._dir.x * side * 1.5 };
  }

  obstacles(except) {
    const e = this.e;
    const list = e.cones.all.filter((c) => !c.down && c.id !== except).map((c) => ({ x: c.x, z: c.z, r: 0.85 }));
    if (except !== 'nova') list.push({ ...xzr(e.teammate.mesh.position, 1.1) });
    if (except !== 'defender') for (const d of [e.defender, e.defender2]) list.push(xzr(d.mesh.position, this.has ? 2.1 : 1));
    return list;
  }

  /** Walk to a point that may be moving. Returns 'there', 'lost' or 'late'. */
  *travel(point, { max, stop = 0, flow = false, ball = false, except, limit = 12, near = 0.12, until } = {}) {
    const e = this.e;
    let best = Infinity;   // nearest so far, and when: no nearer for a while means the way round isn't working
    let since = 0;
    for (let t = 0; t < limit; t += yield) {
      if (ball && !this.has) return 'lost';
      if (until?.()) return 'there';
      const to = point();
      const d = dist(to, this.at);
      if (d - stop < (flow ? 0.7 : near) && (flow || Math.abs(e.speed) < 1)) return 'there';
      if (d < best - 0.3) { best = d; since = t; }
      if (t - since > 2.4) { best = Infinity; since = t; }
      if (t - since > 1.2 && d - stop < 1.9) return 'there'; // somebody is standing on it: near enough
      const via = t - since > 1.4 ? to : this.clearOf(to, this.obstacles(except)); // then shoulder through
      e.nav = { to: via, max: typeof max === 'function' ? max() : max, stop: via === to ? stop : 0, flow: flow || via !== to };
    }
    return 'late';
  }

  *along(points, opts, memo = {}) {
    for (let i = 0; i < points.length; i++) {
      memo.path = points.slice(i); // what's left of the way, for the line on the pitch
      memo.progress = i / points.length;
      const r = yield* this.travel(() => points[i], { flow: i < points.length - 1, limit: 6, ...opts });
      if (r === 'lost') return r;
    }
    return 'there';
  }

  // ----------------------------------------------------------------------------------- the ball first

  *fetch(step, back) {
    const e = this.e;
    e.left = false;
    for (let t = 0; t < 12 && !this.has;) {
      // It's in the net, perhaps only just: kick off again, which gives it to him
      if (e.ballState === 'goal' || e.cutting) {
        e.kickOffSoon();
        e.turnTo = null;
        t += yield;
        continue;
      }
      // Nova has it, or is about to: ask for it back and be ready for it
      if (e.possession === 'nova' || e.teammate.role === 'RECEIVE') {
        e.teammate.give();
        this.lookAt(e.teammate.mesh.position, 1.4);
        e.turnTo = Math.atan2(e.teammate.mesh.position.x - this.at.x, e.teammate.mesh.position.z - this.at.z);
        t += yield;
        continue;
      }
      e.turnTo = null;
      const b = e.ball.position;
      this.lookAt(b, b.y);
      const { point } = Steering.predictIntercept(this.at, 6, b, e.ball.vel, this._out);
      const edge = Config.ARENA.RADIUS - 1.6;
      const r = Math.hypot(point.x, point.z);
      const to = r > edge ? { x: (point.x * edge) / r, z: (point.z * edge) / r } : point;
      const gap = dist(b, this.at);
      e.nav = { to, max: back || step.pace === 'run' || gap > 5 ? R.RUN_SPEED : 4.4, stop: 0.5, flow: e.ball.horizontalSpeed > 2 };
      t += yield;
    }
    e.turnTo = null;
    return this.has || 'I can\'t get to the ball.';
  }

  *perform(step, memo, next) {
    const r = yield* this[step.type](step, memo, next);
    this.e.nav = null;
    this.e.robot.brace = 0;
    return r;
  }

  // ------------------------------------------------------------------------------------------- moving

  *go(s, m) {
    const e = this.e;
    const t = this.target(s.to, m);
    const max = PACE[s.pace] || clamp(2.6 + dist(t, this.at) * 0.2, R.WALK_SPEED, 4.4); // steps out when it's a long way
    if (s.to === 'nova') e.teammate.still = true;
    try {
      if (s.to === 'you') { e.holdCamera(true); yield* this.turnTo(t); }
      if (s.how) return yield* this.goRound(s, t, max, false, m);
      if (s.to === 'ball') {
        if (this.has) { yield* this.beat(0.25); return OK; }
        const got = yield* this.fetch({ pace: s.pace || 'walk' }, false);
        return got === true ? OK : { status: 'failed', why: got };
      }
      const look = () => { const q = this.target(s.to, m); this.lookAt(q, ['keeper', 'nova', 'defender'].includes(s.to) ? 1.5 : 0.4); return q; };
      const start = m.from ??= dist(t, this.at);
      const r = yield* this.travel(() => { const q = look(); m.progress = clamp(1 - (dist(q, this.at) - q.gap) / Math.max(0.5, start - q.gap), 0, 1); return q; },
        { max: s.to === 'defender' ? R.RUN_SPEED : max, stop: t.gap, except: s.to === 'cone' ? t.id : s.to, limit: 16 });
      return r === 'there' ? OK : { status: 'failed', why: `I can't get to ${nameOf(s.to)}.` };
    } finally {
      e.teammate.still = false;
      if (s.to === 'you') e.holdCamera();
    }
  }

  *goRound(s, t, max, ball, m) {
    const w = this.world();
    const pts = s.how === 'through' ? (s.to === 'cones' ? weave(w) : beyond(t, w.me, 2.4, 0.9)) : s.how === 'past' ? beyond(t, w.me) : around(t, w.me, t.gap > 1.5 ? 2 : 1.5);
    const r = yield* this.along(pts, { max, ball, except: t.id }, m);
    return r === 'lost' ? LOST : OK;
  }

  *move(s, m) {
    const e = this.e;
    const total = (s.steps || R.DEFAULT_MOVE_STEPS) * STRIDE;
    const max = PACE[s.pace] || R.WALK_SPEED;
    if (s.dir === 'backward') { // backs up, still facing the way it was
      m.gone ??= 0;
      while (m.gone < total) {
        e.nav = { back: Math.min(2.6, Math.sqrt(2 * 7 * (total - m.gone)) + 0.15) };
        m.gone += Math.abs(e.speed) * (yield);
        m.progress = m.gone / total;
        if (e.atWall) break;
      }
      return OK;
    }
    if (!m.to) {
      const a = e.heading + angleOf(s.dir);
      m.to = this.inside({ x: this.at.x + Math.sin(a) * total, z: this.at.z + Math.cos(a) * total });
    }
    yield* this.travel(() => { m.progress = 1 - dist(m.to, this.at) / total; return m.to; }, { max, limit: 4 + total / max });
    return OK;
  }

  inside(p, margin = 1.4) {
    const r = Math.hypot(p.x, p.z);
    const edge = Config.ARENA.RADIUS - margin;
    return r > edge ? { x: (p.x * edge) / r, z: (p.z * edge) / r } : p;
  }

  *turnBy(angle) {
    const e = this.e;
    let left = Math.abs(angle);
    const dir = Math.sign(angle);
    while (left > 0.04) {
      e.nav = { spin: dir * Math.max(0.5, Math.min(4.6, left * 6)) };
      left -= Math.abs(e.turnRate) * (yield);
    }
  }

  *turn(s) {
    const angle = s.dir === 'around' ? Math.PI : THREE.MathUtils.degToRad(s.degrees || 90) * (s.dir === 'right' ? -1 : 1);
    this.lookAt(null);
    this.e.sound.playTurn();
    yield* this.turnBy(angle);
    yield* this.beat(0.1);
    return OK;
  }

  *face(s) {
    const e = this.e;
    if (s.to === 'you') e.holdCamera();
    yield* this.turnTo(() => { const t = locate(s.to, this.world()); this.lookAt(t, s.to === 'ball' ? 0.3 : 1.4); return t; });
    yield* this.beat(0.3);
    return OK;
  }

  *jump(s) {
    const e = this.e;
    const over = s.over && locate(s.over, this.world());
    if (!over) {
      yield* this.gather(0.16);
      e.jump();
      yield* this.watch(() => !e.airborne, 2);
      yield* this.beat(0.16);
      return OK;
    }
    if (this.has) e.leaveBall();
    this.lookAt(over, 0.4);
    yield* this.turnTo(over);
    // Needs a run at it: back off first when it's too close
    if (dist(over, this.at) < 2.5) {
      for (let t = 0; t < 2 && dist(over, this.at) < 2.7; t += yield) e.nav = { back: 2.8 };
      e.nav = null;
      yield* this.watch(() => Math.abs(e.speed) < 0.2, 0.6);
    }
    const far = { x: over.x + (over.x - this.at.x), z: over.z + (over.z - this.at.z) };
    for (let t = 0; t < 4 && dist(over, this.at) > 1.5; t += yield) {
      e.nav = { to: far, max: 5.4, flow: true };
      e.robot.brace = clamp((2.3 - dist(over, this.at)) * 0.7, 0, 0.6);
    }
    e.robot.brace = 0;
    e.nav = { coast: 5.2 };
    e.jump();
    this.lookAt(far, 0.4);
    for (; ;) { e.nav = { coast: 5.2 }; yield; if (!e.airborne) break; }
    e.nav = null;
    yield* this.watch(() => Math.abs(e.speed) < 0.4, 0.8);
    return OK;
  }

  /** Bend, for a beat, before something quick. */
  *gather(t) {
    const total = t;
    while (t > 0) { this.e.robot.brace = 0.75 * (1 - t / total); t -= yield; }
    this.e.robot.brace = 0;
  }

  // -------------------------------------------------------------------------------------- on the ball

  *collect() {
    if (this.has) { yield* this.beat(0.2); return OK; }
    const got = yield* this.fetch({}, false);
    return got === true ? OK : { status: 'failed', why: got };
  }

  /** How fast to run with it: a burst when a defender is close enough to have a go. */
  dribblePace(pace) {
    const d = this.nearestDefender();
    const base = DRIBBLE[pace] || DRIBBLE.none;
    return d && dist(d, this.at) < 3.4 ? Math.max(base, 6.6) : base;
  }

  *dribble(s, m) {
    const max = () => this.dribblePace(s.pace);
    let r;
    if (!s.to) {
      if (s.dir === 'backward') { yield* this.turnBy(Math.PI); s = { ...s, dir: 'forward' }; }
      const total = (s.steps || 4) * STRIDE;
      m.to ??= this.inside({ x: this.at.x + Math.sin(this.e.heading + angleOf(s.dir || 'forward')) * total, z: this.at.z + Math.cos(this.e.heading + angleOf(s.dir || 'forward')) * total }, 2.5);
      r = yield* this.travel(() => { m.progress = 1 - dist(m.to, this.at) / total; return m.to; }, { max, ball: true, limit: 10 });
    } else {
      const t = this.target(s.to, m);
      this.lookAt(t, 0.5);
      if (s.how === 'past' && s.to === 'defender') return yield* this.takeOn();
      if (s.how) return yield* this.goRound(s, t, max, true, m);
      const start = m.from ??= dist(t, this.at);
      r = yield* this.travel(() => { const q = this.target(s.to, m); m.progress = clamp(1 - dist(q, this.at) / Math.max(1, start), 0, 1); return q; },
        { max, ball: true, stop: t.gap, except: t.id, limit: 14, until: s.to === 'box' ? () => inBox(this.at) && this.at.z > 16.8 : undefined });
    }
    return r === 'lost' ? LOST : r === 'late' ? { status: 'failed', why: 'They won\'t let me through.' } : OK;
  }

  *put(s) {
    const e = this.e;
    const t = locate(s.to, this.world());
    const gap = t.gap ? t.gap + 0.4 : 0.72; // stops short, so it's the ball that ends up on the spot
    const r = yield* this.travel(() => t, { max: () => this.dribblePace(s.pace), ball: true, stop: gap, except: t.id, near: 0.06 });
    if (r === 'lost') return LOST;
    if (!t.gap) yield* this.turnTo(t, { exact: 0.03 });
    this.lookAt(e.ball.position, 0.3);
    e.robot.play('trap');
    yield* this.beat(CLIP_TIME.trap * 0.4);
    if (!this.has) return LOST;
    e.leaveBall(t.gap ? null : t);
    yield* this.beat(CLIP_TIME.trap * 0.6);
    return OK;
  }

  *trap() {
    this.e.robot.play('trap');
    this.e.sound.playTouch();
    yield* this.beat(CLIP_TIME.trap);
    return OK;
  }

  *shield(s) {
    const e = this.e;
    const total = s.secs || 2;
    e.shielding = true;
    try {
      for (let t = 0; t < total; t += yield) {
        if (!this.has) return LOST;
        const d = this.nearestDefender();
        if (d) { e.turnTo = Math.atan2(this.at.x - d.x, this.at.z - d.z); this.lookAt(d, 1.4); }
        e.robot.brace = 0.35;
      }
      return OK;
    } finally { e.shielding = false; e.turnTo = null; }
  }

  *juggle(s) {
    const e = this.e;
    const n = s.count || 12;
    this.lookAt(e.ball.position, 0.8);
    yield* this.gather(0.12);
    e.startJuggling();
    let side = 1;
    // Thigh comes up to meet it: start the lift so its top lands on the ball's arrival
    let lifted = false;
    while (e.juggleStreak < n && e.juggling) {
      e.robot.look = { x: e.ball.position.x, y: e.ball.position.y, z: e.ball.position.z };
      if (!lifted && e.juggleIn < CLIP_TIME.touch * 0.45) { e.robot.play('touch', { side }); side = -side; lifted = true; }
      if (e.juggleIn > CLIP_TIME.touch * 0.6) lifted = false;
      yield;
    }
    e.stopJuggling();
    yield* this.watch(() => this.has, 1.2);
    return OK;
  }

  // ------------------------------------------------------------------------------------ beating a man

  *feint(s) {
    const e = this.e;
    const dir = s.dir === 'right' ? -1 : 1;
    const h = e.heading;
    const d = this.nearestDefender();
    if (d && dist(d, this.at) < 4) this.lookAt(d, 1.2);
    e.robot.play('feint', { side: dir });
    let beat = false;
    const total = CLIP_TIME.feint;
    for (let t = 0; t < total; t += yield) {
      const k = clamp((t / total - 0.32) / 0.5, 0, 1);
      e.slide = { x: Math.cos(h) * dir, z: -Math.sin(h) * dir, v: Math.sin(k * Math.PI) * 7.4 }; // sells it, then goes
      if (!beat && t > total * 0.4) {
        beat = true;
        for (const who of [e.defender, e.defender2]) {
          if (dist(who.mesh.position, this.at) < 3.4) { who.stun(0.9); events.emit('feint_beat', {}); }
        }
      }
    }
    e.slide = null;
    return OK;
  }

  /** Run at the nearest defender, sell him one way, go the other, and be gone. */
  *takeOn() {
    const e = this.e;
    const who = [e.defender, e.defender2].sort((a, b) => dist(a.mesh.position, this.at) - dist(b.mesh.position, this.at))[0];
    const d = who.mesh.position;
    for (let t = 0; t < 6 && dist(d, this.at) > 3.1; t += yield) {
      if (!this.has) return LOST;
      this.lookAt(d, 1.2);
      e.nav = { to: d, max: 5, flow: true };
    }
    if (!this.has) return LOST;
    const side = this.at.x > 5 ? 'right' : this.at.x < -5 ? 'left' : d.x > this.at.x ? 'right' : 'left'; // into the room
    yield* this.feint({ dir: side });
    const to = this.inside({ x: this.at.x + Math.sin(e.heading) * 5, z: this.at.z + Math.cos(e.heading) * 5 }, 2);
    this.lookAt(to, 0.6);
    const r = yield* this.travel(() => to, { max: 6.8, ball: true, flow: true, limit: 3 });
    return r === 'lost' ? LOST : OK;
  }

  /** Play the ball ahead and get it back. */
  *chase(limit = 4) {
    const e = this.e;
    for (let t = 0; t < limit && !this.has; t += yield) {
      const b = e.ball.position;
      this.lookAt(b, b.y);
      e.nav = { to: this.inside({ x: b.x + e.ball.vel.x * 0.18, z: b.z + e.ball.vel.z * 0.18 }), max: R.RUN_SPEED * 1.1, flow: true };
    }
    return this.has ? OK : LOST;
  }

  *flick() {
    const e = this.e;
    yield* this.gather(0.1);
    e.robot.play('flick');
    yield* this.beat(CLIP_TIME.flick * 0.5);
    if (!this.has) return LOST;
    e.play({ x: Math.sin(e.heading) * 4.6, y: 10.4, z: Math.cos(e.heading) * 4.6 }, { free: 0.8, sound: 0.6 });
    events.emit('flick_success', {});
    yield* this.beat(CLIP_TIME.flick * 0.25);
    return yield* this.chase();
  }

  *knock(s) {
    const e = this.e;
    const speed = 7.5 + (s.steps || 5) * 0.5;
    e.robot.play('kick', { side: -1, style: 'tap', dur: 0.4 });
    yield* this.beat(0.4 * KICK_CONTACT);
    if (!this.has) return LOST;
    e.play({ x: Math.sin(e.heading) * speed, y: 0, z: Math.cos(e.heading) * speed }, { free: 0.35, sound: 0.4 });
    return yield* this.chase();
  }

  *nutmeg() {
    const e = this.e;
    const who = [e.defender, e.defender2].sort((a, b) => dist(a.mesh.position, this.at) - dist(b.mesh.position, this.at))[0];
    const d = who.mesh.position;
    // Straight at him, until he has to decide
    for (let t = 0; t < 6 && dist(d, this.at) > 2.7; t += yield) {
      if (!this.has) return LOST;
      this.lookAt(d, 0.6);
      e.nav = { to: d, max: 4.6, flow: true };
    }
    if (dist(d, this.at) > 3.4) return { status: 'skipped', why: 'he backed off' };
    yield* this.turnTo(d, { exact: 0.12, limit: 0.4 });
    e.robot.play('kick', { side: -1, style: 'tap', dur: 0.34 });
    yield* this.beat(0.34 * KICK_CONTACT);
    if (!this.has) return LOST;
    const l = Math.max(0.1, dist(d, this.at));
    const dir = { x: (d.x - this.at.x) / l, z: (d.z - this.at.z) / l };
    who.stun(1.2);
    e.play({ x: dir.x * 10, y: 0, z: dir.z * 10 }, { free: 0.45, sound: 0.5 });
    events.emit('nutmeg', {});
    // Round him to the other side
    yield* this.along([beyond({ x: d.x, z: d.z }, this.at, 1, 1)[0]], { max: R.RUN_SPEED, flow: true, limit: 1 });
    return yield* this.chase();
  }

  // ----------------------------------------------------------------------------------------- with Nova

  *pass(s, m, next) {
    const e = this.e;
    const toNova = !s.to || s.to === 'nova';
    const lead = () => {
      if (!toNova) return locate(s.to, this.world());
      const p = e.teammate.mesh.position;
      const t = dist(p, this.at) / 9;
      return { x: p.x + Math.sin(e.teammate.heading) * e.teammate.speed * t, z: p.z + Math.cos(e.teammate.heading) * e.teammate.speed * t };
    };
    this.lookAt(lead(), toNova ? 1.4 : 0.3);
    yield* this.turnTo(lead, { exact: 0.1 });
    if (!this.has) return LOST;
    const high = s.loft === 'lofted';
    const dur = high ? 0.6 : 0.46;
    e.robot.play('kick', { side: -1, style: high ? 'normal' : 'tap', dur });
    yield* this.beat(dur * KICK_CONTACT);
    if (!this.has) return LOST;
    e.playTo(lead(), { high, arrive: toNova ? 4.5 : 0.4 });
    if (toNova) e.teammate.receive();
    m.struck = true;
    yield* this.beat(0.18);
    // Off at once when the next thing is a run: that is the point of passing and going
    if (toNova && ['go', 'move', 'squad'].includes(next?.type)) return OK;
    if (toNova) {
      this.lookAt(e.teammate.mesh.position, 1.2);
      const got = yield* this.watch(() => e.possession === 'nova' || this.has, 3.2);
      return got ? OK : { status: 'done', result: 'missed' };
    }
    yield* this.watch(() => e.ball.horizontalSpeed < 1.5, 2.4);
    return OK;
  }

  *onetwo() {
    const e = this.e;
    const r = yield* this.pass({ to: 'nova' }, {}, { type: 'go' });
    if (r !== OK) return r;
    const to = this.inside({ x: this.at.x * 0.8, z: Math.min(e.goal.z - 5, this.at.z + 7) });
    e.teammate.give();
    const ran = yield* this.travel(() => { this.lookAt(e.ball.position, 0.5); return to; }, { max: R.RUN_SPEED, limit: 4, until: () => this.has });
    if (ran && !this.has) return (yield* this.fetch({}, false)) === true ? OK : LOST;
    return OK;
  }

  *squad(s) {
    const e = this.e;
    const w = this.world();
    const t = s.to && locate(s.to, { ...w, me: w.nova });
    const side = Math.sign(w.nova.x - w.me.x) || 1;
    e.teammate.run(t ? { x: t.x + (s.to === 'box' ? side * 1.5 : 0), z: t.z } : { x: clamp(w.me.x + side * 6, -12, 12), z: Math.min(e.goal.z - 4, w.me.z + 10) });
    this.lookAt(w.nova, 1.4);
    yield* this.beat(0.4);
    return OK;
  }

  // ----------------------------------------------------------------------------------------- shooting

  /** Where a shot is aimed, with ECHO's own choice of side filled in. */
  aim(s, ball) {
    const e = this.e;
    const g = e.goal;
    const X = g.w / 2 - (s.curve ? 0.95 : 0.62); // a curler comes in off the outside, so give it room
    const HIGH = g.h - 0.52 - clamp((g.z - ball.z - 11) * 0.05, 0, 0.45); // from range it is dropping as it gets there
    const LOW = 0.5;
    if (s.at) {
      const t = locate(s.at, this.world());
      return { x: t.x, y: CONEY.test(s.at) ? 0.45 : 1, z: t.z, thing: t.id };
    }
    // The open side: away from the keeper, or across him when he's central. Kept until he clearly moves.
    if (Math.abs(e.keeper.x) > 0.35 || !this.open) this.open = e.keeper.x > 0.35 ? -1 : e.keeper.x < -0.35 ? 1 : ball.x > 0.5 ? -1 : 1;
    const o = this.open;
    if (s.loft === 'chip' && (!s.target || s.over)) return { x: o * 0.9, y: 1.15, z: g.z };
    const lr = { left: 1, right: -1 }; // the player's left is +x
    const [v, h] = (s.target || '').split('-');
    switch (s.target) {
      case 'top-left': case 'top-right': case 'bottom-left': case 'bottom-right': return { x: lr[h] * X, y: v === 'top' ? HIGH : LOW, z: g.z };
      case 'top-corner': return { x: o * X, y: HIGH, z: g.z };
      case 'low': return { x: o * X, y: LOW, z: g.z };
      case 'top-center': return { x: 0, y: HIGH, z: g.z };
      case 'near-post': return { x: (ball.x >= 0 ? 1 : -1) * X, y: LOW, z: g.z };
      case 'far-post': return { x: (ball.x >= 0 ? -1 : 1) * X, y: LOW, z: g.z };
      default: return { x: (s.aim ? lr[s.aim] : o) * X, y: s.loft === 'lofted' ? HIGH : LOW + 0.5, z: g.z };
    }
  }

  /** The launch for a shot from a given spot: used by the preview arc and by the boot. */
  launch(s, ball) {
    const to = this.aim(s, ball);
    const from = { x: ball.x, y: ball.y ?? Config.PHYSICS.BALL_RADIUS, z: ball.z };
    const spin = s.curve === 'left' ? R.KICK_SPIN : s.curve === 'right' ? -R.KICK_SPIN : 0;
    const d = dist(to, from);
    if (s.at) {
      const v = Math.max(12, d * 1.1);
      const l = Math.max(0.1, d);
      return { to, spin: 0, vel: { x: ((to.x - from.x) / l) * v, y: s.at === 'keeper' ? 3 : 1.2, z: ((to.z - from.z) / l) * v } };
    }
    if (s.loft === 'chip') {
      const vel = chipOver(from, to, this.e.keeper.z, 3) || chipOver(from, { ...to, y: 0.7 }, this.e.keeper.z, 2.7);
      if (vel) return { to, spin: 0, vel };
    }
    const base = R.SHOT_SPEED[s.power] || R.SHOT_SPEED.drive;
    const speed = Math.max(base * (s.style === 'finesse' ? 0.92 : 1), d / 1.15); // from far out it needs more behind it
    return { to, spin, vel: aimAt(from, to, speed, spin) };
  }

  *kick(s, m) {
    const e = this.e;
    const g = e.goal;
    const dead = !this.has;
    if (dead) yield* this.runUp(s);
    // From behind the goal, or on top of it, bring the ball out first
    if (!dead && !s.at && e.ball.position.z > g.z - 2.6) {
      const to = { x: Math.sign(this.at.x || 1) * 4.5, z: g.z - 6.5 };
      if ((yield* this.travel(() => to, { max: 5.5, ball: true, flow: true, limit: 8 })) === 'lost') return LOST;
    }
    // A chip only works from close enough for the keeper to have come out: take it there first
    if (!dead && chipRange(s, e.ball.position)) {
      const to = { x: this.at.x * 0.8, z: CHIP_FROM };
      this.lookAt({ x: e.keeper.x, z: g.z }, 1.3);
      if ((yield* this.travel(() => to, { max: () => this.dribblePace(), ball: true, flow: true, limit: 8 })) === 'lost') return LOST;
    }
    // Line up. The step may still be changed ("make it bottom left"), so it is read afresh each tick.
    if (s.target || s.smart || s.at || s.over || s.aim) {
      this.lookAt(s.at ? locate(s.at, this.world()) : { x: e.keeper.x, z: g.z }, 1.3);
      if (!dead) yield* this.turnTo(() => this.aim(s, e.ball.position), { exact: 0.07 });
    }
    if (!dead && !this.has) return LOST;
    const style = s.loft === 'chip' ? 'chip' : s.power === 'tap' ? 'tap' : 'normal';
    const dur = s.power === 'blast' ? 0.86 : CLIP_TIME.kick;
    if (!dead) yield* this.gather(s.power === 'blast' ? 0.16 : 0.1);
    const t = this.aim(s, e.ball.position);
    e.robot.play('kick', { side: s.curve === 'right' || t.x < this.at.x - 1.5 ? 1 : -1, style, dur });
    for (let k = 0; k < dur * KICK_CONTACT; k += yield) e.nav = { coast: dead ? 1.6 : 1.1 }; // steps into it
    if (!dead && !this.has) return LOST;

    const straight = !(s.target || s.smart || s.at || s.over || s.aim);
    const p = R.KICK_POWER[s.power];
    const shot = straight
      ? { to: null, spin: 0, vel: { x: Math.sin(e.heading) * p, y: s.loft === 'chip' ? 9 : R.KICK_LOFT[s.loft], z: Math.cos(e.heading) * p } }
      : this.launch(s, e.ball.position);
    m.struck = true;
    e.strike(shot, s);
    e.nav = null;
    this.open = 0;

    // Watch it: the step isn't over until the shot is
    const cone = shot.to?.thing && e.cones.get(shot.to.thing);
    const seen = () => { this.lookAt(e.ball.position, e.ball.position.y); return e.shotResult || (cone && cone.down && 'hit'); };
    yield* this.watch(seen, straight ? 1.2 : 2.6);
    const result = cone ? (cone.down ? 'hit' : 'missed') : e.shotResult || (straight ? '' : 'wide');
    if (result === 'goal') e.robot.mood = 'happy';
    yield* this.beat(result === 'goal' ? 0.5 : 0.25);
    return { status: 'done', result };
  }

  /** Walk round to behind a dead ball if need be, then run at it. */
  *runUp(s) {
    const e = this.e;
    const line = () => {
      const b = e.ball.position;
      const t = this.aim(s.target || s.smart || s.at || s.over ? s : { target: 'top-center' }, b);
      const d = Math.max(0.1, dist(t, b));
      return { b, x: (t.x - b.x) / d, z: (t.z - b.z) / d };
    };
    const behind = (back) => () => { const l = line(); return { x: l.b.x - l.x * back, z: l.b.z - l.z * back }; };
    this.lookAt(e.ball.position, 0.3);
    const l = line();
    const along = (l.b.x - this.at.x) * l.x + (l.b.z - this.at.z) * l.z;
    const off = Math.abs((l.b.x - this.at.x) * l.z - (l.b.z - this.at.z) * l.x);
    if (along < 1.8 || off > 0.6) {
      yield* this.travel(behind(Math.max(2.4, Math.min(5, along))), { max: 3.6, near: 0.25 });
      yield* this.turnTo(() => line().b, { exact: 0.08 });
      yield* this.beat(0.35); // stands over it
    }
    this.lookAt({ x: e.keeper.x, z: e.goal.z }, 1.3);
    yield* this.gather(0.18);
    yield* this.travel(behind(1.25), { max: 5.6, flow: true, near: 0.3, limit: 3 });
  }

  /** Back to goal, ball popped up, and over he goes. */
  *bicycle() {
    const e = this.e;
    e.holdCamera();
    const away = () => Math.atan2(this.at.x - this.aim({ target: 'top-corner' }, e.ball.position).x, this.at.z - e.goal.z);
    yield* this.turnTo(away, { exact: 0.1 });
    if (!this.has) return LOST;
    e.robot.play('trap', { dur: 0.3 });
    yield* this.beat(0.14);
    if (!this.has) return LOST;
    e.play({ x: Math.sin(e.heading) * -0.5, y: 9.6, z: Math.cos(e.heading) * -0.5 }, { free: 2, sound: 0.3 });
    this.lookAt(null);
    yield* this.gather(0.13);
    e.jump(7.2);
    e.robot.play('bicycle');
    yield* this.beat(CLIP_TIME.bicycle * 0.5);
    const from = e.ball.position;
    const to = this.aim({ target: 'top-corner' }, from);
    e.strike({ to, spin: 0, vel: aimAt(from, to, Math.max(20, dist(from, to) / 1.1)) }, { power: 'blast', type: 'kick' });
    yield* this.watch(() => !e.airborne && e.shotResult, 2.6);
    return { status: 'done', result: e.shotResult || 'wide' };
  }

  *topple(s) {
    const e = this.e;
    const cone = this.cone(s.to);
    if (this.has) e.leaveBall();
    e.left = true;
    this.lookAt(cone, 0.4);
    yield* this.travel(() => cone, { max: PACE[s.pace] || 4, stop: 0.95, except: cone.id });
    yield* this.turnTo(cone, { exact: 0.12 });
    yield* this.gather(0.1);
    e.robot.play('kick', { side: -1, dur: 0.62 });
    for (let k = 0; k < 0.62 * KICK_CONTACT; k += yield) e.nav = { coast: 0.9 };
    e.nav = null;
    e.cones.knock(cone, cone.x - this.at.x, cone.z - this.at.z, 5.5);
    yield* this.beat(0.62 * (1 - KICK_CONTACT));
    return OK;
  }

  // ---------------------------------------------------------------------------------- the rest of it

  *wave(s) {
    const e = this.e;
    const to = s.to || 'you';
    if (to === 'you') e.holdCamera();
    const target = () => locate(to, this.world());
    yield* this.turnTo(() => { const t = target(); this.lookAt(t, to === 'you' ? 3 : 1.5); return t; }, { exact: 0.12 });
    e.robot.mood = 'happy';
    e.robot.play('wave');
    if (to === 'nova') e.teammate.robot.play('wave');
    yield* this.beat(CLIP_TIME.wave);
    e.robot.mood = 'calm';
    return OK;
  }

  *dance() {
    const e = this.e;
    e.holdCamera();
    yield* this.turnTo(() => e.viewer(), { exact: 0.15 });
    e.robot.mood = 'happy';
    e.robot.play('dance');
    yield* this.beat(CLIP_TIME.dance);
    e.robot.mood = 'calm';
    return OK;
  }

  /** For a time, or until the thing waited for does what one waits for it to do. */
  *wait(s, m) {
    const e = this.e;
    if (!s.for) {
      const total = s.secs || 2;
      for (m.t ??= 0; m.t < total; m.t += yield) m.progress = m.t / total;
      return OK;
    }
    const at = () => locate(s.for, this.world());
    const n = e.teammate;
    const was = e.keeper.x;
    const ready = {
      nova: () => (n.role === 'HOLD' || n.settled) && dist(at(), this.at) < 14,        // there, and stopped
      keeper: () => Math.abs(e.keeper.x - was) > 0.7 || e.keeper.fsmState === 'DIVE',   // committed himself
      defender: () => dist(at(), this.at) < 3 || e.defender.fsmState === 'COMMIT_TACKLE',
      ball: () => this.has || e.ball.horizontalSpeed < 0.4,
    }[s.for];
    for (let t = 0; t < 5 && (t < 0.7 || !ready()); t += yield) {
      const p = at();
      this.lookAt(p, s.for === 'ball' ? 0.4 : 1.4);
      e.turnTo = Math.atan2(p.x - this.at.x, p.z - this.at.z);
    }
    e.turnTo = null;
    return OK;
  }

  *order(s) { this.e.orderManager.setOrder(s); yield; return OK; }

  *speed(s) {
    const e = this.e;
    if (s.level === 'run') e.running = true;
    else if (s.level === 'walk') e.running = false;
    else e.speedScale = clamp(e.speedScale + (s.level === 'faster' ? 0.25 : -0.25), 0.5, 1.6);
    if (s.level !== 'walk' && s.level !== 'slower') e.sound.playBoost();
    yield;
    return OK;
  }

  *reset() {
    this.e.kickOffSoon();
    yield* this.watch(() => !this.e.cutting, 2);
    return OK;
  }
}

const CONEY = /cone/;
const xzr = (p, r) => ({ x: p.x, z: p.z, r });
