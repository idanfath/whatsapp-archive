const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "./e2e",
  reporter: "line",
  use: { baseURL: "http://127.0.0.1:8767", channel: process.env.PW_CHANNEL },
  webServer: { command: "python3 e2e/serve_fixture.py", url: "http://127.0.0.1:8767/", reuseExistingServer: false },
});
