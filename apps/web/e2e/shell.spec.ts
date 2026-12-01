import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { templates } from "../lib/templates";

test.beforeEach(async ({ context }) => {
  await context.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort(),
  );
});
test("social sign-in uses the SDK proxy and safe return paths", async ({ page }) => {
  for (const provider of ["github", "google"]) {
    await page.goto("/sign-in?next=/runs/new");
    await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
    let body: Record<string, string> = {};
    await page.route("**/api/auth/sign-in/social", async (route) => {
      body = route.request().postDataJSON();
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ code: "PROVIDER_NOT_FOUND", message: "Provider not configured" }),
      });
    });
    await page
      .getByRole("button", { name: `Continue with ${provider === "github" ? "GitHub" : "Google"}` })
      .click();
    await expect(page.locator("p[role=alert]")).toContainText("sign-in isn't set up yet");
    expect(body.provider).toBe(provider);
    expect(body.callbackURL).toBe("/runs/new");
    expect(body.errorCallbackURL).toContain("/sign-in?provider=");
  }
  await page.goto("/sign-in?error=access_denied");
  await expect(page.locator("p[role=alert]")).toHaveText("Sign-in was cancelled");
});
test("email flow retains validation and errors", async ({ page }) => {
  await page.route("**/api/auth/sign-in/email", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid" }),
    }),
  );
  await page.goto("/sign-in");
  await page.getByLabel("Email", { exact: true }).fill("alex@example.com");
  await page.getByLabel("Password", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("p[role=alert]")).toHaveText("Email or password is incorrect.");
});
test("sign-in stays centered and hides the footer on short screens", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/sign-in");
  const form = page.locator(".auth-form");
  const demo = page.locator(".auth-demo");
  const formBox = await form.boundingBox();
  const demoBox = await demo.boundingBox();
  expect(formBox && demoBox).toBeTruthy();
  if (!formBox || !demoBox) throw new Error("Sign-in panels are missing");
  expect(Math.abs(formBox.y + formBox.height / 2 - (demoBox.y + demoBox.height / 2))).toBeLessThan(
    2,
  );
  await expect(page.locator(".auth-footer")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 680 });
  await expect(page.locator(".auth-footer")).toBeHidden();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeInViewport();
});
test("overview shows readable durations and new run shows model pricing", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1440, height: 640 });
  await context.addCookies([
    { name: "nanogent-test-session", value: "signed-in", domain: "127.0.0.1", path: "/" },
  ]);
  await page.goto("/");
  const table = page.getByRole("table");
  const running = table.getByRole("row").filter({ hasText: "Handle reconnects" });
  const elapsed = running.getByRole("cell").nth(4);
  await expect(elapsed).toHaveText(/^\d+m \d\ds$/);
  await expect(table.getByRole("row").filter({ hasText: "Add keyboard navigation" })).toContainText(
    "-",
  );
  await expect(
    table.getByRole("row").filter({ hasText: "Cache repository metadata" }),
  ).toContainText("25m 00s");
  const explorer = page.getByRole("navigation", { name: "Task explorer" });
  for (const group of ["Active", "Today", "Earlier"]) {
    const summary = explorer.locator(`details[aria-label="${group}"] > summary`);
    await expect(summary).toContainText(/\d+/);
    await summary.click();
    await expect(summary.locator("..")).not.toHaveAttribute("open", "");
  }
  await page.goto("/runs/new");
  await expect(page.locator(".status-bar").getByText("Haiku 5.5", { exact: true })).toHaveAttribute(
    "title",
    "Default model: claude-haiku-5-5",
  );
  await expect(page.getByLabel("Anthropic model")).toHaveValue("claude-haiku-5-5");
  await expect(page.locator("#model-pricing:visible")).toHaveText(
    "$0.1 input / $0.5 output per 1M tokens",
  );
  await expect(async () => {
    await page.getByLabel("Anthropic model").selectOption("claude-sonnet-5-5");
    await expect(page.locator("#model-pricing:visible")).toHaveText(
      "$2 input / $10 output per 1M tokens",
      {
        timeout: 1000,
      },
    );
  }).toPass({ timeout: 15_000 });
  await expect(page.getByLabel("Max cost (USD)")).toHaveValue("0.1");
  await page.locator("summary:visible").filter({ hasText: "Advanced" }).click();
  await page.getByLabel("Setup commands").focus();
  const actions = page.getByRole("button", { name: "Start task" });
  await expect(actions).toBeInViewport();
  const bottomGap = await actions.evaluate(
    (node) =>
      (document.querySelector(".status-bar")?.getBoundingClientRect().top ?? 0) -
      node.getBoundingClientRect().bottom,
  );
  expect(bottomGap).toBeGreaterThanOrEqual(12);
});
test("tabs, palette, keyboard explorer and mobile drawer", async ({ page, context }) => {
  await context.addCookies([
    { name: "nanogent-test-session", value: "signed-in", domain: "127.0.0.1", path: "/" },
  ]);
  await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/runs"),
    page.goto("/"),
  ]);
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox").fill("cursor pagination");
  await expect(dialog.getByRole("status")).toHaveText("1 result");
  await expect(dialog.getByRole("option", { name: /Fix cursor pagination/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/000004$/);
  await page.keyboard.press("n");
  await expect(page).toHaveURL(/\/runs\/new$/);
  await page.reload();
  await expect(
    page
      .getByRole("navigation", { name: "Open editors" })
      .getByRole("link", { name: "Fix cursor pagination", exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close New task", exact: true }).click();
  await expect(page).toHaveURL(/000004$/);
  const explorer = page.getByRole("navigation", { name: "Task explorer" });
  await explorer.locator("a[data-run]").first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(explorer.locator("a[data-run]").nth(1)).toBeFocused();
  const resize = page.getByRole("separator", { name: "Resize sidebar" });
  await resize.focus();
  await page.keyboard.press("ArrowRight");
  await expect(resize).toHaveAttribute("aria-valuenow", "280");
  await page.reload();
  await expect(resize).toHaveAttribute("aria-valuenow", "280");
  await page.keyboard.press("Control+b");
  await expect(explorer).not.toBeVisible();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(explorer).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open sidebar" }).click();
  await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Sidebar" })).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("Home filters and density apply across table, board and timeline and survive reload", async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: "nanogent-test-session", value: "signed-in", domain: "127.0.0.1", path: "/" },
  ]);
  await page.goto("/");
  const main = page.getByRole("main");
  const table = main.getByRole("table", { name: "Tasks" });
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(8);
  await expect(rows.first()).toHaveCSS("height", "36px");
  const firstTask = rows.first().getByRole("link");
  await firstTask.focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1).getByRole("link")).toBeFocused();
  await main.getByRole("radio", { name: "Compact", exact: true }).check();
  await expect(rows.first()).toHaveCSS("height", "28px");

  await main.getByRole("radio", { name: "Needs attention", exact: true }).check();
  await expect(rows).toHaveCount(1);
  await main.getByRole("radio", { name: "Board", exact: true }).check();
  const board = main.getByRole("region", { name: "Task board", exact: true });
  await expect(board.getByRole("link")).toHaveCount(1);
  await expect(board.getByRole("region", { name: "Needs attention" })).toContainText(
    "Update the database migration",
  );
  await main.getByRole("radio", { name: "Timeline", exact: true }).check();
  const timeline = main.getByRole("region", { name: "Task timeline", exact: true });
  await expect(timeline.getByRole("link")).toHaveCount(1);

  await page.reload();
  await expect(main.getByRole("radio", { name: "Timeline", exact: true })).toBeChecked();
  await expect(main.getByRole("radio", { name: "Compact", exact: true })).toBeChecked();
  await expect(main.getByRole("radio", { name: "Needs attention", exact: true })).toBeChecked();
  await expect(timeline.getByRole("link")).toHaveCount(1);
  await main.getByRole("searchbox", { name: "Search tasks" }).fill("no matching text");
  await expect(main.getByText("No tasks match this filter")).toBeVisible();
  await main.getByRole("button", { name: "Clear filter" }).click();
  await expect(timeline.getByRole("link")).toHaveCount(8);

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("option", { name: "Switch view to Table" }).click();
  await expect(rows).toHaveCount(8);
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileStatus = rows
    .filter({ hasText: "Handle reconnects" })
    .locator(".table-mobile-status svg");
  await expect(mobileStatus).toBeVisible();
  await expect(mobileStatus).toHaveCSS("opacity", "1");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await rows.first().getByRole("link").focus();
  const destination = await rows.first().getByRole("link").getAttribute("href");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(destination ?? "/");
});

test("Settings apply immediately, round trip through a file and persist across reload", async ({
  page,
  context,
}, testInfo) => {
  await context.addCookies([
    { name: "nanogent-test-session", value: "signed-in", domain: "127.0.0.1", path: "/" },
  ]);
  await page.goto("/");
  await page.getByRole("button", { name: "Group tasks" }).click();
  await page.getByRole("radio", { name: "By project" }).check();
  await page.keyboard.press("Escape");
  const sidebar = page.getByRole("navigation", { name: "Task explorer" });
  await expect(sidebar.locator('details[aria-label="acme/cli"]')).toBeVisible();

  await page.getByRole("button", { name: "Account menu" }).click();
  await expect(page.getByText("alex@example.com")).toBeVisible();
  await page.getByRole("dialog").getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  const density = page.getByRole("radio", { name: "Compact", exact: true });
  const motion = page.getByRole("switch", { name: "Reduce motion" });
  const tabs = page.getByRole("switch", { name: "Open tasks as tabs" });
  await expect(page.getByRole("radio", { name: "By project" })).toBeChecked();
  await density.check();
  await motion.check();
  await tabs.uncheck();
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await expect(page.locator("html")).toHaveAttribute("data-reduce-motion", "true");
  await expect(sidebar.locator("a[data-run]").first()).toHaveCSS("animation-name", "none");

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export", exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("nanogent-settings.json");
  const file = page.locator('input[type="file"]');
  await file.setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":1,"settings":{"density":42}}'),
  });
  await expect(page.getByText("Could not import settings", { exact: false })).toBeVisible();
  await expect(density).toBeChecked();
  await page.getByRole("radio", { name: "Comfortable", exact: true }).check();
  const downloaded = testInfo.outputPath("settings.json");
  await download.saveAs(downloaded);
  await file.setInputFiles(downloaded);
  await expect(page.getByText("Settings imported.", { exact: true })).toBeVisible();
  await expect(density).toBeChecked();
  await page.reload();
  await expect(density).toBeChecked();
  await expect(motion).toBeChecked();
  await expect(tabs).not.toBeChecked();
  await sidebar.getByRole("link", { name: /Fix cursor pagination/ }).click();
  await expect(page).toHaveURL(/000004$/);
  await expect(page.getByRole("navigation", { name: "Open editors" })).toHaveCount(0);
});

test("an empty account can start a task from a template", async ({ page, context }) => {
  await context.addCookies([
    { name: "nanogent-test-session", value: randomUUID(), domain: "127.0.0.1", path: "/" },
  ]);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "What should we work on?" })).toBeVisible();
  const starters = page.getByRole("region", { name: "Start with a template" });
  await expect(starters.getByRole("button")).toHaveCount(6);
  await starters.getByRole("button", { name: "Fix failing tests" }).click();
  const prompt = page.getByLabel("Task description");
  await expect(prompt).toHaveValue(templates[0]?.prompt ?? "");

  const repository = page.getByLabel("Public repository URL");
  await repository.fill("https://example.com/private/repository");
  expect(
    await repository.evaluate((element: HTMLInputElement) => element.validity.customError),
  ).toBe(true);
  await repository.fill("https://github.com/example/calc");
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) => response.url().endsWith("/api/runs") && response.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Start task" }).click(),
  ]);
  expect(response.status()).toBe(202);
  expect(response.request().postDataJSON()).toMatchObject({
    task: templates[0]?.prompt,
    repoUrl: "https://github.com/example/calc",
    maxCostUsd: templates[0]?.maxCostUsd,
  });
  const { id } = await response.json();
  await expect(page).toHaveURL(`/runs/${id}`);
  await page
    .getByRole("navigation", { name: "Workspace" })
    .getByRole("link", { name: "Templates" })
    .click();
  const library = page.getByRole("main");
  await expect(library.getByRole("article")).toHaveCount(7);
  await library.getByRole("link", { name: "Use template: Write documentation" }).click();
  await expect(page.getByLabel("Task", { exact: true })).toHaveValue(
    templates.at(-1)?.prompt ?? "",
  );
});
