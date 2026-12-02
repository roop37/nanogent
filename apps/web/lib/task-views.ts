import type { Settings } from "./settings";
import { active, type RunView } from "./types";
import { repoName } from "./workspace";

export const statusLabels = {
  queued: "Queued",
  running: "Running",
  awaiting_approval: "Needs attention",
  completed: "Done",
  failed: "Failed",
  canceled: "Canceled",
} satisfies Record<RunView["state"], string>;

export function taskStatusLabel(state: RunView["state"], verified?: boolean) {
  return state === "completed" && verified ? "Verified" : statusLabels[state];
}

export const filterLabels = {
  all: "All",
  active: "Active",
  attention: "Needs attention",
  done: "Done",
  failed: "Failed",
} satisfies Record<Settings["lastFilter"], string>;

export const boardColumns = [
  "queued",
  "running",
  "awaiting_approval",
  "completed",
  "failed",
] as const;

export function boardColumn(state: RunView["state"]) {
  return state === "canceled" ? "completed" : state;
}

export function matchesFilter(run: RunView, filter: Settings["lastFilter"]) {
  switch (filter) {
    case "active":
      return active(run.state);
    case "attention":
      return run.state === "awaiting_approval";
    case "done":
      return boardColumn(run.state) === "completed";
    case "failed":
      return run.state === "failed";
    default:
      return true;
  }
}

function groupTasks(runs: RunView[], groupFor: (run: RunView) => string) {
  const groups = new Map<string, RunView[]>();
  for (const run of runs) {
    const name = groupFor(run);
    const group = groups.get(name);
    if (group) group.push(run);
    else groups.set(name, [run]);
  }
  return groups;
}

const dayMs = 24 * 60 * 60 * 1000;

export function attentionTasks(runs: RunView[], now: number) {
  return [
    ...runs.filter((run) => run.state === "awaiting_approval"),
    ...runs
      .filter((run) => run.state === "failed" && now - Date.parse(run.updatedAt) < dayMs)
      .sort(byFinished),
  ];
}

function byFinished(a: RunView, b: RunView) {
  return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
}

export function sidebarGroups(
  runs: RunView[],
  grouping: Settings["taskGrouping"],
  mode: Settings["sidebarTasks"],
) {
  const needsYou = runs.filter(
    (run) => run.state === "awaiting_approval" || (mode !== "active" && run.state === "failed"),
  );
  const activeRuns = runs.filter((run) => active(run.state) && run.state !== "awaiting_approval");
  const finished = runs
    .filter((run) => !active(run.state) && run.state !== "failed")
    .sort(byFinished);
  const recent = mode === "all" ? finished : mode === "active" ? [] : finished.slice(0, 5);
  const visible = [...needsYou, ...activeRuns, ...recent];
  if (grouping === "flat") return [{ label: "", runs: visible }];
  if (grouping === "project") {
    return [...groupTasks(visible, repoName)]
      .sort(([a], [b]) => a.localeCompare(b, "en"))
      .map(([label, runs]) => ({ label, runs }));
  }
  return [
    { label: "Needs you", runs: needsYou },
    { label: "Active", runs: activeRuns },
    { label: mode === "all" ? "Finished" : "Recent", runs: recent },
  ].filter((group) => group.runs.length > 0);
}

const calendarDate = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});
export const timelineTime = new Intl.DateTimeFormat("en", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
export function timelineGroups(runs: RunView[], now: number) {
  const today = new Date(now).toISOString().slice(0, 10);
  const yesterday = new Date(now - 86400000).toISOString().slice(0, 10);
  return [...groupTasks(runs, (run) => run.createdAt.slice(0, 10))]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, runs]) => ({
      day,
      label:
        day === today
          ? "Today"
          : day === yesterday
            ? "Yesterday"
            : calendarDate.format(new Date(day)),
      runs: runs.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt)),
    }));
}

export function homeSummary(runs: RunView[]) {
  const running = runs.filter(({ state }) => state === "running").length;
  const attention = runs.filter(({ state }) => state === "awaiting_approval").length;
  const queued = runs.filter(({ state }) => state === "queued").length;
  return (
    [
      running && `${running} ${running === 1 ? "task" : "tasks"} running`,
      attention && `${attention} awaiting approval`,
      queued && !running && !attention && `${queued} ${queued === 1 ? "task" : "tasks"} queued`,
    ]
      .filter(Boolean)
      .join(", ") || `${runs.length} ${runs.length === 1 ? "task" : "tasks"}`
  );
}
