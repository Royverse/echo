// The contract with the model, the places on the pitch, and shots landing where they are aimed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validStep, validSteps, PROMPT, STEPS, PLACES, THINGS, CORNERS } from '../../src/plan/schema.js';
import { labelOf } from '../../src/plan/words.js';
import { locate, forecast, inBox } from '../../src/plan/places.js';
import { aimAt, chipOver, fly } from '../../src/plan/ballistics.js';
import { read } from '../../src/plan/grammar.js';

const world = () => ({
  me: { x: 0, z: 0 }, ball: { x: 0, z: 5 }, nova: { x: 6, z: 3 }, keeper: { x: 0, z: 22 }, defender: { x: -2, z: 14 }, you: { x: 0, z: -4 },
  cones: { 'red-cone': { x: 6, z: 5 }, 'yellow-cone': { x: 7, z: 8 }, 'blue-cone': { x: 8, z: 11 } }, hasBall: false,
});

test('the server has the same table as the client', () => {
  const here = readFileSync(new URL('../../src/plan/schema.js', import.meta.url), 'utf8');
  const there = readFileSync(new URL('../../netlify/functions/_plan.mjs', import.meta.url), 'utf8');
  assert.ok(there.endsWith(here), 'run: npm run sync');
});

test('the model\'s answer is cut down to what ECHO can do', () => {
  assert.deepEqual(validSteps([
    { type: 'go', to: 'ball', speed: 99 }, { type: 'go', to: 'fridge' }, { type: 'fly' }, { type: 'constructor' }, null, 'shoot', ['kick'],
    { type: 'kick', loft: 'chip', over: 'keeper', power: 'infinite' }, { type: 'move', steps: 400 }, { type: 'win' }, { type: 'squad', verb: 'pass_to', target: 'Nova' },
  ]), [
    { type: 'go', to: 'ball' }, { type: 'kick', loft: 'chip', over: 'keeper', power: 'drive' }, { type: 'move', steps: 30, dir: 'forward' }, { type: 'collect' }, { type: 'pass', to: 'nova' },
  ]);
  assert.equal(validSteps(Array(20).fill({ type: 'jump' })).length, 8);
  assert.deepEqual(validSteps('nonsense'), []);
  assert.equal(validStep({ type: 'turn' }), null);
});

test('the prompt names every step and every thing', () => {
  for (const type of Object.keys(STEPS)) assert.ok(PROMPT.includes(`"type":"${type}"`), type);
  for (const t of [...PLACES, ...THINGS]) assert.ok(PROMPT.includes(`"${t}"`), t);
});

test('every step has a label, and every name is a place', () => {
  for (const type of Object.keys(STEPS)) {
    const s = validStep({ type, to: 'ball', dir: 'left', order: 'carry', level: 'run' }) || validStep({ type, to: 'red-cone' });
    assert.ok(labelOf(s), type);
  }
  for (const id of [...PLACES, ...THINGS]) assert.ok(Number.isFinite(locate(id, world()).x), id);
});

test('left is the player\'s left (+x), and the box is in the box', () => {
  assert.ok(locate('left-wing', world()).x > 0);
  assert.ok(locate('left-post', world()).x > 0);
  assert.ok(inBox(locate('box', world())));
  assert.ok(!inBox(locate('edge', world())));
  assert.equal(locate('cone', world()).id, 'red-cone');
});

test('the forecast takes the shot from where the plan will be by then', () => {
  const legs = forecast(read('walk to the ball, dribble it to the box, then shoot').steps, world());
  assert.deepEqual(legs.map((l) => l.kind), ['go', 'dribble', 'shot']);
  assert.ok(inBox(legs[2].points[0]));
});

test('Nova gives the ball back, so the forecast doesn\'t send ECHO to fetch it', () => {
  const legs = forecast(read('get the ball, pass to nova, run to the box, then shoot').steps, world());
  assert.deepEqual(legs.map((l) => l.kind), ['fetch', 'pass', 'go', 'pass', 'shot']);
});

test('a placed shot arrives where it was aimed, with and without curl', () => {
  assert.ok(CORNERS.length);
  for (const spin of [0, 0.34, -0.34]) {
    for (const from of [{ x: 0, y: 0.36, z: 8 }, { x: 6, y: 0.36, z: 15 }, { x: -4, y: 0.36, z: 19 }]) {
      const to = { x: 2.5, y: 2.1, z: 23 };
      const hit = fly(from, aimAt(from, to, 18, spin), spin, 23);
      assert.ok(Math.hypot(hit.x - to.x, hit.y - to.y) < 0.12, `${spin} from ${from.z}: ${hit.x.toFixed(2)}, ${hit.y.toFixed(2)}`);
    }
  }
});

test('a chip clears the keeper and still comes down under the bar', () => {
  for (const z of [12, 15, 17]) {
    const from = { x: 0, y: 0.36, z };
    const v = chipOver(from, { x: 0.8, y: 1.1, z: 23 }, 20, 3);
    assert.ok(fly(from, v, 0, 20).y >= 3);
    assert.ok(fly(from, v, 0, 23).y < 2.4);
  }
});
