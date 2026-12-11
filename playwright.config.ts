import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'e2e',
  timeout: 45000,
  expect: { timeout: 8000 },
  workers: 1,
  retries: 0,
  use: {
    baseURL: process.env.TEST_URL || 'http://localhost:3000',
    viewport: { width: 1440, height: 960 },
    browserName: 'chromium',
    launchOptions: {
      executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
    screenshot: 'only-on-failure',
  },
})
