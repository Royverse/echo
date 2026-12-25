// playwright.config.js
import { defineConfig, devices } from '@playwright/test';

const PORT = process.env.PORT || 5174;

export default defineConfig({
  testDir: './tests',
  /* Maximum time one test can run for. Headroom for cold-start dep optimization
     and slow-motion sim under low headless frame rates (software WebGL can drop
     to ~2 FPS under load; on a real GPU these tests finish in well under 2s). */
  timeout: 90 * 1000,
  expect: {
    timeout: 5000
  },
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 1 : undefined,
  /* Reporter to use. */
  reporter: 'html',
  /* Shared settings for all the projects below. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: `http://localhost:${PORT}/echo/`,

    /* Collect trace when retrying the failed test. */
    trace: 'on-first-retry',

    /* CHROMIUM_PATH points at an already installed Chromium, for machines where Playwright's own
       download isn't available. */
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  /* Run your local dev server before starting the tests. Bind 5174 explicitly so
     Playwright's own server lands on the URL it waits for (a bare `npm run dev`
     defaults Vite to 5173 and the wait times out). */
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`, // the production build: it is what talks to /echo/api
    url: `http://localhost:${PORT}/echo/`,
    reuseExistingServer: true,
    timeout: 120000,
  },
});
