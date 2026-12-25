// The composer, the plan on screen, what ECHO says, and the model behind it (mocked).
import { test, expect, boot, park, say, play, step } from './helpers.js';

const THREE = 'walk to the ball, dribble it to the box, then chip it over the keeper';

test.describe('ECHO on screen', () => {
  test('typing shows the steps before anything is sent, and marks the part it can\'t read', async ({ match: page }) => {
    await expect(page).toHaveTitle(/ECHO/);
    const input = page.locator('#cmd-input');
    await input.fill(THREE);
    await expect(page.locator('#plan .plan-state')).toContainText('ECHO will');
    await expect(page.locator('#plan .step .label')).toHaveText(['walk to the ball', 'dribble to the box', 'chip over the keeper']);
    await input.fill('walk to the fridge then shoot');
    await expect(page.locator('#plan .step.odd')).toHaveText('walk to the fridge?');
    await input.fill('');
    await expect(page.locator('#plan')).not.toHaveClass(/show/);
    expect(await page.evaluate(() => window.gameEngine.runner.busy)).toBe(false);
  });

  test('step n of m, a tick for what is done, how it ended, and then it clears', async ({ match: page }) => {
    await park(page);
    await say(page, 'walk to the red cone, then kick it over, then wave');
    await step(page, 0.05);
    const state = page.locator('#plan .plan-state');
    await expect(state).toContainText('Step 1 of 3');
    await expect(page.locator('#plan [aria-current="step"]')).toContainText('walk to the red cone');
    await page.evaluate(() => { const e = window.gameEngine; e.advance(20, () => e.runner.plan?.at === 1); });
    await expect(state).toContainText('Step 2 of 3');
    await expect(page.locator('#plan .step').first()).toHaveClass(/done/);
    await play(page);
    await expect(state).toContainText('Done');
    await expect(page.locator('#plan')).not.toHaveClass(/show/, { timeout: 6000 });
  });

  test('ECHO says the plan back in his own words, and it goes in the conversation', async ({ match: page }) => {
    await say(page, THREE);
    await expect(page.locator('#bubble-text')).toHaveText('I\'ll walk to the ball, dribble to the box, then chip it over the keeper.');
    await expect(page.locator('#feed')).toContainText(THREE);
  });

  test('screen readers hear the plan, each step and the end, once each', async ({ match: page }) => {
    await park(page);
    await page.evaluate(() => {
      window.heard = [];
      new MutationObserver(() => window.heard.push(document.getElementById('announce').textContent)).observe(document.getElementById('announce'), { childList: true, characterData: true, subtree: true });
    });
    await say(page, 'walk to the red cone, jump over it, then wave');
    // let each announcement land on its own, as it would in real time
    await page.evaluate(async () => { const e = window.gameEngine; while (e.runner.busy) { e.advance(0.2); await new Promise((r) => setTimeout(r)); } });
    expect(await page.evaluate(() => window.heard)).toEqual([
      'Plan with 3 steps. 1, walk to the red cone. 2, jump over the red cone. 3, wave.',
      'Step 2 of 3: jump over the red cone.', 'Step 3 of 3: wave.', 'Done.',
    ]);
    await expect(page.locator('#bubble')).toHaveAttribute('aria-hidden', 'true'); // it types itself out; not for reading aloud
  });

  test('a sentence the grammar can\'t read goes to the model, whose plan is checked and shown like any other', async ({ page }) => {
    const asked = [];
    await page.route('**/echo/api/parse', async (route) => {
      asked.push(route.request().postDataJSON());
      await route.fulfill({ json: { commands: [{ type: 'go', to: 'moon' }, { type: 'feint', dir: 'right' }, { type: 'kick', target: 'bottom-left', power: 'nuclear' }, { type: 'explode' }], responsePhrase: 'Selling him right.' } });
    });
    await boot(page);
    await say(page, 'make their goalie look silly');
    await expect(page.locator('#plan .step .label')).toHaveText(['feint right', 'shoot bottom left']);
    await expect(page.locator('#bubble-text')).toHaveText('I\'ll feint right, then shoot bottom left.');
    expect(asked[0].transcript).toBe('make their goalie look silly');
    expect(asked[0].state).toHaveProperty('goals');
    // the same sentence again: the same plan, without asking again
    await say(page, 'Make their goalie look silly!');
    await expect(page.locator('#plan .step .label')).toHaveText(['feint right', 'shoot bottom left']);
    expect(asked.length).toBe(1);
  });

  test('no model: ECHO does the parts he understood and says which one he didn\'t', async ({ page }) => {
    await page.route('**/echo/api/parse', (route) => route.fulfill({ status: 503, json: { commands: [] } }));
    await boot(page);
    await say(page, 'walk to the ball, flabbergast the keeper, then shoot');
    await expect(page.locator('#bubble-text')).toContainText('I don\'t know "flabbergast the keeper", so I\'ll leave that out.');
    await expect(page.locator('#plan .step .label')).toHaveText(['walk to the ball', 'flabbergast the keeper?', 'shoot']);
    await expect(page.locator('#plan .step').nth(1)).toHaveClass(/odd/);
    await say(page, 'do something clever with it');
    await expect(page.locator('#bubble-text')).toContainText('Try "');
  });

  test('an answer that comes back after the player has moved on is dropped', async ({ page }) => {
    let let_go;
    const gate = new Promise((r) => { let_go = r; });
    await page.route('**/echo/api/parse', async (route) => { await gate; await route.fulfill({ json: { commands: [{ type: 'dance' }] } }); });
    await boot(page);
    await say(page, 'bamboozle everyone');
    await expect(page.locator('#composer')).toHaveClass(/thinking/);
    await say(page, 'walk to the red cone');
    let_go();
    await page.waitForTimeout(300);
    await expect(page.locator('#plan .step .label')).toHaveText(['walk to the red cone']);
  });

  test('small talk is answered without the model', async ({ page }) => {
    let called = false;
    await page.route('**/echo/api/parse', (route) => { called = true; return route.abort(); });
    await boot(page);
    await say(page, 'who are you');
    await expect(page.locator('#bubble-text')).toContainText('I\'m ECHO');
    expect(called).toBe(false);
  });

  test('a named plan is saved and runs again by name', async ({ page }) => {
    await boot(page);
    await park(page);
    await say(page, 'jump then wave');
    await play(page);
    await say(page, 'call that blitz');
    await expect(page.locator('#bubble-text')).toContainText('Say "blitz"');
    await page.reload();
    await boot(page);
    await say(page, 'blitz');
    await expect(page.locator('#plan .step .label')).toHaveText(['jump', 'wave']);
  });

  test('keyboard only: ask, answer the question, open and close the commands', async ({ match: page }) => {
    await park(page);
    await page.locator('body').press('/');
    await expect(page.locator('#cmd-input')).toBeFocused();
    await page.keyboard.type('dribble to the box then wave');
    await page.keyboard.press('Enter');
    await page.evaluate(() => { const e = window.gameEngine; e.advance(40, () => { if (e.possession === 'robot' && Math.abs(e.speed) > 2) { e._safe = 0; e.loseBallToTackle(e.defender); } return e.runner.plan?.state === 'asking'; }); });
    const again = page.getByRole('button', { name: 'Try again' });
    await again.focus();
    await page.keyboard.press('Enter');
    await step(page, 0.05);
    await expect(page.locator('#plan')).not.toHaveAttribute('data-mode', 'asking');
    await page.locator('#btn-help').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#help-drawer')).toHaveClass(/open/);
    await expect(page.locator('#btn-help-close')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#btn-help')).toBeFocused();
  });

  test('reduced motion: the words are there at once, and no shake or slow motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await boot(page);
    await say(page, 'walk to the red cone then blast it top left');
    expect(await page.locator('#bubble-text').textContent()).toBe('I\'ll walk to the red cone, then blast it top left.');
    expect(await page.evaluate(() => window.gameEngine.juice.still)).toBe(true);
  });

  test('the demo types real sentences until the visitor takes over', async ({ page }) => {
    await boot(page, { query: '', live: true });
    await expect(page.locator('#demo-tag')).toHaveClass(/show/);
    await expect(page.locator('#cmd-input')).not.toHaveValue('', { timeout: 30000 });
    await page.locator('#cmd-input').click();
    await expect(page.locator('#demo-tag')).not.toHaveClass(/show/);
    await expect(page.locator('#cmd-input')).toHaveValue('');
  });
});

// Roy's phone closed and open, an ordinary phone, a laptop
for (const [name, width, height] of [['fold closed', 344, 882], ['fold open', 884, 1104], ['phone', 390, 844], ['laptop', 1440, 900]]) {
  test(`fits: ${name} ${width}×${height}`, async ({ browser, baseURL }) => {
    const page = await browser.newPage({ baseURL, viewport: { width, height }, hasTouch: width < 1000 });
    await boot(page);
    await park(page);
    await say(page, 'get the ball, dribble through the cones, pass to nova, run to the far post, then finish low');
    await page.evaluate(() => { const e = window.gameEngine; e.advance(30, () => e.runner.plan.at === 2); });
    await step(page, 0.1);
    await page.waitForTimeout(700); // the row scrolls itself to the step under way
    const box = async (sel) => page.locator(sel).first().boundingBox();
    const now = await box('#plan .step.running');
    expect(now.x).toBeGreaterThanOrEqual(0);
    expect(now.x + now.width).toBeLessThanOrEqual(width + 1);
    const composer = await box('#composer');
    expect(now.y + now.height).toBeLessThanOrEqual(composer.y);
    expect(composer.y + composer.height).toBeLessThanOrEqual(height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const sel of ['#mic', '#btn-cmd-send']) expect((await box(sel)).height).toBeGreaterThanOrEqual(44);
    await page.close();
  });
}
