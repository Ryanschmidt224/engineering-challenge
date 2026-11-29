import { defineConfig } from "@playwright/test";
export default defineConfig({
  workers: 1,
  testDir: "./tests",
  testMatch: "instruction-lab.browser.mjs",
  use: {
    baseURL: "http://127.0.0.1:4173",
    browserName: "chromium",
    headless: true,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://127.0.0.1:4173",
          localStorage: [
            { name: "bs-part-page-mode", value: "edit" },
            { name: "bs-lab-instruction-view", value: "details" },
          ],
        },
      ],
    },
  },
  webServer: {
    command: "node scripts/instruction-lab-server.mjs",
    url: "http://127.0.0.1:4173/__test__/ready",
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
});
