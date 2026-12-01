"use client";

import { ArrowUpRight, Columns3, List, Plus, Search, Table2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { densities, densityLabels, filters, useSettings, viewLabels, views } from "@/lib/settings";
import {
  boardColumn,
  boardColumns,
  filterLabels,
  homeSummary,
  matchesFilter,
  statusLabels,
  taskStatusLabel,
  timelineGroups,
  timelineTime,
} from "@/lib/task-views";
import { duration, money, type RunView } from "@/lib/types";
import { relativeTime, repoName } from "@/lib/workspace";
import { FirstTask } from "./first-task";
import { Segments } from "./segments";
import { useRuns } from "./shell";
import { Status, StatusDot } from "./status";
import { moveTaskFocus } from "./task-navigation";
import { Button } from "./ui/button";

const viewIcons = { table: Table2, board: Columns3, timeline: List };

export function RunsList() {
  const { runs, clock, connected, online, maxCost } = useRuns();
  const { settings, update } = useSettings();
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const searched = runs.filter((run) =>
    `${run.spec.task} ${repoName(run)}`.toLowerCase().includes(query),
  );
  const visible = searched.filter((run) => matchesFilter(run, settings.lastFilter));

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
              <Segments
                label="Density"
                value={settings.density}
                onChange={(density) => update({ density })}
                options={densities.map((value) => ({ value, label: densityLabels[value] }))}
              />
            </div>
            <div className="home-filter-controls">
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
                        {filterLabels[filter]} <span className="filter-count">{count}</span>
                      </span>
                    </label>
                  );
                })}
              </fieldset>
              <label className="task-search">
                <Search size={15} aria-hidden />
                <span className="sr-only">Search tasks</span>
                <input
                  type="search"
                  placeholder="Search tasks"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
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
          ) : settings.view === "board" ? (
            <TaskBoard runs={visible} clock={clock} />
          ) : settings.view === "timeline" ? (
            <TaskTimeline runs={visible} clock={clock} />
          ) : (
            <TaskTable runs={visible} clock={clock} />
          )}
          {runs.length >= 100 && <p className="home-notice">Showing the latest 100 tasks.</p>}
        </>
      )}
    </div>
  );
}

type TaskViewProps = { runs: RunView[]; clock: number };

function TaskTable({ runs, clock }: TaskViewProps) {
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
          <tr key={run.spec.id}>
            <td className="table-status">
              <Status state={run.state} verified={run.result?.verified} />
            </td>
            <td>
              <Link
                data-run
                className="table-task-link"
                href={`/runs/${run.spec.id}`}
                title={run.spec.task}
              >
                <span className="table-mobile-status">
                  <StatusDot state={run.state} />
                </span>
                <span className="truncate">{run.spec.task.split("\n")[0]}</span>
                <ArrowUpRight size={13} aria-hidden />
              </Link>
              <span className="table-mobile-meta">
                <span>{taskStatusLabel(run.state, run.result?.verified)}</span>
                <span aria-hidden>·</span>
                <span className="truncate">{repoName(run)}</span>
                <time dateTime={run.createdAt}>{relativeTime(run.createdAt, clock)}</time>
              </span>
            </td>
            <td className="truncate table-meta" title={repoName(run)}>
              {repoName(run)}
            </td>
            <td className="table-meta">
              <time dateTime={run.createdAt}>{relativeTime(run.createdAt, clock)}</time>
            </td>
            <td className="table-number">{duration(run, clock)}</td>
            <td className="table-number">{money(run.progress.costUsd)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TaskBoard({ runs, clock }: TaskViewProps) {
  return (
    <section className="task-board" aria-label="Task board">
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
              {items.map((run) => (
                <Link
                  key={run.spec.id}
                  className="board-card"
                  href={`/runs/${run.spec.id}`}
                  title={run.spec.task}
                >
                  <span className="board-card-title">{run.spec.task.split("\n")[0]}</span>
                  <span className="board-card-repo">{repoName(run)}</span>
                  {run.state === "canceled" && <Status state={run.state} />}
                  <span className="board-card-meta">
                    <time dateTime={run.createdAt}>{relativeTime(run.createdAt, clock)}</time>
                    <span>{money(run.progress.costUsd)}</span>
                  </span>
                  {run.state === "running" && <span className="board-progress" aria-hidden />}
                </Link>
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
    <section className="task-timeline" aria-label="Task timeline">
      {timelineGroups(runs, clock).map(({ day, label, runs }) => (
        <section key={day} aria-labelledby={`day-${day}`}>
          <h2 id={`day-${day}`}>{label}</h2>
          <ul>
            {runs.map((run) => (
              <li key={run.spec.id}>
                <Link href={`/runs/${run.spec.id}`} title={run.spec.task}>
                  <time dateTime={run.createdAt}>
                    {timelineTime.format(new Date(run.createdAt))}
                  </time>
                  <span className="timeline-marker">
                    <StatusDot state={run.state} />
                  </span>
                  <span className="timeline-task">
                    <span className="truncate">{run.spec.task.split("\n")[0]}</span>
                    <span className="timeline-task-meta">
                      <span className="truncate">{repoName(run)}</span>
                      <span>{taskStatusLabel(run.state, run.result?.verified)}</span>
                    </span>
                  </span>
                  <span className="timeline-cost">{money(run.progress.costUsd)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
