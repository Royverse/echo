// When a sentence is taken: early if it's settled, never half-way, and "stop" at once. Time is given.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Utterance } from '../../src/voice/Utterance.js';

function ears() {
  const got = [];
  const u = new Utterance({ onHear: () => {}, onTake: (t, better) => got.push(better ? `+${t}` : t), onStop: () => got.push('STOP') });
  return { u, got, quiet: (from, ms) => { for (let t = from; t <= from + ms; t += 50) u.tick(t); } };
}

test('a settled sentence is taken before the browser calls it final, and only once', () => {
  const { u, got, quiet } = ears();
  u.hear('walk to the', false, 0);
  quiet(0, 2000);
  assert.deepEqual(got, []);
  u.hear('walk to the ball', false, 2000);
  quiet(2000, 600);
  assert.deepEqual(got, []);
  quiet(2600, 200);
  assert.deepEqual(got, ['walk to the ball']);
  u.hear('walk to the ball', true, 3000);
  quiet(3000, 3000);
  assert.deepEqual(got, ['walk to the ball']);
});

test('more words after a pause are the same sentence, better', () => {
  const { u, got, quiet } = ears();
  u.hear('walk to the ball', false, 0);
  quiet(0, 800);
  u.hear('walk to the ball then dance', false, 900);
  u.hear('walk to the ball then dance', true, 1300);
  assert.deepEqual(got, ['walk to the ball', '+walk to the ball then dance']);
  u.hear('jump', true, 5000); // a new one starts afresh
  assert.equal(got.at(-1), 'jump');
});

test('a bare "shoot" waits longer, in case a corner is coming', () => {
  const { u, got, quiet } = ears();
  u.hear('shoot', false, 0);
  quiet(0, 1300);
  assert.deepEqual(got, []);
  u.hear('shoot top left', false, 1300);
  quiet(1300, 700);
  assert.deepEqual(got, ['shoot top left']);
});

test('cut in two on "then": joined; and taken as it is if nothing follows', () => {
  const a = ears();
  a.u.hear('walk to the ball then', true, 0);
  a.quiet(0, 900);
  a.u.hear('shoot low', true, 1000);
  assert.deepEqual(a.got, ['walk to the ball then shoot low']);
  const b = ears();
  b.u.hear('walk to the ball then', true, 0);
  b.quiet(0, 2000);
  assert.deepEqual(b.got, ['walk to the ball then']);
});

test('"stop" doesn\'t wait, and the rest of that breath is ignored', () => {
  const { u, got, quiet } = ears();
  u.hear('stop', false, 0);
  assert.deepEqual(got, ['STOP']);
  u.hear('stop right there', false, 200);
  u.hear('stop right there', true, 500);
  quiet(500, 2000);
  assert.deepEqual(got, ['STOP']);
  u.hear('wave', true, 4000);
  assert.deepEqual(got, ['STOP', 'wave']);
});

test('letting go of the button finishes the sentence', () => {
  const { u, got } = ears();
  u.hear('walk to nova', false, 0);
  u.finish();
  assert.deepEqual(got, ['walk to nova']);
});
