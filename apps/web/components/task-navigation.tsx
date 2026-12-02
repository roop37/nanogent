"use client";

import {
  ArrowRight,
  ChevronRight,
  FolderGit2,
  House,
  Inbox,
  LayoutTemplate,
  ListFilter,
  Search,
  Settings,
} from "lucide-react";
import Link from "next/link";
import type { KeyboardEvent } from "react";
import type { Project } from "@/lib/projects";
import { groupingLabels, groupings, useSettings } from "@/lib/settings";
import { sidebarGroups, taskStatusLabel } from "@/lib/task-views";
import { type RunView, taskCost } from "@/lib/types";
import { relativeTime, repoName } from "@/lib/workspace";
import { StatusDot } from "./status";
import { Kbd, Popover } from "./ui/primitives";

export function moveTaskFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
  const target = event.target;
  if (!(target instanceof HTMLAnchorElement) || !target.matches("[data-run]")) return;
  const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("a[data-run]")].filter(
    (link) => link.getClientRects().length > 0,
  );
  const index = links.indexOf(target);
  if (index < 0) return;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? links.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : -1) + links.length) % links.length;
  event.preventDefault();
  links[next]?.focus();
}

export function WorkspaceNavigation({
  pathname,
  projects,
  attentionCount,
  close,
}: {
  pathname: string;
  projects: Pick<Project, "id" | "fullName">[] | null;
  attentionCount: number;
  close: () => void;
}) {
  return (
    <>
      <nav className="workspace-nav" aria-label="Workspace">
        {[
          { href: "/", label: "Home", icon: House },
          { href: "/templates", label: "Templates", icon: LayoutTemplate },
          { href: "/settings", label: "Settings", icon: Settings },
          ...(projects ? [{ href: "/projects", label: "Projects", icon: FolderGit2 }] : []),
        ].map(({ href, label, icon: Icon }) => (
          <Link
            href={href}
            key={href}
            prefetch={href === "/projects" ? false : null}
            aria-current={pathname === href ? "page" : undefined}
            onClick={close}
          >
            <Icon size={16} aria-hidden />
            {label}
            {href === "/" && attentionCount > 0 && (
              <span className="nav-attention-count">
                <span aria-hidden>{attentionCount}</span>
                <span className="sr-only">
                  {attentionCount} {attentionCount === 1 ? "task needs" : "tasks need"} you
                </span>
              </span>
            )}
          </Link>
        ))}
      </nav>
      {!!projects?.length && (
        <nav className="project-nav" aria-label="Projects">
          {projects.map(({ id, fullName }) => (
            <Link
              key={id}
              prefetch={false}
              href={`/projects/${id}`}
              aria-current={pathname.startsWith(`/projects/${id}`) ? "page" : undefined}
              onClick={close}
              title={fullName}
            >
              {fullName}
            </Link>
          ))}
        </nav>
      )}
    </>
  );
}

export function TaskNavigation({
  runs,
  clock,
  pathname,
  close,
  find,
  findKeys,
  newTaskHref,
}: {
  runs: RunView[];
  clock: number;
  pathname: string;
  close: () => void;
  find: () => void;
  findKeys: string[];
  newTaskHref: string;
}) {
  const { settings, update } = useSettings();
  const groups = sidebarGroups(runs, settings.taskGrouping, settings.sidebarTasks);
  const hasTasks = groups.some((group) => group.runs.length);
  return (
    <section className="sidebar-tasks" aria-label="Tasks">
      <div className="sidebar-list-header">
        <h2>Tasks</h2>
        <Popover
          label="Task grouping"
          side="bottom"
          align="end"
          trigger={
            <button
              type="button"
              className="quiet-icon"
              aria-label="Group tasks"
              title="Group tasks"
            >
              <ListFilter size={16} />
            </button>
          }
        >
          <fieldset className="grouping-options">
            <legend>Group tasks</legend>
            {groupings.map((grouping) => (
              <label key={grouping}>
                <input
                  type="radio"
                  name="task-grouping"
                  checked={settings.taskGrouping === grouping}
                  onChange={() => update({ taskGrouping: grouping })}
                />
                {groupingLabels[grouping]}
              </label>
            ))}
          </fieldset>
        </Popover>
      </div>
      <button type="button" className="sidebar-search" onClick={find}>
        <Search size={15} aria-hidden />
        Find a task
        <Kbd>{findKeys.join(" ")}</Kbd>
      </button>
      <nav aria-label="Task explorer" className="sidebar-scroll" onKeyDown={moveTaskFocus}>
        {!hasTasks ? (
          <div className="sidebar-empty">
            <Inbox size={20} aria-hidden />
            <p>{runs.length ? "No active tasks" : "No tasks yet"}</p>
            {!runs.length && (
              <Link href={newTaskHref} onClick={close}>
                Start your first task
              </Link>
            )}
          </div>
        ) : (
          groups.map(({ label, runs }) => {
            const rows = runs.map((run) => {
              const href = `/runs/${run.spec.id}`;
              return (
                <Link
                  data-run
                  key={run.spec.id}
                  href={href}
                  className="run-row"
                  aria-current={pathname === href ? "page" : undefined}
                  onClick={close}
                  title={run.spec.task}
                >
                  <StatusDot state={run.state} />
                  <span className="run-row-main">
                    <span className="run-row-title">{run.spec.task.split("\n")[0]}</span>
                    <span className="run-row-meta">
                      <span className="truncate">{repoName(run)}</span>
                      <time dateTime={run.createdAt}>{relativeTime(run.createdAt, clock)}</time>
                      <span className="run-row-cost">{taskCost(run.progress.costUsd)}</span>
                    </span>
                    <span className="sr-only">
                      {taskStatusLabel(run.state, run.result?.verified)}
                    </span>
                  </span>
                </Link>
              );
            });
            return label ? (
              <details key={label} aria-label={label} open>
                <summary title={label}>
                  <ChevronRight size={13} aria-hidden />
                  <span className="truncate">{label}</span>
                  <span className="group-count">{runs.length}</span>
                </summary>
                {rows}
              </details>
            ) : (
              <div key="flat">{rows}</div>
            );
          })
        )}
      </nav>
      {!!runs.length && (
        <Link className="sidebar-view-all" href="/" onClick={close}>
          View all tasks <ArrowRight size={14} aria-hidden />
        </Link>
      )}
    </section>
  );
}
