// Shared by the browser tests. The match is stepped by hand (engine.paused + engine.advance), so a
// test of ten seconds of football takes a fraction of a second and always plays out the same way.
import { test as base, expect } from '@playwright/test';

/**
 * `match`: a page with the game already loaded, shared by the tests in a worker and put back to the
 * kick-off before each one. Loading takes seconds with software WebGL; a kick-off takes none.
 */
export const test = base.extend({
  shared: [async ({ browser }, use, info) => {
    const page = await browser.newPage({ baseURL: info.project.use.baseURL, viewport: { width: 1000, height: 700 } });
    await boot(page);
    await use(page);
    await page.close();
  }, { scope: 'worker' }],
  match: async ({ shared: page }, use) => {
    await page.unrouteAll();
    await page.evaluate(() => {
      const e = window.gameEngine;
      e.halt();
      for (const who of [e.defender, e.defender2, e.keeper]) delete who.update; // whatever the last test replaced
      Object.assign(e, { _kickoffIn: 0, cutting: 0, speedScale: 1, running: false });
      e.score.goals = e.score.saves = 0;
      e.runner.last = null;
      window.lastPlan = null;
      localStorage.clear();
      e.seed(7);
      e.kickoff();
      e.advance(0.3);
      const mic = document.getElementById('mic');
      if (mic.classList.contains('listening')) mic.click();
      if (document.getElementById('help-drawer').classList.contains('open')) document.getElementById('btn-help-close').click();
      document.getElementById('feed').replaceChildren();
      const input = document.getElementById('cmd-input');
      input.value = '';
      input.dispatchEvent(new Event('input'));
      input.blur();
    });
    await use(page);
  },
});
export { expect };

export async function boot(page, { query = '?nodemo', live = false } = {}) {
  page.on('pageerror', (err) => { throw err; });
  await page.goto(`./${query}`);
  await page.waitForFunction(() => window.gameEngine?.runner);
  if (!live) {
    await page.evaluate(() => {
      const e = window.gameEngine;
      e.paused = true;
      e.composer.render = () => {}; // nothing here looks at the picture, and drawing it in software is slow
      e.seed(7);
      e.kickoff();
      e.advance(0.3);
    });
  }
}

/** Send the defenders to the far side of the wall, so a test about one thing isn't disturbed. */
export const park = (page) => page.evaluate(() => {
  const e = window.gameEngine;
  for (const d of [e.defender, e.defender2]) { d.update = () => {}; d.mesh.position.set(0, 0.86, 80); }
});

export async function say(page, text) {
  await page.locator('#cmd-input').fill(text);
  await page.locator('#cmd-input').press('Enter');
}

/** Step the match until the plan is over (or `state` is reached); returns how each step ended. */
export const play = (page, { state = null, limit = 60 } = {}) => page.evaluate(([state, limit]) => {
  const e = window.gameEngine;
  const plan = e.runner.plan || window.lastPlan;
  window.lastPlan = plan;
  e.advance(limit, () => (state ? plan.state === state : !e.runner.busy));
  return { state: plan.state, question: plan.question, steps: plan.steps.map((s) => ({ label: s.label, status: s.status, result: s.result, why: s.why })) };
}, [state, limit]);

export const step = (page, seconds) => page.evaluate((s) => window.gameEngine.advance(s), seconds);
export const labels = (page) => page.locator('#plan .step .label').allTextContents();

export async function expectAnnounced(page, text) {
  await expect(page.locator('#announce')).toContainText(text);
}
