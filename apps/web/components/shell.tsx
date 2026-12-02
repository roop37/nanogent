"use client";
import type { ModelProvider } from "@nanogent/core";
import {
  ChevronDown,
  Columns3,
  Gauge,
  House,
  List,
  LogOut,
  Menu,
  MessagesSquare,
  PanelLeft,
  PanelLeftClose,
  Plus,
  Settings,
  Square,
  Table2,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  type CSSProperties,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { visiblePolling } from "@/lib/polling";
import type { Project } from "@/lib/projects";
import { useSettings, viewLabels, views } from "@/lib/settings";
import { attentionTasks } from "@/lib/task-views";
import { costLevel } from "@/lib/timeline";
import { active, modelName, type RunView } from "@/lib/types";
import {
  closeDestination,
  type EditorTab,
  filterRuns,
  readTabs,
  tabHref,
  tabReducer,
} from "@/lib/workspace";
import { Brand } from "./brand";
import type { PaletteCommand } from "./palette";
import { StatusDot } from "./status";
import { TaskNavigation, WorkspaceNavigation } from "./task-navigation";
import { Button } from "./ui/button";
import { Dialog, Kbd, Popover, Select, Toast } from "./ui/primitives";

const Palette = dynamic(() => import("./palette").then((m) => m.Palette));

type Allowance = { activeCount: number; charged: number };
type Model = { provider: ModelProvider; id: string };
type Config = { dailyCap: number; maxCost: number; defaultModel: string; catalog: Model[] };
const RunsContext = createContext<{
  runs: RunView[];
  clock: number;
  allowance: Allowance | null;
  connected: boolean;
  online: boolean;
  openEditor: (tab: EditorTab) => void;
  maxCost: number;
  models: Model[];
}>({
  runs: [],
  clock: 0,
  allowance: null,
  connected: true,
  online: true,
  openEditor: () => {},
  maxCost: 0.1,
  models: [],
});
export const useRuns = () => useContext(RunsContext);
export function Shell({
  children,
  initial,
  initialAllowance,
  initialConnected,
  initialTime,
  projects,
  user,
  config,
}: {
  children: ReactNode;
  initial: RunView[];
  initialAllowance: Allowance | null;
  initialConnected: boolean;
  initialTime: number;
  projects: Pick<Project, "id" | "fullName">[] | null;
  user: { id: string; name: string; email: string };
  config: Config;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const newTaskQuery = pathname === "/runs/new" ? searchParams.toString() : "";
  const [runs, setRuns] = useState(initial);
  const [allowance, setAllowance] = useState(initialAllowance);
  const [connected, setConnected] = useState(initialConnected);
  const [online, setOnline] = useState(true);
  const [retry, setRetry] = useState(0);
  const [clock, setClock] = useState(initialTime);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const { settings, update } = useSettings();
  const width = settings.sidebarWidth;
  const [palette, setPalette] = useState(false);
  const [modifier, setModifier] = useState("Ctrl");
  const [query, setQuery] = useState("");
  const [tabs, setTabs] = useState<EditorTab[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [message, setMessage] = useState("");
  const tabsKey = `nanogent-tabs:${user.id}`;
  const [accountOpen, setAccountOpen] = useState(false);
  const dismiss = useCallback(() => setMessage(""), []);
  const runsRef = useRef(runs);
  runsRef.current = runs;
  const priorRuns = useRef(initial);
  useEffect(() => {
    const previous = priorRuns.current;
    priorRuns.current = runs;
    if (!settings.notifyOnFinish || previous === runs) return;
    const activeIds = new Set(
      previous.filter(({ state }) => active(state)).map(({ spec }) => spec.id),
    );
    const finished = runs.filter(({ spec, state }) => activeIds.has(spec.id) && !active(state));
    if (!finished.length) return;
    if (finished.length > 1) {
      setMessage(`${finished.length} tasks finished.`);
      return;
    }
    const state = finished[0]?.state;
    setMessage(
      state === "failed"
        ? "A task failed."
        : state === "canceled"
          ? "A task was canceled."
          : "A task finished.",
    );
  }, [runs, settings.notifyOnFinish]);
  const current = runs.find((r) => pathname === `/runs/${r.spec.id}`);
  const [, currentProjectId, currentSessionId] =
    /^\/projects\/([^/]+)(?:\/sessions\/([^/]+))?$/.exec(pathname) ?? [];
  const currentProject = projects?.find((project) => project.id === currentProjectId);
  const runProjectId = currentProject?.id ?? current?.projectId;
  const sessionId = currentSessionId ?? current?.sessionId;
  const newRunHref = runProjectId
    ? `/runs/new?${new URLSearchParams({ project: runProjectId, ...(sessionId && { session: sessionId }) })}`
    : "/runs/new";
  const home = pathname === "/";
  const creating = pathname === "/runs/new";
  const detail = pathname.startsWith("/runs/") && !creating;
  const closeDrawer = () => {
    setDrawer(false);
    setAccountOpen(false);
  };
  const openPalette = () => {
    closeDrawer();
    setQuery("");
    setPalette(true);
  };
  const toggleSidebar = useCallback(() => {
    if (window.matchMedia("(max-width: 899px)").matches) setDrawer((open) => !open);
    else setCollapsed((hidden) => !hidden);
  }, []);
  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) setRetry((value) => value + 1);
      else setConnected(false);
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  useEffect(() => {
    if (navigator.platform.startsWith("Mac") && navigator.maxTouchPoints <= 1) setModifier("⌘");
  }, []);
  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 899px)");
    const closeOnDesktop = () => {
      if (!mobile.matches) setDrawer(false);
    };
    mobile.addEventListener("change", closeOnDesktop);
    return () => mobile.removeEventListener("change", closeOnDesktop);
  }, []);
  const navigate = (href: string) => {
    setDrawer(false);
    setPalette(false);
    router.push(href);
  };
  useEffect(() => {
    try {
      setTabs(readTabs(sessionStorage.getItem(tabsKey)));
    } catch {
      /* Storage may be disabled. */
    }
    setHydrated(true);
  }, [tabsKey]);
  const openEditor = useCallback(
    (tab: EditorTab) => {
      if (hydrated && settings.openTasksAsTabs)
        setTabs((prior) => tabReducer(prior, { type: "open", tab }));
    },
    [hydrated, settings.openTasksAsTabs],
  );
  useEffect(() => {
    if (!pathname.startsWith("/runs/")) return;
    const title =
      pathname === "/runs/new"
        ? "New task"
        : (current?.spec.task ?? pathname.split("/").at(-1) ?? "Task");
    openEditor({ href: pathname, title, ...(newTaskQuery && { search: `?${newTaskQuery}` }) });
  }, [pathname, current?.spec.task, newTaskQuery, openEditor]);
  useEffect(() => {
    if (hydrated) {
      try {
        sessionStorage.setItem(tabsKey, JSON.stringify(tabs));
      } catch {
        /* Tabs still work without storage. */
      }
    }
  }, [tabs, hydrated, tabsKey]);
  // Refresh after navigation so a submitted run appears immediately.
  // biome-ignore lint/correctness/useExhaustiveDependencies: route changes trigger a refresh
  useEffect(() => {
    return visiblePolling(
      async (signal) => {
        const response = await fetch("/api/runs", { cache: "no-store", signal });
        if (response.status === 401) {
          window.location.assign("/sign-in");
          return null;
        }
        if (!response.ok) throw new Error();
        const data: { runs: RunView[]; allowance: Allowance } = await response.json();
        if (signal.aborted) return null;
        runsRef.current = data.runs;
        setRuns(data.runs);
        setAllowance(data.allowance);
        setConnected(true);
        setClock(Date.now());
        return data.runs.some((r) => active(r.state)) ? 5000 : 30000;
      },
      () => {
        setConnected(false);
        return runsRef.current.some((r) => active(r.state)) ? 5000 : 30000;
      },
    );
  }, [pathname, retry]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden && runsRef.current.some((r) => active(r.state))) setClock(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const editing =
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable ||
          !!event.target.closest("input, textarea, select, [role=combobox]"));
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuery("");
        setDrawer(false);
        setAccountOpen(false);
        setPalette((p) => !p);
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b") {
        event.preventDefault();
        toggleSidebar();
      } else if (
        !editing &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        event.key === "n" &&
        !palette &&
        !drawer &&
        !document.querySelector('[role="dialog"]')
      ) {
        event.preventDefault();
        router.push(newRunHref);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [router, palette, drawer, newRunHref, toggleSidebar]);
  async function signOut() {
    setPalette(false);
    setAccountOpen(false);
    try {
      const { authClient } = await import("@/lib/auth-client");
      const result = await authClient.signOut();
      if (result.error) throw new Error();
      window.location.assign("/sign-in");
    } catch {
      setMessage("Could not sign out. Try again.");
    }
  }
  function cancel() {
    setPalette(false);
    window.dispatchEvent(new Event("nanogent-cancel"));
  }
  function closeTab(tab: EditorTab) {
    setTabs((prior) => tabReducer(prior, { type: "close", href: tab.href }));
    if (pathname === tab.href) router.push(closeDestination(tabs, tab.href));
  }
  const commands: PaletteCommand[] = [
    {
      id: "new-task",
      label: "New task",
      keys: ["N"],
      icon: Plus,
      action: () => navigate(newRunHref),
    },
    { id: "home", label: "Go to Home", icon: House, action: () => navigate("/") },
    { id: "settings", label: "Open Settings", icon: Settings, action: () => navigate("/settings") },
    ...views.map((view, index) => ({
      id: `view-${view}`,
      label: `Switch view to ${viewLabels[view]}`,
      icon: [Table2, Columns3, List][index] ?? List,
      action: () => {
        update({ view });
        navigate("/");
      },
    })),
    {
      id: "density",
      label: "Toggle density",
      icon: Gauge,
      action: () => {
        update({ density: settings.density === "compact" ? "comfortable" : "compact" });
        setPalette(false);
      },
    },
    {
      id: "sidebar",
      label: "Toggle sidebar",
      keys: [modifier, "B"],
      icon: PanelLeft,
      action: () => {
        toggleSidebar();
        setPalette(false);
      },
    },
    ...(current && active(current.state) && !current.cancelRequested
      ? [
          {
            id: "cancel-task",
            label: "Cancel current task",
            keys: [modifier, "."],
            icon: Square,
            action: cancel,
          },
        ]
      : []),
    { id: "sign-out", label: "Sign out", icon: LogOut, action: signOut },
  ];
  const matches = filterRuns(runs, query);
  const title = home
    ? "Home"
    : creating
      ? "New task"
      : pathname === "/templates"
        ? "Templates"
        : pathname === "/settings"
          ? "Settings"
          : (tabs.find((tab) => tab.href === pathname)?.title ??
            current?.spec.task.split("\n")[0] ??
            currentProject?.fullName ??
            (detail ? "Task" : "Projects"));
  const initials = user.name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  const budget = costLevel(allowance?.charged ?? 0, config.dailyCap);

  const attentionCount = attentionTasks(runs, clock).length;

  function budgetPopover(mobile = false) {
    return (
      <Popover
        label="Daily budget"
        side={mobile ? "bottom" : "top"}
        align="end"
        trigger={
          <button
            type="button"
            aria-label={
              allowance
                ? `Daily budget, $${allowance.charged.toFixed(2)} of $${config.dailyCap.toFixed(2)}`
                : "Daily budget unavailable"
            }
            className="status-budget"
          >
            {allowance && !mobile && (
              <span className={`cost-track ${budget.tone}`} aria-hidden>
                <span style={{ width: `${budget.percent}%` }} />
              </span>
            )}
            {allowance
              ? `$${allowance.charged.toFixed(2)} of $${config.dailyCap.toFixed(2)}`
              : "Budget unavailable"}
          </button>
        }
      >
        <p className="mb-2 font-semibold">Daily budget</p>
        <p className="text-xs text-muted-foreground">
          Spent and reserved {allowance ? `$${allowance.charged.toFixed(2)}` : "-"}
          <br />
          Daily limit {`$${config.dailyCap.toFixed(2)}`}
          <br />
          Per task {`$${config.maxCost.toFixed(2)}`}
          <br />
          Up to 3 active tasks. Resets at midnight UTC.
        </p>
      </Popover>
    );
  }

  function sidebar(mobile = false) {
    return (
      <>
        <div className="sidebar-brand">
          <Link href="/" className="wordmark" onClick={closeDrawer}>
            <Brand />
          </Link>
          {!mobile && (
            <button
              type="button"
              aria-label="Collapse sidebar"
              title={`Collapse sidebar (${modifier} B)`}
              className="quiet-icon"
              onClick={() => setCollapsed(true)}
            >
              <PanelLeftClose size={16} />
            </button>
          )}
        </div>
        <div className="sidebar-create">
          <Button
            asChild
            variant={
              home || pathname.startsWith("/runs/") || pathname.startsWith("/projects") || mobile
                ? "outline"
                : "primary"
            }
          >
            <Link
              href={newRunHref}
              onClick={closeDrawer}
              aria-label="New task"
              aria-keyshortcuts="N"
            >
              <Plus aria-hidden />
              New task
              <Kbd>N</Kbd>
            </Link>
          </Button>
        </div>
        <WorkspaceNavigation
          pathname={pathname}
          projects={projects}
          attentionCount={attentionCount}
          close={closeDrawer}
        />
        <TaskNavigation
          runs={runs}
          clock={clock}
          pathname={pathname}
          close={closeDrawer}
          find={openPalette}
          findKeys={[modifier, "K"]}
          newTaskHref={newRunHref}
        />
        <div className="sidebar-account">
          {!connected && (
            <output className="connection-message">
              {online ? "Connection interrupted." : "You are offline."}
              <button type="button" onClick={() => setRetry((value) => value + 1)}>
                Retry
              </button>
            </output>
          )}
          <Popover
            label="Account"
            open={accountOpen && mobile === drawer}
            onOpenChange={setAccountOpen}
            trigger={
              <button type="button" aria-label="Account menu" className="account-trigger">
                <span className="account-avatar" aria-hidden>
                  {initials}
                </span>
                <span className="truncate">{user.name}</span>
                <ChevronDown size={14} aria-hidden />
              </button>
            }
          >
            <div className="account-menu">
              <p className="font-semibold">{user.name}</p>
              <p className="mb-3 break-all text-xs text-muted-foreground">{user.email}</p>
              <Link
                href="/settings"
                onClick={() => {
                  setAccountOpen(false);
                  closeDrawer();
                }}
              >
                <Settings size={15} /> Settings
              </Link>
              <button type="button" onClick={signOut}>
                <LogOut size={15} /> Sign out
              </button>
            </div>
          </Popover>
        </div>
      </>
    );
  }
  return (
    <RunsContext.Provider
      value={{
        runs,
        clock,
        allowance,
        connected,
        online,
        openEditor,
        maxCost: config.maxCost,
        models: config.catalog,
      }}
    >
      <div className="workspace" data-ready={hydrated}>
        <header className="mobile-topbar">
          <button
            type="button"
            className="quiet-icon"
            aria-label="Open sidebar"
            onClick={() => setDrawer(true)}
          >
            <Menu size={20} />
          </button>
          <span className="mobile-title">{detail ? "Task" : title}</span>
          {budgetPopover(true)}
        </header>
        <div className="workspace-body">
          {!collapsed && (
            <aside className="sidebar" style={{ "--sidebar-width": `${width}px` } as CSSProperties}>
              {sidebar()}
              <hr
                aria-label="Resize sidebar"
                aria-orientation="vertical"
                aria-valuemin={240}
                aria-valuemax={320}
                aria-valuenow={width}
                tabIndex={0}
                className="resize-handle"
                onKeyDown={(event) => {
                  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                    event.preventDefault();
                    update({
                      sidebarWidth: Math.max(
                        240,
                        Math.min(320, width + (event.key === "ArrowRight" ? 8 : -8)),
                      ),
                    });
                  }
                }}
                onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
                onPointerMove={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId))
                    update({
                      sidebarWidth: Math.max(240, Math.min(320, Math.round(event.clientX))),
                    });
                }}
              />
            </aside>
          )}
          <div className="editor">
            {(collapsed || (settings.openTasksAsTabs && tabs.length > 0)) && (
              <div className="editor-top">
                {collapsed && (
                  <button
                    type="button"
                    className="quiet-icon expand-sidebar"
                    aria-label="Expand sidebar"
                    onClick={toggleSidebar}
                  >
                    <PanelLeft size={16} />
                  </button>
                )}
                {settings.openTasksAsTabs && tabs.length > 0 && (
                  <nav className="editor-tabs" aria-label="Open editors">
                    <Link href="/" className="editor-tab" aria-current={home ? "page" : undefined}>
                      <House size={14} /> Home
                    </Link>
                    {tabs.map((tab) => {
                      const isSession = tab.href.startsWith("/projects/");
                      const run = runs.find((r) =>
                        isSession
                          ? !!r.sessionId &&
                            `/projects/${r.projectId}/sessions/${r.sessionId}` === tab.href
                          : `/runs/${r.spec.id}` === tab.href,
                      );
                      return (
                        <div
                          className="editor-tab"
                          data-active={pathname === tab.href}
                          key={tab.href}
                        >
                          {run ? (
                            <StatusDot state={run.state} />
                          ) : isSession ? (
                            <MessagesSquare size={14} />
                          ) : (
                            <Plus size={14} />
                          )}
                          <Link
                            href={tabHref(tab)}
                            prefetch={isSession ? false : null}
                            className="min-w-0 flex-1 truncate"
                            aria-current={pathname === tab.href ? "page" : undefined}
                            title={tab.title}
                          >
                            {tab.title}
                          </Link>
                          <button
                            type="button"
                            aria-label={`Close ${tab.title}`}
                            onClick={() => closeTab(tab)}
                          >
                            <X size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </nav>
                )}
                {settings.openTasksAsTabs && tabs.length > (detail ? 1 : 0) && (
                  <nav className="mobile-editors" aria-label="Open editors">
                    <Select
                      aria-label="Switch editor tab"
                      value={pathname}
                      onChange={(event) => {
                        const tab = tabs.find((item) => item.href === event.target.value);
                        navigate(tab ? tabHref(tab) : event.target.value);
                      }}
                    >
                      <option value="/">Home</option>
                      {pathname !== "/" && !tabs.some((tab) => tab.href === pathname) && (
                        <option value={pathname}>{title}</option>
                      )}
                      {tabs.map((tab) => (
                        <option key={tab.href} value={tab.href}>
                          {tab.title}
                        </option>
                      ))}
                    </Select>
                    {tabs.some((tab) => tab.href === pathname) && (
                      <button
                        type="button"
                        className="quiet-icon"
                        aria-label="Close current tab"
                        onClick={() => closeTab({ href: pathname, title })}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </nav>
                )}
              </div>
            )}
            <main className="editor-pane">{children}</main>
          </div>
        </div>
        <footer className="status-bar">
          {budgetPopover()}

          <span title={`Default model: ${config.defaultModel}`} className="status-model">
            {modelName(config.defaultModel)}
          </span>
        </footer>
        <nav className="mobile-tabbar" aria-label="Mobile navigation">
          <Link href="/" aria-current={home ? "page" : undefined}>
            <House size={18} aria-hidden /> Home
          </Link>
          <Link href={newRunHref} aria-current={creating ? "page" : undefined}>
            <Plus size={18} aria-hidden /> New task
          </Link>
          <Link href="/settings" aria-current={pathname === "/settings" ? "page" : undefined}>
            <Settings size={18} aria-hidden /> Settings
          </Link>
        </nav>
      </div>
      <Dialog
        open={drawer}
        onOpenChange={setDrawer}
        title="Sidebar"
        description="Navigate the workspace and browse tasks."
        className="drawer"
      >
        {sidebar(true)}
      </Dialog>
      {palette && (
        <Palette
          open={palette}
          onOpenChange={(open) => {
            setPalette(open);
            if (!open) setQuery("");
          }}
          query={query}
          setQuery={setQuery}
          commands={commands}
          matches={matches}
          navigate={navigate}
          clock={clock}
          userId={user.id}
        />
      )}
      <Toast message={message} dismiss={dismiss} />
    </RunsContext.Provider>
  );
}
