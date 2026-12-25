// The local grammar: sentences in, steps out. Same sentence, same plan, with or without commas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { read, isStop, isUnfinished, isOpenEnded } from '../../src/plan/grammar.js';
import { labelOf, readBack } from '../../src/plan/words.js';
import { validStep } from '../../src/plan/schema.js';

const labels = (text) => read(text).steps.map(labelOf);

const CHAINS = {
  // two steps
  'walk to the ball then shoot': ['walk to the ball', 'shoot'],
  'feint left and curl it into the top left corner': ['feint left', 'curl top left'],
  'run up to the ball and kick it': ['run to the ball', 'shoot'],
  'walk up to the blue cone and kick it': ['walk to the blue cone', 'kick over the blue cone'],
  // three
  'walk to the ball, dribble it to the box, then chip it over the keeper': ['walk to the ball', 'dribble to the box', 'chip over the keeper'],
  'pass to Nova, run into the box, and shoot': ['pass to Nova', 'run to the box', 'shoot'],
  'go and get the ball and then take it to the left wing and cross it': ['get the ball', 'dribble to the left wing', 'cross to Nova'],
  'run to the halfway line, wait for Nova, then pass': ['run to the halfway line', 'wait for Nova', 'pass to Nova'],
  // four
  'walk to the red cone jump over it kick it over then wave': ['walk to the red cone', 'jump over the red cone', 'kick over the red cone', 'wave'],
  'put the ball on the spot, step back three steps, wait two seconds, then blast it top left': ['put the ball on the penalty spot', 'walk back 3 steps', 'wait 2 seconds', 'blast top left'],
  // five
  'get the ball, dribble through the cones, pass to nova, run to the far post, then finish low': ['get the ball', 'dribble through the cones', 'pass to Nova', 'run to the far post', 'shoot low'],
};

for (const [text, want] of Object.entries(CHAINS)) {
  test(`${want.length} steps: ${text}`, () => {
    const plan = read(text);
    assert.deepEqual(plan.steps.map(labelOf), want);
    assert.equal(plan.ok, true);
  });
}

test('speech has no commas: the plan is the same without them', () => {
  for (const text of Object.keys(CHAINS)) {
    const spoken = text.replace(/,/g, '').toLowerCase();
    assert.deepEqual(labels(spoken), labels(text), spoken);
  }
});

test('the same sentence gives the same plan every time, whatever came before it', () => {
  const all = Object.keys(CHAINS);
  const first = all.map((t) => JSON.stringify(read(t)));
  for (let i = 0; i < 20; i++) all.slice().reverse().forEach((t) => read(t));
  assert.deepEqual(all.map((t) => JSON.stringify(read(t))), first);
});

test('every step the grammar makes is a valid step', () => {
  for (const text of Object.keys(CHAINS)) for (const s of read(text).steps) assert.deepEqual(validStep(s), s);
});

test('a target is never dropped', () => {
  assert.equal(read('walk to the ball').steps[0].to, 'ball');
  assert.equal(read('dribble to the edge of the box').steps[0].to, 'edge');
  assert.equal(read('stand on the center circle').steps[0].to, 'centre');
  assert.equal(read('walk to the right wing').steps[0].to, 'right-wing');
  assert.equal(read('kick it at the red cone').steps[0].at, 'red-cone');
});

test('"it" is the last thing mentioned that fits', () => {
  assert.deepEqual(labels('walk to the ball, jump over it, then wave to the keeper'), ['walk to the ball', 'jump over the ball', 'wave to the keeper']);
  assert.deepEqual(labels('go to the yellow cone, look at the keeper, then wave to him'), ['walk to the yellow cone', 'face the keeper', 'wave to the keeper']);
  assert.deepEqual(labels('get the ball, dribble to the red cone, then kick it'), ['get the ball', 'dribble to the red cone', 'shoot']);
  assert.deepEqual(labels('walk to the red cone, then the blue cone, then the goal'), ['walk to the red cone', 'walk to the blue cone', 'walk to the goal']);
});

test('not doing something is not doing it', () => {
  const plan = read('walk to the ball and don\'t shoot');
  assert.deepEqual(plan.steps.map(labelOf), ['walk to the ball']);
  assert.deepEqual(plan.left, ['shoot']);
});

test('a part it can\'t read is handed back, not dropped or guessed at', () => {
  const fridge = read('walk to the fridge then shoot');
  assert.deepEqual(fridge.unknown, ['walk to the fridge']);
  assert.equal(fridge.ok, false);
  assert.deepEqual(fridge.gaps, [0]);
  assert.deepEqual(read('jump, juggle the referee\'s hat? then flabbergast him, then wave').gaps.length, 1);
  assert.deepEqual(read('walk to the ball, flabbergast the keeper, then shoot').unknown, ['flabbergast the keeper']);
  for (const chat of ['who are you', 'nice goal', 'make their goalie look silly', 'go to the moon', 'sing a song']) assert.equal(read(chat).steps.length, 0, chat);
});

test('common mishearings read as football', () => {
  assert.deepEqual(labels('faint left ship it over the goalie'), ['feint left', 'chip over the keeper']);
  assert.deepEqual(labels('walk to the red corn then pass it to noah'), ['walk to the red cone', 'pass to Nova']);
});

test('order words that turn the sentence round', () => {
  assert.deepEqual(labels('before you shoot, feint left'), ['feint left', 'shoot']);
  assert.deepEqual(labels('once you\'ve got the ball run to the box'), ['get the ball', 'run to the box']);
  assert.deepEqual(labels('jump twice then dance'), ['jump', 'jump', 'dance']);
});

test('talking about the plan', () => {
  assert.deepEqual(read('stop'), { control: 'stop' });
  assert.deepEqual(read('wait'), { control: 'pause' });
  assert.deepEqual(read('carry on'), { control: 'resume' });
  assert.deepEqual(read('skip it'), { control: 'skip' });
  assert.deepEqual(read('try again'), { control: 'again' });
  assert.deepEqual(read('call that blitz'), { save: 'blitz' });
  assert.deepEqual(read('make it bottom left'), { amend: { target: 'bottom-left' } });
  assert.deepEqual(read('chip it instead'), { amend: { loft: 'chip' } });
  assert.equal(read('then shoot').append, true);
  assert.equal(read('shoot').append, undefined);
});

test('"wait for Nova" is a step, not a stop; "stop" said over anything is', () => {
  assert.equal(isStop('wait for nova'), false);
  assert.equal(isStop('stop the ball'), false);
  assert.equal(isStop('stop'), true);
  assert.equal(isStop('walk to the ball stop'), true);
  assert.equal(isStop('walk to the ball and stop'), false);
});

test('a sentence that is still going somewhere is unfinished', () => {
  for (const t of ['walk to', 'walk to the', 'walk to the ball and', 'walk to the ball then', 'go to the red']) assert.equal(isUnfinished(t), true, t);
  for (const t of ['walk to the ball', 'shoot', 'pass to nova']) assert.equal(isUnfinished(t), false, t);
});

test('a shot with no corner yet might still get one', () => {
  for (const t of ['shoot', 'walk to the ball then shoot', 'dribble to the box and curl it', 'pass']) assert.equal(isOpenEnded(t), true, t);
  for (const t of ['shoot top left', 'chip the keeper', 'walk to the ball', 'pass to nova', 'shoot then wave']) assert.equal(isOpenEnded(t), false, t);
});

test('ECHO reads the plan back in order', () => {
  assert.equal(readBack(read(Object.keys(CHAINS)[4]).steps), 'I\'ll walk to the ball, dribble to the box, then chip it over the keeper.');
});

test('nothing makes it throw or run on', () => {
  for (const t of ['', '   ', ',,,', 'then', 'and and and', 'the the the', '!!!', 'it', 'to', 'go '.repeat(200), 'jump 99 times', 'walk 5000 steps', '💥 shoot', null, undefined]) {
    const r = read(t);
    assert.ok(r);
    if (r.steps) assert.ok(r.steps.length <= 8);
  }
});
