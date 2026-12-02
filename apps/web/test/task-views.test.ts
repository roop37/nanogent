import { describe, expect, it } from "vitest";
import { readRecentCommands, rememberCommand } from "../lib/recent-commands";
import { demoRuns } from "../lib/server/demo-runs";
import { runPreview } from "../lib/server/run-preview";
import {
  attentionTasks,
  boardColumn,
  boardColumns,
  homeSummary,
  matchesFilter,
  sidebarGroups,
  timelineGroups,
} from "../lib/task-views";
import { duration, formatDuration, taskCost } from "../lib/types";

const now = Date.parse("2026-12-02T12:00:00Z");
const runs = demoRuns(now);

describe("task views", () => {
  it("places every state in a board column and counts canceled tasks as done", () => {
    expect(
      boardColumns.map((column) => runs.filter((run) => boardColumn(run.state) === column).length),
    ).toEqual([1, 1, 1, 6, 1]);
    expect(boardColumn("canceled")).toBe("completed");
    expect(runs.filter((run) => matchesFilter(run, "done"))).toHaveLength(6);
    expect(runs.filter((run) => matchesFilter(run, "active")).map(({ state }) => state)).toEqual([
      "running",
      "queued",
      "awaiting_approval",
    ]);
    expect(runs.filter((run) => matchesFilter(run, "attention"))).toHaveLength(1);
    expect(runs.filter((run) => matchesFilter(run, "failed"))).toHaveLength(1);
  });

  it("lists approvals first and limits Home to failures finished in the past day", () => {
    const failure = runs.find((run) => run.state === "failed");
    if (!failure) throw new Error("A failed task is required");
    const boundary = { ...failure, updatedAt: new Date(now - 86400000).toISOString() };
    expect(attentionTasks([boundary, ...runs], now).map((run) => run.state)).toEqual([
      "awaiting_approval",
      "failed",
    ]);
    expect(attentionTasks(runs, now + 86400000).map((run) => run.state)).toEqual([
      "awaiting_approval",
    ]);
  });

  it("groups selected sidebar tasks without duplicates and limits Recent by completion time", () => {
    const oldest = runs[9];
    if (!oldest) throw new Error("A finished task is required");
    const newestFinish = { ...oldest, updatedAt: new Date(now).toISOString() };
    const groups = sidebarGroups(
      [...runs.slice(0, 9), newestFinish].reverse(),
      "status",
      "active-recent",
    );
    expect(groups.map(({ label, runs }) => [label, runs.length])).toEqual([
      ["Needs you", 2],
      ["Active", 2],
      ["Recent", 5],
    ]);
    expect(groups[2]?.runs[0]?.spec.id).toBe(newestFinish.spec.id);
    expect(new Set(groups.flatMap((group) => group.runs.map((run) => run.spec.id))).size).toBe(9);
    expect(sidebarGroups(runs, "project", "active-recent").map(({ label }) => label)).toEqual([
      "acme/cli",
      "acme/console",
      "acme/platform",
    ]);
    expect(sidebarGroups(runs, "flat", "active")[0]?.runs.map(({ state }) => state)).toEqual([
      "awaiting_approval",
      "running",
      "queued",
    ]);
    expect(sidebarGroups(runs, "flat", "all")[0]?.runs).toHaveLength(10);
    expect(sidebarGroups([], "status", "active-recent")).toEqual([]);
  });

  it("shows UTC calendar groups newest first, even if the input is not ordered", () => {
    expect(
      timelineGroups([...runs].reverse(), now).map(({ label, runs }) => [label, runs.length]),
    ).toEqual([
      ["Today", 6],
      ["Yesterday", 1],
      ["Nov 29, 2026", 1],
      ["Nov 28, 2026", 1],
      ["Nov 27, 2026", 1],
    ]);
  });

  it("describes live work and uses a task count when nothing is active", () => {
    expect(homeSummary(runs)).toBe("1 task running, 1 awaiting approval");
    expect(homeSummary(runs.filter(({ state }) => state === "queued"))).toBe("1 task queued");
    expect(homeSummary(runs.filter(({ state }) => state === "failed"))).toBe("1 task");
  });

  it("formats costs and durations at the display boundaries", () => {
    expect([0, 0.001, 0.0099, 0.01, 0.0412, 1].map(taskCost)).toEqual([
      "-",
      "<$0.01",
      "<$0.01",
      "$0.01",
      "$0.04",
      "$1.00",
    ]);
    expect([-1, 59999, 60000, 93000, 3900000].map(formatDuration)).toEqual([
      "0s",
      "59s",
      "1m 00s",
      "1m 33s",
      "1h 05m",
    ]);
    expect(runs.slice(0, 2).map((run) => duration(run, now + 1000))).toEqual(["1m 33s", "-"]);
  });

  it("summarizes a loaded result and omits an absent patch", () => {
    const result = runs.find((run) => run.spec.task.startsWith("Cache"))?.result;
    if (!result) throw new Error("A completed task is required");
    expect(runPreview(result)).toEqual({
      outcome: "Repository metadata is cached for one minute.",
      diffStat: { added: 3, deleted: 1 },
    });
    expect(runPreview({ ...result, diff: "", summary: "word\n".repeat(50) })).toEqual({
      outcome: "word ".repeat(24),
    });
    expect(runPreview(undefined)).toEqual({});
  });
});

describe("recent commands", () => {
  it("keeps the last three distinct commands most recent first", () => {
    const recent = ["home", "settings", "view-board"];
    expect(rememberCommand(recent, "density")).toEqual(["density", "home", "settings"]);
    expect(rememberCommand(recent, "settings")).toEqual(["settings", "home", "view-board"]);
    expect(readRecentCommands('["home", "home", "settings"]')).toEqual(["home", "settings"]);
  });

  it("accepts only a short array of command identifiers", () => {
    for (const stored of [null, "{}", "malformed", '["/settings"]', '["a","b","c","d"]']) {
      expect(readRecentCommands(stored)).toEqual([]);
    }
  });
});
