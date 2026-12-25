// A robot, built from rounded primitives and posed in code: ECHO, and everyone else in another colour.
//
// Every joint has a goal and eases toward it, so any pose blends into any other. The goal starts as
// the walk (matched to real ground speed, leaning into acceleration and out of braking), then a clip
// such as a kick or a wave is laid over it, then the head turns to whatever it was told to look at.
// The antenna and the landing are springs: they lag and settle after everything else has moved.
//
// Pure animation: it is told what is happening and poses itself. +z is forward, +x is its left.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const { clamp, lerp } = THREE.MathUtils;
const smooth = (x) => x * x * (3 - 2 * x);

/** Reads a value off a list of [time, value] keys, easing between them. */
function keys(t, list) {
  if (t <= list[0][0]) return list[0][1];
  for (let i = 1; i < list.length; i++) {
    const [t1, v1] = list[i];
    if (t < t1) {
      const [t0, v0] = list[i - 1];
      return lerp(v0, v1, smooth((t - t0) / (t1 - t0)));
    }
  }
  return list.at(-1)[1];
}

const LEG = 1;            // hip to sole, straight, before scaling
const SCALE = 0.86;
const KICK_CONTACT = 0.5; // fraction of a kick at which the foot meets the ball

// L and R below are the robot's left (+x) and right. Thighs: negative swings forward. Calves:
// positive bends the knee. Shoulders: negative x swings the arm forward and up.
const CLIPS = {
  kick: {
    dur: 0.72,
    pose(t, side, style) {
      const K = side > 0 ? 'l' : 'r';
      const P = side > 0 ? 'r' : 'l';
      const chip = style === 'chip';
      const back = style === 'tap' ? 0.4 : chip ? 0.55 : 0.85;
      const through = style === 'tap' ? -0.6 : chip ? -0.75 : -1.25;
      return {
        [`${K}tX`]: keys(t, [[0, 0], [0.34, back], [KICK_CONTACT, -0.5], [0.66, through], [1, 0]]),
        [`${K}cX`]: keys(t, [[0, 0], [0.34, back * 1.45], [0.45, 0.95], [KICK_CONTACT, 0.12], [0.66, 0.1], [0.84, 0.5], [1, 0]]),
        [`${P}tX`]: keys(t, [[0, 0], [0.3, -0.28], [KICK_CONTACT, 0.04], [0.7, 0.16], [1, 0]]),
        [`${P}cX`]: keys(t, [[0, 0], [0.3, 0.42], [KICK_CONTACT, 0.22], [0.7, 0.1], [1, 0]]),
        torsoX: keys(t, [[0, 0.05], [0.34, chip ? -0.16 : -0.06], [KICK_CONTACT, chip ? -0.1 : 0.26], [0.7, chip ? -0.2 : 0.12], [1, 0]]),
        torsoY: side * keys(t, [[0, 0], [0.34, -0.4], [KICK_CONTACT, 0.12], [0.66, 0.42], [1, 0]]),
        rigY: keys(t, [[0, 0], [0.4, -0.06], [KICK_CONTACT, -0.02], [0.66, 0.05], [1, 0]]),
        [`${P}sX`]: keys(t, [[0, 0], [0.34, -0.85], [0.62, 0.55], [1, 0]]),
        [`${K}sX`]: keys(t, [[0, 0], [0.34, 0.7], [0.62, -0.6], [1, 0]]),
        lsZ: keys(t, [[0, 0.16], [0.34, 0.75], [0.7, 0.55], [1, 0.16]]),
        rsZ: -keys(t, [[0, 0.16], [0.34, 0.75], [0.7, 0.55], [1, 0.16]]),
      };
    },
  },
  // Shoulder dips the wrong way, the weight goes with it, then he's off the other side
  feint: {
    dur: 0.56,
    pose: (t, side) => ({
      torsoZ: side * keys(t, [[0, 0], [0.32, 0.42], [0.62, -0.3], [1, 0]]),
      torsoY: side * keys(t, [[0, 0], [0.32, -0.42], [0.62, 0.35], [1, 0]]),
      headZ: side * keys(t, [[0, 0], [0.32, 0.18], [0.62, -0.1], [1, 0]]),
      rigX: side * keys(t, [[0, 0], [0.32, -0.26], [0.62, 0.12], [1, 0]]),
      crouch: keys(t, [[0, 0.1], [0.32, 0.75], [0.6, 0.35], [1, 0]]),
      ltZ: keys(t, [[0, 0], [0.32, 0.34], [0.7, 0.2], [1, 0]]),
      rtZ: -keys(t, [[0, 0], [0.32, 0.34], [0.7, 0.2], [1, 0]]),
      lsZ: 0.55, rsZ: -0.55,
    }),
  },
  // Ball rolled up the back of the leg and heeled over
  flick: {
    dur: 0.7,
    pose: (t) => ({
      torsoX: keys(t, [[0, 0], [0.4, 0.5], [0.62, 0.3], [1, 0]]),
      rtX: keys(t, [[0, 0], [0.25, -0.1], [0.5, 0.75], [1, 0]]),
      rcX: keys(t, [[0, 0], [0.25, 0.5], [0.5, 1.7], [1, 0]]),
      ltX: keys(t, [[0, 0], [0.4, -0.2], [1, 0]]),
      lcX: keys(t, [[0, 0], [0.4, 0.4], [1, 0]]),
      rigY: keys(t, [[0, 0], [0.3, -0.08], [0.56, 0.16], [0.85, 0]]),
      headX: keys(t, [[0, 0], [0.45, 0.3], [0.65, -0.5], [1, 0]]),
      lsZ: keys(t, [[0, 0.16], [0.45, 0.9], [1, 0.16]]), rsZ: -keys(t, [[0, 0.16], [0.45, 0.9], [1, 0.16]]),
    }),
  },
  // A backflip with a strike at the top of it
  bicycle: {
    dur: 0.82,
    pose: (t) => ({
      flip: -Math.PI * 2 * keys(t, [[0.08, 0], [0.5, 0.46], [0.92, 1]]),
      rtX: keys(t, [[0, 0], [0.3, 0.4], [0.5, -1.5], [0.7, -0.6], [1, 0]]),
      ltX: keys(t, [[0, 0], [0.3, -1.1], [0.5, 0.2], [1, 0]]),
      rcX: keys(t, [[0, 0.3], [0.35, 1.1], [0.5, 0.05], [0.8, 0.7], [1, 0]]),
      lcX: keys(t, [[0, 0.3], [0.35, 0.9], [0.8, 0.8], [1, 0]]),
      lsZ: 1.1, rsZ: -1.1,
    }),
  },
  // One keepie-uppie: thigh up to meet the ball
  touch: {
    dur: 0.36,
    pose(t, side) {
      const K = side > 0 ? 'l' : 'r';
      return {
        [`${K}tX`]: keys(t, [[0, 0], [0.45, -0.95], [1, 0]]), [`${K}cX`]: keys(t, [[0, 0], [0.45, 0.75], [1, 0]]),
        torsoZ: side * keys(t, [[0, 0], [0.45, -0.08], [1, 0]]), headX: 0.12, lsZ: 0.5, rsZ: -0.5,
      };
    },
  },
  trap: {
    dur: 0.4,
    pose: (t) => ({
      rtX: keys(t, [[0, 0], [0.4, -0.7], [1, 0]]), rcX: keys(t, [[0, 0], [0.4, 0.6], [1, 0]]), headX: 0.3,
      torsoX: keys(t, [[0, 0], [0.4, -0.06], [1, 0]]),
    }),
  },
  // A defender going in: long front leg, low and side-on
  tackle: {
    dur: 0.7,
    pose: (t) => ({
      rtX: keys(t, [[0, 0], [0.35, -1.25], [0.6, -1.1], [1, 0]]), rcX: keys(t, [[0, 0.3], [0.35, 0.1], [1, 0]]),
      ltX: keys(t, [[0, 0], [0.4, 0.75], [1, 0]]), lcX: keys(t, [[0, 0.3], [0.4, 0.9], [1, 0]]),
      rigY: keys(t, [[0, 0], [0.4, -0.34], [0.65, -0.3], [1, 0]]), torsoX: keys(t, [[0, 0], [0.4, 0.12], [1, 0]]),
      lsZ: keys(t, [[0, 0.16], [0.35, 1.1], [1, 0.16]]), rsZ: -keys(t, [[0, 0.16], [0.35, 0.9], [1, 0.16]]),
    }),
  },
  // Sent the wrong way: weight on the wrong foot, arms out for balance
  stumble: {
    dur: 0.95,
    pose: (t) => {
      const s = Math.sin(t * 14) * (1 - t);
      return { torsoZ: s * 0.4, torsoX: -0.2 * (1 - t), rigX: s * 0.12, crouch: 0.5 * (1 - t), lsZ: 0.9 + s * 0.6, rsZ: -0.9 + s * 0.6, ltZ: 0.2, rtZ: -0.2, headZ: -s * 0.3 };
    },
  },
  wave: {
    dur: 1.9,
    pose: (t) => {
      const up = keys(t, [[0, 0], [0.16, 1], [0.84, 1], [1, 0]]);
      return {
        rsX: -2.75 * up, rsZ: -0.16 - 0.2 * up, reX: -0.2 - 0.2 * up, reZ: up * Math.sin(t * 1.9 * 12.5) * 0.55,
        torsoZ: 0.07 * up, headZ: -0.12 * up, rigY: 0.02 * up,
      };
    },
  },
  dance: {
    dur: 4.2,
    pose: (t) => {
      const beat = t * 4.2 * 2.1 * Math.PI;           // two steps a second
      const s = Math.sin(beat);
      const in_ = keys(t, [[0, 0], [0.06, 1], [0.94, 1], [1, 0]]);
      return {
        crouch: (0.22 + Math.abs(Math.cos(beat)) * 0.4) * in_,
        rigX: s * 0.16 * in_, torsoZ: -s * 0.16 * in_, torsoY: s * 0.32 * in_, headZ: s * 0.16 * in_, headX: Math.cos(beat * 2) * 0.07,
        spin: Math.PI * 2 * keys(t, [[0.6, 0], [0.8, 1]]),
        lsX: (-1.1 - s * 0.9) * in_, rsX: (-1.1 + s * 0.9) * in_, lsZ: 0.3, rsZ: -0.3, leX: -1.2 * in_, reX: -1.2 * in_,
        ltX: Math.min(0, -s) * 0.55 * in_, lcX: Math.max(0, s) * 0.8 * in_, rtX: Math.min(0, s) * 0.55 * in_, rcX: Math.max(0, -s) * 0.8 * in_,
      };
    },
  },
};
export const CLIP_TIME = Object.fromEntries(Object.entries(CLIPS).map(([k, c]) => [k, c.dur]));
export { KICK_CONTACT };

// Small head movements laid on top of everything else
const GESTURES = {
  nod: { dur: 0.5, headX: (t) => Math.sin(t * Math.PI * 2) * 0.3 * (1 - t) },
  shake: { dur: 0.8, headY: (t) => Math.sin(t * Math.PI * 4) * 0.42 * (1 - t) },
};

const REST = {
  rigX: 0, rigY: 0, tilt: 0, flip: 0, spin: 0, crouch: 0, torsoX: 0, torsoY: 0, torsoZ: 0, headX: 0, headY: 0, headZ: 0,
  lsX: 0, lsZ: 0.16, rsX: 0, rsZ: -0.16, leX: -0.25, reX: -0.25, reZ: 0, ltX: 0, ltZ: 0, rtX: 0, rtZ: 0, lcX: 0, rcX: 0,
};
// How quickly each joint gets to its goal. Legs are tight so feet land where they should.
const FOLLOW = { ltX: 34, rtX: 34, lcX: 34, rcX: 34, torsoX: 11, torsoZ: 11, headX: 10, headY: 9, headZ: 9, tilt: 20, flip: 60, spin: 60, crouch: 22 };
const EYES = { calm: [1, 1, 1], listen: [1.5, 1.5, 1.05], happy: [0.5, 0.5, 1.35], unsure: [1.25, 0.6, 1], focus: [0.75, 0.75, 1.05] };

export class Robot {
  constructor({ body = 0x9aa3b2, trim = 0xd3dae4, joint = 0x3c4453, glow = 0x00e5ff, tip = 0xff2d78, light = true } = {}) {
    this.mesh = new THREE.Group();
    this.mesh.scale.setScalar(SCALE);
    this.defaultHeight = LEG * SCALE; // hips above the ground, so the soles touch the turf

    this.clip = null;         // { name, t, side, style, dur }
    this.gesture = null;
    this.pose = 'none';       // the clip's name, for the HUD
    this.stance = null;       // joints held at fixed values (the keeper's ready pose and dives)
    this.look = null;         // a point to look at, in the world
    this.mood = 'calm';
    this.level = 0;           // how loudly the player is talking, 0-1
    this.brace = 0;           // 0-1: knees bent, gathering for a jump or a strike

    this.time = 0;
    this.gait = 0;
    this.squash = 0; this.squashV = 0;             // landing spring
    this.ant = { x: 0, z: 0, vx: 0, vz: 0 };       // antenna spring
    this.blink = 2;
    this.cur = { ...REST };
    this._v = new THREE.Vector3();

    this._build({ body, trim, joint, glow, tip, light });
    this.mesh.position.y = this.defaultHeight;
  }

  _build({ body, trim, joint, glow, tip, light }) {
    const shell = new THREE.MeshStandardMaterial({ color: body, roughness: 0.38, metalness: 0.5 });
    const pale = new THREE.MeshStandardMaterial({ color: trim, roughness: 0.4, metalness: 0.35 });
    const dark = new THREE.MeshStandardMaterial({ color: joint, roughness: 0.55, metalness: 0.4 });
    const lit = new THREE.MeshStandardMaterial({ color: glow, emissive: glow, emissiveIntensity: 1.9, roughness: 0.3 });
    this.glow = lit;
    this.tipMat = new THREE.MeshStandardMaterial({ color: tip, emissive: tip, emissiveIntensity: 1.8, roughness: 0.3 });

    const visor = new THREE.MeshStandardMaterial({ color: 0x0a0d12, roughness: 0.12, metalness: 0.3 });
    this.mats = [shell, pale, dark, lit, this.tipMat, visor];
    this.seen = 1;

    const box = (w, h, d, r, mat, parent, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, r), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    const ball = (r, mat, parent, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), mat); // joints: inside the shadows of the limbs already
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };
    const group = (parent, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };

    this.rig = group(this.mesh, 0, 0, 0);
    box(0.5, 0.2, 0.36, 0.09, dark, this.rig, 0, 0, 0); // hips

    this.torso = group(this.rig, 0, 0.1, 0);
    box(0.78, 0.82, 0.54, 0.17, shell, this.torso, 0, 0.44, 0);
    box(0.52, 0.46, 0.06, 0.03, pale, this.torso, 0, 0.5, 0.26);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.05, 28), lit);
    core.rotation.x = Math.PI / 2;
    core.position.set(0, 0.54, 0.295);
    this.torso.add(core);
    box(0.07, 0.5, 0.03, 0.015, lit, this.torso, 0, 0.46, -0.275); // the light down its back
    if (light) {
      const l = new THREE.PointLight(glow, 1.1, 4.5, 2); // spills onto the turf and the ball, not back onto his chest
      l.position.set(0, 0.1, 1.15);
      this.torso.add(l);
    }

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.14, 14), dark);
    neck.position.y = 0.9;
    this.torso.add(neck);
    this.head = group(this.torso, 0, 0.96, 0);
    box(0.62, 0.48, 0.54, 0.15, shell, this.head, 0, 0.24, 0);
    box(0.5, 0.26, 0.08, 0.04, visor, this.head, 0, 0.25, 0.25);
    this.eyeL = box(0.1, 0.1, 0.03, 0.014, lit, this.head, 0.12, 0.25, 0.285);
    this.eyeR = box(0.1, 0.1, 0.03, 0.014, lit, this.head, -0.12, 0.25, 0.285);
    for (const e of [this.eyeL, this.eyeR]) e.castShadow = false;
    ball(0.06, dark, this.head, 0.33, 0.24, 0);
    ball(0.06, dark, this.head, -0.33, 0.24, 0);

    this.antenna = group(this.head, 0.18, 0.46, -0.05);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.28, 6), dark);
    pole.position.y = 0.14;
    this.antenna.add(pole);
    this.tip = ball(0.05, this.tipMat, this.antenna, 0, 0.3, 0);

    const arm = (s) => {
      const shoulder = group(this.torso, 0.47 * s, 0.72, 0);
      ball(0.13, dark, shoulder);
      box(0.17, 0.42, 0.18, 0.07, shell, shoulder, 0, -0.24, 0);
      const elbow = group(shoulder, 0, -0.45, 0);
      ball(0.085, dark, elbow);
      box(0.14, 0.36, 0.15, 0.06, pale, elbow, 0, -0.2, 0);
      ball(0.095, dark, elbow, 0, -0.42, 0);
      return { shoulder, elbow };
    };
    const leg = (s) => {
      const thigh = group(this.rig, 0.19 * s, 0, 0);
      ball(0.13, dark, thigh);
      box(0.21, 0.42, 0.23, 0.08, shell, thigh, 0, -0.26, 0);
      const calf = group(thigh, 0, -LEG / 2, 0);
      ball(0.1, dark, calf);
      box(0.17, 0.4, 0.19, 0.07, pale, calf, 0, -0.23, 0);
      box(0.2, 0.12, 0.36, 0.05, dark, calf, 0, -LEG / 2 + 0.06, 0.06); // foot
      return { thigh, calf };
    };
    this.L = { ...arm(1), ...leg(1) };
    this.R = { ...arm(-1), ...leg(-1) };
  }

  /** Play a movement. `side` is +1 for its left, -1 for its right. */
  play(name, { side = 1, style = 'normal', dur = CLIPS[name].dur } = {}) {
    this.clip = { name, side, style, dur, t: 0, w: 0 };
    this.pose = name;
    return dur;
  }

  /** Let go of the current movement; the joints ease back into the walk. */
  relax() {
    this.clip = null;
    this.pose = 'none';
  }

  /** Fade toward an opacity: somebody standing between the player and ECHO is seen through. */
  fade(to, dt) {
    if (Math.abs(to - this.seen) < 0.005 && this.seen === this.shownAt) return;
    this.seen += (to - this.seen) * (1 - Math.exp(-9 * dt));
    if (Math.abs(to - this.seen) < 0.005) this.seen = to;
    this.shownAt = this.seen;
    this.seeThrough(this.seen < 1);
    for (const m of this.mats) m.opacity = this.seen;
  }

  /** Solid and see-through are different shaders, so this is only switched when it has to be. */
  seeThrough(on) {
    if (this.mats[0].transparent === on) return;
    for (const m of this.mats) { m.transparent = on; m.needsUpdate = true; }
  }

  gesturing(name) { this.gesture = { name, t: 0 }; }

  land(force = 1) { this.squashV -= 7 * force; }

  /** @returns {boolean} true on the tick a foot comes down */
  update(dt, { speed = 0, accel = 0, turnRate = 0, walk = 3.2, run = 7, airborne = false, heading = 0 } = {}) {
    this.time += dt;
    const g = { ...REST };
    const step = this._walk(g, dt, { speed, accel, turnRate, walk, run, airborne });

    if (this.clip) {
      const c = this.clip;
      c.t += dt / c.dur;
      if (c.t >= 1) this.relax();
      else {
        const pose = CLIPS[c.name].pose(c.t, c.side, c.style);
        for (const k in pose) g[k] = pose[k];
      }
    }
    if (this.stance) Object.assign(g, this.stance);
    if (this.gesture) {
      const q = GESTURES[this.gesture.name];
      this.gesture.t += dt / q.dur;
      if (this.gesture.t >= 1) this.gesture = null;
      else for (const k of ['headX', 'headY']) if (q[k]) g[k] += q[k](this.gesture.t);
    }
    if (this.mood === 'unsure') g.headZ += 0.22;
    this._lookAt(g, heading);

    // Spins and flips are whole turns: start the next one from zero instead of unwinding
    if (!('flip' in g) || g.flip === 0) if (Math.abs(this.cur.flip) > 5) this.cur.flip = 0;
    if (g.spin === 0 && Math.abs(this.cur.spin) > 5) this.cur.spin = 0;

    const cur = this.cur;
    for (const k in cur) cur[k] += (g[k] - cur[k]) * (1 - Math.exp(-(FOLLOW[k] || 16) * dt));
    this._apply(dt, accel, turnRate);
    return step;
  }

  _walk(g, dt, { speed, accel, turnRate, walk, run, airborne }) {
    const v = Math.abs(speed);
    const move = clamp(v / (walk * 0.7), 0, 1);
    const fast = clamp((v - walk) / Math.max(0.1, run - walk), 0, 1);
    const before = this.gait;
    // Turning on the spot takes small steps too
    this.gait += (speed * lerp(3, 1.75, fast) + (v < 0.4 ? Math.abs(turnRate) * 2.2 : 0)) * dt;
    const p = this.gait;
    const s = Math.sin(p);
    const c = Math.cos(p);
    const shuffle = v < 0.4 ? clamp(Math.abs(turnRate) / 3, 0, 1) : 0;

    if (airborne) {
      Object.assign(g, { ltX: -0.75, rtX: -0.4, lcX: 1.15, rcX: 0.9, lsZ: 0.95, rsZ: -0.95, lsX: -0.5, rsX: -0.5, torsoX: 0.12 });
      return false;
    }

    const swing = lerp(0.5, 0.9, fast) * move;
    const lift = lerp(0.75, 1.5, fast) * move + shuffle * 0.55;
    const dir = Math.sign(speed) || 1;
    g.ltX = -s * swing;
    g.rtX = s * swing;
    g.lcX = 0.08 * move + Math.pow(Math.max(0, c * dir), 1.4) * lift;   // bent while it swings through
    g.rcX = 0.08 * move + Math.pow(Math.max(0, -c * dir), 1.4) * lift;
    if (shuffle) { g.ltX -= Math.max(0, c) * 0.3 * shuffle; g.rtX -= Math.max(0, -c) * 0.3 * shuffle; }
    g.rigY = (Math.abs(c) - 0.6) * lerp(0.035, 0.1, fast) * move;
    g.lsX = s * lerp(0.4, 0.95, fast) * move;
    g.rsX = -s * lerp(0.4, 0.95, fast) * move;
    g.leX = g.reX = -0.25 - lerp(0.25, 1.15, fast) * move;
    g.lsZ = 0.16 + fast * 0.08; g.rsZ = -g.lsZ;
    g.torsoY = -s * lerp(0.07, 0.16, fast) * move;
    g.headY = -g.torsoY * 0.8;
    // Leans into getting going and back against stopping: the anticipation and the follow-through
    g.torsoX = clamp(accel * 0.02, -0.24, 0.26) + move * dir * (0.05 + fast * 0.14);
    g.torsoZ = clamp(-turnRate * 0.09 * (0.25 + move), -0.3, 0.3);
    g.headZ = -g.torsoZ * 0.6;
    g.headX = -g.torsoX * 0.5;
    g.crouch = clamp(-accel * 0.03, 0, 0.35) + this.brace;

    const idle = 1 - move;
    const breath = Math.sin(this.time * 1.7);
    g.rigY += breath * 0.012 * idle;
    g.crouch += (0.06 + breath * 0.02) * idle;
    g.lsX += breath * 0.03 * idle; g.rsX += breath * 0.03 * idle;

    if (move < 0.05) return false;
    const n = (x) => Math.floor((x - Math.PI / 2) / Math.PI);
    return n(before) !== n(p);
  }

  _lookAt(g, heading) {
    if (!this.look || this.clip?.name === 'dance' || this.clip?.name === 'bicycle') return;
    const p = this.mesh.position;
    const dx = this.look.x - p.x;
    const dz = this.look.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.3) return;
    const a = Math.atan2(dx, dz) - heading;
    const yaw = clamp(Math.atan2(Math.sin(a), Math.cos(a)), -1.35, 1.35);
    const pitch = clamp(-Math.atan2((this.look.y ?? 1) - (p.y + 1.1), Math.max(1, d)), -0.45, 0.6);
    g.torsoY += yaw * 0.22;
    g.headY += yaw * 0.72;
    g.headX += pitch * 0.8;
  }

  _apply(dt, accel, turnRate) {
    const c = this.cur;
    // Landing: a spring that dips and comes back
    this.squashV += (-150 * this.squash - 15 * this.squashV) * dt;
    this.squash = clamp(this.squash + this.squashV * dt, -1, 0.4);
    const bend = clamp(c.crouch - this.squash, 0, 1.25);
    const a = bend * 0.62;                       // thighs forward, knees back by twice as much: feet stay put
    this.rig.position.set(c.rigX, c.rigY - LEG * (1 - Math.cos(a)), 0);
    this.rig.rotation.set(c.flip, c.spin, c.tilt);
    this.torso.rotation.set(c.torsoX + bend * 0.12, c.torsoY, c.torsoZ);
    this.head.rotation.set(c.headX, c.headY, c.headZ);
    this.L.shoulder.rotation.set(c.lsX, 0, c.lsZ);
    this.R.shoulder.rotation.set(c.rsX, 0, c.rsZ);
    this.L.elbow.rotation.set(c.leX, 0, 0);
    this.R.elbow.rotation.set(c.reX, 0, c.reZ);
    this.L.thigh.rotation.set(c.ltX - a, 0, c.ltZ);
    this.R.thigh.rotation.set(c.rtX - a, 0, c.rtZ);
    this.L.calf.rotation.x = c.lcX + a * 2;
    this.R.calf.rotation.x = c.rcX + a * 2;

    // The antenna trails behind whatever the head just did
    const t = this.ant;
    t.vx += (-190 * t.x - 7 * t.vx - accel * 5) * dt;
    t.vz += (-190 * t.z - 7 * t.vz + turnRate * 9 + this.squashV * 4) * dt;
    t.x += t.vx * dt; t.z += t.vz * dt;
    this.antenna.rotation.set(clamp(t.x, -0.8, 0.8), 0, clamp(t.z, -0.8, 0.8) - 0.12);
    const talk = this.mood === 'listen' ? 0.3 + this.level : 0;
    this.tip.scale.setScalar(lerp(this.tip.scale.x, 1 + talk, 1 - Math.exp(-14 * dt)));
    this.tipMat.emissiveIntensity = 1.8 + talk;

    // Eyes
    this.blink -= dt;
    if (this.blink < -0.12) this.blink = 2.4 + ((this.time * 7.3) % 3);
    const shut = this.blink < 0 ? 0.1 : 1;
    const [l, r, w] = EYES[this.mood] || EYES.calm;
    const k = 1 - Math.exp(-18 * dt);
    for (const [eye, h] of [[this.eyeL, l], [this.eyeR, r]]) {
      eye.scale.y = lerp(eye.scale.y, h * shut, shut < 1 ? 1 : k);
      eye.scale.x = lerp(eye.scale.x, w, k);
    }
  }
}
