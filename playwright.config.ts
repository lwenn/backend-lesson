import { defineConfig } from '@playwright/test'
const baseURL = 'http://127.0.0.1:4175/backend-lesson/'
export default defineConfig({
  testDir: './e2e',
  use: { baseURL, launchOptions: { executablePath: process.env.CHROMIUM_PATH } },
  webServer: {
    command:
      'npm run preview -- --base=/backend-lesson/ --host 127.0.0.1 --port 4175 --strictPort --bypass-lock',
    url: baseURL,
  },
})
