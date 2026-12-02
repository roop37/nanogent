import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { RunView } from "../lib/types";
import { longDiff, verifiedRunPath } from "./run-fixtures";

test.beforeAll(async ({ request }) => {
  const signedIn = { headers: { cookie: "nanogent-test-session=signed-in" } };
  await test.step("App readiness", async () => {
    await expect(await request.get("/sign-in"), "Sign-in route").toBeOK();
    await expect(await request.get("/", signedIn), "Home route").toBeOK();
    await expect(await request.get("/api/runs", signedIn), "Task feed").toBeOK();
  });
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`screens at ${viewport.width}`, async ({ page, context }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (/same key|unique.*key|hydration/i.test(message.text())) errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await mkdir(".shots", { recursive: true });
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort(),
    );

    const desktop = viewport.width >= 900;
    const main = page.getByRole("main");
    const workspace = page.locator(".workspace");
    const palette = page.getByRole("dialog", { name: "Command palette" });

    const shot = async (name: string, prepare: () => Promise<void>, exact = false) => {
      const file = `${name}-${viewport.width}${exact ? "" : `x${viewport.height}`}.png`;
      await test.step(file, async () => {
        await prepare();
        await page.evaluate(() => document.fonts.ready);
        await expect(page.getByRole("button", { name: /Next.js Dev Tools/ })).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        expect(errors).toEqual([]);
        await page.screenshot({ path: `.shots/${file}`, animations: "disabled" });
      });
    };
    const cookie = (value: string) =>
      context.addCookies([
        { name: "nanogent-test-session", value, domain: "127.0.0.1", path: "/" },
      ]);
    const openDashboard = async (url: string) => {
      const response = await page.goto(url);
      expect(response?.ok(), `${url} returned ${response?.status()}`).toBe(true);
      await expect(workspace).toHaveAttribute("data-ready", "true");
    };
    const select = (name: string) => main.getByRole("radio", { name, exact: true }).check();
    const openPalette = async () => {
      await page.keyboard.press("Control+k");
      await expect(palette.getByRole("combobox")).toBeFocused();
    };

    await shot(
      desktop ? "S01-sign-in" : "S14-sign-in-mobile",
      async () => {
        await page.goto("/sign-in");
        await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
      },
      true,
    );
    await shot("sign-up", async () => {
      await page.goto("/sign-up");
      await expect(page.getByLabel("Name", { exact: true })).toBeVisible();
    });

    if (desktop) {
      await shot(
        "S05-home-first-run",
        async () => {
          await cookie(randomUUID());
          await openDashboard("/");
          await expect(
            page.getByRole("heading", { name: "What should we work on?" }),
          ).toBeVisible();
        },
        true,
      );
    }

    const seededHome = async () => {
      await cookie("signed-in");
      const response = await context.request.get("/api/runs");
      await expect(response).toBeOK();
      const { runs }: { runs: RunView[] } = await response.json();
      const running = runs.find((run) => run.state === "running");
      if (!running) throw new Error("Missing the running task in the seeded feed");
      await page.clock.setFixedTime(Date.parse(running.createdAt) + 93000);
      await openDashboard("/");
    };
    if (desktop) {
      const running = main.getByRole("table").getByRole("row", { name: /Handle reconnects/ });
      const verified = main.getByRole("table").getByRole("row", { name: /Fix cursor pagination/ });
      const board = main.getByRole("region", { name: "Task board" });

      await shot(
        "S02-home-table",
        async () => {
          await seededHome();
          await expect(running.getByRole("cell").nth(4)).toHaveText("1m 33s");
        },
        true,
      );
      await shot(
        "S02b-home-table-hover",
        async () => {
          await verified.hover();
          await expect(page.locator("tr:hover")).toContainText("Fix cursor pagination");
        },
        true,
      );
      await shot(
        "S02c-home-table-selected",
        async () => {
          await page.mouse.move(0, 0);
          await running.getByRole("link").focus();
          await page.keyboard.press("ArrowDown");
          await expect(
            main
              .getByRole("table")
              .getByRole("row", { name: /Update the database/ })
              .getByRole("link"),
          ).toBeFocused();
        },
        true,
      );
      await shot(
        "S03-home-board",
        async () => {
          await select("Board");
          await expect(board.getByText("Running for 1m 33s")).toBeVisible();
        },
        true,
      );
      await shot(
        "S03b-home-board-hover",
        async () => {
          await page.emulateMedia({ reducedMotion: "no-preference" });
          const card = board.getByRole("article").filter({ hasText: "Handle reconnects" });
          await card.hover();
          await expect(card).toHaveCSS("translate", "0px -1px");
        },
        true,
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      await shot(
        "S04-home-timeline",
        async () => {
          await select("Compact");
          await select("Timeline");
          await expect(main.getByRole("region", { name: "Task timeline" })).toBeVisible();
        },
        true,
      );
      await shot(
        "S10-settings",
        async () => {
          await select("Comfortable");
          await select("Table");
          await page
            .getByRole("navigation", { name: "Workspace" })
            .getByRole("link", { name: "Settings" })
            .click();
          await expect(main.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
        },
        true,
      );
      await shot(
        "S10b-task-preferences",
        async () => {
          await main.getByRole("link", { name: "Task preferences", exact: true }).click();
          await expect(main.getByRole("heading", { name: "Task preferences" })).toBeInViewport();
        },
        true,
      );
      await shot("S11-command-palette", openPalette, true);
      await shot(
        "S11b-palette-selected",
        async () => {
          const input = palette.getByRole("combobox");
          await input.fill("cursor pagination");
          await expect(
            palette.getByRole("option", { name: /Fix cursor pagination/ }),
          ).toHaveAttribute("aria-selected", "true");
        },
        true,
      );
      await page.keyboard.press("Escape");
    } else {
      await shot(
        "S12-home-mobile",
        async () => {
          await seededHome();
          await expect(
            main.getByRole("list", { name: "Tasks" }).getByText(/Handle reconnects/),
          ).toBeVisible();
        },
        true,
      );
      await shot(
        "S12b-home-mobile-tabbar",
        async () => {
          await expect(
            page.getByRole("navigation", { name: "Mobile navigation" }),
          ).toBeInViewport();
        },
        true,
      );
      await shot(
        "S12c-home-mobile-budget",
        async () => {
          await page.getByRole("button", { name: /^Daily budget,/ }).click();
          await expect(page.getByRole("dialog", { name: "Daily budget" })).toBeVisible();
        },
        true,
      );
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Daily budget" })).toBeHidden();
    }
    await shot("new-run", async () => {
      await openDashboard("/runs/new");
      await expect(page.getByLabel("Public repository URL")).toBeVisible();
    });
    await shot(
      "S06-new-task",
      async () => {
        await expect(page.getByRole("button", { name: /Choose a template/ })).toBeVisible();
      },
      true,
    );
    await shot(
      "S06b-template",
      async () => {
        await openDashboard("/runs/new?template=fix-tests");
        await expect(page.getByRole("button", { name: /Fix failing tests/ })).toBeVisible();
      },
      true,
    );
    await shot(
      "S06c-advanced",
      async () => {
        await page.locator("summary").filter({ hasText: "Advanced" }).click();
        await expect(page.getByLabel(/Verify command/)).toBeVisible();
      },
      true,
    );
    await shot(
      "S06d-templates",
      async () => {
        await openDashboard("/templates");
        await expect(main.getByRole("heading", { name: "Templates", exact: true })).toBeVisible();
      },
      true,
    );
    const activity = page.getByRole("region", { name: "Activity", exact: true });
    const diff = page.getByRole("region", { name: "Diff", exact: true });
    for (const [name, suffix] of [
      ["running", "1"],
      ["verified", "4"],
      ["failed", "7"],
      ["canceled", "8"],
    ] as const) {
      await shot(`run-${name}`, async () => {
        await openDashboard(`/runs/run_000000demo_${suffix.padStart(24, "0")}`);
        await expect(activity.getByText("Turn 1", { exact: true })).toBeVisible();
        if (desktop && (name === "running" || name === "verified"))
          await expect(diff).toBeVisible();
      });
      if (!desktop) {
        if (name === "verified") {
          await shot("run-changes", async () => {
            await page.getByRole("tab", { name: "Changes", exact: true }).click();
            await expect(diff).toBeVisible();
          });
        }
        await shot(`run-${name}-verify`, async () => {
          await page.getByRole("tab", { name: "Verify", exact: true }).click();
          await expect(page.getByRole("tab", { name: "Verify", exact: true })).toHaveAttribute(
            "aria-selected",
            "true",
          );
        });
      }
    }
    await shot("run-long-diff", async () => {
      await page.route(`**/api${verifiedRunPath}`, async (route) => {
        const response = await route.fetch();
        const data = await response.json();
        data.run.result.diff = longDiff;
        await route.fulfill({ json: data });
      });
      await openDashboard(verifiedRunPath);
      if (!desktop) await page.getByRole("tab", { name: "Changes", exact: true }).click();
      await expect(page.getByRole("button", { name: "Show rest (105 more lines)" })).toBeVisible();
    });
    await shot("run", async () => {
      await page.unroute(`**/api${verifiedRunPath}`);
      await openDashboard(verifiedRunPath);
      await expect(main.locator(".verification-badge")).toHaveText("Verified");
      await expect(activity.getByText("Turn 1", { exact: true })).toBeVisible();
    });
    if (desktop) {
      await shot(
        "S07-task-split",
        async () => {
          await expect(main.getByRole("radio", { name: "Split", exact: true })).toBeChecked();
          await expect(diff).toBeVisible();
        },
        true,
      );
      await shot(
        "S08-task-review",
        async () => {
          await main.getByRole("button", { name: "Review changes" }).click();
          await expect(main.getByRole("radio", { name: "Review", exact: true })).toBeChecked();
          await expect(diff).toBeVisible();
        },
        true,
      );
      await shot(
        "S09-task-focus",
        async () => {
          await openDashboard("/runs/run_000000demo_000000000000000000000001");
          await select("Focus");
          await expect(activity.getByText("Turn 1", { exact: true })).toBeVisible();
          await expect(diff).toBeHidden();
        },
        true,
      );
    } else {
      await shot(
        "S13-task-mobile",
        async () => {
          await expect(main.getByRole("tab", { name: "Activity", exact: true })).toHaveAttribute(
            "aria-selected",
            "true",
          );
        },
        true,
      );
    }
    await shot("command-palette", openPalette);
    await page.keyboard.press("Escape");
    await shot("sidebar-collapsed", async () => {
      if (desktop) await page.keyboard.press("Control+b");
      await expect(page.getByRole("navigation", { name: "Task explorer" })).toBeHidden();
    });
    if (!desktop) {
      await shot("mobile-drawer", async () => {
        await page.getByRole("button", { name: "Open sidebar" }).click();
        await expect(page.getByRole("dialog", { name: "Sidebar", exact: true })).toBeVisible();
      });
    }
  });
}
