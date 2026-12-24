// tests/ui.spec.js — the composer, the plan it shows, ECHO's replies, and the typed path that has to
// be as good as talking. The model endpoint (/echo/api/parse) is mocked; the local parser is real.
import { test, expect } from '@playwright/test';

const boot = async (page, query = '?nodemo') => {
  page.on('pageerror', (err) => console.log('PAGE ERROR:', err.message));
  await page.goto(`./${query}`);
  await page.waitForFunction(() => window.gameEngine !== undefined);
};

test.describe('ECHO HUD', () => {
  test('loads the 3D canvas and branding', async ({ page }) => {
    await boot(page);
    await expect(page).toHaveTitle(/ECHO/);
    await expect(page.locator('#scene canvas')).toBeVisible();
    await expect(page.locator('.mark')).toHaveText('ECHO');
  });

  test('typing previews the plan before it is sent', async ({ page }) => {
    await boot(page);
    await page.locator('#cmd-input').fill('feint left then shoot top right');
    await expect(page.locator('#preview')).toContainText('ECHO will');
    await expect(page.locator('#preview .step')).toHaveText(['feint left', 'shoot ↗']);
  });

  test('a typed plan runs, shows its steps and gets a reply', async ({ page }) => {
    await boot(page);
    await page.locator('#cmd-input').fill('walk forward 3 steps');
    await page.locator('#cmd-input').press('Enter');
    await expect(page.locator('#action-label')).toContainText('Walking', { timeout: 6000 });
    await expect(page.locator('#plan')).toContainText('walk forward 3 steps');
    await expect(page.locator('#bubble')).toHaveClass(/show/);
    await expect(page.locator('#feed')).toContainText('walk forward 3 steps');
  });

  test('drawer chips issue commands instantly', async ({ page }) => {
    await boot(page);
    await page.locator('#btn-help').click();
    await page.locator('.drawer .chip', { hasText: 'Jump' }).click();
    await expect(page.locator('#action-label')).toContainText('Jumping', { timeout: 6000 });
  });

  test('new phrasing goes to the model, which plans and replies in character', async ({ page }) => {
    let body = null;
    await page.route('**/echo/api/parse', async (route) => {
      body = route.request().postDataJSON();
      await route.fulfill({ json: { commands: [{ type: 'feint', dir: 'right' }, { type: 'kick', target: 'bottom-left' }], responsePhrase: 'Selling him right. Bottom left.' } });
    });
    await boot(page);
    await page.locator('#cmd-input').fill('make their goalie look silly');
    await page.locator('#cmd-input').press('Enter');
    await expect(page.locator('#bubble-text')).toHaveText('Selling him right. Bottom left.', { timeout: 8000 });
    await expect(page.locator('#plan .step')).toHaveText([/feint right/, /shoot ↙/]);
    expect(body.transcript).toBe('make their goalie look silly');
    expect(body.state).toHaveProperty('goals');
  });

  test('if the model is unreachable ECHO still answers', async ({ page }) => {
    await page.route('**/echo/api/parse', (route) => route.fulfill({ status: 503, json: { commands: [] } }));
    await boot(page);
    await page.locator('#cmd-input').fill('do something clever with it');
    await page.locator('#cmd-input').press('Enter');
    await expect(page.locator('#bubble-text')).toContainText(/try|Something like|football/i, { timeout: 8000 });
  });

  test('small talk is answered without the model', async ({ page }) => {
    let called = false;
    await page.route('**/echo/api/parse', (route) => { called = true; return route.abort(); });
    await boot(page);
    await page.locator('#cmd-input').fill('who are you');
    await page.locator('#cmd-input').press('Enter');
    await expect(page.locator('#bubble-text')).toContainText('ECHO', { timeout: 6000 });
    expect(called).toBe(false);
  });

  test('without speech recognition (Firefox) the mic says to type', async ({ page }) => {
    await page.addInitScript(() => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; });
    await boot(page);
    await expect(page.locator('#mic')).toHaveClass(/unsupported/);
    await page.locator('#mic').click();
    await expect(page.locator('#bubble-text')).toContainText('Type to me', { timeout: 6000 });
    await expect(page.locator('#cmd-input')).toBeFocused();
  });

  test('the demo types into the composer until the visitor takes over', async ({ page }) => {
    await boot(page, '');
    await expect(page.locator('#demo-tag')).toHaveClass(/show/);
    await expect(page.locator('#cmd-input')).not.toHaveValue('', { timeout: 30000 });
    await page.locator('#cmd-input').click();
    await expect(page.locator('#demo-tag')).not.toHaveClass(/show/);
    await expect(page.locator('#cmd-input')).toHaveValue('');
  });
});
