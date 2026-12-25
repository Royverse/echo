// The match underneath the plans: possession, shots, the keeper and the defenders.
import { test, expect, park } from './helpers.js';

// ECHO on the ball at (0, z), facing the goal, then a list of steps
const at = (page, z, steps, opts = {}) => page.evaluate(([z, steps, { seconds = 6, until, seed = 1 }]) => {
  const e = window.gameEngine;
  e.halt(); e.seed(seed); e.kickoff();
  e.robot.mesh.position.z = z;
  e.ball.reset(0, z + 0.7);
  e.keeper.reset();
  e.score.goals = e.score.saves = 0;
  e.runIntents(steps);
  // eslint-disable-next-line no-new-func
  e.advance(seconds, until ? new Function('e', `return ${until}`) : null);
  return { ball: e.ball.position.toArray(), me: e.robot.mesh.position.toArray(), score: { ...e.score }, result: e.shotResult, has: e.possession, speed: e.speed, streak: e.juggleStreak };
}, [z, steps, opts]);

test.describe('ECHO football', () => {
  test.beforeEach(({ match: page }) => park(page));

  test('a kick sends the ball forward', async ({ match: page }) => {
    expect((await at(page, 0, [{ type: 'kick', power: 'blast' }], { seconds: 1.2 })).ball[2]).toBeGreaterThan(5);
  });

  test('a chip lifts the ball off the ground', async ({ match: page }) => {
    expect((await at(page, 0, [{ type: 'kick', loft: 'chip' }], { until: 'e.ball.position.y > 1.5' })).ball[1]).toBeGreaterThan(1.5);
  });

  test('juggling counts the touches', async ({ match: page }) => {
    expect((await at(page, 0, [{ type: 'juggle' }], { until: 'e.juggleStreak >= 4' })).streak).toBe(4);
  });

  test('the ball comes along on a dribble', async ({ match: page }) => {
    const r = await at(page, 0, [{ type: 'dribble', steps: 4 }], { until: '!e.runner.busy' });
    expect(r.me[2]).toBeGreaterThan(5);
    expect(Math.hypot(r.ball[0] - r.me[0], r.ball[2] - r.me[2])).toBeLessThan(1.6);
    expect(r.has).toBe('robot');
  });

  test('a placed shot into the corner can beat the keeper, and doesn\'t always', async ({ match: page }) => {
    const all = [];
    for (let seed = 1; seed <= 30; seed++) all.push((await at(page, 14, [{ type: 'kick', target: 'top-left' }], { seed, until: 'e.shotResult' })).result);
    const goals = all.filter((r) => r === 'goal').length;
    expect(goals).toBeGreaterThan(9);
    expect(goals).toBeLessThan(30);
  });

  test('the keeper saves a shot hit straight at him', async ({ match: page }) => {
    expect((await at(page, 12, [{ type: 'kick', at: 'keeper' }], { until: 'e.shotResult' })).result).toBe('saved');
  });

  test('standing still on the ball in front of a defender loses it', async ({ match: page }) => {
    const r = await page.evaluate(() => {
      const e = window.gameEngine;
      delete e.defender.update;
      e.robot.mesh.position.z = 10;
      e.ball.reset(0, 10.7);
      e.defender.mesh.position.set(0, 0.86, 13);
      return e.advance(8, () => e.possession === null);
    });
    expect(r).toBe(true);
  });
});

test.describe('ECHO on the move', () => {
  test.beforeEach(({ match: page }) => park(page));

  test('a counted walk covers the distance and stops', async ({ match: page }) => {
    const r = await at(page, 0, [{ type: 'move', dir: 'forward', steps: 4 }], { until: '!e.runner.busy' });
    expect(r.me[2]).toBeCloseTo(6.4, 0);
    expect(Math.abs(r.speed)).toBeLessThan(1);
  });

  test('turning round is half a turn, and the camera comes round behind', async ({ match: page }) => {
    const r = await page.evaluate(() => {
      const e = window.gameEngine;
      e.runIntents([{ type: 'turn', dir: 'around' }]);
      e.advance(4, () => !e.runner.busy);
      for (let i = 0; i < 200; i++) e.updateCamera(1 / 60);
      return { heading: Math.abs(e.heading), cam: e.camera.position.z, me: e.robot.mesh.position.z };
    });
    expect(r.heading).toBeCloseTo(Math.PI, 0);
    expect(r.cam).toBeGreaterThan(r.me);
  });

  test('forward and left goes forward and left', async ({ match: page }) => {
    const r = await at(page, 0, [{ type: 'move', dir: 'forward-left', steps: 3 }], { until: '!e.runner.busy' });
    expect(r.me[0]).toBeGreaterThan(2); // +x is the player's left
    expect(r.me[2]).toBeGreaterThan(2);
  });

  test('a feint goes sideways without a jump and sends a near defender the wrong way', async ({ match: page }) => {
    const r = await page.evaluate(() => {
      const e = window.gameEngine;
      e.defender.mesh.position.set(0, 0.86, 2.4);
      e.runIntents([{ type: 'feint', dir: 'left' }]);
      e.advance(2, () => !e.runner.busy);
      return { x: e.robot.mesh.position.x, stunned: e.defender.stunnedT };
    });
    expect(r.x).toBeGreaterThan(0.8);
    expect(r.stunned).toBeGreaterThan(0);
  });

  test('a rainbow flick goes over head height', async ({ match: page }) => {
    expect((await at(page, 0, [{ type: 'flick' }], { until: 'e.ball.position.y > 2' })).ball[1]).toBeGreaterThan(2);
  });

  test('"carry it" keeps taking the ball at goal until told otherwise', async ({ match: page }) => {
    const r = await at(page, 0, [{ type: 'order', order: 'carry' }], { seconds: 3 });
    expect(r.me[2]).toBeGreaterThan(5);
    const s = await page.evaluate(() => { const e = window.gameEngine; e.halt(); e.advance(1); return [e.speed, e.orderManager.hasOrder()]; });
    expect(s).toEqual([0, false]);
  });
});
