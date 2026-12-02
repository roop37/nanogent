import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { type Settings, STORAGE_KEY } from "../lib/settings";
import { templates } from "../lib/templates";
import type { RunView } from "../lib/types";

async function openWorkspace(page: Page, path = "/") {
  await page.goto(path);
  await expect(page.locator(".workspace")).toHaveAttribute("data-ready", "true");
}

async function reloadWorkspace(page: Page, preferences?: Partial<Settings>) {
  if (preferences) {
    await expect
      .poll(() =>
        page.evaluate((key) => {
          const saved = localStorage.getItem(key);
          return saved ? JSON.parse(saved).settings : undefined;
        }, STORAGE_KEY),
      )
      .toMatchObject(preferences);
  }
  await page.reload();
  await expect(page.locator(".workspace")).toHaveAttribute("data-ready", "true");
}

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
  const password = page.getByLabel("Password", { exact: true });
  await password.fill("test-password");
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue("test-password");
  await page.getByRole("button", { name: "Hide password" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("p[role=alert]")).toHaveText("Email or password is incorrect.");
});
test("sign-in shows the example task on desktop and keeps the form usable on phones", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/sign-in");
  const demo = page.getByRole("complementary", { name: "Example task" });
  await expect(
    demo.getByRole("heading", { name: "Hand over a task. Review the change." }),
  ).toBeVisible();
  await expect(demo.getByText("Verified", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Email", { exact: true })).toHaveCSS("height", "44px");
  await expect(page.getByRole("button", { name: "Continue with GitHub" })).toHaveCSS(
    "height",
    "44px",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(demo).toBeHidden();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeInViewport();
  await page.getByRole("link", { name: "Create an account" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");
});

test("overview shows readable durations and new run shows model pricing", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1440, height: 640 });
  await context.addCookies([
    { name: "nanogent-test-session", value: "signed-in", domain: "127.0.0.1", path: "/" },
  ]);
  await openWorkspace(page);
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
  for (const group of ["Needs you", "Active", "Recent"]) {
    const summary = explorer.locator(`details[aria-label="${group}"] > summary`);
    await expect(summary).toContainText(/\d+/);
    await summary.click();
    await expect(summary.locator("..")).not.toHaveAttribute("open", "");
  }
  await openWorkspace(page, "/runs/new");
  await expect(page.locator(".status-bar").getByText("Haiku 5.5", { exact: true })).toHaveAttribute(
    "title",
    "Default model: claude-haiku-5-5",
  );
  await expect(page.getByRole("button", { name: "Model: Haiku 5.5" })).toBeVisible();
  await page.locator("summary:visible").filter({ hasText: "Advanced" }).click();
  await expect(page.locator("#model-pricing:visible")).toHaveText(
    "$0.1 input / $0.5 output per 1M tokens",
  );
  await page.getByRole("button", { name: "Model: Haiku 5.5" }).click();
  const models = page.getByRole("dialog", { name: "Model", exact: true });
  await models.getByRole("combobox").fill("sonnet");
  await models.getByRole("combobox").press("Enter");
  await expect(page.getByRole("button", { name: "Model: Sonnet 5.5" })).toBeFocused();
  await expect(page.locator("#model-pricing:visible")).toHaveText(
    "$2 input / $10 output per 1M tokens",
  );
  await expect(page.getByLabel("Max cost (USD)")).toHaveValue("0.1");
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
  await reloadWorkspace(page);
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
  await reloadWorkspace(page);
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
  await openWorkspace(page);
  const main = page.getByRole("main");
  const table = main.getByRole("table", { name: "Tasks" });
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toHaveCSS("height", "50px");
  const firstTask = rows.first().getByRole("link");
  await firstTask.focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1).getByRole("link")).toBeFocused();
  await main.getByRole("radio", { name: "Compact", exact: true }).check();
  await expect(rows.first()).toHaveCSS("height", "38px");

  await main.getByRole("radio", { name: "Needs attention", exact: true }).check();
  await expect(rows).toHaveCount(1);
  await main.getByRole("radio", { name: "Board", exact: true }).check();
  const board = main.getByRole("region", { name: "Task board", exact: true });
  await expect(board.getByRole("link")).toHaveCount(2);
  await expect(board.getByRole("link", { name: /^Review/ })).toBeVisible();
  await expect(board.getByText("Nothing here", { exact: true })).toHaveCount(4);
  await expect(board.getByRole("region", { name: "Needs attention" })).toContainText(
    "Update the database migration",
  );
  await main.getByRole("radio", { name: "Timeline", exact: true }).check();
  const timeline = main.getByRole("region", { name: "Task timeline", exact: true });
  await expect(timeline.getByRole("link")).toHaveCount(1);

  await reloadWorkspace(page, { view: "timeline", density: "compact", lastFilter: "attention" });
  await expect(main.getByRole("radio", { name: "Timeline", exact: true })).toBeChecked();
  await expect(main.getByRole("radio", { name: "Compact", exact: true })).toBeChecked();
  await expect(main.getByRole("radio", { name: "Needs attention", exact: true })).toBeChecked();
  await expect(timeline.getByRole("link")).toHaveCount(1);
  await main.getByRole("searchbox", { name: "Search tasks" }).fill("no matching text");
  await expect(main.getByText("No tasks match this filter")).toBeVisible();
  await main.getByRole("button", { name: "Clear filter" }).click();
  await expect(timeline.getByRole("link")).toHaveCount(10);

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("option", { name: "Switch view to Table" }).click();
  await expect(rows).toHaveCount(10);
  await page.setViewportSize({ width: 390, height: 844 });
  const cards = main.getByRole("list", { name: "Tasks" });
  const runningCard = cards.getByRole("link", { name: /Handle reconnects/ });
  await expect(runningCard.getByText("Running", { exact: true })).toBeVisible();
  await expect(main.getByRole("radio", { name: "Table", exact: true })).toBeHidden();
  await expect(main.getByRole("radio", { name: "Compact", exact: true })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await runningCard.focus();
  const destination = await runningCard.getAttribute("href");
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
  await openWorkspace(page);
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
  await page.getByRole("radio", { name: "High contrast", exact: true }).check();
  await page.getByRole("radio", { name: "Large", exact: true }).check();
  await page.getByRole("link", { name: "Task preferences", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Task preferences" })).toBeInViewport();
  await page.getByRole("radio", { name: "Review", exact: true }).check();
  await page.getByLabel("Default model").selectOption("anthropic:claude-sonnet-5-5");
  const budget = page.getByLabel("Default task budget in USD");
  await budget.fill("0.25");
  await budget.press("Tab");
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
  await expect(page.locator("html")).toHaveAttribute("data-reduce-motion", "true");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "contrast");
  await expect(page.locator("html")).toHaveAttribute("data-text-size", "large");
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
  await reloadWorkspace(page, {
    density: "compact",
    reduceMotion: true,
    openTasksAsTabs: false,
    theme: "contrast",
    textSize: "large",
    taskLayout: "review",
    defaultCostUsd: 0.25,
  });
  await expect(density).toBeChecked();
  await expect(motion).toBeChecked();
  await expect(tabs).not.toBeChecked();
  await sidebar.getByRole("link", { name: /Fix cursor pagination/ }).click();
  await expect(page).toHaveURL(/000004$/);
  await expect(page.getByRole("navigation", { name: "Open editors" })).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Review", exact: true })).toBeChecked();
  await openWorkspace(page, "/runs/new");
  await expect(page.getByRole("button", { name: "Model: Sonnet 5.5" })).toBeVisible();
  await expect(page.getByLabel("Max cost (USD)")).toHaveValue("0.25");
});

test("completion notifications report newly finished tasks", async ({ context, page }) => {
  await context.addCookies([
    { name: "nanogent-test-session", value: "signed-in", domain: "127.0.0.1", path: "/" },
  ]);
  let finish = false;
  await page.route("**/api/runs", async (route) => {
    const response = await route.fetch();
    const data: { runs: RunView[] } = await response.json();
    if (finish) {
      for (const run of data.runs) {
        if (run.state === "running") run.state = "completed";
      }
    }
    await route.fulfill({ json: data });
  });
  await openWorkspace(page, "/settings");
  await page.getByRole("switch", { name: "Task completion notifications" }).check();
  await expect(page.getByText("A task finished.", { exact: true })).toHaveCount(0);
  finish = true;
  await expect(page.getByText("A task finished.", { exact: true })).toBeVisible();
});

test("an empty account can start a task from a template", async ({ page, context }) => {
  await context.addCookies([
    { name: "nanogent-test-session", value: randomUUID(), domain: "127.0.0.1", path: "/" },
  ]);
  await openWorkspace(page);
  await expect(page.getByRole("heading", { name: "What should we work on?" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start your first task" })).toHaveAttribute(
    "href",
    "/runs/new",
  );
  await expect(page.locator(".nav-attention-count")).toHaveCount(0);
  const starters = page.getByRole("region", { name: "Start with a template" });
  await expect(starters.getByRole("button")).toHaveCount(6);
  await starters.getByRole("button", { name: "Fix failing tests" }).click();
  const prompt = page.getByLabel("Task description");
  await expect(prompt).toHaveValue(templates[0]?.prompt ?? "");

  const repository = page.getByLabel("Public repository URL");
  await expect(repository).toHaveCount(1);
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

test("saved templates retain the task prompt, commands and cap across reloads", async ({
  page,
  context,
}) => {
  const account = randomUUID();
  const signInAs = (value: string) =>
    context.addCookies([{ name: "nanogent-test-session", value, domain: "127.0.0.1", path: "/" }]);
  await signInAs(account);
  await openWorkspace(page, "/runs/new");
  const prompt = page.getByLabel("Task", { exact: true });
  await page.getByRole("button", { name: "Choose a template: Browse all" }).click();
  const templatesPicker = page.getByRole("dialog", { name: "Choose a template" });
  await templatesPicker.getByRole("option", { name: /Fix failing tests/ }).click();
  await expect(prompt).toHaveValue(templates[0]?.prompt ?? "");
  await prompt.fill("Fix the regression in request validation.");
  await page.locator("summary:visible").filter({ hasText: "Advanced" }).click();
  await expect(page.getByLabel("Verify command")).toHaveValue("npm test");
  await page.getByLabel("Verify command").fill("pnpm test");
  await page.getByLabel("Setup commands").fill("pnpm install");
  await page.getByRole("button", { name: "Save as template" }).click();
  const editor = page.getByRole("dialog", { name: "Save a template" });
  await editor.getByLabel("Name").fill("Fix validation");
  await editor.getByLabel("Description").fill("Check validation behavior and rerun tests.");
  await editor.getByLabel("Cost cap (USD)").fill("0.08");
  await editor.getByRole("button", { name: "Save template" }).click();
  await expect(editor).toBeHidden();

  const saved = page.getByRole("region", { name: "Saved templates" });
  await signInAs(randomUUID());
  await openWorkspace(page, "/templates");
  await expect(saved.getByRole("article")).toHaveCount(0);

  await signInAs(account);
  await openWorkspace(page, "/templates");
  await saved.getByRole("link", { name: "Use template: Fix validation" }).click();
  await expect(prompt).toHaveValue("Fix the regression in request validation.");
  await page.locator("summary:visible").filter({ hasText: "Advanced" }).click();
  await expect(page.getByLabel("Verify command")).toHaveValue("pnpm test");
  await expect(page.getByLabel("Setup commands")).toHaveValue("pnpm install");
  await expect(page.getByLabel("Max cost (USD)")).toHaveValue("0.08");

  await openWorkspace(page, "/templates");
  await saved.getByRole("button", { name: "Edit Fix validation" }).click();
  const edit = page.getByRole("dialog", { name: "Edit template" });
  await edit.getByRole("button", { name: "Delete template" }).click();
  await edit.getByRole("button", { name: "Confirm delete" }).click();
  await expect(saved.getByRole("article")).toHaveCount(0);
});

test("the sidebar limits recent tasks and Home surfaces approvals and recent failures", async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: "nanogent-test-session", value: "signed-in", domain: "127.0.0.1", path: "/" },
  ]);
  await openWorkspace(page);
  const sidebar = page.getByRole("navigation", { name: "Task explorer" });
  const workspace = page.getByRole("navigation", { name: "Workspace" });
  const main = page.getByRole("main");
  const attention = main.getByRole("region", { name: "Needs you", exact: true });
  await expect(workspace.getByRole("link", { name: "Home 2 tasks need you" })).toBeVisible();
  await expect(attention.getByRole("link", { name: /^Review/ })).toHaveCount(2);
  await expect(attention.getByText("Waiting for your approval.")).toBeVisible();
  await expect(attention.getByText(/daylight-saving boundary/)).toBeVisible();
  const table = main.getByRole("table", { name: "Tasks" });
  await expect(table.locator("tr[data-attention=true]")).toHaveCount(2);
  await expect(table.getByRole("row", { name: /Fix cursor pagination/ })).toContainText("$0.04");
  await expect(table.getByRole("row", { name: /Update the database/ })).toContainText("<$0.01");
  await expect(table.getByRole("row", { name: /Fix cursor pagination/ })).toContainText(
    "All 12 checks passed.",
  );
  await expect(
    table
      .getByRole("row", { name: /Cache repository metadata/ })
      .getByRole("img", { name: "3 lines added, 1 line removed" }),
  ).toBeVisible();
  await expect(sidebar.locator('details[aria-label="Recent"] a')).toHaveCount(5);
  await expect(sidebar.getByRole("link", { name: /Show missing fields/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View all tasks" })).toHaveAttribute("href", "/");
  await expect(page.locator(".status-bar")).not.toContainText("Alex");

  await workspace.getByRole("link", { name: "Settings" }).click();
  const mode = page.getByRole("group", { name: "Sidebar tasks" });
  await expect(mode.getByRole("radio", { name: "Active and recent" })).toBeChecked();
  await mode.getByRole("radio", { name: "Active only" }).check();
  await expect(sidebar.getByRole("link")).toHaveCount(3);
  await reloadWorkspace(page, { sidebarTasks: "active" });
  await expect(mode.getByRole("radio", { name: "Active only" })).toBeChecked();
  await mode.getByRole("radio", { name: "All", exact: true }).check();
  await expect(sidebar.getByRole("link")).toHaveCount(10);
  await page.getByRole("link", { name: "View all tasks" }).click();
  await attention.getByRole("link", { name: /Review Update the database migration/ }).click();
  await expect(page).toHaveURL(/000003$/);
});

test("palette remembers three commands and scrolls keyboard selection clear of sticky headings", async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: "nanogent-test-session", value: "signed-in", domain: "127.0.0.1", path: "/" },
  ]);
  await openWorkspace(page);
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const input = palette.getByRole("combobox");
  const recent = palette.locator("[cmdk-group]").filter({ hasText: "Recent" });
  async function openPalette() {
    await page.keyboard.press("Control+k");
    await expect(input).toBeFocused();
  }
  await openPalette();
  await expect(palette.getByRole("option", { name: /^Toggle sidebar/ }).locator("kbd")).toHaveText([
    /^(Ctrl|⌘)$/,
    "B",
  ]);
  const options = palette.getByRole("option");
  const optionCount = await options.count();
  expect(optionCount).toBeGreaterThan(10);
  for (let index = 1; index < optionCount; index++) await input.press("ArrowDown");
  await expect(options.last()).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() =>
      options.last().evaluate((row) => {
        const list = row.closest("[cmdk-list]");
        if (!list) return false;
        const bounds = list.getBoundingClientRect();
        const rowBounds = row.getBoundingClientRect();
        return rowBounds.top >= bounds.top && rowBounds.bottom <= bounds.bottom - 4;
      }),
    )
    .toBe(true);
  await input.press("ArrowUp");
  await expect(options.nth(optionCount - 2)).toHaveAttribute("aria-selected", "true");
  await input.press("Escape");
  await expect(palette).toBeHidden();

  for (const name of [
    "Switch view to Board",
    "Switch view to Timeline",
    "Open Settings",
    "Go to Home",
  ]) {
    await openPalette();
    await input.fill(name);
    await expect(palette.getByRole("option", { name, exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await input.press("Enter");
    await expect(palette).toBeHidden();
  }
  await expect(page).toHaveURL(/\/$/);
  await reloadWorkspace(page);
  await openPalette();
  await expect(recent.getByRole("option")).toHaveText([
    "Go to Home",
    "Open Settings",
    "Switch view to Timeline",
  ]);
  await expect(palette.getByRole("option", { name: /Fix cursor pagination/ })).toContainText(
    /Verified.*ago/,
  );
});

test("mobile Home offers tabs, attention cards, filters, search, and the daily budget", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.addCookies([
    { name: "nanogent-test-session", value: "signed-in", domain: "127.0.0.1", path: "/" },
  ]);
  await openWorkspace(page);
  const tabs = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(tabs.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await expect(tabs.getByRole("link", { name: "Home" })).toHaveCSS("min-height", "48px");
  await expect(page.locator(".status-bar")).toBeHidden();
  const attention = page.getByRole("region", { name: "Needs you", exact: true });
  await expect(attention).toBeInViewport();
  for (const review of await attention.getByRole("link", { name: /^Review/ }).all()) {
    await expect(review).toBeInViewport({ ratio: 1 });
  }
  expect(
    await page.getByRole("main").evaluate((main) => main.scrollWidth <= main.clientWidth),
  ).toBe(true);
  await expect(page.getByRole("radio", { name: "Failed", exact: true })).toBeInViewport({
    ratio: 1,
  });
  const search = page.getByRole("searchbox", { name: "Search tasks" });
  await search.click();
  await search.fill("cursor");
  const cards = page.getByRole("list", { name: "Tasks" });
  await expect(cards.getByRole("link")).toHaveCount(1);
  await expect(cards.getByRole("link")).toHaveCSS("min-height", "56px");
  await page.getByRole("button", { name: /^Daily budget,/ }).click();
  await expect(page.getByRole("dialog", { name: "Daily budget" })).toContainText(
    "Daily limit $1.00",
  );
  await page.keyboard.press("Escape");
  await tabs.getByRole("link", { name: "New task", exact: true }).click();
  await expect(page.getByLabel("Public repository URL")).toBeVisible();
  await expect(tabs.getByRole("link", { name: "New task", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await tabs.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await expect(tabs.getByRole("link", { name: "Settings" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await tabs.getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL(/\/$/);
});
