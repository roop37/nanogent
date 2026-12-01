import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chromium } from "@playwright/test";

const shots = process.argv.includes("--shots");
const label = shots ? "screenshots" : "smoke";
const listOnly = process.argv.includes("--list");

// Only local test configuration reaches the child process.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) =>
    [
      "PATH",
      "HOME",
      "TMPDIR",
      "TEMP",
      "TMP",
      "SystemRoot",
      "PLAYWRIGHT_BROWSERS_PATH",
      "CI",
      "NANOGENT_REQUIRE_BROWSER",
    ].includes(name),
  ),
);

if (!listOnly && !existsSync(chromium.executablePath())) {
  // CI sets this so a missing browser fails the build instead of silently skipping the tests.
  if (process.env.NANOGENT_REQUIRE_BROWSER === "1") {
    console.error(`FAIL web ${label}: Playwright Chromium is required here but is not installed.`);
    process.exit(1);
  }
  console.log(
    `SKIP web ${label}: Playwright Chromium is not installed. Run pnpm --filter @nanogent/web exec playwright install chromium.`,
  );
  process.exit(0);
}
try {
  if (!listOnly) {
    const browser = await chromium.launch({ env });
    await browser.close();
  }
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  if (
    process.platform === "darwin" &&
    message.includes("bootstrap_check_in") &&
    message.includes("Permission denied")
  ) {
    console.log(
      `SKIP web ${label}: the macOS sandbox denies Chromium's Mach-port registration. Run this command in a browser-capable environment.`,
    );
    process.exit(0);
  }
  throw error;
}
const result = spawnSync(
  "pnpm",
  [
    "exec",
    "playwright",
    "test",
    ...(shots ? ["--config", "playwright.shots.config.ts"] : []),
    ...process.argv.slice(2).filter((arg) => arg !== "--shots"),
  ],
  { stdio: "inherit", env },
);
process.exit(result.status ?? 1);
