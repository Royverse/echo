// The serverless function, with Google replaced: what it asks, and what it lets through.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.GEMINI_API_KEY = 'test-key';
const { default: parse } = await import('../../netlify/functions/parse.mjs');

let asked;
let answer;
beforeEach(() => {
  asked = null;
  globalThis.fetch = async (url, init) => {
    asked = { url, body: JSON.parse(init.body), headers: init.headers };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: typeof answer === 'string' ? answer : JSON.stringify(answer) }] } }] }));
  };
});
const post = (body) => parse(new Request('http://x/echo/api/parse', { method: 'POST', body: JSON.stringify(body) }));

test('answers in the plan\'s own steps, with anything else taken out', async () => {
  answer = { commands: [{ type: 'go', to: 'ball' }, { type: 'go', to: 'moon' }, { type: 'kick', loft: 'chip', over: 'keeper', script: '<b>' }], responsePhrase: '  Over   he goes. ' };
  const res = await post({ transcript: 'embarrass the goalie', state: { goals: 2, secret: 'x' } });
  assert.deepEqual(await res.json(), { commands: [{ type: 'go', to: 'ball' }, { type: 'kick', loft: 'chip', over: 'keeper', power: 'drive' }], responsePhrase: 'Over he goes.' });
  const said = asked.body.contents[0].parts[0].text;
  assert.match(said, /embarrass the goalie/);
  assert.match(said, /"goals":"2"/);
  assert.doesNotMatch(said, /secret/);
  assert.equal(asked.body.generationConfig.temperature, 0);
  assert.ok(!asked.url.includes('test-key'));
});

test('an answer that isn\'t JSON, or no key, is an error the client can fall back from', async () => {
  answer = 'sorry, I can\'t';
  const quiet = console.error;
  console.error = () => {};
  assert.equal((await post({ transcript: 'x' })).status, 502);
  console.error = quiet;
  delete process.env.GEMINI_API_KEY;
  assert.equal((await post({ transcript: 'x' })).status, 503);
  process.env.GEMINI_API_KEY = 'test-key';
  assert.equal((await parse(new Request('http://x/'))).status, 405);
});
