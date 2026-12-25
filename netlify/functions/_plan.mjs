// Copied from the ECHO repo's src/plan/schema.js by `npm run sync`. Edit it there.
// What a plan is made of: the one table that says which steps exist, which fields they take, what
// each needs before it can start and what finishes it. The local grammar writes these steps, the
// model is told about them and checked against them, and the runner and the HUD read them.
//
// No imports, no browser APIs: `npm run sync` copies this file to netlify/functions/_plan.mjs so the
// server checks the model's answer with the very same code (a unit test fails if the two differ).

/** Parts of the pitch. Left and right are the player's, looking at the goal ECHO attacks. */
export const PLACES = [
  'box', 'edge', 'six-yard', 'spot', 'goal', 'near-post', 'far-post', 'left-post', 'right-post',
  'left-corner', 'right-corner', 'left-wing', 'right-wing', 'centre', 'halfway', 'own-goal', 'own-box',
];
/** Things that stand on it. 'cone' is the nearest one, 'cones' the row of three, 'you' the camera. */
export const THINGS = ['ball', 'nova', 'keeper', 'defender', 'cone', 'red-cone', 'yellow-cone', 'blue-cone', 'cones', 'you'];
const CONES = ['cone', 'red-cone', 'yellow-cone', 'blue-cone', 'cones'];
const ANYWHERE = [...PLACES, ...THINGS];

/** Spots in the goal a shot can be aimed at. With 'top-corner' and 'low' ECHO picks the side. */
export const CORNERS = ['top-left', 'top-right', 'top-corner', 'top-center', 'bottom-left', 'bottom-right', 'low', 'near-post', 'far-post'];

const DIRS = ['forward', 'backward', 'left', 'right', 'forward-left', 'forward-right', 'backward-left', 'backward-right'];
const PACE = ['walk', 'run'];
const LR = ['left', 'right'];

export const MAX_STEPS = 8;       // steps in one plan
export const MAX_PACES = 30;      // "walk 30 steps" is the most one move will do

/**
 * One entry per kind of step.
 *   fields   allowed values: a list, 'true' for a flag, or [min, max] for a whole number
 *   must     fields it makes no sense without
 *   base     defaults
 *   needs    'ball' when ECHO must have the ball before starting
 *   done     what finishes it, in words (docs/CHAINED-PLANS.md, and the prompt)
 */
export const STEPS = {
  go: { fields: { to: ANYWHERE, how: ['round', 'past', 'through'], pace: PACE }, must: ['to'], done: 'ECHO is standing at it' },
  move: { fields: { dir: DIRS, steps: [1, MAX_PACES], pace: PACE }, base: { dir: 'forward' }, done: 'the distance is covered' },
  turn: { fields: { dir: ['left', 'right', 'around'], degrees: [5, 360] }, must: ['dir'], done: 'ECHO has turned that far' },
  face: { fields: { to: ANYWHERE }, must: ['to'], done: 'ECHO is looking at it' },
  collect: { done: 'the ball is at ECHO\'s feet' },
  dribble: { fields: { to: ANYWHERE, how: ['round', 'past', 'through'], dir: DIRS, steps: [1, MAX_PACES], pace: PACE }, needs: 'ball', done: 'ECHO and the ball are both there' },
  put: { fields: { to: ANYWHERE }, must: ['to'], needs: 'ball', done: 'the ball is left there, still' },
  pass: { fields: { to: ANYWHERE, loft: ['ground', 'lofted'] }, base: { to: 'nova' }, needs: 'ball', done: 'the ball has got there' },
  kick: {
    fields: {
      power: ['tap', 'pass', 'drive', 'blast'], loft: ['ground', 'low', 'lofted', 'chip'],
      style: ['normal', 'finesse', 'knuckle', 'dipper'], curve: LR, aim: LR, target: CORNERS,
      at: ANYWHERE, over: ['keeper', 'defender'], smart: 'true',
    },
    base: { power: 'drive', loft: 'low' }, needs: 'ball', done: 'the shot is a goal, saved, blocked or wide',
  },
  topple: { fields: { to: CONES }, base: { to: 'cone' }, done: 'the cone is on its side' },
  jump: { fields: { over: [...CONES, 'ball'] }, done: 'ECHO has landed' },
  wave: { fields: { to: ANYWHERE }, done: 'the wave is finished' },
  dance: { done: 'the dance is finished' },
  juggle: { fields: { count: [1, 30] }, needs: 'ball', done: 'that many touches, or six seconds' },
  feint: { fields: { dir: LR }, base: { dir: 'left' }, done: 'ECHO is out the other side of it' },
  flick: { needs: 'ball', done: 'the ball has come down' },
  nutmeg: { needs: 'ball', done: 'the ball is through and collected' },
  onetwo: { needs: 'ball', done: 'ECHO has the ball back' },
  bicycle: { needs: 'ball', done: 'the shot is over' },
  knock: { fields: { steps: [1, MAX_PACES] }, needs: 'ball', done: 'ECHO has caught it up' },
  trap: { needs: 'ball', done: 'the ball is still' },
  shield: { fields: { secs: [1, 10] }, needs: 'ball', done: 'two seconds, or the time asked for' },
  wait: { fields: { for: ['nova', 'keeper', 'defender', 'ball'], secs: [1, 15] }, done: 'the time is up, or the thing waited for has happened' },
  squad: { fields: { verb: ['overlap', 'run'], to: ANYWHERE }, base: { verb: 'run' }, done: 'Nova has heard' },
  order: { fields: { order: ['carry', 'hold', 'press', 'screen', 'support'], target: ['goal', 'left', 'right'] }, must: ['order'], done: 'at once; it keeps running after the plan' },
  speed: { fields: { level: ['run', 'walk', 'faster', 'slower'] }, must: ['level'], done: 'at once' },
  reset: { done: 'everyone is back for the kick-off' },
};

// Shapes from older answers and saved plays, rewritten to today's
function modernise(s) {
  if (s.type === 'win') return { type: 'collect' };
  if (s.type === 'squad' && s.verb === 'pass_to') return { type: 'pass', to: 'nova' };
  if (s.type === 'squad' && s.verb === 'cross') return { type: 'pass', to: 'nova', loft: 'lofted' };
  if (s.type === 'pass' && !s.to && s.target === 'Nova') return { ...s, to: 'nova' };
  return s;
}

/** One step with only the fields it is allowed, or null when it isn't a step ECHO knows. */
export function validStep(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const s = modernise(raw);
  if (!Object.hasOwn(STEPS, s.type)) return null;
  const spec = STEPS[s.type];
  const out = { type: s.type };
  for (const [field, allowed] of Object.entries(spec.fields || {})) {
    const v = s[field];
    if (v === undefined || v === null) continue;
    if (allowed === 'true') { if (v === true) out[field] = true; continue; }
    if (typeof allowed[0] === 'number') {
      if (Number.isFinite(v)) out[field] = Math.max(allowed[0], Math.min(allowed[1], Math.round(v)));
    } else if (allowed.includes(v)) out[field] = v;
  }
  for (const field of spec.must || []) if (out[field] === undefined) return null;
  for (const [field, v] of Object.entries(spec.base || {})) if (out[field] === undefined) out[field] = v;
  if (typeof s.text === 'string' && s.text) out.text = s.text.slice(0, 120);
  return out;
}

/** A list of steps, checked, with the ones ECHO doesn't know left out. */
export function validSteps(list) {
  return (Array.isArray(list) ? list : []).map(validStep).filter(Boolean).slice(0, MAX_STEPS);
}

// ------------------------------------------------------------------ the model's side of the contract

const shape = ([type, spec]) => {
  const f = Object.entries(spec.fields || {}).map(([k, v]) => {
    if (v === 'true') return `"${k}":true`;
    if (typeof v[0] === 'number') return `"${k}":${v[0]}-${v[1]}`;
    return `"${k}":${v === ANYWHERE ? 'THING' : v.map((x) => `"${x}"`).join('|')}`;
  });
  const must = spec.must ? ` (${spec.must.join(', ')} required)` : '';
  return `- {"type":"${type}"${f.length ? `,${f.join(',')}` : ''}}${must} // finishes when ${spec.done}`;
};

/** The instructions the language model gets. Built from the table, so it can't drift from it. */
export const PROMPT = `You are ECHO, a small, cheerful robot footballer in a 3D street-football game. A player talks or types to you in plain English. Turn what they say into an ordered plan of steps you can carry out one after another, and answer in one short spoken line, in character.

The pitch: you attack a goal with a diving goalkeeper; two defenders press and can tackle the ball off you; a teammate robot called Nova helps and gives the ball back when you need it. Three cones stand on the pitch: red, yellow and blue.

THING is one of: ${ANYWHERE.map((t) => `"${t}"`).join(', ')}.

Steps (use only these shapes; leave out optional fields you are unsure about):
${Object.entries(STEPS).map(shape).join('\n')}

Rules:
- Keep the player's order, one step per action. "walk to the ball, dribble it to the box, then chip it over the keeper" => [{"type":"go","to":"ball"},{"type":"dribble","to":"box"},{"type":"kick","loft":"chip","over":"keeper"}].
- Name the thing in "to" whenever the player names one. Never swap a thing you don't know for one you do: leave that step out and say so in the reply.
- "it" is the last thing mentioned that fits. You fetch the ball yourself when a step needs it, so don't add a step for that.
- A shot at goal is "kick": give "target" for a placed shot, or "smart":true to pick the corner away from the keeper. "curve" only for curl, bend or whip.
- "take him on" or "beat your man" => {"type":"dribble","to":"defender","how":"past"}.
- If the player says not to do something, don't include it.
- At most ${MAX_STEPS} steps.
- If the words are conversation, not instructions, return no steps and answer briefly and warmly; you may suggest something to try.
- Use the game state if given to make the reply specific.
- responsePhrase: one line, under 12 words, plain and playful, no emoji, no hashtags.

Respond with ONLY this JSON object:
{"commands":[ ... ],"responsePhrase":"..."}`;
