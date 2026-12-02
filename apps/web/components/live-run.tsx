"use client";
import type { RunEvent } from "@nanogent/core";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  CodeXml,
  FileDiff,
  FileText,
  GitFork,
  LayoutPanelLeft,
  MinusCircle,
  PanelRight,
} from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Group, type Layout, Panel, Separator } from "react-resizable-panels";
import { visiblePolling } from "@/lib/polling";
import { useSettings } from "@/lib/settings";
import { costLevel, mergeEvents } from "@/lib/timeline";
import {
  active,
  commandDuration,
  duration,
  type EventPage,
  modelName,
  providerName,
  type RunView,
  taskCost,
} from "@/lib/types";
import { repoName } from "@/lib/workspace";
import { DraftConflictReview } from "./draft-conflict-review";
import { Segments } from "./segments";
import { Status } from "./status";
import { CopyButton, copyText, type Notify, TerminalBlock } from "./terminal-block";
import { Timeline } from "./timeline";
import { Button } from "./ui/button";
import "@/app/task-detail.css";
import {
  Dialog,
  Select,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Toast,
} from "./ui/primitives";

const Diff = dynamic(() => import("./diff").then((module) => module.Diff), {
  loading: () => (
    <section className="p-4 space-y-3" aria-label="Loading changes">
      <Skeleton />
      <Skeleton className="h-64" />
    </section>
  ),
});

const taskLayouts = [
  { value: "split", label: "Split", icon: LayoutPanelLeft },
  { value: "review", label: "Review", icon: PanelRight },
  { value: "focus", label: "Focus", icon: Activity },
] as const;
type TaskLayout = (typeof taskLayouts)[number]["value"];
type TaskArea = "activity" | "changes" | "verify";

function verificationReason(run: RunView) {
  if (run.result?.verified) return "";
  if (run.result?.verify?.exitCode === 0)
    return run.result.failureReason ?? "The check passed before the task ended early.";
  if (run.result?.verify) return "The verification command failed.";
  if (run.state === "canceled") return "The task was canceled before verification.";
  if (!run.spec.verifyCommand) return "No verification command was configured.";
  if (active(run.state)) return "Waiting for the harness check.";
  return run.result?.failureReason || "No harness check was recorded.";
}
function Verification({
  run,
  events,
  notify,
}: {
  run: RunView;
  events: RunEvent[];
  notify: Notify;
}) {
  const event = events.findLast((e) => e.type === "verify.result");
  const verify = run.result?.verify ?? (event?.type === "verify.result" ? event.data : undefined);
  return (
    <section className="p-4 space-y-3" aria-label="Verification details">
      <p
        className={
          verify?.exitCode === 0
            ? "text-success"
            : verify
              ? "text-destructive"
              : "text-muted-foreground"
        }
      >
        {verify?.exitCode === 0
          ? "Verified by the harness"
          : verify
            ? "Verification failed"
            : verificationReason(run)}
      </p>
      {verify && (
        <p className="font-mono text-xs text-muted-foreground">
          {verify.exitCode === null ? "Timed out or interrupted" : `Exit ${verify.exitCode}`} ·{" "}
          {verify.durationMs === undefined
            ? "Duration not recorded"
            : commandDuration(verify.durationMs)}
        </p>
      )}
      {(verify || run.spec.verifyCommand) && (
        <TerminalBlock
          command={`$ ${verify?.command ?? run.spec.verifyCommand}`}
          text={verify?.output || (verify ? "No output." : "")}
          error={!!verify && verify.exitCode !== 0}
          notify={notify}
        />
      )}
    </section>
  );
}
function Events({
  events,
  notify,
  loaded,
}: {
  events: RunEvent[];
  notify: Notify;
  loaded: boolean;
}) {
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(200);
  const filtered = events.filter((event) => !filter || event.type === filter);
  return (
    <div className="p-4">
      <div className="mb-3 flex flex-wrap gap-3 items-center">
        <Select
          aria-label="Filter events by type"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setLimit(200);
          }}
        >
          <option value="">All event types</option>
          {[...new Set(events.map((e) => e.type))].sort().map((type) => (
            <option key={type}>{type}</option>
          ))}
        </Select>
        <Button
          variant="ghost"
          onClick={() =>
            void copyText(JSON.stringify(filtered, null, 2), notify, "Copied events as JSON")
          }
        >
          Copy as JSON
        </Button>
        <span className="text-muted-foreground">{filtered.length} events</span>
      </div>
      {!loaded ? (
        <Skeleton className="h-24" />
      ) : !filtered.length ? (
        <p className="text-muted-foreground">No events match this filter.</p>
      ) : (
        <ol className="raw-events">
          {filtered.slice(0, limit).map((event) => (
            <li key={event.seq}>
              <details>
                <summary>
                  <span className="text-muted-foreground">
                    #{event.seq} · {new Date(event.ts).toISOString().slice(11, 19)}
                  </span>{" "}
                  {event.type}
                </summary>
                <pre>{JSON.stringify(event, null, 2)}</pre>
              </details>
            </li>
          ))}
        </ol>
      )}
      {filtered.length > limit && (
        <Button variant="ghost" onClick={() => setLimit(limit + 200)}>
          Show next 200 events
        </Button>
      )}
    </div>
  );
}
export function LiveRun({
  initial,
  dispatchPending,
}: {
  initial: RunView;
  dispatchPending: boolean;
}) {
  const { settings } = useSettings();
  const [run, setRun] = useState(initial);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [clock, setClock] = useState<number>();
  const [canceling, setCanceling] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const [mobile, setMobile] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("verification");
  const [area, setArea] = useState<TaskArea>("activity");
  const [layoutOverride, setLayoutOverride] = useState<TaskLayout>();
  const [layout, setLayout] = useState<Layout>();
  const [restored, setRestored] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState("");
  const [appliedVersion, setAppliedVersion] = useState<number>();
  const [reviewOpen, setReviewOpen] = useState(false);
  const cursor = useRef(1);
  const focusChanges = useRef(false);
  const focusChangesHeading = useCallback((heading: HTMLHeadingElement | null) => {
    if (!focusChanges.current || !heading) return;
    focusChanges.current = false;
    heading.focus({ preventScroll: true });
  }, []);
  const dismiss = useCallback(() => setMessage(""), []);
  const id = initial.spec.id;
  const instructions = run.spec.task.trim();
  const heading = instructions.split("\n", 1)[0] ?? "";
  const showInstructions = instructions.includes("\n") || heading.length > 120;
  const taskLayout = layoutOverride ?? settings.taskLayout;
  const running = active(run.state);
  const verification = events.findLast((event) => event.type === "verify.result");
  const verified =
    run.result?.verified ??
    (verification?.type === "verify.result" && verification.data.exitCode === 0);
  const reason =
    !run.result && verification?.type === "verify.result" && verification.data.exitCode !== 0
      ? "The verification command failed."
      : verificationReason(run);
  const patch = run.result?.diff ?? run.diffSnapshot;
  const draftHref =
    run.projectId && run.sessionId
      ? `/projects/${run.projectId}/sessions/${run.sessionId}?file=`
      : undefined;
  const resultEvent = events.findLast((event) => event.type === "run.result");
  const summary = run.result?.summary ?? resultEvent?.data.summary;
  const writtenResult = run.state === "completed" && !patch && !!summary?.trim();
  const showDetails = !writtenResult || showActivity;
  const checkFailed =
    (run.result?.verify != null && run.result.verify.exitCode !== 0) ||
    (verification?.type === "verify.result" && verification.data.exitCode !== 0);
  const checkLabel = verified
    ? "Check passed"
    : checkFailed
      ? "Verification failed"
      : !run.spec.verifyCommand
        ? "No verification configured"
        : running
          ? "Verification pending"
          : "Not verified";
  const cost = costLevel(run.progress.costUsd, run.spec.limits.maxCostUsd);
  useEffect(() => {
    const online = () => setRetry((value) => value + 1);
    const offline = () => setError("You are offline. Reconnecting when the connection returns.");
    if (!navigator.onLine) offline();
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, []);
  useEffect(() => {
    const media = matchMedia("(max-width: 899px)");
    const update = () => setMobile(media.matches);
    update();
    media.addEventListener("change", update);
    try {
      const stored = JSON.parse(localStorage.getItem("nanogent-run-panes") ?? "null");
      if (
        stored &&
        Number.isFinite(stored.activity) &&
        Number.isFinite(stored.changes) &&
        stored.activity >= 20 &&
        stored.changes >= 20 &&
        Math.abs(stored.activity + stored.changes - 100) < 1
      )
        setLayout(stored);
    } catch {
      /* Use equal panes when browser storage is unavailable. */
    }
    setRestored(true);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!running) return;
    setClock(Date.now());
    const timer = setInterval(() => {
      if (!document.hidden) setClock(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [running]);
  const cancel = useCallback(async () => {
    setConfirm(false);
    setCanceling(true);
    try {
      const response = await fetch(`/api/runs/${id}/cancel`, { method: "POST" });
      if (!response.ok) throw new Error();
      setRun((prior) => ({ ...prior, cancelRequested: true }));
      setMessage("Cancellation requested");
      setRetry((n) => n + 1);
    } catch {
      setMessage("Could not cancel the task. Try again.");
    } finally {
      setCanceling(false);
    }
  }, [id]);
  const requestCancel = useCallback(() => {
    if (!running || canceling || run.cancelRequested) return;
    if (settings.confirmCancel) setConfirm(true);
    else void cancel();
  }, [running, canceling, run.cancelRequested, settings.confirmCancel, cancel]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key === "." &&
        !document.querySelector('[role="dialog"]')
      ) {
        event.preventDefault();
        requestCancel();
      }
    };
    window.addEventListener("keydown", key);
    window.addEventListener("nanogent-cancel", requestCancel);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("nanogent-cancel", requestCancel);
    };
  }, [requestCancel]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry explicitly restarts the poller
  useEffect(() => {
    async function get(path: string, signal: AbortSignal) {
      const response = await fetch(path, { cache: "no-store", signal });
      if (response.status === 401) {
        window.location.assign("/sign-in");
        throw new Error("Sign in to continue.");
      }
      if (response.status === 404) throw new Error("Task not found.");
      if (!response.ok) throw new Error("Connection interrupted. Retrying shortly.");
      return response.json();
    }
    return visiblePolling(
      async (signal) => {
        const { run: latest }: { run: RunView } = await get(`/api/runs/${id}`, signal);
        const page: EventPage = await get(`/api/runs/${id}/events?from=${cursor.current}`, signal);
        if (signal.aborted) return null;
        setRun(latest);
        setError("");
        setLoaded(true);
        setEvents((prior) => mergeEvents(prior, page.events));
        cursor.current = page.nextSeq;
        return page.hasMore ? 0 : active(latest.state) ? 1500 : null;
      },
      (cause) => {
        const text = navigator.onLine
          ? cause instanceof Error
            ? cause.message
            : "Could not refresh run. Retrying shortly."
          : "You are offline. Reconnecting when the connection returns.";
        setError(text);
        setMessage(text);
        return 3000;
      },
    );
  }, [id, retry]);
  const activity = (
    <Timeline
      events={events}
      started={run.createdAt}
      running={running}
      loaded={loaded}
      autoFollow={settings.autoFollow}
      notify={setMessage}
    />
  );
  const changes = (
    <section className="changes-pane" aria-label="Changes">
      <div className="pane-title">
        <h2 ref={focusChangesHeading} tabIndex={-1}>
          Changes
        </h2>
        {draftHref &&
          run.state === "completed" &&
          run.result?.diff &&
          (run.draftChanged && appliedVersion === undefined ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setApplyError("");
                setReviewOpen(true);
              }}
            >
              Review conflict
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={applying || run.draftChanged || appliedVersion !== undefined}
              onClick={async () => {
                setApplying(true);
                setApplyError("");
                try {
                  const response = await fetch(`/api/runs/${id}/apply`, { method: "POST" });
                  const data = await response.json();
                  if (!response.ok) {
                    setApplyError(data.error ?? "Could not apply the patch.");
                    if (response.status === 409) setRetry((value) => value + 1);
                    return;
                  }
                  setAppliedVersion(data.version);
                } catch {
                  setApplyError(
                    "Could not confirm the update. Check the session draft before trying again.",
                  );
                } finally {
                  setApplying(false);
                }
              }}
            >
              {applying ? "Applying…" : "Apply to draft"}
            </Button>
          ))}
      </div>
      {reviewOpen && (
        <DraftConflictReview
          endpoint={`/api/runs/${id}/apply`}
          close={() => setReviewOpen(false)}
          onSaved={(version, changed) => {
            setReviewOpen(false);
            if (changed) setAppliedVersion(version);
            else setMessage(`Draft version ${version} kept.`);
          }}
        />
      )}
      {run.draftVersion !== undefined && (
        <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">
          {run.draftVersion
            ? `Based on draft version ${run.draftVersion}.`
            : "Based on the session’s starting commit."}
          {run.draftChanged &&
            appliedVersion === undefined &&
            " The session draft has changed since this task started."}
          {draftHref && (run.draftChanged || appliedVersion !== undefined) && (
            <Link href={draftHref} prefetch={false} className="ml-2 text-link">
              Open session files
            </Link>
          )}
        </p>
      )}
      {appliedVersion !== undefined && (
        <output className="px-4 py-2 text-sm">Applied to draft version {appliedVersion}.</output>
      )}
      {applyError && (
        <p role="alert" className="px-4 py-2 text-sm text-destructive">
          {applyError}
        </p>
      )}
      {patch ? (
        <Diff diff={patch} notify={setMessage} />
      ) : (
        <div className="pane-empty">
          <FileDiff size={24} aria-hidden />
          <p>{running ? "Changes will appear when the task finishes." : "No changes recorded."}</p>
        </div>
      )}
    </section>
  );
  const verify = <Verification run={run} events={events} notify={setMessage} />;
  function openChanges() {
    focusChanges.current = true;
    if (mobile) setArea("changes");
    else setLayoutOverride("review");
  }

  const checkIcon = verified ? (
    <CheckCircle2 className="text-success" size={16} aria-hidden />
  ) : checkFailed ? (
    <CircleAlert className="text-destructive" size={16} aria-hidden />
  ) : (
    <MinusCircle size={16} aria-hidden />
  );

  return (
    <div className="run-workspace" data-layout={taskLayout}>
      <header className="run-header">
        <div className="run-header-top">
          <div className="run-breadcrumb">
            <Link
              href={
                run.sessionId && run.projectId
                  ? `/projects/${run.projectId}/sessions/${run.sessionId}`
                  : run.projectId
                    ? `/projects/${run.projectId}`
                    : "/"
              }
              title={run.sessionId ? "Back to session" : run.projectId ? "Back to project" : "Home"}
              prefetch={false}
            >
              <GitFork size={14} aria-hidden />
              <span>{repoName(run)}</span>
            </Link>
          </div>
          <div className="run-header-controls">
            {showDetails && !mobile && (
              <Segments
                label="Task layout"
                value={taskLayout}
                onChange={setLayoutOverride}
                options={taskLayouts}
              />
            )}
            <span className="run-id" title={id}>
              {id.slice(-8)}
            </span>
            <CopyButton text={id} label="Copy task ID" notify={setMessage} />
            {running && (
              <Button
                className="cancel-run"
                variant="outline"
                size="sm"
                disabled={canceling || run.cancelRequested}
                title="Cancel task (⌘ / Ctrl .)"
                onClick={requestCancel}
              >
                {canceling || run.cancelRequested ? "Cancellation requested" : "Cancel task"}
              </Button>
            )}
          </div>
        </div>
        <h1 className="run-heading" data-long={showInstructions}>
          {heading}
        </h1>
        {showInstructions && (
          <details className="run-description">
            <summary>Task instructions</summary>
            <p>{instructions}</p>
          </details>
        )}
        <div className="run-header-meta">
          <div className="run-header-state">
            {(run.state !== "completed" || !verified) && (
              <span aria-live="polite" aria-atomic="true">
                <Status state={run.state} />
              </span>
            )}
            <span
              className={`verification-badge ${verified ? "text-success" : "text-muted-foreground"}`}
              title={verified ? "The check passed." : reason}
              aria-live="polite"
            >
              {verified && run.state === "completed" ? (
                <Status state="completed" verified />
              ) : (
                checkLabel
              )}
            </span>
          </div>
          <dl className="run-metrics">
            <div>
              <dt>Elapsed</dt>
              <dd>{duration(run, clock)}</dd>
            </div>
            <div title={run.spec.model}>
              <dt>Model</dt>
              <dd>
                {modelName(run.spec.model)}
                {run.spec.provider &&
                  run.spec.provider !== "anthropic" &&
                  ` · ${providerName[run.spec.provider]}`}
              </dd>
            </div>
            <div className="cost-metric">
              <dt>Cost</dt>
              <dd>
                {taskCost(run.progress.costUsd)}{" "}
                <span className="text-muted-foreground">
                  / {taskCost(run.spec.limits.maxCostUsd)}
                </span>
              </dd>
              <dd className="cost-meter">
                <div
                  className={`cost-track ${cost.tone}`}
                  role="progressbar"
                  aria-label="Cost limit used"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(cost.percent)}
                >
                  <span style={{ width: `${cost.percent}%` }} />
                </div>
              </dd>
            </div>
            <div className="run-count-metric">
              <dt>Turns</dt>
              <dd>{run.progress.turns}</dd>
            </div>
            <div className="run-count-metric">
              <dt>Tools</dt>
              <dd>{run.progress.toolCalls}</dd>
            </div>
          </dl>
        </div>
      </header>
      {dispatchPending && run.state === "queued" && (
        <output className="run-notice">
          Task saved. Waiting for the runner to confirm its start. Its budget remains reserved.
        </output>
      )}
      {error && (
        <div role="alert" className="run-notice text-warning">
          {error}
          <button type="button" className="ml-3 underline" onClick={() => setRetry((n) => n + 1)}>
            Retry now
          </button>
        </div>
      )}
      {!running &&
        (summary?.trim() || !run.result || run.result.failureReason) &&
        (!writtenResult || !showActivity) && (
          <section
            className={`run-result ${writtenResult ? "run-result-primary" : ""}`}
            aria-label="Result"
          >
            <div className="run-result-bar">
              <h2>
                {run.state === "failed" ? (
                  <CircleAlert size={18} className="text-destructive" aria-hidden />
                ) : verified ? (
                  <CheckCircle2 size={18} className="text-success" aria-hidden />
                ) : (
                  <FileText size={18} className="text-muted-foreground" aria-hidden />
                )}
                Result
              </h2>
              {summary?.trim() && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void copyText(summary, setMessage, "Copied result")}
                >
                  Copy result
                </Button>
              )}
            </div>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll long results. */}
            <section className="run-result-text" tabIndex={0} aria-label="Result text">
              {summary?.trim() ||
                run.result?.failureReason ||
                "This task ended without a recorded result."}
              {summary?.trim() && run.result?.failureReason && (
                <p className="run-result-failure">{run.result.failureReason}</p>
              )}
              {!verified &&
                run.spec.verifyCommand &&
                !checkFailed &&
                reason &&
                reason !== run.result?.failureReason && (
                  <p className="run-result-failure">{reason}</p>
                )}
            </section>
            {(writtenResult ||
              (patch && (mobile ? area !== "changes" : taskLayout !== "review"))) && (
              <div className="run-result-navigation">
                {writtenResult ? (
                  <Button variant="quiet" size="sm" onClick={() => setShowActivity(true)}>
                    View activity <ArrowRight aria-hidden />
                  </Button>
                ) : (
                  <Button variant="quiet" size="sm" onClick={openChanges}>
                    Review changes <ArrowRight aria-hidden />
                  </Button>
                )}
              </div>
            )}
          </section>
        )}
      {writtenResult && showActivity && (
        <div className="run-result-navigation">
          <Button variant="outline" size="sm" onClick={() => setShowActivity(false)}>
            Back to result
          </Button>
        </div>
      )}
      {showDetails && mobile && (
        <Tabs
          value={area}
          onValueChange={(value) => setArea(value as TaskArea)}
          className="mobile-run-tabs"
        >
          <TabsList aria-label="Task areas">
            <TabsTrigger value="activity">
              <Activity size={15} aria-hidden /> Activity
            </TabsTrigger>
            <TabsTrigger value="changes">
              <FileDiff size={15} aria-hidden /> Changes
            </TabsTrigger>
            <TabsTrigger value="verify">
              <CheckCircle2 size={15} aria-hidden /> Verify
            </TabsTrigger>
          </TabsList>
          <TabsContent value="activity">{activity}</TabsContent>
          <TabsContent value="changes">{changes}</TabsContent>
          <TabsContent value="verify" className="overflow-auto">
            {verify}
            <details className="border-t">
              <summary className="p-4">Events</summary>
              <Events events={events} loaded={loaded} notify={setMessage} />
            </details>
          </TabsContent>
        </Tabs>
      )}
      {showDetails && !mobile && (
        <>
          <div className="run-panes">
            {taskLayout === "review" ? (
              changes
            ) : taskLayout === "focus" || !patch ? (
              activity
            ) : (
              <Group
                key={restored ? "restored" : "initial"}
                defaultLayout={layout}
                orientation="horizontal"
                onLayoutChanged={(value) => {
                  if (!restored) return;
                  setLayout(value);
                  try {
                    localStorage.setItem("nanogent-run-panes", JSON.stringify(value));
                  } catch {
                    /* Resizing still works without storage. */
                  }
                }}
              >
                <Panel id="activity" minSize="20%" defaultSize="40%">
                  {activity}
                </Panel>
                <Separator className="pane-separator" aria-label="Resize activity and changes" />
                <Panel id="changes" minSize="20%" defaultSize="60%">
                  {changes}
                </Panel>
              </Group>
            )}
          </div>
          <Tabs
            value={panelTab}
            onValueChange={(value) => {
              setPanelTab(value);
              setPanelOpen(true);
            }}
            className={`run-bottom-panel ${panelOpen ? "is-open" : ""}`}
          >
            <div className="panel-heading">
              <TabsList aria-label="Task panel">
                <TabsTrigger value="verification" onClick={() => setPanelOpen(true)}>
                  {checkIcon} {checkLabel}
                </TabsTrigger>
                <TabsTrigger value="events" onClick={() => setPanelOpen(true)}>
                  <CodeXml size={15} aria-hidden /> Events
                </TabsTrigger>
              </TabsList>
              <button
                type="button"
                className="run-panel-toggle"
                aria-label={panelOpen ? "Collapse panel" : "Expand panel"}
                aria-expanded={panelOpen}
                onClick={() => setPanelOpen(!panelOpen)}
              >
                <ChevronDown size={16} aria-hidden />
              </button>
            </div>
            {panelOpen && (
              <>
                <TabsContent value="verification">{verify}</TabsContent>
                <TabsContent value="events">
                  <Events events={events} loaded={loaded} notify={setMessage} />
                </TabsContent>
              </>
            )}
          </Tabs>
        </>
      )}
      <Dialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Cancel this task?"
        description="Stops work and releases the sandbox. Work already done remains in the activity history."
      >
        <div className="p-6">
          <h2 className="text-lg font-medium">Cancel this task?</h2>
          <p className="mt-3 text-muted-foreground">
            Stops work and releases the sandbox. Work already done remains in the activity history.
          </p>
          <div className="mt-6 flex justify-end gap-3">
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Keep running
            </Button>
            <Button onClick={() => void cancel()}>Confirm cancel</Button>
          </div>
        </div>
      </Dialog>
      <Toast message={message} dismiss={dismiss} />
    </div>
  );
}
