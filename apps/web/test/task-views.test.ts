import { describe, expect, it } from "vitest";
import { demoRuns } from "../lib/server/demo-runs";
import {
  boardColumn,
  boardColumns,
  homeSummary,
  matchesFilter,
  sidebarGroups,
  timelineGroups,
} from "../lib/task-views";

const now = Date.parse("2026-12-02T12:00:00Z");
const runs = demoRuns(now);

describe("task views", () => {
  it("keeps every state in a board column and counts canceled tasks as done", () => {
    expect(
      boardColumns.map((column) => runs.filter((r) => boardColumn(r.state) === column).length),
    ).toEqual([1, 1, 1, 4, 1]);
    expect(runs.filter((r) => matchesFilter(r, "done")).map(({ state }) => state)).toEqual([
      "completed",
      "completed",
      "completed",
      "canceled",
    ]);
    expect(runs.filter((r) => matchesFilter(r, "active")).map(({ state }) => state)).toEqual([
      "running",
      "queued",
      "awaiting_approval",
    ]);
    expect(runs.filter((r) => matchesFilter(r, "attention"))).toHaveLength(1);
    expect(runs.filter((r) => matchesFilter(r, "failed"))).toHaveLength(1);
  });

  it("groups by active state and UTC day, repository or leaves the list flat", () => {
    expect(
      sidebarGroups(runs, "status", now).map(({ label, runs }) => [label, runs.length]),
    ).toEqual([
      ["Active", 3],
      ["Today", 2],
      ["Earlier", 3],
    ]);
    expect(
      sidebarGroups(runs, "project", now).map(({ label, runs }) => [label, runs.length]),
    ).toEqual([
      ["acme/cli", 3],
      ["acme/console", 2],
      ["acme/platform", 3],
    ]);
    expect(sidebarGroups(runs, "flat", now)).toEqual([{ label: "", runs }]);
  });

  it("shows UTC calendar groups newest first, even if the input is not ordered", () => {
    expect(
      timelineGroups([...runs].reverse(), now).map(({ label, runs }) => [label, runs.length]),
    ).toEqual([
      ["Today", 5],
      ["Yesterday", 1],
      ["Nov 30, 2026", 1],
      ["Nov 29, 2026", 1],
    ]);
  });

  it("describes the live work and uses a task count when nothing is active", () => {
    expect(homeSummary(runs)).toBe("1 task running, 1 needs attention");
    expect(homeSummary(runs.filter(({ state }) => state === "queued"))).toBe("1 task queued");
    expect(homeSummary(runs.filter(({ state }) => state === "failed"))).toBe("1 task");
  });
});
