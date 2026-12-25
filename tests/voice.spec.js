// Talking to ECHO. The browser's recogniser is replaced by one the test speaks through, which sends
// the same stream Chrome does: guesses that change as the sentence goes on, then a final version.
import { test as base, expect, boot, park, play } from './helpers.js';

// One page with ears, shared by the tests that don't need a special one
const test = base.extend({
  shared: [async ({ browser }, use, info) => {
    const page = await browser.newPage({ baseURL: info.project.use.baseURL, permissions: ['microphone'] });
    await withEars(page);
    await use(page);
    await page.close();
  }, { scope: 'worker' }],
});
test.use({ permissions: ['microphone'], launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'], ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }) } });

async function withEars(page, { android = false } = {}) {
  if (android) await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 16; SM-F966B) Chrome/140 Mobile' }));
  await page.addInitScript(() => {
    window.ears = { starts: 0 };
    window.SpeechRecognition = window.webkitSpeechRecognition = class {
      constructor() { window.ears.rec = this; }
      start() { window.ears.starts++; this.results = []; setTimeout(() => this.onstart?.()); }
      stop() { setTimeout(() => this.onend?.()); }
    };
    const send = (text, final, confidence) => {
      const { rec } = window.ears;
      const r = Object.assign([{ transcript: text, confidence }], { isFinal: final });
      if (!rec.results.length || rec.results.at(-1).isFinal) rec.results.push(r); else rec.results[rec.results.length - 1] = r;
      rec.onresult({ resultIndex: rec.results.length - 1, results: rec.results });
    };
    window.ears.guess = (t, c = 0.5) => send(t, false, c);
    window.ears.final = (t, c = 0.9) => send(t, true, c);
    window.ears.error = (error) => { window.ears.rec.onerror({ error }); window.ears.rec.onend(); };
  });
  await boot(page);
  await park(page);
}
const guess = (page, t) => page.evaluate((x) => window.ears.guess(x), t);
const final = (page, t, c) => page.evaluate(([x, y]) => window.ears.final(x, y), [t, c]);
const steps = (page) => page.locator('#plan .step .label');
const listen = async (page) => { await page.locator('#mic').click(); await expect(page.locator('#mic')).toHaveClass(/listening/); };

test.describe('talking to ECHO', () => {
  test('words appear as they are heard, with the plan forming under them', async ({ match: page }) => {
    await park(page);
    await listen(page);
    await guess(page, 'walk to the');
    await expect(page.locator('#cmd-input')).toHaveValue('walk to the');
    await guess(page, 'walk to the ball then');
    await expect(steps(page)).toHaveText(['walk to the ball']);
    await expect(page.locator('#plan')).toHaveAttribute('data-mode', 'draft');
    expect(await page.evaluate(() => window.gameEngine.runner.busy)).toBe(false);
    expect(await page.evaluate(() => window.gameEngine.robot.mood)).toBe('listen');
  });

  test('a whole chain said in one breath, with no commas', async ({ match: page }) => {
    await park(page);
    await listen(page);
    const words = 'walk to the ball dribble it to the box then chip it over the keeper'.split(' ');
    for (let i = 1; i <= words.length; i++) await guess(page, words.slice(0, i).join(' '));
    await final(page, words.join(' '));
    await expect(steps(page)).toHaveText(['walk to the ball', 'dribble to the box', 'chip over the keeper']);
    expect((await play(page)).steps.map((s) => s.status)).toEqual(['done', 'done', 'done']);
  });

  test('a pause doesn\'t cost anything: he starts, and the rest joins the same plan', async ({ match: page }) => {
    await park(page);
    await listen(page);
    await guess(page, 'walk to the red cone');
    await expect(page.locator('#plan')).toHaveAttribute('data-mode', 'running'); // taken early, before the final
    const id = await page.evaluate(() => window.gameEngine.runner.plan.id);
    await guess(page, 'walk to the red cone then wave');
    await final(page, 'walk to the red cone then wave');
    await expect(steps(page)).toHaveText(['walk to the red cone', 'wave']);
    expect(await page.evaluate(() => window.gameEngine.runner.plan.id)).toBe(id);
    await expect(page.locator('#feed .row.you')).toHaveCount(1);
  });

  test('a sentence cut in two on "then" is put back together', async ({ match: page }) => {
    await park(page);
    await listen(page);
    await final(page, 'walk to the red cone then');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.gameEngine.runner.busy)).toBe(false);
    await final(page, 'jump over it');
    await expect(steps(page)).toHaveText(['walk to the red cone', 'jump over the red cone']);
  });

  test('"stop" acts on the first guess', async ({ match: page }) => {
    await park(page);
    await listen(page);
    await final(page, 'run to the box then dance');
    await expect(page.locator('#plan')).toHaveAttribute('data-mode', 'running');
    await guess(page, 'stop');
    expect(await page.evaluate(() => window.gameEngine.runner.busy)).toBe(false);
    await final(page, 'stop please');
    await expect(page.locator('#feed .row.you')).toHaveCount(2); // the plan, and one stop
  });

  test('"wait for Nova" is part of a plan, not a stop', async ({ match: page }) => {
    await park(page);
    await listen(page);
    await guess(page, 'run to the halfway line wait');
    await guess(page, 'run to the halfway line wait for nova then pass');
    await final(page, 'run to the halfway line wait for nova then pass');
    await expect(steps(page)).toHaveText(['run to the halfway line', 'wait for Nova', 'pass to Nova']);
  });

  test('of the versions the browser offers, the one that makes a plan is used', async ({ match: page }) => {
    await park(page);
    await listen(page);
    await page.evaluate(() => {
      const r = Object.assign([{ transcript: 'walk to the wood cane', confidence: 0.6 }, { transcript: 'walk to the red cone', confidence: 0.5 }], { isFinal: true });
      window.ears.rec.onresult({ resultIndex: 0, results: [r] });
    });
    await expect(steps(page)).toHaveText(['walk to the red cone']);
  });

  test('on Android: no second claim on the microphone, repeats and unsure finals ignored', async ({ page }) => {
    await page.addInitScript(() => { window.asked = 0; const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (c) => { window.asked++; return g(c); }; });
    await withEars(page, { android: true });
    await listen(page);
    expect(await page.evaluate(() => [window.asked, window.ears.rec.continuous])).toEqual([0, false]);
    await final(page, 'jump', 0);           // Android's running guesses say they are final
    await final(page, 'jump then wave', 0.9);
    await final(page, 'jump then wave', 0.9);
    await expect(steps(page)).toHaveText(['jump', 'wave']);
    await expect(page.locator('#feed .row.you')).toHaveCount(1);
  });

  test('he doesn\'t take orders from himself, and talking over him cuts him off', async ({ page }) => {
    await page.addInitScript(() => {
      window.said = [];
      window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } };
      Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => [], speak: (u) => window.said.push(u.text), cancel: () => { window.hushed = (window.hushed || 0) + 1; } } });
    });
    await withEars(page);
    await page.locator('#btn-voice').click();
    await listen(page);
    await final(page, 'walk to the red cone then wave');
    await expect.poll(() => page.evaluate(() => window.said.at(-1))).toBe('I\'ll walk to the red cone, then wave.');
    await final(page, 'i ll walk to the red cone then wave'); // the speaker, heard by the microphone
    await expect(page.locator('#feed .row.you')).toHaveCount(1);
    const before = await page.evaluate(() => window.hushed || 0);
    await final(page, 'dribble to the box');
    await expect(steps(page)).toHaveText(['dribble to the box']);
    expect(await page.evaluate(() => window.hushed)).toBeGreaterThan(before);
  });

  test('tapping Space jumps and leaves the microphone alone; holding it listens', async ({ match: page }) => {
    await park(page);
    const starts = await page.evaluate(() => window.ears.starts);
    await page.keyboard.press('Space');
    await expect(steps(page)).toHaveText(['jump']);
    expect(await page.evaluate(() => window.ears.starts)).toBe(starts);
    await page.keyboard.down('Space');
    await expect(page.locator('#mic')).toHaveClass(/listening/);
    await guess(page, 'walk to nova');
    await page.keyboard.up('Space'); // letting go finishes the sentence
    await expect(steps(page)).toHaveText(['walk to Nova']);
    await expect(page.locator('#mic')).not.toHaveClass(/listening/);
  });

  for (const [error, says] of [['not-allowed', 'the microphone is blocked'], ['network', 'needs a connection'], ['audio-capture', 'can\'t find a microphone']]) {
    test(`says what is wrong: ${error}`, async ({ match: page }) => {
      await listen(page);
      await page.evaluate((e) => window.ears.error(e), error);
      await expect(page.locator('#bubble-text')).toContainText(says);
      await expect(page.locator('#mic')).not.toHaveClass(/listening/);
    });
  }

  test('no speech recognition (Firefox): the mic says to type', async ({ page }) => {
    await page.addInitScript(() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; });
    await boot(page);
    await expect(page.locator('#mic')).toHaveClass(/unsupported/);
    await page.locator('#mic').click();
    await expect(page.locator('#bubble-text')).toContainText('Type to me');
    await expect(page.locator('#cmd-input')).toBeFocused();
  });
});
