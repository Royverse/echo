// Where things are. Turns a name in a plan ("box", "red-cone", "nova") into a point on the pitch and
// how close ECHO should get to it. Asked again on every tick, which is what makes a plan follow a
// target that moves. Pure: it is handed positions as { x, z } and returns the same.
import { Config } from '../core/Config.js';

const GZ = Config.GOAL.Z;
const HALF_GOAL = Config.GOAL.W / 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** The penalty box, as painted. */
export const BOX = { halfW: 9, front: GZ - 7 };
export const inBox = (p) => Math.abs(p.x) < BOX.halfW && p.z > BOX.front - 0.3 && p.z < GZ;

const CONE_ORDER = ['red-cone', 'yellow-cone', 'blue-cone'];

/**
 * @param {string} id     a name from the schema (PLACES or THINGS)
 * @param {object} world  { me, ball, nova, keeper, defender, you, cones: { 'red-cone': {x,z}, … } }
 * @returns {{ x, z, gap, id, moves?: boolean } | null}  gap: how far short of it to stop
 */
export function locate(id, world) {
  const me = world.me;
  const at = (x, z, gap = 0) => ({ x, z, gap, id });
  switch (id) {
    case 'ball': return { ...at(world.ball.x, world.ball.z, 0.8), moves: true };
    case 'nova': return { ...at(world.nova.x, world.nova.z, 1.7), moves: true };
    case 'keeper': return { ...at(world.keeper.x, world.keeper.z, 1.9), moves: true };
    case 'defender': return { ...at(world.defender.x, world.defender.z, 1.8), moves: true };
    case 'you': return at(world.you.x, world.you.z, 0);
    case 'cone': {
      const near = Object.entries(world.cones).sort((a, b) => dist(a[1], me) - dist(b[1], me))[0];
      return near ? { ...at(near[1].x, near[1].z, 1), id: near[0] } : null;
    }
    case 'cones': return locate('yellow-cone', world);
    case 'red-cone': case 'yellow-cone': case 'blue-cone': {
      const c = world.cones[id];
      return c ? at(c.x, c.z, 1) : null;
    }
    // Areas: the nearest sensible spot inside, so a run into the box goes straight ahead, not to its middle
    case 'box': return at(clamp(me.x, -5, 5), BOX.front + 1.4);
    case 'edge': return at(clamp(me.x, -5, 5), BOX.front - 0.9);
    case 'six-yard': return at(clamp(me.x, -3, 3), GZ - 3);
    case 'spot': return at(0, GZ - 5);
    case 'goal': return at(clamp(me.x, -2.4, 2.4), GZ - 2.6);
    case 'near-post': return at((me.x >= 0 ? 1 : -1) * (HALF_GOAL - 0.4), GZ - 1.8);
    case 'far-post': return at((me.x >= 0 ? -1 : 1) * (HALF_GOAL - 0.4), GZ - 1.8);
    case 'left-post': return at(HALF_GOAL - 0.4, GZ - 1.8);  // +x is the player's left
    case 'right-post': return at(-HALF_GOAL + 0.4, GZ - 1.8);
    case 'left-corner': return at(13, GZ - 3);
    case 'right-corner': return at(-13, GZ - 3);
    case 'left-wing': return at(12.5, clamp(me.z + 3, 4, 13));
    case 'right-wing': return at(-12.5, clamp(me.z + 3, 4, 13));
    case 'centre': return at(0, 0);
    case 'halfway': return at(clamp(me.x, -14, 14), 0);
    case 'own-goal': return at(0, -GZ + 2.6);
    case 'own-box': return at(clamp(me.x, -5, 5), -BOX.front - 1.4);
    default: return null;
  }
}

export const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** The way through the row of cones: out one side, back the other, and clear at the end. */
export function weave(world) {
  const cones = CONE_ORDER.map((id) => world.cones[id]).filter(Boolean);
  if (dist(cones[0], world.me) > dist(cones.at(-1), world.me)) cones.reverse();
  const a = cones[0];
  const b = cones.at(-1);
  const len = Math.max(0.1, dist(a, b));
  const along = { x: (b.x - a.x) / len, z: (b.z - a.z) / len };
  const side = { x: along.z, z: -along.x };
  const pts = cones.map((c, i) => ({ x: c.x + side.x * (i % 2 ? -1.15 : 1.15), z: c.z + side.z * (i % 2 ? -1.15 : 1.15) }));
  return [...pts, { x: b.x + along.x * 2, z: b.z + along.z * 2 }];
}

/** Points on a circle round something, starting from the side ECHO is on. */
export function around(c, from, r = 1.7, turns = 1) {
  const a0 = Math.atan2(from.x - c.x, from.z - c.z);
  const n = 7;
  return Array.from({ length: n * turns }, (_, i) => {
    const a = a0 + ((i + 1) / n) * Math.PI * 2;
    return { x: c.x + Math.sin(a) * r, z: c.z + Math.cos(a) * r };
  });
}

/** A point on the far side of something, off to one side of it so ECHO goes past, not through. */
export function beyond(c, from, past = 2.6, wide = 1.5) {
  const d = Math.max(0.1, dist(c, from));
  const dir = { x: (c.x - from.x) / d, z: (c.z - from.z) / d };
  const s = c.x * from.z - c.z * from.x > 0 ? 1 : -1;
  const side = { x: dir.z * s, z: -dir.x * s };
  return [
    { x: c.x + side.x * wide, z: c.z + side.z * wide },
    { x: c.x + dir.x * past + side.x * wide * 0.5, z: c.z + dir.z * past + side.z * wide * 0.5 },
  ];
}

/** How far up the pitch ECHO takes the ball before he chips, and whether he still has to. */
export const CHIP_FROM = GZ - 7.6;
export const chipRange = (s, ball) => s.loft === 'chip' && !s.at && (s.over || s.target || s.smart) && ball.z < CHIP_FROM - 1.5;

const STRIDE = Config.ROBOT.STEP_SIZE;
const ANGLE = {
  forward: 0, backward: Math.PI, left: 1.2, right: -1.2, 'forward-left': Math.PI / 4, 'forward-right': -Math.PI / 4,
  'backward-left': (3 * Math.PI) / 4, 'backward-right': (-3 * Math.PI) / 4,
};
export const angleOf = (dir) => ANGLE[dir] || 0;

/**
 * Where a plan will take ECHO, worked out before it moves: one leg per step that goes somewhere.
 * Used to draw the path on the pitch, and to launch the previewed shot from where it will be taken.
 * `underWay`: the points still to come on the first step, when it is part-way round something.
 */
export function forecast(steps, world, heading = 0, underWay = null) {
  let me = { ...world.me };
  let ball = { ...world.ball };
  let mine = world.hasBall;
  let h = heading;
  let withNova = false;
  const legs = [];
  const go = (i, pts, kind) => {
    const path = [me, ...pts];
    legs.push({ step: i, kind, points: path });
    const [p, q] = path.slice(-2);
    if (dist(p, q) > 0.05) h = Math.atan2(q.x - p.x, q.z - p.z);
    me = { ...q };
    if (mine) ball = { x: me.x + Math.sin(h) * 0.7, z: me.z + Math.cos(h) * 0.7 };
  };
  const short = (t) => {
    const d = dist(t, me);
    if (!t.gap || d < t.gap) return d < (t.gap || 0) ? me : { x: t.x, z: t.z };
    return { x: t.x + ((me.x - t.x) / d) * t.gap, z: t.z + ((me.z - t.z) / d) * t.gap };
  };
  const fetch = (i) => {
    if (mine) return;
    if (withNova) legs.push({ step: i, kind: 'pass', points: [{ ...world.nova }, { ...me }] }); // Nova gives it back
    else go(i, [short({ ...ball, gap: 0.8 })], 'fetch');
    mine = true;
    withNova = false;
    ball = { x: me.x + Math.sin(h) * 0.7, z: me.z + Math.cos(h) * 0.7 };
  };

  steps.forEach((s, i) => {
    const now = { ...world, me, ball };
    const t = s.to && locate(s.to, now);
    switch (s.type) {
      case 'go': case 'dribble': case 'put': case 'topple': {
        if (s.type === 'dribble' || s.type === 'put') fetch(i);
        if (s.to && t) {
          const pts = i === 0 && s.how && underWay ? underWay : s.how === 'round' ? around(t, me) : s.how === 'past' ? beyond(t, me) : s.how === 'through' && s.to === 'cones' ? weave(now) : [short(s.type === 'topple' ? { ...t, gap: 0.6 } : t)];
          go(i, pts, s.type);
          if (s.to === 'ball') mine = true;
        } else if (s.type === 'dribble') go(i, [ahead(s, 4)], 'dribble');
        if (s.type === 'put') mine = false;
        break;
      }
      case 'move': go(i, [ahead(s, Config.ROBOT.DEFAULT_MOVE_STEPS)], 'go'); break;
      case 'collect': fetch(i); break;
      case 'jump': {
        const o = s.over && locate(s.over, now);
        if (o) {
          const d = Math.max(0.1, dist(o, me));
          go(i, [{ x: o.x + ((o.x - me.x) / d) * 1.5, z: o.z + ((o.z - me.z) / d) * 1.5 }], 'jump');
        }
        break;
      }
      case 'pass': fetch(i); mine = false; legs.push({ step: i, kind: 'pass', points: [ball, t || me] }); withNova = s.to === 'nova'; if (t) ball = { x: t.x, z: t.z }; break;
      case 'kick':
        fetch(i);
        if (chipRange(s, ball)) go(i, [{ x: me.x * 0.8, z: CHIP_FROM }], 'dribble');
        mine = false; legs.push({ step: i, kind: 'shot', points: [{ ...ball }] }); break;
      case 'turn': h += s.dir === 'around' ? Math.PI : (s.dir === 'left' ? 1 : -1) * ((s.degrees || 90) * Math.PI) / 180; break;
      case 'face': if (t) h = Math.atan2(t.x - me.x, t.z - me.z); break;
      default: break;
    }
  });

  function ahead(s, fallback) {
    const a = h + angleOf(s.dir);
    const d = (s.steps || fallback) * STRIDE;
    return { x: me.x + Math.sin(a) * d, z: me.z + Math.cos(a) * d };
  }
  return legs;
}
