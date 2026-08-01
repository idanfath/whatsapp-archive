const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  retries: 0,
  reporter: "line",
  use: {
    baseURL: "http://127.0.0.1:8767",
    headless: true,
    trace: "off",
  },
  webServer: {
    command: "python3 e2e/serve_fixtures.py --port 8767",
    url: "http://127.0.0.1:8767/",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
