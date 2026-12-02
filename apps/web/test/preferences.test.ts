import { describe, expect, it } from "vitest";
import {
  defaults,
  exportSettings,
  importSettings,
  readSettings,
  settingsSchema,
} from "../lib/settings";
import { templateSchema, templates } from "../lib/templates";

describe("browser settings", () => {
  it("provides defaults for every setting", () => {
    expect(defaults).toEqual({
      density: "comfortable",
      view: "table",
      lastFilter: "all",
      taskGrouping: "status",
      sidebarTasks: "active-recent",
      openTasksAsTabs: true,
      reduceMotion: false,
      theme: "dark",
      textSize: "default",
      taskLayout: "split",
      autoFollow: true,
      confirmCancel: true,
      notifyOnFinish: false,
      sidebarWidth: 272,
    });
    expect(settingsSchema.safeParse({ density: "small" }).success).toBe(false);
    expect(settingsSchema.safeParse({ sidebarWidth: 321 }).success).toBe(false);
  });

  it("migrates legacy values and clamps their sidebar width", () => {
    expect(
      readSettings('{"version":0,"density":"compact","view":"board","sidebarWidth":400}'),
    ).toEqual({ ...defaults, density: "compact", view: "board", sidebarWidth: 320 });
    expect(readSettings('{"sidebarWidth":220}')).toEqual({ ...defaults, sidebarWidth: 240 });
  });

  it("recovers from missing storage, corruption and unknown versions", () => {
    for (const value of [
      null,
      "{bad",
      '{"version":1,"settings":{"reduceMotion":"yes"}}',
      '{"version":42,"settings":{"density":"compact"}}',
    ])
      expect(readSettings(value)).toEqual(defaults);
  });

  it("round trips supported values and ignores extra keys when importing", () => {
    const preferences = {
      ...defaults,
      density: "compact" as const,
      reduceMotion: true,
      sidebarTasks: "active" as const,
      theme: "contrast" as const,
      textSize: "large" as const,
      taskLayout: "review" as const,
      defaultModel: { provider: "openrouter" as const, id: "example/model" },
      defaultCostUsd: 0.3,
      autoFollow: false,
      confirmCancel: false,
      notifyOnFinish: true,
    };
    expect(importSettings(exportSettings(preferences))).toEqual(preferences);
    expect(readSettings(exportSettings(preferences))).toEqual(preferences);
    expect(
      importSettings('{"version":1,"extra":true,"settings":{"view":"timeline","obsolete":true}}'),
    ).toEqual({ ...defaults, view: "timeline" });
  });

  it("rejects malformed files, invalid known fields and unsupported versions", () => {
    for (const value of [
      "not JSON",
      "{}",
      '{"version":0,"settings":{}}',
      '{"version":1,"settings":{"sidebarWidth":200}}',
      '{"version":1,"settings":{"lastFilter":"unknown"}}',
      '{"version":1,"settings":{"sidebarTasks":"unknown"}}',
      '{"version":1,"settings":{"theme":"light"}}',
    ])
      expect(() => importSettings(value)).toThrow();
  });
});

describe("built-in task templates", () => {
  it("provides the required seven unique and valid starters", () => {
    expect(templates.map(({ title }) => title)).toEqual([
      "Fix failing tests",
      "Add tests for a module",
      "Refactor safely",
      "Explain this codebase",
      "Upgrade a dependency",
      "Security review",
      "Write documentation",
    ]);
    expect(new Set(templates.map(({ id }) => id)).size).toBe(7);
    for (const template of templates) expect(templateSchema.parse(template)).toEqual(template);
  });

  it("rejects invalid ids, missing prompts and out-of-bounds commands", () => {
    const first = templates[0];
    expect(templateSchema.safeParse({ ...first, id: "/example" }).success).toBe(false);
    expect(templateSchema.safeParse({ ...first, prompt: "" }).success).toBe(false);
    expect(
      templateSchema.safeParse({ ...first, setupCommands: Array(11).fill("pnpm test") }).success,
    ).toBe(false);
  });
});
