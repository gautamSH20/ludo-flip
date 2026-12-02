import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:5173", trace: "off" },
  webServer: [
    { command: "npm run start -w server", port: 3001, reuseExistingServer: true, timeout: 60_000 },
    { command: "npm run dev -w client", port: 5173, reuseExistingServer: true, timeout: 60_000 },
  ],
});
