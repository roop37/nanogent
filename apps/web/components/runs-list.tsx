"use client";

import {
  ArrowRight,
  CircleAlert,
  Columns3,
  List,
  ListCollapse,
  ListTree,
  Plus,
  Search,
  Table2,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { densities, densityLabels, filters, useSettings, viewLabels, views } from "@/lib/settings";
import {
  attentionTasks,
  boardColumn,
  boardColumns,
  filterLabels,
  homeSummary,
  matchesFilter,
  statusLabels,
  timelineGroups,
  timelineTime,
} from "@/lib/task-views";
import { duration, formatDuration, type RunView, taskCost } from "@/lib/types";
import { relativeTime, repoName } from "@/lib/workspace";
import { FirstTask } from "./first-task";
import { Segments } from "./segments";
import { useRuns } from "./shell";
import { Status, StatusDot } from "./status";
import { moveTaskFocus } from "./task-navigation";
import { Button } from "./ui/button";

const viewIcons = { table: Table2, board: Columns3, timeline: List };
const densityIcons = { comfortable: ListTree, compact: ListCollapse };

const taskTitle = (run: RunView) => run.spec.task.split("\n")[0];
const taskLink = (run: RunView) => `/runs/${run.spec.id}`;

export function RunsList() {
  const { runs, clock, connected, online, maxCost } = useRuns();
  const { settings, update } = useSettings();
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const searched = runs.filter((run) =>
    `${run.spec.task} ${repoName(run)}`.toLowerCase().includes(query),
  );
  const visible = searched.filter((run) => matchesFilter(run, settings.lastFilter));
  const needsYou = attentionTasks(runs, clock);
  const attentionIds = new Set(needsYou.map((run) => run.spec.id));

  if (!runs.length && connected) return <FirstTask maxCost={maxCost} />;
  return (
    <div className="workspace-page home-page">
      <header className="workspace-page-header">
        <div>
          <h1>Home</h1>
          {runs.length > 0 && <p>{homeSummary(runs)}</p>}
        </div>
        <Button className="home-new-task" asChild>
          <Link href="/runs/new">
            <Plus aria-hidden /> New task
          </Link>
        </Button>
      </header>
      {!connected && (
        <output className="home-notice">
          {online ? "Could not refresh tasks. Retrying shortly." : "You are offline."}
        </output>
      )}
      {runs.length > 0 && (
        <>
          <AttentionStrip runs={needsYou} />
          <div className="home-toolbar">
            <div className="home-view-controls">
              <Segments
                label="View"
                value={settings.view}
                onChange={(view) => update({ view })}
                options={views.map((value) => ({
                  value,
                  label: viewLabels[value],
                  icon: viewIcons[value],
                }))}
              />
            </div>
            <fieldset className="task-filters" aria-label="Filter tasks">
              {filters.map((filter) => {
                const count = searched.filter((run) => matchesFilter(run, filter)).length;
                return (
                  <label key={filter}>
                    <input
                      type="radio"
                      name="task-filter"
                      aria-label={filterLabels[filter]}
                      checked={settings.lastFilter === filter}
                      onChange={() => update({ lastFilter: filter })}
                    />
                    <span>
                      {filterLabels[filter]}
                      <span className="filter-count">{count}</span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
            <label className="task-search">
              <Search size={16} aria-hidden />
              <span className="sr-only">Search tasks</span>
              <input
                type="search"
                placeholder="Search tasks"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <div className="home-density">
              <Segments
                label="Density"
                value={settings.density}
                onChange={(density) => update({ density })}
                options={densities.map((value) => ({
                  value,
                  label: densityLabels[value],
                  icon: densityIcons[value],
                }))}
              />
            </div>
          </div>
          {!visible.length ? (
            <div className="filter-empty">
              <Search size={20} aria-hidden />
              <p>No tasks match this filter</p>
              <Button
                variant="outline"
                onClick={() => {
                  update({ lastFilter: "all" });
                  setSearch("");
                }}
              >
                Clear filter
              </Button>
            </div>
          ) : (
            <>
              <div className="home-desktop-results">
                {settings.view === "board" ? (
                  <TaskBoard runs={visible} clock={clock} />
                ) : settings.view === "timeline" ? (
                  <TaskTimeline runs={visible} clock={clock} />
                ) : (
                  <TaskTable runs={visible} clock={clock} attentionIds={attentionIds} />
                )}
              </div>
              <MobileTasks runs={visible} clock={clock} attentionIds={attentionIds} />
            </>
          )}
          {runs.length >= 100 && <p className="home-notice">Showing the latest 100 tasks.</p>}
        </>
      )}
    </div>
  );
}

type TaskViewProps = { runs: RunView[]; clock: number };
type AttentionViewProps = TaskViewProps & { attentionIds: Set<string> };

function AttentionStrip({ runs }: { runs: RunView[] }) {
  if (!runs.length) return null;
  return (
    <section className="attention-section" aria-labelledby="attention-heading">
      <h2 id="attention-heading">
        <CircleAlert size={16} aria-hidden /> Needs you
      </h2>
      <ul className="attention-cards">
        {runs.map((run) => (
          <li key={run.spec.id} className="attention-card" data-state={run.state}>
            <div>
              <p className="truncate" title={taskTitle(run)}>
                {taskTitle(run)}
              </p>
              <p className="truncate">
                {run.state === "awaiting_approval"
                  ? "Waiting for your approval."
                  : run.outcome || run.result?.failureReason || "The task did not finish."}
              </p>
            </div>
            <Button variant="quiet" size="sm" asChild>
              <Link href={taskLink(run)} aria-label={`Review ${taskTitle(run)}`}>
                Review <ArrowRight aria-hidden />
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function TaskTable({ runs, clock, attentionIds }: AttentionViewProps) {
  return (
    <table className="task-table" aria-label="Tasks" onKeyDown={moveTaskFocus}>
      <colgroup>
        <col className="table-status-col" />
        <col />
        <col className="table-repo-col" />
        <col className="table-start-col" />
        <col className="table-duration-col" />
        <col className="table-cost-col" />
      </colgroup>
      <thead>
        <tr>
          {["Status", "Task", "Repository", "Started", "Duration", "Cost"].map((label, index) => (
            <th key={label} scope="col" className={index >= 4 ? "table-number" : undefined}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {runs.map((run) => (
          <tr key={run.spec.id} data-attention={attentionIds.has(run.spec.id)}>
            <td className="table-status">
              <Status state={run.state} verified={run.result?.verified} />
            </td>
            <td>
              <Link data-run className="table-task-link" href={taskLink(run)} title={run.spec.task}>
                <span className="truncate">{taskTitle(run)}</span>
              </Link>
              {(run.outcome || run.diffStat) && (
                <div className="table-outcome">
                  {run.outcome && (
                    <span className="truncate" title={run.outcome}>
                      {run.outcome}
                    </span>
                  )}
                  {run.diffStat && <DiffStat stat={run.diffStat} />}
                </div>
              )}
            </td>
            <td className="truncate table-meta" title={repoName(run)}>
              {repoName(run)}
            </td>
            <td className="table-meta">
              <time dateTime={run.createdAt}>{relativeTime(run.createdAt, clock)}</time>
            </td>
            <td className="table-number">{duration(run, clock)}</td>
            <td className="table-number">{taskCost(run.progress.costUsd)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DiffStat({ stat }: { stat: NonNullable<RunView["diffStat"]> }) {
  return (
    <span
      role="img"
      className="diff-stat"
      aria-label={`${stat.added} ${stat.added === 1 ? "line" : "lines"} added, ${stat.deleted} ${stat.deleted === 1 ? "line" : "lines"} removed`}
    >
      <span className="text-success">+{stat.added}</span>
      <span className="text-failed">−{stat.deleted}</span>
    </span>
  );
}

function MobileTasks({ runs, clock, attentionIds }: AttentionViewProps) {
  return (
    <ul className="mobile-task-list" aria-label="Tasks" onKeyDown={moveTaskFocus}>
      {runs.map((run) => (
        <li key={run.spec.id}>
          <Link
            data-run
            className="mobile-task-card"
            data-attention={attentionIds.has(run.spec.id)}
            href={taskLink(run)}
          >
            <span className="mobile-task-heading">
              <span className="task-card-title">{taskTitle(run)}</span>
              <Status state={run.state} verified={run.result?.verified} />
            </span>
            <span className="mobile-task-meta">
              <span className="truncate">{repoName(run)}</span>
              <time dateTime={run.createdAt}>{relativeTime(run.createdAt, clock)}</time>
              <span>{taskCost(run.progress.costUsd)}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function TaskBoard({ runs, clock }: TaskViewProps) {
  return (
    <section className="task-board" aria-label="Task board" onKeyDown={moveTaskFocus}>
      {boardColumns.map((state) => {
        const items = runs.filter((run) => boardColumn(run.state) === state);
        return (
          <section className="board-column" key={state} aria-label={statusLabels[state]}>
            <h2>
              <StatusDot state={state} />
              {statusLabels[state]}
              <span>{items.length}</span>
            </h2>
            <div className="board-cards">
              {!items.length && <p className="board-empty">Nothing here</p>}
              {items.map((run) => (
                <article key={run.spec.id} className="board-card" data-state={run.state}>
                  <Link
                    data-run
                    className="board-card-link"
                    href={taskLink(run)}
                    title={run.spec.task}
                  >
                    <span className="task-card-title">{taskTitle(run)}</span>
                  </Link>
                  <span className="board-card-repo">{repoName(run)}</span>
                  <div className="board-card-meta">
                    {run.state === "running" ? (
                      <span>
                        Running for{" "}
                        {formatDuration(clock - Date.parse(run.runningSince ?? run.createdAt))}
                      </span>
                    ) : (
                      <time dateTime={run.createdAt}>
                        {run.state === "canceled" && "Canceled · "}
                        {relativeTime(run.createdAt, clock)}
                      </time>
                    )}
                    <span>{taskCost(run.progress.costUsd)}</span>
                  </div>
                  {run.state === "awaiting_approval" && (
                    <Button asChild variant="quiet" size="sm" className="board-review">
                      <Link href={taskLink(run)} aria-label={`Review ${taskTitle(run)}`}>
                        Review
                      </Link>
                    </Button>
                  )}
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </section>
  );
}

function TaskTimeline({ runs, clock }: TaskViewProps) {
  return (
    <section className="task-timeline" aria-label="Task timeline" onKeyDown={moveTaskFocus}>
      {timelineGroups(runs, clock).map(({ day, label, runs }) => (
        <section key={day} aria-labelledby={`day-${day}`}>
          <h2 id={`day-${day}`}>{label}</h2>
          <ul>
            {runs.map((run) => (
              <li key={run.spec.id}>
                <Link data-run href={taskLink(run)} title={run.spec.task}>
                  <time dateTime={run.createdAt}>
                    {timelineTime.format(new Date(run.createdAt))}
                  </time>
                  <span className="timeline-marker" aria-hidden />
                  <span className="timeline-task">
                    <span className="truncate">{taskTitle(run)}</span>
                    <span className="timeline-task-meta truncate">{repoName(run)}</span>
                  </span>
                  <Status state={run.state} verified={run.result?.verified} />
                  <span className="timeline-cost">{taskCost(run.progress.costUsd)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
