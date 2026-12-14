import { defineConfig } from '@playwright/test'

const browser = process.env.TEST_BROWSER || 'chromium'
if (browser !== 'chromium' && browser !== 'firefox' && browser !== 'webkit')
  throw Error('Choose chromium, firefox or webkit')
export default defineConfig({
  testDir: 'e2e',
  timeout: 45000,
  expect: { timeout: 8000 },
  workers: 1,
  retries: 0,
  use: {
    baseURL: process.env.TEST_URL || 'http://localhost:3000',
    viewport: { width: 1440, height: 960 },
    browserName: browser,
    launchOptions:
      browser === 'chromium'
        ? {
            executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
            args: ['--no-sandbox', '--disable-dev-shm-usage'],
          }
        : {},
    screenshot: 'only-on-failure',
  },
})
