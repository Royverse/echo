// The plan runner and its rule: keep the goal, change the route. The body here is a stand-in whose
// steps take three ticks each and can be told to lose the ball, fail or be pointless.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlanRunner } from '../../src/plan/PlanRunner.js';
import { read } from '../../src/plan/grammar.js';

function setup(over = {}) {
  const log = [];
  const body = {
    ball: true,
    lose: 0,           // times to lose the ball during a step that needs it
    missing: (s) => (['kick', 'dribble', 'pass'].includes(s.type) && !body.ball ? 'ball' : null),
    pointless: (s) => (s.type === 'nutmeg' ? 'nobody near enough' : null),
    *fetch() { log.push('fetch'); yield; yield; body.ball = true; return true; },
    *perform(s, memo) {
      log.push(`${s.type}${s.to ? `:${s.to}` : ''}${s.target ? `:${s.target}` : ''}`);
      for (let i = memo.done || 0; i < 3; i++) {
        yield;
        memo.done = i + 1;
        if (s.type === 'dribble' && body.lose > 0) { body.lose--; body.ball = false; memo.done = 0; return { status: 'lost' }; }
      }
      if (s.type === 'kick') { log.push(`struck:${s.target || 'any'}`); body.ball = false; return { status: 'done', result: 'goal' }; }
      return { status: 'done' };
    },
    hold: () => {}, glance: (s) => log.push(`look:${s.type}`),
    ...over,
  };
  const events = [];
  const runner = new PlanRunner(body, (e, plan, entry) => events.push([e, entry?.label, entry?.note || entry?.why || plan?.question || '']));
  const tick = (n = 400) => { for (let i = 0; i < n; i++) runner.update(1 / 60); };
  const until = (fn) => { for (let i = 0; i < 2000 && !fn(); i++) runner.update(1 / 60); assert.ok(fn(), 'never happened'); };
  const say = (t) => read(t).steps;
  return { runner, body, log, events, tick, until, say, names: () => events.map((e) => e[0]) };
}
const three = 'walk to the ball, dribble it to the box, then chip it over the keeper';

test('steps run in order, one at a time, each looking ahead to the next', () => {
  const t = setup();
  t.runner.run(t.say(three), { said: three });
  t.tick();
  assert.deepEqual(t.log, ['go:ball', 'look:dribble', 'dribble:box', 'look:kick', 'kick', 'struck:any']);
  assert.deepEqual(t.names(), ['understood', 'step', 'stepDone', 'step', 'stepDone', 'step', 'stepDone', 'done']);
  assert.equal(t.runner.busy, false);
});

test('a missing ball is fetched before the step that needs it', () => {
  const t = setup();
  t.body.ball = false;
  t.runner.run(t.say('shoot'));
  t.tick();
  assert.deepEqual(t.log, ['fetch', 'kick', 'struck:any']);
  assert.deepEqual(t.events[2], ['fetch', 'shoot', 'Getting the ball first']);
});

test('tackled: win it back and carry on with the same step', () => {
  const t = setup();
  t.body.lose = 1;
  t.runner.run(t.say(three));
  t.tick();
  assert.deepEqual(t.log.filter((l) => !l.startsWith('look')), ['go:ball', 'dribble:box', 'fetch', 'dribble:box', 'kick', 'struck:any']);
  assert.ok(t.events.some(([e, , n]) => e === 'recover' && n === 'Getting the ball back'));
});

test('tackled a third time on one step: ask, and do what the answer says', () => {
  for (const [answer, last] of [['again', 'done'], ['skip', 'done'], ['stop', 'stopped']]) {
    const t = setup();
    t.body.lose = 3;
    t.runner.run(t.say(three));
    t.until(() => t.runner.plan?.state === 'asking');
    assert.match(t.runner.plan.question, /taking it off me/);
    const plan = t.runner.plan;
    t.runner[answer]();
    t.tick();
    assert.equal(t.names().at(-1), last);
    assert.equal(plan.steps[1].status, answer === 'again' ? 'done' : 'skipped');
    assert.equal(plan.steps[2].status, answer === 'stop' ? 'skipped' : 'done');
  }
});

test('a pointless step is skipped with its reason and the rest goes on', () => {
  const t = setup();
  t.runner.run(t.say('nutmeg then shoot'));
  const plan = t.runner.plan;
  t.tick();
  assert.equal(plan.steps[0].status, 'skipped');
  assert.equal(plan.steps[0].why, 'nobody near enough');
  assert.equal(plan.steps[1].status, 'done');
});

test('a step that fails asks', () => {
  const t = setup({ *perform(s) { yield; return s.type === 'go' ? { status: 'failed', why: 'I can\'t get there.' } : { status: 'done' }; } });
  t.runner.run(t.say('walk to the red cone then dance'));
  t.until(() => t.runner.plan?.state === 'asking');
  const plan = t.runner.plan;
  t.runner.skip();
  t.tick();
  assert.deepEqual(plan.steps.map((s) => s.status), ['skipped', 'done']);
});

test('a new plan replaces the old one', () => {
  const t = setup();
  t.runner.run(t.say(three));
  t.tick(2);
  t.runner.run(t.say('jump'));
  t.tick();
  assert.deepEqual(t.log, ['go:ball', 'jump']);
  assert.ok(t.names().includes('replaced'));
});

test('"then …" is added to the end', () => {
  const t = setup();
  t.runner.run(t.say('walk to the ball'));
  t.tick(2);
  t.runner.append(t.say('then wave'), { said: 'then wave' });
  t.tick();
  assert.deepEqual(t.log, ['go:ball', 'look:wave', 'wave']);
});

test('the shot still to come can be changed, and not once it has gone', () => {
  const t = setup();
  t.runner.run(t.say(three));
  t.tick(2);
  assert.equal(t.runner.amend(read('make it bottom left').amend), true);
  assert.equal(t.runner.plan.steps[2].label, 'chip bottom left');
  t.tick();
  assert.ok(t.log.includes('struck:bottom-left'));
  assert.equal(t.runner.amend({ target: 'top-left' }), false);
});

test('pause and carry on picks up part-way through the same step', () => {
  const t = setup();
  t.runner.run(t.say('walk to the red cone then wave'));
  t.tick(2);
  t.runner.pause();
  const before = t.log.length;
  t.tick(100);
  assert.equal(t.log.length, before);
  t.runner.resume();
  t.tick();
  assert.deepEqual(t.log, ['go:red-cone', 'go:red-cone', 'look:wave', 'wave']);
  assert.equal(t.names().at(-1), 'done');
});

test('a sentence heard better keeps what is under way', () => {
  const t = setup();
  t.runner.run(t.say('walk to the ball'));
  const id = t.runner.plan.id;
  t.tick(2);
  t.runner.revise(t.say('walk to the ball then shoot top right'));
  assert.equal(t.runner.plan.id, id);
  t.tick();
  assert.deepEqual(t.log, ['go:ball', 'look:kick', 'kick:top-right', 'struck:top-right']);
  // a different first step is a different plan
  const u = setup();
  u.runner.run(u.say('walk to the ball'));
  u.runner.revise(u.say('walk to the box'));
  u.tick();
  assert.ok(u.log.includes('go:box'));
});

test('"again" runs the last plan once more', () => {
  const t = setup();
  t.runner.run(t.say('jump then wave'));
  t.tick();
  t.runner.again();
  t.tick();
  assert.deepEqual(t.log.filter((l) => !l.startsWith('look')), ['jump', 'wave', 'jump', 'wave']);
});

test('stop ends it where it is and says which steps were left', () => {
  const t = setup();
  t.runner.run(t.say(three));
  const plan = t.runner.plan;
  t.until(() => plan.at === 1);
  t.runner.stop();
  assert.deepEqual(plan.steps.map((s) => s.status), ['done', 'skipped', 'skipped']);
  assert.equal(t.runner.busy, false);
  t.tick();
  assert.equal(t.names().at(-1), 'stopped');
});

test('the same plan and the same luck gives the same run', () => {
  const run = () => { const t = setup(); t.body.lose = 2; t.runner.run(t.say(three)); t.tick(); return JSON.stringify([t.log, t.events]); };
  assert.equal(run(), run());
});
