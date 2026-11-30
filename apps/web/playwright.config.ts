import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: { baseURL: "http://127.0.0.1:3199", ...devices["Desktop Chrome"] },
  webServer: {
    command:
      "pnpm --filter @nanogent/config... --filter @nanogent/controller... build && pnpm exec next dev --hostname 127.0.0.1 --port 3199",
    url: "http://127.0.0.1:3199/sign-in",
    reuseExistingServer: false,
    timeout: 120000,
    env: {
      NODE_ENV: "development",
      NANOGENT_ENV: "test",
      NANOGENT_WEB_TEST_MODE: "1",
      NANOGENT_WEB_MODELS: "claude-haiku-5-5,claude-sonnet-5-5",
      NANOGENT_OPENROUTER_MODELS: JSON.stringify([
        { id: "google/gemini-4-hydrogen", label: "Gemini 4 Hydrogen", input: 1.5, output: 7.5 },
      ]),
      NEXT_TELEMETRY_DISABLED: "1",
      NANOGENT_DAILY_CAP_USD: "1",
      NANOGENT_MAX_RUN_COST_USD: "1",
    },
  },
});
