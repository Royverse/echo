// Chained plans in the real match: a sentence typed into the composer, carried out step by step.
import { test, expect, park, say, play, step } from './helpers.js';

const THREE = 'walk to the ball, dribble it to the box, then chip it over the keeper';
const where = (page) => page.evaluate(() => {
  const e = window.gameEngine;
  const p = e.robot.mesh.position;
  const b = e.ball.position;
  return { x: p.x, z: p.z, ball: { x: b.x, y: b.y, z: b.z }, has: e.possession, score: { ...e.score } };
});

test.describe('chained plans', () => {
  test('walk, dribble, chip: three steps, in order, and the ball goes over the keeper', async ({ match: page }) => {
    await park(page);
    await say(page, THREE);
    const top = await page.evaluate(() => {
      const e = window.gameEngine;
      window.lastPlan = e.runner.plan;
      let over = 0;
      e.advance(20, () => { const b = e.ball.position; if (Math.abs(b.z - e.keeper.z) < 0.4) over = Math.max(over, b.y); return !e.runner.busy; });
      return over;
    });
    const r = await play(page);
    expect(r.steps.map((s) => s.label)).toEqual(['walk to the ball', 'dribble to the box', 'chip over the keeper']);
    expect(r.steps.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    expect(r.steps[2].result).toBe('goal');
    expect(top).toBeGreaterThan(2.4);
  });

  for (const [text, want] of [
    ['walk to the red cone then wave', ['done', 'done']],
    ['pass to nova, run into the box, then shoot low', ['done', 'done', 'done']],
    ['walk to the red cone, jump over it, kick over the yellow cone, then dance', ['done', 'done', 'done', 'done']],
    ['get the ball, dribble through the cones, pass to nova, run to the far post, then finish low', ['done', 'done', 'done', 'done', 'done']],
  ]) {
    test(`${want.length} steps finish: ${text}`, async ({ match: page }) => {
      await park(page);
      await say(page, text);
      expect((await play(page)).steps.map((s) => s.status)).toEqual(want);
    });
  }

  test('each step ends where it said it would', async ({ match: page }) => {
    await park(page);
    await say(page, 'walk to the blue cone');
    await play(page);
    let at = await where(page);
    expect(Math.hypot(at.x - 7.2, at.z - 11.5)).toBeLessThan(1.4);

    await say(page, 'dribble to the box');
    await play(page);
    at = await where(page);
    expect(at.z).toBeGreaterThan(16);
    expect(Math.abs(at.x)).toBeLessThan(9);
    expect(at.has).toBe('robot');

    await say(page, 'put the ball on the penalty spot');
    await play(page);
    at = await where(page);
    expect(Math.hypot(at.ball.x, at.ball.z - 18)).toBeLessThan(0.1);
    expect(at.has).toBeNull();
  });

  test('the same sentence and the same match play out the same way', async ({ match: page }) => {
    const go = async () => {
      await page.evaluate(() => { const e = window.gameEngine; e.halt(); e.seed(11); e.kickoff(); });
      await say(page, THREE);
      const r = await play(page);
      return JSON.stringify([r.steps, (await where(page)).ball.x.toFixed(2)]);
    };
    expect(await go()).toBe(await go());
  });

  test('nothing jumps: ECHO never moves faster than he can run', async ({ match: page }) => {
    for (const text of ['feint left then juggle three times then shoot top left', 'one two then rainbow flick', 'walk to the red cone jump over it then walk to nova']) {
      await say(page, text);
      const worst = await page.evaluate(() => {
        const e = window.gameEngine;
        const p = e.robot.mesh.position;
        let last = p.clone();
        let most = 0;
        for (let i = 0; i < 120 * 30 && e.runner.busy; i++) {
          e.advance(1 / 120);
          if (e.runner.plan?.state === 'asking') e.runner.skip();
          most = Math.max(most, Math.hypot(p.x - last.x, p.z - last.z) * 120);
          last = p.clone();
        }
        return most;
      });
      expect(worst, text).toBeLessThan(13); // a sprint, plus being nudged round somebody
    }
  });

  test('a target that moves is followed', async ({ match: page }) => {
    await park(page);
    await say(page, 'walk to the red cone');
    await step(page, 0.6);
    await page.evaluate(() => { const c = window.gameEngine.cones.get('red-cone'); c.x = -8; c.z = 9; });
    await play(page);
    const at = await where(page);
    expect(Math.hypot(at.x + 8, at.z - 9)).toBeLessThan(1.4);
  });

  test('tackled part-way: he says so, wins it back and carries on with the same step', async ({ match: page }) => {
    await park(page);
    await say(page, THREE);
    await page.evaluate(() => { const e = window.gameEngine; e.advance(10, () => e.robot.mesh.position.z > 8); e._safe = 0; e.loseBallToTackle(e.defender); });
    await step(page, 0.2);
    await expect(page.locator('#plan .plan-state')).toContainText('Getting the ball back');
    await expect(page.locator('#announce')).toContainText('Lost the ball');
    const r = await play(page);
    expect(r.steps.map((s) => s.status)).toEqual(['done', 'done', 'done']);
  });

  test('stuck: one question, answered by button, by typing, or not at all', async ({ match: page }) => {
    await park(page);
    const stick = () => page.evaluate(() => {
      const e = window.gameEngine;
      e.advance(30, () => { if (e.possession === 'robot' && e.runner.step?.step.type === 'dribble' && Math.abs(e.speed) > 2) { e._safe = 0; e.loseBallToTackle(e.defender); } return e.runner.plan?.state === 'asking'; });
    });
    await say(page, 'dribble to the box then wave');
    await stick();
    await expect(page.locator('#plan')).toHaveAttribute('data-mode', 'asking');
    await expect(page.locator('#plan .plan-state')).toContainText('They keep taking it off me');
    await step(page, 5);
    await expect(page.locator('#plan')).toHaveAttribute('data-mode', 'asking'); // he waits

    await page.getByRole('button', { name: 'Try again' }).click();
    await stick();
    await say(page, 'skip it');
    const r = await play(page);
    expect(r.steps.map((s) => s.status)).toEqual(['skipped', 'done']);
  });

  test('a step that makes no sense is skipped, with the reason, and the rest goes on', async ({ match: page }) => {
    await park(page);
    await say(page, 'nutmeg then wave');
    const r = await play(page);
    expect(r.steps[0]).toMatchObject({ status: 'skipped', why: 'nobody near enough' });
    expect(r.steps[1].status).toBe('done');
    await expect(page.locator('#plan .step').first()).toHaveClass(/skipped/);
  });

  test('a new sentence replaces the plan; "then" adds to it', async ({ match: page }) => {
    await park(page);
    await say(page, 'walk to the red cone then dance');
    await step(page, 0.5);
    await say(page, 'then wave');
    await expect(page.locator('#plan .step .label')).toHaveText(['walk to the red cone', 'dance', 'wave']);
    await say(page, 'walk to the ball');
    await expect(page.locator('#plan .step .label')).toHaveText(['walk to the ball']);
    await play(page);
    expect((await where(page)).has).toBe('robot');
  });

  test('the shot still to come can be changed on the way', async ({ match: page }) => {
    await park(page);
    await say(page, 'dribble to the box then shoot top left');
    await step(page, 1);
    await say(page, 'make it bottom right');
    await expect(page.locator('#plan .step .label').last()).toHaveText('shoot bottom right');
    const x = await page.evaluate(() => { const e = window.gameEngine; e.keeper.update = () => {}; e.advance(20, () => e.shotResult); return e.ball.position.x; });
    expect(x).toBeLessThan(-2); // the player's right is -x
  });

  test('driving pauses the plan, and "carry on" picks it up where it was', async ({ match: page }) => {
    await park(page);
    await say(page, 'walk forward 6 steps then wave');
    await step(page, 1);
    const before = (await where(page)).z;
    await page.locator('#cmd-input').blur();
    await page.keyboard.down('d');
    await expect(page.locator('#plan')).toHaveAttribute('data-mode', 'paused');
    await page.keyboard.up('d');
    await say(page, 'carry on');
    const r = await play(page);
    expect(r.steps.map((s) => s.status)).toEqual(['done', 'done']);
    expect((await where(page)).z - before).toBeLessThan(6 * 1.6 + 0.5); // the rest of the six steps, not six more
  });

  test('stop stops everything at once', async ({ match: page }) => {
    await say(page, THREE);
    await step(page, 1.5);
    await say(page, 'stop');
    await step(page, 0.6);
    const s = await page.evaluate(() => ({ busy: window.gameEngine.runner.busy, speed: window.gameEngine.speed }));
    expect(s).toEqual({ busy: false, speed: 0 });
  });

  test('after a goal the kick-off waits for the rest of the plan', async ({ match: page }) => {
    await park(page);
    await page.evaluate(() => { window.gameEngine.keeper.update = () => {}; window.gameEngine.keeper.reachPoint.set(0, -9, 22); });
    await say(page, 'dribble to the box, shoot bottom left, then dance');
    const r = await play(page);
    expect(r.steps.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    expect((await where(page)).z).toBeGreaterThan(14); // danced where he scored
    await step(page, 3);
    expect((await where(page)).z).toBeCloseTo(0, 0);
  });

  test('a one-two and a nutmeg finish, so what follows them happens', async ({ match: page }) => {
    await say(page, 'one two then wave');
    expect((await play(page)).steps.at(-1).status).toBe('done');
    await page.evaluate(() => { const e = window.gameEngine; e.halt(); e.kickoff(); e.defender.mesh.position.set(0, 0.86, 5); e.defender2.mesh.position.set(9, 0.86, 15); });
    await say(page, 'nutmeg then wave');
    expect((await play(page)).steps.at(-1).status).toBe('done');
  });

  test('a penalty: ball on the spot, run-up, struck where it lies', async ({ match: page }) => {
    await say(page, 'put the ball on the spot, step back three steps, then blast it top left');
    const r = await play(page);
    expect(r.steps.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    expect(['goal', 'saved', 'woodwork']).toContain(r.steps[2].result);
  });

  test('every example in the Commands drawer is understood by the local grammar and finishes', async ({ match: page }) => {
    test.setTimeout(120000);
    await page.route('**/echo/api/**', () => { throw new Error('the model was asked'); });
    const list = await page.locator('.drawer .chip').evaluateAll((all) => all.map((c) => c.dataset.cmd || c.textContent));
    expect(list.length).toBeGreaterThan(40);
    const bad = await page.evaluate(async (list) => {
      const e = window.gameEngine;
      const input = document.getElementById('cmd-input');
      const out = [];
      for (const text of list) {
        e.halt(); e.seed(5); e.kickoff(); e._kickoffIn = 0;
        input.value = text;
        document.getElementById('composer').requestSubmit();
        await new Promise((r) => setTimeout(r, 0));
        const plan = e.runner.plan;
        if (!plan) { if (!/^(?:then|make|chip it|wait|carry on|skip|do it again|stop)/i.test(text)) out.push([text, 'no plan']); continue; }
        if (plan.unknown.length) out.push([text, plan.unknown]);
        e.advance(45, () => { if (plan.state === 'asking') e.runner.skip(); return !e.runner.busy; });
        if (e.runner.busy) out.push([text, `stuck on ${e.runner.step.label}`]);
      }
      return out;
    }, list);
    expect(bad).toEqual([]);
  });
});
