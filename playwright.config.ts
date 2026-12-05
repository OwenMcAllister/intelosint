import { e2eOrigin, e2ePort } from "./tests/ports";
import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/e2e",
  use: { baseURL: e2eOrigin, browserName: "chromium" },
  webServer: {
    command: `npm start -- --hostname 127.0.0.1 --port ${e2ePort}`,
    url: e2eOrigin + "/api/me",
    timeout: 90000,
  },
});
