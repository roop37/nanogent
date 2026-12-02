"use client";
import { Command } from "cmdk";
import { type LucideIcon, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { readRecentCommands, rememberCommand } from "@/lib/recent-commands";
import type { RunView } from "@/lib/types";
import { paletteMatch, relativeTime, repoName } from "@/lib/workspace";
import { Status } from "./status";
import { Dialog, Kbd } from "./ui/primitives";

export type PaletteCommand = {
  id: string;
  label: string;
  keys?: string[];
  icon: LucideIcon;
  action: () => void;
};

function GroupHeading({ label, count }: { label: string; count: number }) {
  return (
    <span className="palette-group-label">
      {label} <span>{count}</span>
    </span>
  );
}

export function Palette({
  open,
  onOpenChange,
  query,
  setQuery,
  commands,
  matches,
  navigate,
  clock,
  userId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  query: string;
  setQuery: (query: string) => void;
  commands: PaletteCommand[];
  matches: RunView[];
  navigate: (href: string) => void;
  clock: number;
  userId: string;
}) {
  const storageKey = `nanogent-recent-commands:${userId}`;
  const [recentIds, setRecentIds] = useState<string[]>([]);
  useEffect(() => {
    try {
      setRecentIds(readRecentCommands(localStorage.getItem(storageKey)));
    } catch {
      setRecentIds([]);
    }
  }, [storageKey]);

  const available = commands.filter((command) => paletteMatch(command.label, query));
  const recent = recentIds.flatMap((id) => available.filter((command) => command.id === id));
  const others = available.filter((command) => !recentIds.includes(command.id));

  function commandItem(command: PaletteCommand) {
    return (
      <Command.Item
        key={command.id}
        value={`command-${command.id}`}
        onSelect={() => {
          const next = rememberCommand(recentIds, command.id);
          try {
            localStorage.setItem(storageKey, JSON.stringify(next));
          } catch {
            // The palette still works when storage is blocked.
          }
          setRecentIds(next);
          command.action();
        }}
      >
        <command.icon size={16} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{command.label}</span>
        {command.keys?.map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
      </Command.Item>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Command palette"
      className="command-palette"
      overlayClassName="palette-scrim"
      showClose={false}
      description="Search commands and tasks. Use arrow keys and Enter to select."
    >
      <Command shouldFilter={false}>
        <div className="palette-search">
          <Search size={19} aria-hidden />
          <Command.Input
            autoFocus
            aria-label="Search commands and tasks"
            placeholder="Search commands, tasks, or repositories"
            value={query}
            onValueChange={setQuery}
          />
          <Kbd>esc</Kbd>
        </div>
        <Command.List label="Results">
          <Command.Empty>No results found.</Command.Empty>
          {recent.length > 0 && (
            <Command.Group heading={<GroupHeading label="Recent" count={recent.length} />}>
              {recent.map(commandItem)}
            </Command.Group>
          )}
          {others.length > 0 && (
            <Command.Group heading={<GroupHeading label="Commands" count={others.length} />}>
              {others.map(commandItem)}
            </Command.Group>
          )}
          {matches.length > 0 && (
            <Command.Group heading={<GroupHeading label="Tasks" count={matches.length} />}>
              {matches.map((run) => (
                <Command.Item
                  key={run.spec.id}
                  value={run.spec.id}
                  onSelect={() => navigate(`/runs/${run.spec.id}`)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{run.spec.task.split("\n")[0]}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {repoName(run)}
                    </span>
                  </span>
                  <Status state={run.state} verified={run.result?.verified} />
                  <time dateTime={run.createdAt}>{relativeTime(run.createdAt, clock)}</time>
                </Command.Item>
              ))}
            </Command.Group>
          )}
        </Command.List>
        <div className="palette-footer">
          <output className="sr-only" aria-live="polite">
            {available.length + matches.length}{" "}
            {available.length + matches.length === 1 ? "result" : "results"}
          </output>
          <span>
            Open <Kbd>↵</Kbd>
          </span>
          <span>
            Navigate <Kbd>↑</Kbd>
            <Kbd>↓</Kbd>
          </span>
          <span>
            Close <Kbd>esc</Kbd>
          </span>
        </div>
      </Command>
    </Dialog>
  );
}
