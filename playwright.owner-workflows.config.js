const { defineConfig } = require('@playwright/test');
const python = process.env.WAFFLE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
module.exports = defineConfig({
  testDir: './tests',
  testMatch: ['today-queue.browser.spec.js','today-queue-runtime.browser.spec.js','palz-owner-roadmap.browser.spec.js','calendar-postgres.browser.spec.js'],
  timeout: 60000,
  expect: { timeout: 12000 },
  workers: 1,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4252', headless: true, serviceWorkers: 'block', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } }
  ],
  webServer: { command: `"${python}" -m http.server 4252 --bind 127.0.0.1`, url: 'http://127.0.0.1:4252/index.html', cwd: __dirname, reuseExistingServer: false, timeout: 10000, stdout: 'ignore', stderr: 'ignore' }
});
