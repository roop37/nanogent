"use client";
import type { ModelProvider } from "@nanogent/core";
import { Play } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { ProjectSession } from "@/lib/projects";
import { publicRepoUrl, repoUrlMessage } from "@/lib/repository-url";
import type { TaskTemplate } from "@/lib/templates";
import { modelName, providerName } from "@/lib/types";
import { ProviderIcon } from "./provider-icon";
import { useRuns } from "./shell";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Kbd, Select } from "./ui/primitives";
import { Textarea } from "./ui/textarea";
import { useTaskSubmission } from "./use-task-submission";
export function NewRun({
  models,
  defaultModel,
  defaultProvider,
  maxCost,
  dailyCap,
  initialProjectId,
  projects,
  session,
  template,
}: {
  models: { provider: ModelProvider; id: string; input: number; output: number; label?: string }[];
  defaultModel: string;
  defaultProvider: ModelProvider;
  maxCost: number;
  dailyCap: number;
  initialProjectId: string;
  projects: { id: string; fullName: string; branch: string }[];
  session?: ProjectSession;
  template?: TaskTemplate;
}) {
  const { allowance } = useRuns();
  const [task, setTask] = useState(template?.prompt ?? "");
  const [cost, setCost] = useState(Math.min(template?.maxCostUsd ?? 0.1, maxCost));
  const [provider, setProvider] = useState(defaultProvider);
  const [model, setModel] = useState(defaultModel);
  const providers = [...new Set(models.map((option) => option.provider))];
  const choices = models.filter((option) => option.provider === provider);
  const [projectId, setProjectId] = useState(initialProjectId);
  const pricing = choices.find(({ id }) => id === model);
  const [repoError, setRepoError] = useState("");
  const { submit, pending, error, setError } = useTaskSubmission();
  const sessionHref = session ? `/projects/${session.projectId}/sessions/${session.id}` : "/";
  return (
    <div className="new-run-page">
      <form
        className="flex min-h-0 flex-1 flex-col"
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            if (!pending) event.currentTarget.requestSubmit();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const verify = String(form.get("verifyCommand") ?? "").trim();
          void submit({
            ...(projectId
              ? { projectId, ...(session && { sessionId: session.id }) }
              : { repoUrl: String(form.get("repoUrl") ?? "") }),
            task,
            model,
            provider,
            maxCostUsd: cost,
            setupCommands: String(form.get("setupCommands") ?? "")
              .split("\n")
              .map((s) => s.trim())
              .filter(Boolean),
            ...(verify ? { verifyCommand: verify } : {}),
          });
        }}
      >
        <div className="new-run-scroll">
          <div className="mx-auto max-w-2xl space-y-6">
            <header>
              <Link href={sessionHref} className="text-sm text-muted-foreground hover:text-link">
                {session ? "Back to session" : "Home"}
              </Link>
              <h1 className="mt-5 page-title">New task</h1>
              <p className="mt-2 text-muted-foreground">Describe the change and how to check it.</p>
            </header>
            {session && (
              <div className="rounded-md border border-border p-3 text-sm">
                <p className="font-medium">{session.name}</p>
                <p className="mt-1 font-mono text-xs text-muted-foreground">
                  {session.branch} · {session.commitSha.slice(0, 8)}
                </p>
              </div>
            )}
            {!session && projects.length > 0 && (
              <div>
                <label className="mb-2 block text-sm font-medium" htmlFor="projectId">
                  Repository source
                </label>
                <Select
                  id="projectId"
                  className="w-full"
                  value={projectId}
                  onChange={(event) => {
                    setProjectId(event.target.value);
                    setRepoError("");
                    setError("");
                  }}
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.fullName} · {project.branch}
                    </option>
                  ))}
                  <option value="">Paste a public repository URL</option>
                </Select>
                {projectId && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Tasks use the project’s pinned commit. Hosted sessions support public
                    repositories.
                  </p>
                )}
              </div>
            )}
            {!projectId && (
              <div>
                <label className="mb-2 block text-sm font-medium" htmlFor="repoUrl">
                  Public repository URL
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-3 text-muted-foreground">
                    <ProviderIcon provider="github" />
                  </span>
                  <Input
                    className="pl-9"
                    aria-invalid={!!repoError}
                    aria-describedby="repo-help"
                    onChange={(event) => {
                      const value = event.target.value;
                      const message =
                        !value || publicRepoUrl.safeParse(value).success ? "" : repoUrlMessage;
                      event.target.setCustomValidity(message);
                      setRepoError(message);
                    }}
                    id="repoUrl"
                    name="repoUrl"
                    type="url"
                    required
                    maxLength={2048}
                    placeholder="https://github.com/owner/repository"
                  />
                </div>
                <p
                  id="repo-help"
                  className={`mt-2 text-xs ${repoError ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {repoError || "HTTPS on GitHub, GitLab, or Bitbucket. Public repositories only."}
                </p>
              </div>
            )}
            <div>
              <label className="mb-2 block text-sm font-medium" htmlFor="task">
                Task
              </label>
              <Textarea
                id="task"
                name="task"
                required
                maxLength={12000}
                rows={6}
                className="leading-6"
                value={task}
                onChange={(event) => {
                  setTask(event.target.value);
                  event.target.style.height = "auto";
                  event.target.style.height = `${event.target.scrollHeight}px`;
                }}
                placeholder="Describe the changes, plan, or analysis you want."
              />
            </div>
            <p className="mt-2 text-right tabular-nums text-xs text-muted-foreground">
              {task.length.toLocaleString()} / 12,000
            </p>
            <details className="border-y py-4">
              <summary className="text-muted-foreground">
                Advanced <span className="ml-2 text-xs">Setup and verification</span>
              </summary>
              <div className="mt-5 space-y-5">
                <div>
                  <label className="mb-2 block text-sm font-medium" htmlFor="verifyCommand">
                    Verify command{" "}
                    <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <Input
                    id="verifyCommand"
                    defaultValue={template?.verifyCommand}
                    name="verifyCommand"
                    maxLength={2000}
                    placeholder="npm test"
                  />
                  <p className="mt-2 text-sm text-muted-foreground">
                    The check starts after the task finishes. Leave empty for plans and other
                    written results.
                  </p>
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium" htmlFor="setupCommands">
                    Setup commands{" "}
                    <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <Textarea
                    id="setupCommands"
                    defaultValue={template?.setupCommands?.join("\n")}
                    name="setupCommands"
                    rows={3}
                    maxLength={20010}
                    placeholder="npm ci"
                  />
                  <p className="mt-2 text-sm text-muted-foreground">
                    Enter up to 10 commands, one per line. Setup happens before the task starts.
                  </p>
                </div>
              </div>
            </details>
            <div className="grid gap-6 sm:grid-cols-2">
              <div className="space-y-3">
                {providers.length > 1 && (
                  <div>
                    <label className="mb-2 block text-sm font-medium" htmlFor="model-provider">
                      Model provider
                    </label>
                    <Select
                      className="w-full"
                      id="model-provider"
                      value={provider}
                      disabled={pending}
                      onChange={(event) => {
                        const first = models.find(
                          (option) => option.provider === event.target.value,
                        );
                        if (!first) return;
                        setProvider(first.provider);
                        setModel(first.id);
                      }}
                    >
                      {providers.map((id) => (
                        <option key={id} value={id}>
                          {providerName[id]}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
                <div>
                  <label className="mb-2 block text-sm font-medium" htmlFor="model">
                    {providerName[provider]} model
                  </label>
                  <Select
                    className="w-full"
                    id="model"
                    name="model"
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    aria-describedby={pricing ? "model-pricing" : undefined}
                  >
                    {choices.map(({ id, label }) => (
                      <option key={id} value={id}>
                        {label ?? modelName(id)}
                      </option>
                    ))}
                  </Select>
                  {pricing && (
                    <p id="model-pricing" className="mt-2 text-xs text-muted-foreground">
                      ${pricing.input} input / ${pricing.output} output per 1M tokens
                      {provider === "openrouter" ? " (routing limits)" : ""}
                    </p>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {providerName[provider]} receives task text, relevant source code and tool output
                  for this task.
                </p>
              </div>
              <div>
                <label className="mb-2 block text-sm font-medium" htmlFor="maxCostUsd">
                  Max cost (USD){" "}
                  <span className="float-right tabular-nums">${cost.toFixed(2)}</span>
                </label>
                <Input
                  id="maxCostUsd"
                  name="maxCostUsd"
                  type="range"
                  required
                  min={0.0001}
                  max={maxCost}
                  step={0.0001}
                  value={cost}
                  onChange={(event) => setCost(Number(event.target.value))}
                />
              </div>
            </div>
            <p className="rounded-md bg-panel p-3 text-sm text-muted-foreground">
              Up to 3 active tasks. The daily limit is ${dailyCap.toFixed(2)} USD and resets at
              midnight UTC.{" "}
              {allowance && `$${allowance.charged.toFixed(2)} spent or reserved today.`}
            </p>
          </div>
        </div>
        <div className="new-run-actions">
          {error && (
            <p role="alert" className="mx-auto mb-3 max-w-2xl text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-end gap-x-3 gap-y-2">
            <Button asChild variant="ghost">
              <Link href={sessionHref}>{session ? "Back to session" : "Back to Home"}</Link>
            </Button>
            <Button type="submit" disabled={pending}>
              <Play size={14} />
              {pending ? "Submitting…" : "Start task"}
              <Kbd>⌘ / Ctrl Enter</Kbd>
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
